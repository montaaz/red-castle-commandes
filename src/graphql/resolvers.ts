import { GraphQLError, GraphQLScalarType } from "graphql";
import bcrypt from "bcryptjs";
import { q, q1, tx, TZ, type Tx } from "@/lib/db";
import { USER_SELECT, isLocked, recordFail, type Role, type SessionUser } from "@/lib/auth";
import { openPassword, sealPassword } from "@/lib/vault";
import { bus, logEvent, EVENT_SELECT, type LiveEvent } from "@/lib/realtime";

export type Ctx = { user: SessionUser | null; cache: Map<string, unknown> };

/**
 * Regroupe les chargements d'une même requête : N commandes × M alias ne font qu'UNE requête SQL
 * (sinon une seule requête GraphQL pouvait en déclencher des dizaines de milliers et saturer la base).
 */
function batched<T>(ctx: Ctx, name: string, key: number, load: (keys: number[]) => Promise<Map<number, T>>, empty: T): Promise<T> {
  type Slot = { keys: Set<number>; promise: Promise<Map<number, T>> | null; done: Map<number, Promise<T>> };
  let slot = ctx.cache.get(name) as Slot | undefined;
  if (!slot) ctx.cache.set(name, (slot = { keys: new Set(), promise: null, done: new Map() }));
  const hit = slot.done.get(key);
  if (hit) return hit;
  slot.keys.add(key);
  const s0 = slot;
  s0.promise ??= new Promise<Map<number, T>>((resolve, reject) =>
    queueMicrotask(() => {
      const keys = [...s0.keys];
      s0.keys = new Set();
      s0.promise = null;
      load(keys).then(resolve, reject);
    }),
  );
  const p = s0.promise.then((m) => m.get(key) ?? empty);
  s0.done.set(key, p);
  return p;
}

/** Nombre de flux temps réel ouverts par utilisateur (borné). */
const streams = ((globalThis as unknown as { __rcStreams?: Map<number, number> }).__rcStreams ??= new Map<number, number>());
const MAX_STREAMS = 12;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// ───────────────────────── helpers ─────────────────────────
const fail = (message: string, code = "BAD_REQUEST") => new GraphQLError(message, { extensions: { code } });

/** Session valide, quel que soit l'état du mot de passe (seulement pour « me » et le changement de mot de passe). */
function session(ctx: Ctx): SessionUser {
  if (!ctx.user) throw fail("Session expirée — reconnectez-vous.", "UNAUTHENTICATED");
  return ctx.user;
}

function need(ctx: Ctx, ...roles: Role[]): SessionUser {
  const u = session(ctx);
  if (u.mustChangePassword) throw fail("Changez d'abord votre mot de passe provisoire.", "PASSWORD_CHANGE_REQUIRED");
  if (roles.length && !roles.includes(u.role)) throw fail("Accès refusé.", "FORBIDDEN");
  // un compte mal configuré (manager sans restaurant, employé sans département) ne doit jamais voir « tout »
  if (u.role === "MANAGER" && u.pointId == null) throw fail("Compte manager sans point de vente : contactez la direction.", "FORBIDDEN");
  if (u.role === "EMPLOYEE" && u.departmentId == null) throw fail("Compte employé sans département : contactez votre manager.", "FORBIDDEN");
  return u;
}

/** Vérifie le mot de passe de l'utilisateur connecté (avant une action sensible), avec limite d'essais. */
async function confirmPassword(u: SessionUser, password: unknown) {
  const key = `confirm:${u.id}`;
  if (isLocked(key, 5)) throw fail("Trop de tentatives. Réessayez dans une minute.", "RATE_LIMITED");
  const row = await q1<Row>(`SELECT password_hash FROM users WHERE id = $1`, [u.id]);
  if (!row || typeof password !== "string" || !(await bcrypt.compare(password.slice(0, 200), row.password_hash))) {
    recordFail(key);
    throw fail("Mot de passe incorrect.");
  }
}

function cleanText(v: unknown, max: number, label: string, required = true): string | null {
  // caractères de contrôle retirés (l'octet nul fait échouer PostgreSQL)
  const s = typeof v === "string" ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim() : "";
  if (!s) {
    if (required) throw fail(`${label} est obligatoire.`);
    return null;
  }
  if (s.length > max) throw fail(`${label} est trop long (max ${max} caractères).`);
  return s;
}

function cleanQty(v: number, allowZero = false): number {
  if (!Number.isFinite(v) || v < 0 || v > 9999 || (!allowZero && v === 0)) throw fail("Quantité invalide.");
  return Math.round(v * 100) / 100;
}

/** Dates choisies dans le calendrier : AAAA-MM-JJ valides, sans doublon, 92 au plus. null = « aujourd'hui ». */
function cleanDates(v: unknown): string[] | null {
  if (!Array.isArray(v) || !v.length) return null;
  // une date n'est gardée que si elle existe vraiment (2026-02-30 ou l'an 0000 feraient échouer PostgreSQL)
  const real = (d: string) => {
    const t = new Date(`${d}T00:00:00Z`);
    return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d && t.getUTCFullYear() >= 2000 && t.getUTCFullYear() <= 2100;
  };
  const ok = [...new Set(v.filter((d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && real(d)))].sort();
  if (!ok.length) return null;
  if (ok.length > 92) throw fail("Période trop longue (92 jours au maximum).");
  return ok;
}

const fmtQty = (n: number) => String(Math.round(n * 100) / 100).replace(".", ",");
const itemLabel = (r: Row) => `${r.name}${r.size ? ` (${r.size})` : ""}`;

async function friendly<T>(fn: () => Promise<T>, duplicate: string): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw fail(duplicate);
    throw e;
  }
}

// ───────────────────────── commandes ─────────────────────────
const ORDER_SELECT = `
  SELECT o.id, o.code, o.kind, o.status, o.note, o.is_late AS "isLate", o.reject_reason AS "rejectReason",
         o.point_id AS "pointId", p.name AS "pointName",
         o.department_id AS "departmentId", d.name AS "departmentName", d.icon AS "departmentIcon",
         o.created_by AS "createdById", cu.full_name AS "createdByName",
         vu.full_name AS "validatedByName", au.full_name AS "acceptedByName",
         su.full_name AS "shippedByName", ru.full_name AS "receivedByName",
         o.created_at AS "createdAt", o.validated_at AS "validatedAt", o.accepted_at AS "acceptedAt",
         o.shipped_at AS "shippedAt", o.received_at AS "receivedAt"
  FROM orders o
  JOIN points p ON p.id = o.point_id
  JOIN departments d ON d.id = o.department_id
  JOIN users cu ON cu.id = o.created_by
  LEFT JOIN users vu ON vu.id = o.validated_by
  LEFT JOIN users au ON au.id = o.accepted_by
  LEFT JOIN users su ON su.id = o.shipped_by
  LEFT JOIN users ru ON ru.id = o.received_by`;

/** Périmètre de visibilité : chaque rôle ne voit que ce qui le concerne. */
function orderScope(u: SessionUser, params: unknown[]): string {
  switch (u.role) {
    case "ADMIN":
      return "TRUE";
    case "KITCHEN":
      // un membre d'un département de la cuisine ne voit que les commandes qui ont une ligne pour lui
      if (u.departmentId != null) {
        params.push(u.departmentId);
        return `o.status IN ('VALIDEE','ACCEPTEE','EN_LIVRAISON','RECUE') AND EXISTS (SELECT 1 FROM order_items ki JOIN articles ka ON ka.id = ki.article_id WHERE ki.order_id = o.id AND ka.kitchen_department_id = $${params.length})`;
      }
      return "o.status IN ('VALIDEE','ACCEPTEE','EN_LIVRAISON','RECUE')";
    case "MANAGER":
      params.push(u.pointId);
      return `o.point_id = $${params.length}`;
    default:
      params.push(u.departmentId);
      return `o.department_id = $${params.length}`;
  }
}

async function fetchOrders(where: string, params: unknown[], tail = "", db: Pick<Tx, "q"> = { q }): Promise<Row[]> {
  const orders = await db.q<Row>(`${ORDER_SELECT} WHERE ${where} ${tail}`, params);
  if (!orders.length) return orders;
  const items = await db.q<Row>(
    `SELECT i.id, i.order_id AS "orderId", i.article_id AS "articleId", a.name, a.icon, a.unit, a.category,
            i.size, i.qty_requested AS "qtyRequested", i.qty_validated AS "qtyValidated", i.qty_received AS "qtyReceived",
            a.kitchen_department_id AS "kitchenDepartmentId", kd.name AS "kitchenDepartmentName", kd.icon AS "kitchenDepartmentIcon"
     FROM order_items i JOIN articles a ON a.id = i.article_id LEFT JOIN departments kd ON kd.id = a.kitchen_department_id
     WHERE i.order_id = ANY($1::int[]) ORDER BY a.category, a.name, i.size`,
    [orders.map((o) => o.id)],
  );
  const by = new Map<number, Row[]>();
  for (const it of items) (by.get(it.orderId) ?? by.set(it.orderId, []).get(it.orderId)!).push(it);
  for (const o of orders) o.items = by.get(o.id) ?? [];
  return orders;
}

/** Verrouille la commande et vérifie que l'utilisateur a le droit d'agir dessus. */
async function lockOrder(t: Tx, u: SessionUser, id: number, expected: string): Promise<Row> {
  const o = await t.q1<Row>(`SELECT id, code, status, point_id, department_id FROM orders WHERE id = $1 FOR UPDATE`, [id]);
  if (!o) throw fail("Commande introuvable.", "NOT_FOUND");
  if (u.role === "MANAGER" && o.point_id !== u.pointId) throw fail("Accès refusé.", "FORBIDDEN");
  if (o.status !== expected) throw fail("Cette commande a déjà été traitée par quelqu'un d'autre. Actualisez la page.", "CONFLICT");
  return o;
}

const one = async (t: Tx, id: number) => (await fetchOrders("o.id = $1", [id], "", t))[0];

// ───────────────────────── utilisateurs ─────────────────────────
const USER_LIST_SELECT = USER_SELECT.replace(
  `(u.face_descriptor IS NOT NULL) AS "hasFace"`,
  `(u.face_descriptor IS NOT NULL) AS "hasFace", u.active, u.manager_id AS "managerId", u.last_login_at AS "lastLoginAt",
         u.phone, to_char(u.order_deadline, 'HH24:MI') AS "orderDeadline",
         (SELECT string_agg(r.kind || ':' || r.status, ',' ORDER BY r.id) FROM order_reminders r
           WHERE r.user_id = u.id AND r.kind <> 'TEST' AND r.day = (now() AT TIME ZONE '${TZ.replace(/[^A-Za-z0-9_/+-]/g, "")}')::date) AS "remindersToday"`,
);

function eventVisible(ev: LiveEvent, u: SessionUser): boolean {
  if (u.role === "ADMIN") return true;
  // réclamations : une affaire entre l'auteur et la direction
  if (ev.action.startsWith("COMPLAINT")) return ev.targetUserId === u.id;
  // configuration : globale (catalogue, sans point) pour tous ; propre à un restaurant pour ce restaurant seulement
  if (ev.action === "CATALOG") return ev.pointId == null || (u.role !== "KITCHEN" && ev.pointId === u.pointId);
  if (ev.action === "STOCK") return u.role === "KITCHEN";
  if (ev.action === "DELETED") {
    if (u.role === "KITCHEN") return ev.kitchen === true; // seulement si la cuisine voyait déjà cette commande
    if (u.role === "MANAGER") return ev.pointId === u.pointId;
    return ev.departmentId === u.departmentId;
  }
  if (u.role === "KITCHEN") return ev.orderId != null && !["EN_ATTENTE", "REFUSEE"].includes(ev.orderStatus ?? "");
  if (u.role === "MANAGER") return ev.pointId === u.pointId;
  return ev.orderId != null && ev.departmentId === u.departmentId;
}

/** Qui peut gérer le Face ID de qui : soi-même ; l'admin pour tous ; le manager pour les employés de son point. */
async function faceTarget(u: SessionUser, userId: number): Promise<Row> {
  const t = await q1<Row>(`SELECT id, full_name, role, point_id, (face_descriptor IS NOT NULL) AS had_face FROM users WHERE id = $1`, [userId]);
  if (!t) throw fail("Utilisateur introuvable.", "NOT_FOUND");
  if (t.id === u.id || u.role === "ADMIN") return t;
  if (u.role === "MANAGER" && t.role === "EMPLOYEE" && t.point_id === u.pointId) return t;
  throw fail("Accès refusé.", "FORBIDDEN");
}

// ───────────────────────── stock de la Cuisine Centrale ─────────────────────────
const STOCK_SELECT = `
  SELECT s.id, s.name, s.unit, s.quantity,
         coalesce((SELECT json_agg(json_build_object('articleId', a.id, 'articleName', a.name, 'icon', a.icon, 'unit', a.unit, 'perUnit', l.per_unit) ORDER BY a.name)
                   FROM stock_item_articles l JOIN articles a ON a.id = l.article_id WHERE l.stock_item_id = s.id), '[]') AS links, s.min_qty AS "minQty",
         s.avg_cost AS "avgCost", s.last_price AS "lastPrice", round(greatest(s.quantity, 0) * s.avg_cost, 3) AS value,
         (s.active AND s.quantity <= s.min_qty) AS low, s.active
  FROM stock_items s`;
const RECIPE_SELECT = `
  SELECT r.id, r.ratio, i.id AS "inputItemId", i.name AS "inputName", i.unit AS "inputUnit", i.quantity AS "inputQty", i.avg_cost AS "inputCost",
         o.id AS "outputItemId", o.name AS "outputName", o.unit AS "outputUnit"
  FROM recipes r JOIN stock_items i ON i.id = r.input_item_id JOIN stock_items o ON o.id = r.output_item_id`;

function cleanNum(v: unknown, max: number, label: string, allowZero = false): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > max || (!allowZero && v === 0)) throw fail(`${label} invalide.`);
  return Math.round(v * 1000) / 1000;
}
function oneDate(v: unknown): string {
  const d = cleanDates([v])?.[0];
  if (!d) throw fail("Date invalide.");
  return d;
}

/**
 * Entrée (+) ou sortie (−) de stock, dans la transaction en cours. La ligne de stock est verrouillée ;
 * une entrée avec un coût met à jour le coût moyen pondéré. Renvoie le solde après mouvement.
 */
async function moveStock(t: Tx, m: { itemId: number; qty: number; kind: string; date?: string; unitCost?: number | null; invoiceId?: number; orderId?: number; note?: string | null; actorId: number; allowNegative?: boolean }) {
  const it = await t.q1<Row>(`SELECT id, name, unit, quantity, avg_cost FROM stock_items WHERE id = $1 FOR UPDATE`, [m.itemId]);
  if (!it) throw fail("Article de stock introuvable.", "NOT_FOUND");
  const after = Math.round((it.quantity + m.qty) * 1000) / 1000;
  if (after < 0 && !m.allowNegative) throw fail(`Stock insuffisant pour « ${it.name} » : ${fmtQty(it.quantity)} ${it.unit} disponible.`, "CONFLICT");
  let avg = it.avg_cost;
  if (m.qty > 0 && m.unitCost != null) {
    const base = Math.max(it.quantity, 0);
    avg = Math.round(((base * it.avg_cost + m.qty * m.unitCost) / (base + m.qty)) * 1000) / 1000;
  }
  await t.q(`UPDATE stock_items SET quantity = $2, avg_cost = $3 WHERE id = $1`, [it.id, after, avg]);
  await t.q(
    `INSERT INTO stock_movements (stock_item_id, kind, qty, balance_after, unit_cost, move_date, invoice_id, order_id, note, actor_id)
     VALUES ($1,$2,$3,$4,$5, coalesce($6::date, (now() AT TIME ZONE $11)::date), $7,$8,$9,$10)`,
    [it.id, m.kind, m.qty, after, m.unitCost ?? (m.qty < 0 ? it.avg_cost : null), m.date ?? null, m.invoiceId ?? null, m.orderId ?? null, m.note ?? null, m.actorId, TZ],
  );
  return { ...it, after };
}

async function invoiceRows(where: string, params: unknown[], tail = "", db: Pick<Tx, "q"> = { q }) {
  const inv = await db.q<Row>(
    `SELECT v.id, v.number, v.supplier, to_char(v.invoice_date, 'YYYY-MM-DD') AS date, v.note, v.total, u.full_name AS "createdByName"
     FROM invoices v LEFT JOIN users u ON u.id = v.created_by WHERE ${where} ${tail}`,
    params,
  );
  if (!inv.length) return inv;
  const lines = await db.q<Row>(
    `SELECT l.id, l.invoice_id AS "invoiceId", l.stock_item_id AS "stockItemId", s.name, s.unit, l.qty, l.unit_price AS "unitPrice"
     FROM invoice_lines l JOIN stock_items s ON s.id = l.stock_item_id WHERE l.invoice_id = ANY($1::int[]) ORDER BY l.id`,
    [inv.map((v) => v.id)],
  );
  for (const v of inv) v.lines = lines.filter((l) => l.invoiceId === v.id);
  return inv;
}

// ───────────────────────── réclamations ─────────────────────────
const COMPLAINT_CATEGORIES = ["LIVRAISON", "QUALITE", "QUANTITE", "MATERIEL", "EQUIPE", "AUTRE"];
const COMPLAINT_SELECT = `
  SELECT c.id, c.code, c.status, c.category, c.priority, c.subject, c.message, c.response,
         c.author_id AS "authorId", a.full_name AS "authorName", a.role AS "authorRole",
         p.name AS "pointName", d.name AS "departmentName", d.icon AS "departmentIcon",
         c.order_id AS "orderId", o.code AS "orderCode",
         r.full_name AS "answeredByName", c.answered_at AS "answeredAt", c.created_at AS "createdAt",
         (c.status <> 'EN_ATTENTE' AND c.seen_at IS NULL) AS "unseen"
  FROM complaints c
  JOIN users a ON a.id = c.author_id
  LEFT JOIN points p ON p.id = c.point_id
  LEFT JOIN departments d ON d.id = c.department_id
  LEFT JOIN orders o ON o.id = c.order_id
  LEFT JOIN users r ON r.id = c.answered_by`;
const complaint = async (t: Pick<Tx, "q1">, id: number) => (await t.q1<Row>(`${COMPLAINT_SELECT} WHERE c.id = $1`, [id]))!;

const DEPT_SELECT = `
  SELECT d.id, d.point_id AS "pointId", p.name AS "pointName", d.name, d.icon, d.active
  FROM departments d JOIN points p ON p.id = d.point_id`;
const POINT_SELECT = `
  SELECT id, name, kind, address, to_char(order_deadline, 'HH24:MI') AS "orderDeadline", active FROM points`;
const ARTICLE_SELECT = `
  SELECT a.id, a.kind, a.category, a.name, a.unit, a.sizes, a.icon, a.active, a.kitchen_department_id AS "kitchenDepartmentId",
         coalesce((SELECT array_agg(da.department_id) FROM department_articles da WHERE da.article_id = a.id), '{}') AS "departmentIds"
  FROM articles a`;

// ───────────────────────── resolvers ─────────────────────────
export const resolvers = {
  DateTime: new GraphQLScalarType({
    name: "DateTime",
    serialize: (v) => (v instanceof Date ? v.toISOString() : String(v)),
  }),

  Order: {
    events: (o: Row, _: unknown, ctx: Ctx) =>
      batched<Row[]>(ctx, "order.events", o.id, async (ids) => {
        const rows = await q<Row>(`${EVENT_SELECT} WHERE e.order_id = ANY($1::int[]) ORDER BY e.id`, [ids]);
        const by = new Map<number, Row[]>();
        for (const r of rows) (by.get(r.orderId) ?? by.set(r.orderId, []).get(r.orderId)!).push(r);
        return by;
      }, []),
  },

  Point: {
    departments: (p: Row, _: unknown, ctx: Ctx) =>
      batched<Row[]>(ctx, "point.departments", p.id, async (ids) => {
        const rows = await q<Row>(`${DEPT_SELECT} WHERE d.point_id = ANY($1::int[]) ORDER BY d.name`, [ids]);
        const by = new Map<number, Row[]>();
        for (const r of rows) (by.get(r.pointId) ?? by.set(r.pointId, []).get(r.pointId)!).push(r);
        return by;
      }, []),
  },

  Query: {
    me: (_: unknown, __: unknown, ctx: Ctx) => ctx.user,

    points: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx);
      if (u.role === "ADMIN") return q(`${POINT_SELECT} ORDER BY kind DESC, name`);
      // la cuisine voit les points de vente, et son propre point (pour ses départements)
      if (u.role === "KITCHEN") return q(`${POINT_SELECT} WHERE (kind = 'VENTE' OR id = $1) AND active ORDER BY kind DESC, name`, [u.pointId]);
      return q(`${POINT_SELECT} WHERE id = $1`, [u.pointId]);
    },

    users: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      const order = `ORDER BY u.active DESC, CASE u.role WHEN 'ADMIN' THEN 0 WHEN 'MANAGER' THEN 1 WHEN 'KITCHEN' THEN 2 ELSE 3 END, u.full_name`;
      if (u.role === "ADMIN") return q(`${USER_LIST_SELECT} ${order}`);
      return q(`${USER_LIST_SELECT} WHERE u.point_id = $1 AND u.role IN ('EMPLOYEE','MANAGER') ${order}`, [u.pointId]);
    },

    articles: async (_: unknown, __: unknown, ctx: Ctx) => {
      need(ctx, "ADMIN", "MANAGER", "KITCHEN"); // la cuisine lit le catalogue pour relier ses articles de stock
      return q(`${ARTICLE_SELECT} ORDER BY a.kind DESC, a.category, a.name`);
    },

    catalog: async (_: unknown, a: { kind: string; departmentId?: number }, ctx: Ctx) => {
      const u = need(ctx, "EMPLOYEE", "MANAGER");
      const deptId = u.role === "EMPLOYEE" ? u.departmentId : a.departmentId;
      if (!deptId) return [];
      if (u.role === "MANAGER") {
        const ok = await q1(`SELECT 1 FROM departments WHERE id = $1 AND point_id = $2`, [deptId, u.pointId]);
        if (!ok) throw fail("Accès refusé.", "FORBIDDEN");
      }
      return q(
        `SELECT a.id, a.kind, a.category, a.name, a.unit, a.sizes, a.icon, da.max_qty AS "maxQty",
                (SELECT round(avg(i.qty_requested), 1) FROM order_items i JOIN orders o ON o.id = i.order_id
                  WHERE o.department_id = da.department_id AND i.article_id = a.id
                    AND o.status <> 'REFUSEE' AND o.created_at > now() - interval '30 days') AS "usualQty"
         FROM department_articles da JOIN articles a ON a.id = da.article_id
         WHERE da.department_id = $1 AND a.kind = $2 AND a.active
         ORDER BY da.id`, // ordre du bon de commande papier
        [deptId, a.kind],
      );
    },

    orders: async (_: unknown, a: { filter?: Row }, ctx: Ctx) => {
      const u = need(ctx);
      const f = a.filter ?? {};
      const params: unknown[] = [];
      const where = [orderScope(u, params)];
      const add = (sql: string, v: unknown) => {
        params.push(v);
        where.push(sql.replaceAll("?", `$${params.length}`));
      };
      if (f.statuses?.length) add("o.status = ANY(?::text[])", f.statuses);
      if (f.pointId) add("o.point_id = ?", f.pointId);
      if (f.departmentId) add("o.department_id = ?", f.departmentId);
      if (f.kitchenDepartmentId) add("EXISTS (SELECT 1 FROM order_items fi JOIN articles fa ON fa.id = fi.article_id WHERE fi.order_id = o.id AND fa.kitchen_department_id = ?)", f.kitchenDepartmentId);
      if (f.kind) add("o.kind = ?", f.kind);
      if (f.days) add("o.created_at > now() - make_interval(days => ?)", Math.min(Math.max(f.days, 1), 365));
      if (f.today) add("(o.created_at AT TIME ZONE ?)::date = (now() AT TIME ZONE ?)::date", TZ);
      if (f.receivedToday) add("(o.received_at AT TIME ZONE ?)::date = (now() AT TIME ZONE ?)::date", TZ);
      const fd = cleanDates(f.dates), rd = cleanDates(f.receivedDates);
      if (fd) { params.push(TZ, fd); where.push(`(o.created_at AT TIME ZONE $${params.length - 1})::date = ANY($${params.length}::date[])`); }
      if (rd) { params.push(TZ, rd); where.push(`(o.received_at AT TIME ZONE $${params.length - 1})::date = ANY($${params.length}::date[])`); }
      if (f.late) where.push("o.is_late");
      if (f.withGaps) where.push("EXISTS (SELECT 1 FROM order_items g WHERE g.order_id = o.id AND g.qty_received IS DISTINCT FROM g.qty_validated AND o.status = 'RECUE')");
      if (f.olderThanMinutes) add("o.created_at < now() - make_interval(mins => ?)", Math.min(Math.max(f.olderThanMinutes, 1), 100000));
      if (f.search?.trim()) {
        params.push(`%${f.search.replace(/[\u0000-\u001F]/g, "").trim().slice(0, 60).replace(/[%_\\]/g, "\\$&")}%`);
        const n = `$${params.length}`;
        where.push(`(o.code ILIKE ${n} OR d.name ILIKE ${n} OR cu.full_name ILIKE ${n}
          OR EXISTS (SELECT 1 FROM order_items i JOIN articles a ON a.id = i.article_id WHERE i.order_id = o.id AND a.name ILIKE ${n}))`);
      }
      const limit = Math.min(Math.max(f.limit ?? 150, 1), 300);
      return fetchOrders(where.join(" AND "), params, `ORDER BY o.created_at DESC LIMIT ${limit}`);
    },

    order: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      const u = need(ctx);
      const params: unknown[] = [];
      const scope = orderScope(u, params);
      params.push(a.id);
      return (await fetchOrders(`${scope} AND o.id = $${params.length}`, params))[0] ?? null;
    },

    orderCounts: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx);
      const params: unknown[] = [];
      const scope = orderScope(u, params);
      return q(
        `SELECT o.status, count(*)::int AS count FROM orders o
         WHERE ${scope} AND o.status NOT IN ('RECUE','REFUSEE') GROUP BY o.status`,
        params,
      );
    },

    todayStatus: async (_: unknown, a: { dates?: string[] }, ctx: Ctx) => {
      const u = need(ctx);
      if (u.role === "KITCHEN") return [];
      const dates = cleanDates(a.dates);
      const params: unknown[] = [TZ, dates];
      let scope = "";
      if (u.role === "MANAGER") {
        params.push(u.pointId);
        scope = "AND p.id = $3";
      } else if (u.role === "EMPLOYEE") {
        params.push(u.departmentId);
        scope = "AND d.id = $3";
      }
      // Seules les commandes de PRODUITS comptent pour la commande quotidienne.
      const rows = await q<Row>(
        `SELECT d.id AS "departmentId", d.name AS "departmentName", d.icon, p.id AS "pointId", p.name AS "pointName",
                to_char(p.order_deadline, 'HH24:MI') AS deadline,
                t.n AS "ordersCount", t.days AS "daysOrdered", t.last AS "lastOrderAt",
                round(extract(epoch FROM ((now() AT TIME ZONE $1)::date + p.order_deadline) - (now() AT TIME ZONE $1)) / 60)::int AS "minutesLeft"
         FROM departments d
         JOIN points p ON p.id = d.point_id
         CROSS JOIN LATERAL (
           SELECT count(*)::int AS n, count(DISTINCT (o.created_at AT TIME ZONE $1)::date)::int AS days, max(o.created_at) AS last FROM orders o
           WHERE o.department_id = d.id AND o.kind = 'PRODUIT' AND o.status <> 'REFUSEE'
             AND (o.created_at AT TIME ZONE $1)::date = ANY(coalesce($2::date[], ARRAY[(now() AT TIME ZONE $1)::date]))
         ) t
         WHERE d.active AND p.active AND p.kind = 'VENTE' ${scope}
         ORDER BY p.name, d.name`,
        params,
      );
      const daysTotal = dates?.length ?? 1;
      return rows.map((r) => ({
        ...r,
        daysTotal,
        // bilan de journées choisies : pas d'alerte, seulement « fait » ou « incomplet »
        state: dates ? (r.daysOrdered >= daysTotal ? "DONE" : "PENDING") : r.ordersCount > 0 ? "DONE" : r.minutesLeft < 0 ? "LATE" : r.minutesLeft <= 30 ? "SOON" : "PENDING",
      }));
    },

    dashboard: async (_: unknown, a: { dates?: string[] }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      const pid = u.role === "MANAGER" ? u.pointId : null;
      const dates = cleanDates(a.dates);
      const P = [pid, TZ, dates]; // $3 = dates choisies, ou NULL pour « aujourd'hui »
      const today = `(now() AT TIME ZONE $2)::date`;
      /** vrai si l'horodatage tombe un des jours demandés (aujourd'hui par défaut) */
      const on = (col: string) => `(${col} AT TIME ZONE $2)::date = ANY(coalesce($3::date[], ARRAY[${today}]))`;
      /** fenêtre des analyses : les jours demandés, sinon les 30 derniers jours */
      const win = (col: string) => `(($3::date[] IS NULL AND ${col} > now() - interval '30 days') OR ($3::date[] IS NOT NULL AND ${on(col)}))`;
      /** état en cours : toutes les commandes, ou seulement celles des jours demandés */
      const cur = `($3::date[] IS NULL OR ${on("o.created_at")})`;
      const S = `($1::int IS NULL OR o.point_id = $1)`;
      const [kpis, disc, stageTimes, byPoint, perDay, topArticles] = await Promise.all([
        q1(
          `SELECT count(*) FILTER (WHERE ${on("o.created_at")})::int AS "ordersToday",
                  count(*) FILTER (WHERE o.status = 'EN_ATTENTE' AND ${cur})::int AS "pendingValidation",
                  count(*) FILTER (WHERE o.status = 'VALIDEE' AND ${cur})::int AS "toAccept",
                  count(*) FILTER (WHERE o.status = 'ACCEPTEE' AND ${cur})::int AS "inPreparation",
                  count(*) FILTER (WHERE o.status = 'EN_LIVRAISON' AND ${cur})::int AS "inDelivery",
                  count(*) FILTER (WHERE o.status = 'RECUE' AND ${on("o.received_at")})::int AS "receivedToday",
                  count(*) FILTER (WHERE o.is_late AND ${on("o.created_at")})::int AS "lateToday"
           FROM orders o WHERE ${S}`,
          P,
        ),
        q1<Row>(
          `SELECT count(*)::int AS n FROM order_items i JOIN orders o ON o.id = i.order_id
           WHERE ${S} AND o.status = 'RECUE' AND ${win("o.received_at")} AND i.qty_received IS DISTINCT FROM i.qty_validated`,
          P,
        ),
        q1(
          `SELECT avg(extract(epoch FROM o.validated_at - o.created_at) / 60)::float AS validation,
                  avg(extract(epoch FROM o.accepted_at - o.validated_at) / 60)::float AS acceptance,
                  avg(extract(epoch FROM o.shipped_at - o.accepted_at) / 60)::float AS preparation,
                  avg(extract(epoch FROM o.received_at - o.shipped_at) / 60)::float AS delivery,
                  avg(extract(epoch FROM o.received_at - o.created_at) / 60)::float AS total
           FROM orders o WHERE ${S} AND ${win("o.created_at")}`,
          P,
        ),
        q(
          `SELECT p.id AS "pointId", p.name AS "pointName",
                  count(o.id) FILTER (WHERE ${on("o.created_at")})::int AS "ordersToday",
                  count(o.id) FILTER (WHERE o.status = 'EN_ATTENTE' AND ${cur})::int AS "enAttente",
                  count(o.id) FILTER (WHERE o.status = 'VALIDEE' AND ${cur})::int AS validee,
                  count(o.id) FILTER (WHERE o.status = 'ACCEPTEE' AND ${cur})::int AS acceptee,
                  count(o.id) FILTER (WHERE o.status = 'EN_LIVRAISON' AND ${cur})::int AS "enLivraison",
                  count(o.id) FILTER (WHERE o.status = 'RECUE' AND ${on("o.received_at")})::int AS "recueToday"
           FROM points p LEFT JOIN orders o ON o.point_id = p.id
           WHERE p.kind = 'VENTE' AND p.active AND ($1::int IS NULL OR p.id = $1)
           GROUP BY p.id ORDER BY p.name`,
          P,
        ),
        // courbe : 14 jours se terminant au dernier jour demandé, ou toute la période si elle est plus longue (92 j max)
        q(
          `WITH b AS (
             SELECT coalesce((SELECT max(x) FROM unnest($3::date[]) x), ${today}) AS hi,
                    coalesce((SELECT min(x) FROM unnest($3::date[]) x), ${today}) AS lo
           )
           SELECT to_char(g.day, 'YYYY-MM-DD') AS day, count(o.id)::int AS count,
                  count(o.id) FILTER (WHERE o.is_late)::int AS late
           FROM b, generate_series(greatest(least(b.lo, b.hi - 13), b.hi - 91), b.hi, interval '1 day') AS g(day)
           LEFT JOIN orders o ON (o.created_at AT TIME ZONE $2)::date = g.day::date
                             AND o.status <> 'REFUSEE' AND ($1::int IS NULL OR o.point_id = $1)
           GROUP BY g.day ORDER BY g.day`,
          P,
        ),
        q(
          `SELECT a.name, a.icon, a.unit, count(*)::int AS lines, sum(coalesce(i.qty_validated, i.qty_requested)) AS qty
           FROM order_items i JOIN orders o ON o.id = i.order_id JOIN articles a ON a.id = i.article_id
           WHERE ${S} AND o.status <> 'REFUSEE' AND ${win("o.created_at")}
           GROUP BY a.id ORDER BY lines DESC, a.name LIMIT 7`,
          P,
        ),
      ]);
      return { kpis: { ...kpis, discrepancies30d: disc?.n ?? 0 }, stageTimes, byPoint, perDay, topArticles };
    },

    production: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      // un membre d'un département de la cuisine ne voit que ce que son département prépare
      const mine = u.role === "KITCHEN" ? u.departmentId : null;
      const rows = await q<Row>(
        `SELECT a.id, a.kind, a.category, a.name, a.icon, a.unit, i.size, p.name AS "pointName",
                a.kitchen_department_id AS "kitchenDepartmentId", kd.name AS "kitchenDepartmentName", kd.icon AS "kitchenDepartmentIcon",
                sum(coalesce(i.qty_validated, i.qty_requested)) AS qty, count(DISTINCT o.id)::int AS orders
         FROM order_items i
         JOIN orders o ON o.id = i.order_id
         JOIN articles a ON a.id = i.article_id
         JOIN points p ON p.id = o.point_id
         LEFT JOIN departments kd ON kd.id = a.kitchen_department_id
         WHERE o.status IN ('VALIDEE','ACCEPTEE') AND coalesce(i.qty_validated, i.qty_requested) > 0
           AND ($1::int IS NULL OR a.kitchen_department_id = $1)
         GROUP BY a.id, i.size, p.name, kd.name, kd.icon
         ORDER BY kd.name NULLS LAST, a.kind, a.category, a.name, i.size, p.name`,
        [mine],
      );
      const lines = new Map<string, Row>();
      for (const r of rows) {
        const key = `${r.id}:${r.size ?? ""}`;
        const l =
          lines.get(key) ??
          lines
            .set(key, { key, kind: r.kind, category: r.category, name: r.name, icon: r.icon, unit: r.unit, size: r.size, total: 0, orders: 0, byPoint: [], kitchenDepartmentId: r.kitchenDepartmentId, kitchenDepartmentName: r.kitchenDepartmentName, kitchenDepartmentIcon: r.kitchenDepartmentIcon })
            .get(key)!;
        l.total = Math.round((l.total + r.qty) * 100) / 100;
        l.orders += r.orders;
        l.byPoint.push({ pointName: r.pointName, qty: r.qty });
      }
      return [...lines.values()];
    },

    // Conseiller : constats calculés par des règles simples sur les données (aucune « boîte noire »).
    insights: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      const pid = u.role === "MANAGER" ? u.pointId : null;
      const S = `($1::int IS NULL OR o.point_id = $1)`;
      const short = (n: string) => n.replace("Red Castle ", "");
      const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
      const mins = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")}`);
      const [waitV, waitK, longDel, lateDept, skipDept, gapArt, cutArt, stage, onTime, forecast] = await Promise.all([
        q1<Row>(`SELECT count(*)::int AS n, coalesce(max(extract(epoch FROM now() - o.created_at) / 60), 0)::float AS m FROM orders o WHERE ${S} AND o.status = 'EN_ATTENTE' AND o.created_at < now() - interval '30 minutes'`, [pid]),
        q1<Row>(`SELECT count(*)::int AS n, coalesce(max(extract(epoch FROM now() - o.validated_at) / 60), 0)::float AS m FROM orders o WHERE ${S} AND o.status = 'VALIDEE' AND o.validated_at < now() - interval '30 minutes'`, [pid]),
        q1<Row>(`SELECT count(*)::int AS n, coalesce(max(extract(epoch FROM now() - o.shipped_at) / 60), 0)::float AS m FROM orders o WHERE ${S} AND o.status = 'EN_LIVRAISON' AND o.shipped_at < now() - interval '2 hours'`, [pid]),
        q1<Row>(
          `SELECT d.id, d.name, p.name AS point, count(*)::int AS n FROM orders o JOIN departments d ON d.id = o.department_id JOIN points p ON p.id = o.point_id
           WHERE ${S} AND o.is_late AND o.created_at > now() - interval '14 days' GROUP BY d.id, p.name ORDER BY n DESC, d.id LIMIT 1`, [pid]),
        q1<Row>(
          `SELECT d.id, d.name, p.name AS point, (7 - count(DISTINCT (o.created_at AT TIME ZONE $2)::date))::int AS missed
           FROM departments d JOIN points p ON p.id = d.point_id
           LEFT JOIN orders o ON o.department_id = d.id AND o.kind = 'PRODUIT' AND o.status <> 'REFUSEE'
                AND (o.created_at AT TIME ZONE $2)::date BETWEEN (now() AT TIME ZONE $2)::date - 7 AND (now() AT TIME ZONE $2)::date - 1
           WHERE d.active AND p.active AND p.kind = 'VENTE' AND ($1::int IS NULL OR p.id = $1)
           GROUP BY d.id, p.name ORDER BY missed DESC, d.id LIMIT 1`, [pid, TZ]),
        q1<Row>(
          `SELECT a.name, count(*)::int AS n FROM order_items i JOIN orders o ON o.id = i.order_id JOIN articles a ON a.id = i.article_id
           WHERE ${S} AND o.status = 'RECUE' AND o.received_at > now() - interval '30 days' AND i.qty_received IS DISTINCT FROM i.qty_validated
           GROUP BY a.id ORDER BY n DESC, a.id LIMIT 1`, [pid]),
        q1<Row>(
          `SELECT a.name, count(*)::int AS n, round(avg(i.qty_requested - i.qty_validated), 1) AS avg_cut FROM order_items i JOIN orders o ON o.id = i.order_id JOIN articles a ON a.id = i.article_id
           WHERE ${S} AND i.qty_validated < i.qty_requested AND o.created_at > now() - interval '30 days'
           GROUP BY a.id ORDER BY n DESC, a.id LIMIT 1`, [pid]),
        q1<Row>(
          `SELECT avg(extract(epoch FROM o.validated_at - o.created_at) / 60)::float AS validation,
                  avg(extract(epoch FROM o.accepted_at - o.validated_at) / 60)::float AS acceptance,
                  avg(extract(epoch FROM o.shipped_at - o.accepted_at) / 60)::float AS preparation,
                  avg(extract(epoch FROM o.received_at - o.shipped_at) / 60)::float AS delivery
           FROM orders o WHERE ${S} AND o.status = 'RECUE' AND o.created_at > now() - interval '30 days'`, [pid]),
        q1<Row>(
          `SELECT count(*)::int AS n, count(*) FILTER (WHERE NOT o.is_late)::int AS ok FROM orders o
           WHERE ${S} AND o.kind = 'PRODUIT' AND o.status <> 'REFUSEE' AND o.created_at > now() - interval '7 days'`, [pid]),
        q<Row>(
          `SELECT a.name, a.unit, round(sum(coalesce(i.qty_validated, i.qty_requested)) / 7.0, 1) AS per_day
           FROM order_items i JOIN orders o ON o.id = i.order_id JOIN articles a ON a.id = i.article_id
           WHERE ${S} AND o.kind = 'PRODUIT' AND o.status <> 'REFUSEE'
             AND (o.created_at AT TIME ZONE $2)::date BETWEEN (now() AT TIME ZONE $2)::date - 7 AND (now() AT TIME ZONE $2)::date - 1
           GROUP BY a.id ORDER BY per_day DESC, a.id LIMIT 5`, [pid, TZ]),
      ]);

      const out: Row[] = [];
      const push = (key: string, level: string, title: string, detail: string, filter?: Row) => out.push({ key, level, title, detail, filterJson: filter ? JSON.stringify(filter) : null });
      if (waitV?.n) push("waitV", waitV.m > 90 ? "critical" : "warning", `${plural(waitV.n, "commande attend", "commandes attendent")} le manager`, `Depuis plus de 30 min — la plus ancienne depuis ${mins(waitV.m)}. Tant qu'elles ne sont pas validées, la cuisine ne les voit pas.`, { statuses: ["EN_ATTENTE"], olderThanMinutes: 30 });
      if (waitK?.n) push("waitK", waitK.m > 90 ? "critical" : "warning", `${plural(waitK.n, "commande attend", "commandes attendent")} la Cuisine Centrale`, `Validée${waitK.n > 1 ? "s" : ""} mais pas encore acceptée${waitK.n > 1 ? "s" : ""} — jusqu'à ${mins(waitK.m)} d'attente.`, { statuses: ["VALIDEE"] });
      if (longDel?.n) push("longDel", "warning", `${plural(longDel.n, "livraison non réceptionnée", "livraisons non réceptionnées")}`, `Partie${longDel.n > 1 ? "s" : ""} depuis plus de 2 h (jusqu'à ${mins(longDel.m)}). Le manager a peut-être oublié de confirmer la réception.`, { statuses: ["EN_LIVRAISON"] });
      if (lateDept && lateDept.n >= 3) push("lateDept", "warning", `${lateDept.name} · ${short(lateDept.point)} commande souvent en retard`, `${lateDept.n} commandes passées après l'heure limite en 14 jours. Un rappel au responsable, ou une heure limite adaptée, peut suffire.`, { departmentId: lateDept.id, late: true, days: 14 });
      if (skipDept && skipDept.missed >= 2) push("skipDept", "info", `${skipDept.name} · ${short(skipDept.point)} ne commande pas tous les jours`, `${skipDept.missed} jours sans commande de produits sur les 7 derniers. Si c'est normal pour ce département, l'alerte quotidienne peut être ignorée pour lui.`, { departmentId: skipDept.id, days: 8 });
      if (gapArt && gapArt.n >= 2) push("gapArt", "warning", `« ${gapArt.name} » arrive souvent incomplet`, `${gapArt.n} écarts entre quantité validée et quantité reçue en 30 jours. À vérifier à la préparation ou au chargement.`, { withGaps: true, search: gapArt.name, days: 30 });
      if (cutArt && cutArt.n >= 3) push("cutArt", "info", `« ${cutArt.name} » est souvent revu à la baisse`, `Les managers ont réduit la quantité ${cutArt.n} fois en 30 jours (−${String(cutArt.avg_cut).replace(".", ",")} en moyenne). Les départements commandent probablement trop large.`, { search: cutArt.name, days: 30 });
      if (stage) {
        const names: Record<string, string> = { validation: "la validation par le manager", acceptance: "l'acceptation par la cuisine", preparation: "la préparation et l'expédition", delivery: "la livraison et la réception" };
        const top = Object.entries(names).map(([k, label]) => ({ label, v: stage[k] as number | null })).filter((x) => x.v != null).sort((a, b) => b.v! - a.v!)[0];
        if (top && top.v! >= 45) push("stage", "info", `L'étape la plus longue : ${top.label}`, `${mins(top.v!)} en moyenne sur 30 jours. C'est là qu'un gain de temps se verra le plus.`);
      }
      if (onTime && onTime.n >= 5) {
        const rate = Math.round((onTime.ok / onTime.n) * 100);
        push("onTime", rate >= 90 ? "good" : rate >= 75 ? "info" : "warning", `${rate} % des commandes passées dans les délais`, `Sur les 7 derniers jours : ${onTime.ok} sur ${onTime.n} avant l'heure limite.`, rate < 100 ? { late: true, days: 7 } : undefined);
      }
      if (forecast.length) push("forecast", "info", "À prévoir pour demain", `D'après la moyenne des 7 derniers jours : ${forecast.map((f) => `${f.name} ≈ ${String(f.per_day).replace(".", ",")} ${f.unit}`).join(" · ")}.`);
      if (!out.some((i) => i.level === "critical" || i.level === "warning")) push("calm", "good", "Rien de bloquant", "Aucune commande en attente anormale, aucune livraison oubliée.");
      const rank: Record<string, number> = { critical: 0, warning: 1, info: 2, good: 3 };
      return out.sort((a, b) => rank[a.level] - rank[b.level]);
    },

    stockItems: async (_: unknown, __: unknown, ctx: Ctx) => {
      need(ctx, "KITCHEN", "ADMIN");
      return q(`${STOCK_SELECT} ORDER BY s.active DESC, s.name`);
    },
    recipes: async (_: unknown, __: unknown, ctx: Ctx) => {
      need(ctx, "KITCHEN", "ADMIN");
      return q(`${RECIPE_SELECT} ORDER BY i.name, o.name`);
    },
    invoices: async (_: unknown, a: { from?: string; to?: string; limit?: number }, ctx: Ctx) => {
      need(ctx, "KITCHEN", "ADMIN");
      const from = a.from ? oneDate(a.from) : null, to = a.to ? oneDate(a.to) : null;
      const limit = Math.min(Math.max(a.limit ?? 100, 1), 300);
      return invoiceRows(`($1::date IS NULL OR v.invoice_date >= $1) AND ($2::date IS NULL OR v.invoice_date <= $2)`, [from, to], `ORDER BY v.invoice_date DESC, v.id DESC LIMIT ${limit}`);
    },
    stockMovements: async (_: unknown, a: { itemId?: number; limit?: number }, ctx: Ctx) => {
      need(ctx, "KITCHEN", "ADMIN");
      const limit = Math.min(Math.max(a.limit ?? 100, 1), 300);
      return q(
        `SELECT m.id, s.name, s.unit, m.kind, m.qty, m.balance_after AS "balanceAfter", m.unit_cost AS "unitCost",
                to_char(m.move_date, 'YYYY-MM-DD') AS date, m.note, u.full_name AS "actorName"
         FROM stock_movements m JOIN stock_items s ON s.id = m.stock_item_id LEFT JOIN users u ON u.id = m.actor_id
         WHERE ($1::int IS NULL OR m.stock_item_id = $1) ORDER BY m.id DESC LIMIT ${limit}`,
        [a.itemId ?? null],
      );
    },

    complaints: async (_: unknown, a: { limit?: number }, ctx: Ctx) => {
      const u = need(ctx);
      const limit = Math.min(Math.max(a.limit ?? 200, 1), 500);
      // à traiter d'abord (les urgentes en tête), puis les plus récentes
      return q(
        `${COMPLAINT_SELECT} WHERE ($1 OR c.author_id = $2)
         ORDER BY (c.status = 'EN_ATTENTE') DESC, (c.status = 'EN_ATTENTE' AND c.priority = 'URGENTE') DESC, c.id DESC LIMIT ${limit}`,
        [u.role === "ADMIN", u.id],
      );
    },

    complaintCounts: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx);
      const admin = u.role === "ADMIN";
      return q1(
        `SELECT count(*) FILTER (WHERE status = 'EN_ATTENTE' AND ($1 OR author_id = $2))::int AS pending,
                count(*) FILTER (WHERE status <> 'EN_ATTENTE' AND seen_at IS NULL AND author_id = $2)::int AS unseen
         FROM complaints`,
        [admin, u.id],
      );
    },

    whatsappStatus: async (_: unknown, __: unknown, ctx: Ctx) => {
      need(ctx, "ADMIN", "MANAGER");
      const s = await q1<Row>(`SELECT value, updated_at, (updated_at > now() - interval '2 minutes') AS online FROM app_state WHERE key = 'whatsapp'`);
      return { online: !!s?.online, session: s?.value?.session ?? null, checkedAt: s?.updated_at ?? null };
    },

    kitchenCategories: async (_: unknown, __: unknown, ctx: Ctx) => {
      need(ctx, "ADMIN");
      return q(
        `SELECT kind, category, count(*)::int AS articles, count(DISTINCT coalesce(kitchen_department_id, 0)) > 1 AS mixed,
                CASE WHEN count(DISTINCT coalesce(kitchen_department_id, 0)) = 1 THEN max(kitchen_department_id) END AS "kitchenDepartmentId"
         FROM articles WHERE active GROUP BY kind, category ORDER BY kind, category`,
      );
    },

    events: async (_: unknown, a: { limit?: number; pointId?: number; dates?: string[] }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      const limit = Math.min(Math.max(a.limit ?? 50, 1), 300);
      const pid = u.role === "MANAGER" ? u.pointId : (a.pointId ?? null);
      return q(
        `${EVENT_SELECT} WHERE ($1::int IS NULL OR e.point_id = $1)
           AND ($3::date[] IS NULL OR (e.created_at AT TIME ZONE $2)::date = ANY($3::date[]))
           AND ($4 OR e.action NOT LIKE 'COMPLAINT%')
         ORDER BY e.id DESC LIMIT ${limit}`,
        [pid, TZ, cleanDates(a.dates), u.role === "ADMIN"],
      );
    },
  },

  Mutation: {
    // ── réclamations : de n'importe quel profil vers la direction ──
    createComplaint: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "EMPLOYEE", "MANAGER", "KITCHEN");
      if (!COMPLAINT_CATEGORIES.includes(input.category)) throw fail("Catégorie de réclamation inconnue.");
      const priority = input.priority === "URGENTE" ? "URGENTE" : "NORMALE";
      const subject = cleanText(input.subject, 120, "L'objet")!;
      const message = cleanText(input.message, 1500, "Le détail de la réclamation")!;
      if (message.length < 10) throw fail("Décrivez le problème en quelques mots de plus (10 caractères au moins).");
      return tx(async (t) => {
        const recent = await t.q1<{ n: number }>(`SELECT count(*)::int AS n FROM complaints WHERE author_id = $1 AND created_at > now() - interval '1 hour'`, [u.id]);
        if (recent!.n >= 10) throw fail("Trop de réclamations envoyées en peu de temps. Réessayez plus tard.", "RATE_LIMITED");
        let orderId: number | null = null;
        if (input.orderId != null) {
          // seulement une commande que ce profil a le droit de voir
          const params: unknown[] = [];
          const scope = orderScope(u, params);
          params.push(input.orderId);
          const o = await t.q1<{ id: number }>(`SELECT o.id FROM orders o WHERE ${scope} AND o.id = $${params.length}`, params);
          if (!o) throw fail("Commande introuvable.");
          orderId = o.id;
        }
        const c = await t.q1<Row>(
          `INSERT INTO complaints (author_id, point_id, department_id, order_id, category, priority, subject, message)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, to_char(created_at AT TIME ZONE $9, 'YYMMDD') AS ymd`,
          [u.id, u.pointId, u.departmentId, orderId, input.category, priority, subject, message, TZ],
        );
        const code = `REC-${c!.ymd}-${String(c!.id).padStart(4, "0")}`;
        await t.q(`UPDATE complaints SET code = $2 WHERE id = $1`, [c!.id, code]);
        await logEvent(t, { pointId: u.pointId, departmentId: u.departmentId, targetUserId: u.id, actorId: u.id, action: "COMPLAINT", message: `Réclamation ${code}${priority === "URGENTE" ? " (urgente)" : ""} de ${u.fullName} — ${subject}` });
        return complaint(t, c!.id);
      });
    },

    answerComplaint: async (_: unknown, a: { id: number; accept: boolean; response?: string | null }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN");
      const response = cleanText(a.response, 800, "La réponse", !a.accept);
      return tx(async (t) => {
        const c = await t.q1<Row>(`SELECT id, code, status, author_id, point_id, department_id FROM complaints WHERE id = $1 FOR UPDATE`, [a.id]);
        if (!c) throw fail("Réclamation introuvable.", "NOT_FOUND");
        if (c.status !== "EN_ATTENTE") throw fail("Cette réclamation a déjà reçu une réponse.");
        await t.q(`UPDATE complaints SET status = $2, response = $3, answered_by = $4, answered_at = now(), seen_at = NULL WHERE id = $1`, [c.id, a.accept ? "ACCEPTEE" : "REFUSEE", response, u.id]);
        await logEvent(t, {
          pointId: c.point_id, departmentId: c.department_id, targetUserId: c.author_id, actorId: u.id,
          action: a.accept ? "COMPLAINT_ACCEPTED" : "COMPLAINT_REJECTED",
          message: `Réclamation ${c.code} ${a.accept ? "acceptée" : "refusée"} par la direction${response ? ` — ${response.length > 140 ? `${response.slice(0, 140)}…` : response}` : ""}`,
        });
        return complaint(t, c.id);
      });
    },

    cancelComplaint: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      const u = need(ctx, "EMPLOYEE", "MANAGER", "KITCHEN");
      return tx(async (t) => {
        const c = await t.q1<Row>(`SELECT id, code, status, point_id, department_id FROM complaints WHERE id = $1 AND author_id = $2 FOR UPDATE`, [a.id, u.id]);
        if (!c) throw fail("Réclamation introuvable.", "NOT_FOUND");
        if (c.status !== "EN_ATTENTE") throw fail("La direction a déjà répondu : cette réclamation ne peut plus être retirée.");
        await t.q(`DELETE FROM complaints WHERE id = $1`, [c.id]);
        await logEvent(t, { pointId: c.point_id, departmentId: c.department_id, targetUserId: u.id, actorId: u.id, action: "COMPLAINT_CANCELLED", message: `Réclamation ${c.code} retirée par ${u.fullName}` });
        return true;
      });
    },

    // essai WhatsApp : la ligne est déposée ici, le service de rappels l'envoie (lui seul parle à WhatsApp)
    testWhatsApp: async (_: unknown, a: { userId: number; voice?: boolean | null }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN");
      const target = await q1<Row>(`SELECT id, full_name, phone FROM users WHERE id = $1 AND active`, [a.userId]);
      if (!target) throw fail("Utilisateur introuvable.", "NOT_FOUND");
      if (!target.phone) throw fail("Enregistrez d'abord un numéro WhatsApp pour cette personne.");
      const recent = await q1<{ n: number }>(`SELECT count(*)::int AS n FROM order_reminders WHERE kind = 'TEST' AND created_at > now() - interval '10 minutes'`);
      if (recent!.n >= 10) throw fail("Trop d'essais en peu de temps. Réessayez dans quelques minutes.", "RATE_LIMITED");
      await tx(async (t) => {
        await t.q(`INSERT INTO order_reminders (user_id, day, kind, voice) VALUES ($1, (now() AT TIME ZONE $2)::date, 'TEST', $3)`, [target.id, TZ, !!a.voice]);
        await logEvent(t, { actorId: u.id, action: "TEAM", message: `Essai WhatsApp demandé pour ${target.full_name}` });
      });
      return true;
    },

    setCategoryKitchen: async (_: unknown, a: { kind: string; category: string; departmentId?: number | null }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN");
      const category = cleanText(a.category, 40, "La catégorie")!;
      return tx(async (t) => {
        let name = "aucun département";
        if (a.departmentId != null) {
          const d = await t.q1<Row>(`SELECT d.name FROM departments d JOIN points p ON p.id = d.point_id WHERE d.id = $1 AND p.kind = 'CENTRALE'`, [a.departmentId]);
          if (!d) throw fail("Choisissez un département de la Cuisine Centrale.");
          name = d.name;
        }
        const rows = await t.q(`UPDATE articles SET kitchen_department_id = $3 WHERE kind = $1 AND category = $2 RETURNING id`, [a.kind, category, a.departmentId ?? null]);
        if (rows.length) await logEvent(t, { actorId: u.id, action: "CATALOG", message: `Cuisine Centrale : catégorie « ${category} » confiée à ${name} (${rows.length} article${rows.length > 1 ? "s" : ""})` });
        return rows.length;
      });
    },

    seeComplaints: async (_: unknown, __: unknown, ctx: Ctx) => {
      const u = need(ctx);
      const rows = await q(`UPDATE complaints SET seen_at = now() WHERE author_id = $1 AND status <> 'EN_ATTENTE' AND seen_at IS NULL RETURNING id`, [u.id]);
      return rows.length;
    },

    // ── 1. l'employé (ou le manager) passe la commande ──
    createOrder: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "EMPLOYEE", "MANAGER");
      if (!["VETEMENT", "PRODUIT"].includes(input.kind)) throw fail("Type de commande invalide.");
      const note = cleanText(input.note, 500, "La note", false);
      const deptId = u.role === "EMPLOYEE" ? u.departmentId : input.departmentId;
      if (!deptId) throw fail("Choisissez un département.");

      // fusionne les doublons (même article + même taille)
      const merged = new Map<string, { articleId: number; size: string | null; qty: number }>();
      for (const it of input.items as Row[]) {
        const size = typeof it.size === "string" && it.size.trim() ? it.size.replace(/[\u0000-\u001F]/g, "").trim().slice(0, 12) : null;
        const key = `${it.articleId}:${size ?? ""}`;
        const prev = merged.get(key);
        merged.set(key, { articleId: it.articleId, size, qty: cleanQty((prev?.qty ?? 0) + it.qty) });
      }
      const items = [...merged.values()];
      if (!items.length) throw fail("La commande est vide.");
      if (items.length > 200) throw fail("Trop de lignes dans la commande.");

      return tx(async (t) => {
        const dept = await t.q1<Row>(
          `SELECT d.id, d.name, d.point_id, p.kind, ((now() AT TIME ZONE $2)::time > p.order_deadline) AS late
           FROM departments d JOIN points p ON p.id = d.point_id WHERE d.id = $1 AND d.active AND p.active AND p.kind = 'VENTE'`,
          [deptId, TZ],
        );
        if (!dept || dept.kind !== "VENTE") throw fail("Département introuvable.");
        if (u.role === "MANAGER" && dept.point_id !== u.pointId) throw fail("Accès refusé.", "FORBIDDEN");

        const allowed = await t.q<Row>(
          `SELECT a.id, a.name, a.sizes, da.max_qty FROM department_articles da JOIN articles a ON a.id = da.article_id
           WHERE da.department_id = $1 AND a.kind = $2 AND a.active AND a.id = ANY($3::int[])`,
          [deptId, input.kind, items.map((i) => i.articleId)],
        );
        const byId = new Map(allowed.map((a) => [a.id, a]));
        for (const it of items) {
          const a = byId.get(it.articleId);
          if (!a) throw fail("Un article n'est plus disponible pour ce département. Actualisez le catalogue.");
          if (a.sizes.length ? !it.size || !a.sizes.includes(it.size) : it.size) throw fail(`Taille invalide pour « ${a.name} ».`);
          if (a.max_qty != null && it.qty > a.max_qty) throw fail(`« ${a.name} » : maximum ${fmtQty(a.max_qty)} par commande.`);
        }

        // Un employé doit renseigner TOUTE la liste de produits de son département : une quantité, ou 0 explicitement.
        if (u.role === "EMPLOYEE" && input.kind === "PRODUIT") {
          const answered = new Set<number>([...items.map((i) => i.articleId), ...((input.declinedArticleIds as number[] | undefined) ?? [])]);
          const all = await t.q<Row>(
            `SELECT a.id, a.name FROM department_articles da JOIN articles a ON a.id = da.article_id
             WHERE da.department_id = $1 AND a.kind = 'PRODUIT' AND a.active ORDER BY da.id`,
            [deptId],
          );
          const missing = all.filter((a) => !answered.has(a.id));
          if (missing.length) throw fail(`Liste incomplète : ${missing.length} ligne${missing.length > 1 ? "s" : ""} à renseigner (par exemple « ${missing[0].name} »). Indiquez une quantité ou 0 pour chaque article.`, "INCOMPLETE");
        }

        const direct = u.role === "MANAGER"; // la commande d'un manager est validée d'office
        const isLate = input.kind === "PRODUIT" && dept.late;
        const o = await t.q1<Row>(
          `INSERT INTO orders (kind, point_id, department_id, created_by, note, is_late, status, validated_by, validated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $8::int IS NULL THEN NULL ELSE now() END)
           RETURNING id, to_char(created_at AT TIME ZONE $9, 'YYMMDD') AS ymd`,
          [input.kind, dept.point_id, deptId, u.id, note, isLate, direct ? "VALIDEE" : "EN_ATTENTE", direct ? u.id : null, TZ],
        );
        const code = `RC-${o!.ymd}-${String(o!.id).padStart(4, "0")}`;
        await t.q(`UPDATE orders SET code = $2 WHERE id = $1`, [o!.id, code]);
        for (const it of items) {
          await t.q(
            `INSERT INTO order_items (order_id, article_id, size, qty_requested, qty_validated) VALUES ($1,$2,$3,$4,$5)`,
            [o!.id, it.articleId, it.size, it.qty, direct ? it.qty : null],
          );
        }
        await logEvent(t, {
          orderId: o!.id,
          pointId: dept.point_id,
          actorId: u.id,
          action: "CREATED",
          message: `${dept.name} a passé la commande ${code} (${items.length} ligne${items.length > 1 ? "s" : ""})${isLate ? " — hors délai" : ""}${direct ? " — validée par le manager" : ""}`,
        });
        return one(t, o!.id);
      });
    },

    // ── 2. le manager ajuste les quantités et valide ──
    validateOrder: async (_: unknown, a: { id: number; items: { itemId: number; qty: number }[] }, ctx: Ctx) => {
      const u = need(ctx, "MANAGER", "ADMIN");
      return tx(async (t) => {
        const o = await lockOrder(t, u, a.id, "EN_ATTENTE");
        const rows = await t.q<Row>(
          `SELECT i.id, i.qty_requested, i.size, a.name FROM order_items i JOIN articles a ON a.id = i.article_id WHERE i.order_id = $1`,
          [o.id],
        );
        const wanted = new Map(a.items.map((i) => [i.itemId, i.qty]));
        const changes: string[] = [];
        let total = 0;
        for (const r of rows) {
          const qty = wanted.has(r.id) ? cleanQty(wanted.get(r.id)!, true) : r.qty_requested;
          await t.q(`UPDATE order_items SET qty_validated = $2 WHERE id = $1`, [r.id, qty]);
          if (qty !== r.qty_requested) changes.push(`${itemLabel(r)} ${fmtQty(r.qty_requested)} → ${fmtQty(qty)}`);
          total += qty;
        }
        if (total <= 0) throw fail("Toutes les quantités sont à zéro : refusez plutôt la commande.");
        await t.q(`UPDATE orders SET status = 'VALIDEE', validated_by = $2, validated_at = now(), updated_at = now() WHERE id = $1`, [o.id, u.id]);
        await logEvent(t, {
          orderId: o.id,
          pointId: o.point_id,
          actorId: u.id,
          action: "VALIDATED",
          message: `Commande ${o.code} validée et envoyée à la Cuisine Centrale${changes.length ? ` — ajustements : ${changes.join(" ; ")}` : ""}`,
        });
        return one(t, o.id);
      });
    },

    rejectOrder: async (_: unknown, a: { id: number; reason: string }, ctx: Ctx) => {
      const u = need(ctx, "MANAGER", "ADMIN");
      const reason = cleanText(a.reason, 300, "Le motif du refus")!;
      return tx(async (t) => {
        const o = await lockOrder(t, u, a.id, "EN_ATTENTE");
        await t.q(`UPDATE orders SET status = 'REFUSEE', reject_reason = $2, validated_by = $3, validated_at = now(), updated_at = now() WHERE id = $1`, [o.id, reason, u.id]);
        await logEvent(t, { orderId: o.id, pointId: o.point_id, actorId: u.id, action: "REJECTED", message: `Commande ${o.code} refusée — ${reason}` });
        return one(t, o.id);
      });
    },

    // ── 3. la Cuisine Centrale accepte ──
    acceptOrder: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      return tx(async (t) => {
        const o = await lockOrder(t, u, a.id, "VALIDEE");
        await t.q(`UPDATE orders SET status = 'ACCEPTEE', accepted_by = $2, accepted_at = now(), updated_at = now() WHERE id = $1`, [o.id, u.id]);
        await logEvent(t, { orderId: o.id, pointId: o.point_id, actorId: u.id, action: "ACCEPTED", message: `Commande ${o.code} acceptée par la Cuisine Centrale — en préparation` });
        return one(t, o.id);
      });
    },

    // ── 4. bon de livraison imprimé → en livraison ──
    shipOrder: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      return tx(async (t) => {
        const o = await lockOrder(t, u, a.id, "ACCEPTEE");
        await t.q(`UPDATE orders SET status = 'EN_LIVRAISON', shipped_by = $2, shipped_at = now(), updated_at = now() WHERE id = $1`, [o.id, u.id]);
        // Sortie de stock automatique pour les articles suivis. On n'empêche jamais une livraison réelle :
        // si le stock théorique passe sous zéro, il apparaît en rouge et un inventaire le corrige.
        const out = await t.q<Row>(
          `SELECT s.id, round(sum(coalesce(i.qty_validated, i.qty_requested) / l.per_unit), 3) AS qty
           FROM order_items i
           JOIN stock_item_articles l ON l.article_id = i.article_id
           JOIN stock_items s ON s.id = l.stock_item_id AND s.active
           WHERE i.order_id = $1 GROUP BY s.id ORDER BY s.id`,
          [o.id],
        );
        for (const r of out) if (r.qty > 0) await moveStock(t, { itemId: r.id, qty: -r.qty, kind: "LIVRAISON", orderId: o.id, note: `Commande ${o.code}`, actorId: u.id, allowNegative: true });
        await logEvent(t, { orderId: o.id, pointId: o.point_id, actorId: u.id, action: "SHIPPED", message: `Commande ${o.code} partie en livraison (bon de livraison édité)` });
        return one(t, o.id);
      });
    },

    // ── 5. le manager confirme la réception ──
    receiveOrder: async (_: unknown, a: { id: number; items: { itemId: number; qty: number }[] }, ctx: Ctx) => {
      const u = need(ctx, "MANAGER", "ADMIN");
      return tx(async (t) => {
        const o = await lockOrder(t, u, a.id, "EN_LIVRAISON");
        const rows = await t.q<Row>(
          `SELECT i.id, i.qty_validated, i.size, a.name FROM order_items i JOIN articles a ON a.id = i.article_id WHERE i.order_id = $1`,
          [o.id],
        );
        const got = new Map(a.items.map((i) => [i.itemId, i.qty]));
        const gaps: string[] = [];
        for (const r of rows) {
          const expected = r.qty_validated ?? 0;
          const qty = got.has(r.id) ? cleanQty(got.get(r.id)!, true) : expected;
          await t.q(`UPDATE order_items SET qty_received = $2 WHERE id = $1`, [r.id, qty]);
          if (qty !== expected) gaps.push(`${itemLabel(r)} attendu ${fmtQty(expected)}, reçu ${fmtQty(qty)}`);
        }
        await t.q(`UPDATE orders SET status = 'RECUE', received_by = $2, received_at = now(), updated_at = now() WHERE id = $1`, [o.id, u.id]);
        await logEvent(t, {
          orderId: o.id,
          pointId: o.point_id,
          actorId: u.id,
          action: "RECEIVED",
          message: `Réception de ${o.code} confirmée${gaps.length ? ` — écarts : ${gaps.join(" ; ")}` : " — conforme"}`,
        });
        return one(t, o.id);
      });
    },

    // ── correction et suppression (manager / admin) ──
    updateOrder: async (_: unknown, a: { id: number; items: { itemId: number; qty: number }[]; note?: string | null }, ctx: Ctx) => {
      const u = need(ctx, "MANAGER", "ADMIN");
      const note = cleanText(a.note, 500, "La note", false);
      return tx(async (t) => {
        const o = await t.q1<Row>(`SELECT id, code, status, point_id, note FROM orders WHERE id = $1 FOR UPDATE`, [a.id]);
        if (!o) throw fail("Commande introuvable.", "NOT_FOUND");
        if (u.role === "MANAGER" && o.point_id !== u.pointId) throw fail("Accès refusé.", "FORBIDDEN");
        const allowed = u.role === "ADMIN" ? ["EN_ATTENTE", "VALIDEE", "ACCEPTEE"] : ["EN_ATTENTE", "VALIDEE"];
        if (!allowed.includes(o.status)) throw fail(u.role === "ADMIN" ? "Cette commande est déjà partie : elle ne peut plus être modifiée." : "La cuisine a déjà accepté cette commande : elle ne peut plus être modifiée.", "CONFLICT");
        // avant validation on corrige la quantité demandée, ensuite la quantité validée
        const col = o.status === "EN_ATTENTE" ? "qty_requested" : "qty_validated";
        const rows = await t.q<Row>(`SELECT i.id, i.${col} AS cur, i.size, a.name FROM order_items i JOIN articles a ON a.id = i.article_id WHERE i.order_id = $1`, [o.id]);
        const wanted = new Map(a.items.map((i) => [i.itemId, i.qty]));
        const changes: string[] = [];
        let kept = 0;
        for (const r of rows) {
          const cur = r.cur ?? 0;
          const qty = wanted.has(r.id) ? cleanQty(wanted.get(r.id)!, true) : cur;
          if (qty === 0) {
            await t.q(`DELETE FROM order_items WHERE id = $1`, [r.id]);
            changes.push(`${itemLabel(r)} retiré`);
            continue;
          }
          kept++;
          if (qty !== cur) {
            await t.q(`UPDATE order_items SET ${col} = $2 WHERE id = $1`, [r.id, qty]);
            changes.push(`${itemLabel(r)} ${fmtQty(cur)} → ${fmtQty(qty)}`);
          }
        }
        if (!kept) throw fail("Il ne resterait aucune ligne : supprimez plutôt la commande.");
        if ((note ?? null) !== (o.note ?? null)) changes.push(note ? "note modifiée" : "note supprimée");
        if (!changes.length) return one(t, o.id);
        await t.q(`UPDATE orders SET note = $2, updated_at = now() WHERE id = $1`, [o.id, note]);
        await logEvent(t, { orderId: o.id, pointId: o.point_id, actorId: u.id, action: "UPDATED", message: `Commande ${o.code} modifiée par ${u.fullName} — ${changes.join(" ; ")}` });
        return one(t, o.id);
      });
    },

    deleteOrder: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      const u = need(ctx, "MANAGER", "ADMIN");
      return tx(async (t) => {
        const o = await t.q1<Row>(
          `SELECT o.id, o.code, o.status, o.point_id, o.department_id, d.name AS dept, cu.full_name AS author
           FROM orders o JOIN departments d ON d.id = o.department_id JOIN users cu ON cu.id = o.created_by WHERE o.id = $1 FOR UPDATE OF o`,
          [a.id],
        );
        if (!o) throw fail("Commande introuvable (déjà supprimée ?).", "NOT_FOUND");
        if (u.role === "MANAGER") {
          if (o.point_id !== u.pointId) throw fail("Accès refusé.", "FORBIDDEN");
          if (!["EN_ATTENTE", "VALIDEE", "REFUSEE"].includes(o.status)) throw fail("La cuisine a déjà pris cette commande en charge : seule la direction peut la supprimer.", "CONFLICT");
        }
        const items = await t.q<Row>(
          `SELECT a.name, i.size, coalesce(i.qty_received, i.qty_validated, i.qty_requested) AS qty, a.unit
           FROM order_items i JOIN articles a ON a.id = i.article_id WHERE i.order_id = $1 ORDER BY a.name`,
          [o.id],
        );
        const summary = items.map((i) => `${itemLabel(i)} ${fmtQty(i.qty)} ${i.unit}`).join(" ; ").slice(0, 900);
        // Les événements liés à la commande partent avec elle : on écrit donc AVANT une trace autonome, qui reste.
        await t.q(`DELETE FROM orders WHERE id = $1`, [o.id]);
        await logEvent(t, {
          pointId: o.point_id,
          departmentId: o.department_id,
          kitchen: !["EN_ATTENTE", "REFUSEE"].includes(o.status),
          actorId: u.id,
          action: "DELETED",
          message: `Commande ${o.code} supprimée par ${u.fullName} — ${o.dept}, passée par ${o.author}, statut « ${o.status} » — contenu : ${summary}`,
        });
        return true;
      });
    },

    // ── stock de la Cuisine Centrale ──
    saveStockItem: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      const name = cleanText(input.name, 80, "Le nom")!;
      const unit = cleanText(input.unit, 20, "L'unité")!;
      const minQty = input.minQty == null ? 0 : cleanNum(input.minQty, 1e7, "Le seuil d'alerte", true);
      // articles du catalogue fabriqués avec cet article : articleId → nombre obtenu avec 1 unité de stock
      const links = input.links == null ? null : new Map<number, number>((input.links as Row[]).map((l) => [l.articleId as number, cleanNum(l.perUnit, 1e6, "Le rendement")]));
      if (links && links.size > 80) throw fail("Trop d'articles reliés.");
      return friendly(
        () =>
          tx(async (t) => {
            let id: number = input.id;
            if (id) {
              const r = await t.q(`UPDATE stock_items SET name=$2, unit=$3, min_qty=$4, active=coalesce($5, active) WHERE id=$1 RETURNING id`, [id, name, unit, minQty, input.active ?? null]);
              if (!r.length) throw fail("Article de stock introuvable.", "NOT_FOUND");
            } else {
              id = (await t.q1<Row>(`INSERT INTO stock_items (name, unit, min_qty) VALUES ($1,$2,$3) RETURNING id`, [name, unit, minQty]))!.id;
            }
            if (links) {
              const known = new Set((await t.q<Row>(`SELECT id FROM articles WHERE id = ANY($1::int[])`, [[...links.keys()]])).map((a) => a.id));
              if (known.size !== links.size) throw fail("Article du catalogue introuvable.");
              await t.q(`DELETE FROM stock_item_articles WHERE stock_item_id = $1`, [id]);
              for (const [articleId, perUnit] of links) await t.q(`INSERT INTO stock_item_articles (stock_item_id, article_id, per_unit) VALUES ($1,$2,$3)`, [id, articleId, perUnit]);
            }
            await logEvent(t, { actorId: u.id, action: "STOCK", message: `Stock : article « ${name} » ${input.id ? "modifié" : "créé"}` });
            return t.q1(`${STOCK_SELECT} WHERE s.id = $1`, [id]);
          }),
        "Un article de stock porte déjà ce nom.",
      );
    },

    saveInvoice: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      const number = cleanText(input.number, 40, "Le numéro de facture")!;
      const supplier = cleanText(input.supplier, 80, "Le fournisseur")!;
      const note = cleanText(input.note, 300, "La note", false);
      const date = oneDate(input.date);
      const lines = (input.lines as Row[]).map((l) => ({
        itemId: (l.stockItemId ?? null) as number | null,
        // article saisi directement sur la facture : créé à l'enregistrement (ou retrouvé s'il existe déjà sous ce nom)
        newName: l.stockItemId ? null : cleanText(l.newName, 80, "Le nom de l'article"),
        newUnit: l.stockItemId ? null : cleanText(l.newUnit ?? "kg", 20, "L'unité"),
        qty: cleanNum(l.qty, 1e6, "Quantité"),
        price: cleanNum(l.unitPrice, 1e6, "Prix unitaire", true),
      }));
      if (!lines.length) throw fail("Ajoutez au moins une ligne à la facture.");
      if (lines.length > 100) throw fail("Trop de lignes sur une facture.");
      const total = Math.round(lines.reduce((n, l) => n + l.qty * l.price, 0) * 1000) / 1000;
      return friendly(
        () =>
          tx(async (t) => {
            const v = await t.q1<Row>(`INSERT INTO invoices (number, supplier, invoice_date, note, total, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [number, supplier, date, note, total, u.id]);
            let created = 0;
            for (const l of lines) {
              if (l.itemId) continue;
              const ex = await t.q1<Row>(`SELECT id FROM stock_items WHERE lower(name) = lower($1)`, [l.newName]);
              if (!ex) created++;
              l.itemId = ex?.id ?? (await t.q1<Row>(`INSERT INTO stock_items (name, unit) VALUES ($1,$2) RETURNING id`, [l.newName, l.newUnit]))!.id;
            }
            if (created) await logEvent(t, { actorId: u.id, action: "STOCK", message: `Stock : ${created} article${created > 1 ? "s" : ""} créé${created > 1 ? "s" : ""} depuis la facture ${number}` });
            const rows = lines.map((l) => ({ ...l, itemId: l.itemId as number })).sort((a, b) => a.itemId - b.itemId);
            for (const l of rows) {
              await t.q(`INSERT INTO invoice_lines (invoice_id, stock_item_id, qty, unit_price) VALUES ($1,$2,$3,$4)`, [v!.id, l.itemId, l.qty, l.price]);
              await moveStock(t, { itemId: l.itemId, qty: l.qty, kind: "FACTURE", date, unitCost: l.price, invoiceId: v!.id, note: `Facture ${number} — ${supplier}`, actorId: u.id });
              await t.q(`UPDATE stock_items SET last_price = $2 WHERE id = $1`, [l.itemId, l.price]);
            }
            await logEvent(t, { actorId: u.id, action: "STOCK", message: `Facture ${number} (${supplier}) du ${date} saisie par ${u.fullName} — ${lines.length} ligne${lines.length > 1 ? "s" : ""}, total ${fmtQty(total)} DT` });
            return (await invoiceRows(`v.id = $1`, [v!.id], "", t))[0];
          }),
        "Cette facture (même fournisseur, même numéro) est déjà saisie.",
      );
    },

    deleteInvoice: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      return tx(async (t) => {
        const v = await t.q1<Row>(`SELECT id, number, supplier FROM invoices WHERE id = $1 FOR UPDATE`, [a.id]);
        if (!v) throw fail("Facture introuvable.", "NOT_FOUND");
        const lines = await t.q<Row>(`SELECT stock_item_id, qty FROM invoice_lines WHERE invoice_id = $1 ORDER BY stock_item_id`, [v.id]);
        // refusé si la marchandise a déjà été consommée : le stock ne peut pas devenir négatif par une annulation
        for (const l of lines) await moveStock(t, { itemId: l.stock_item_id, qty: -l.qty, kind: "ANNULATION", note: `Annulation facture ${v.number} — ${v.supplier}`, actorId: u.id });
        await t.q(`DELETE FROM invoices WHERE id = $1`, [v.id]);
        await logEvent(t, { actorId: u.id, action: "STOCK", message: `Facture ${v.number} (${v.supplier}) annulée par ${u.fullName} — quantités retirées du stock` });
        return true;
      });
    },

    saveRecipe: async (_: unknown, a: { inputItemId: number; outputItemId: number; ratio: number }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      const ratio = cleanNum(a.ratio, 1e5, "Le rendement");
      if (a.inputItemId === a.outputItemId) throw fail("L'article d'entrée et l'article obtenu doivent être différents.");
      return tx(async (t) => {
        const both = await t.q<Row>(`SELECT id, name, unit FROM stock_items WHERE id = ANY($1::int[])`, [[a.inputItemId, a.outputItemId]]);
        if (both.length !== 2) throw fail("Article de stock introuvable.", "NOT_FOUND");
        const r = await t.q1<Row>(
          `INSERT INTO recipes (input_item_id, output_item_id, ratio) VALUES ($1,$2,$3)
           ON CONFLICT (input_item_id, output_item_id) DO UPDATE SET ratio = EXCLUDED.ratio RETURNING id`,
          [a.inputItemId, a.outputItemId, ratio],
        );
        const i = both.find((x) => x.id === a.inputItemId)!, o = both.find((x) => x.id === a.outputItemId)!;
        await logEvent(t, { actorId: u.id, action: "STOCK", message: `Recette : 1 ${i.unit} de ${i.name} → ${fmtQty(ratio)} ${o.unit} de ${o.name}` });
        return t.q1(`${RECIPE_SELECT} WHERE r.id = $1`, [r!.id]);
      });
    },

    deleteRecipe: async (_: unknown, a: { id: number }, ctx: Ctx) => {
      need(ctx, "KITCHEN", "ADMIN");
      await q(`DELETE FROM recipes WHERE id = $1`, [a.id]);
      return true;
    },

    transformStock: async (_: unknown, a: { recipeId: number; inputQty: number; outputQty: number; date: string; note?: string | null }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      const inQty = cleanNum(a.inputQty, 1e6, "Quantité utilisée");
      const outQty = cleanNum(a.outputQty, 1e7, "Quantité obtenue");
      const date = oneDate(a.date);
      const note = cleanText(a.note, 200, "La note", false);
      return tx(async (t) => {
        const r = await t.q1<Row>(`${RECIPE_SELECT} WHERE r.id = $1`, [a.recipeId]);
        if (!r) throw fail("Recette introuvable.", "NOT_FOUND");
        const label = `${fmtQty(inQty)} ${r.inputUnit} de ${r.inputName} → ${fmtQty(outQty)} ${r.outputUnit} de ${r.outputName}`;
        // verrous toujours pris dans l'ordre des identifiants (pas d'interblocage entre deux transformations croisées)
        const first = r.inputItemId < r.outputItemId;
        const consume = () => moveStock(t, { itemId: r.inputItemId, qty: -inQty, kind: "TRANSFO_SORTIE", date, note: note ?? label, actorId: u.id });
        let used: Row;
        if (first) used = await consume();
        else {
          await t.q(`SELECT 1 FROM stock_items WHERE id = $1 FOR UPDATE`, [r.outputItemId]);
          used = await consume();
        }
        // prix de revient : le coût de la matière consommée est réparti sur la quantité obtenue
        const cost = Math.round(((inQty * used.avg_cost) / outQty) * 1000) / 1000;
        await moveStock(t, { itemId: r.outputItemId, qty: outQty, kind: "TRANSFO_ENTREE", date, unitCost: cost, note: note ?? label, actorId: u.id });
        await logEvent(t, { actorId: u.id, action: "STOCK", message: `Transformation par ${u.fullName} : ${label} (prix de revient ${fmtQty(cost)} DT / ${r.outputUnit})` });
        return true;
      });
    },

    adjustStock: async (_: unknown, a: { itemId: number; quantity: number; note?: string | null }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      const target = cleanNum(a.quantity, 1e7, "Quantité comptée", true);
      const note = cleanText(a.note, 200, "La note", false);
      return tx(async (t) => {
        const it = await t.q1<Row>(`SELECT id, name, unit, quantity FROM stock_items WHERE id = $1 FOR UPDATE`, [a.itemId]);
        if (!it) throw fail("Article de stock introuvable.", "NOT_FOUND");
        const diff = Math.round((target - it.quantity) * 1000) / 1000;
        if (diff !== 0) {
          await moveStock(t, { itemId: it.id, qty: diff, kind: "INVENTAIRE", note: note ?? "Inventaire", actorId: u.id, allowNegative: true });
          await logEvent(t, { actorId: u.id, action: "STOCK", message: `Inventaire par ${u.fullName} : ${it.name} ${fmtQty(it.quantity)} → ${fmtQty(target)} ${it.unit}${note ? ` — ${note}` : ""}` });
        }
        return t.q1(`${STOCK_SELECT} WHERE s.id = $1`, [it.id]);
      });
    },

    inventoryStock: async (_: unknown, a: { lines: { itemId: number; quantity: number }[]; note?: string | null }, ctx: Ctx) => {
      const u = need(ctx, "KITCHEN", "ADMIN");
      const note = cleanText(a.note, 200, "La note", false);
      if (!a.lines.length) throw fail("Aucune quantité saisie.");
      if (a.lines.length > 500) throw fail("Trop de lignes.");
      const counted = new Map(a.lines.map((l) => [l.itemId, cleanNum(l.quantity, 1e7, "Quantité comptée", true)]));
      return tx(async (t) => {
        // lignes verrouillées dans l'ordre des identifiants ; tout est enregistré, ou rien
        const items = await t.q<Row>(`SELECT id, name, unit, quantity, avg_cost FROM stock_items WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`, [[...counted.keys()]]);
        if (items.length !== counted.size) throw fail("Article de stock introuvable.", "NOT_FOUND");
        const gaps: string[] = [];
        let value = 0;
        for (const it of items) {
          const diff = Math.round((counted.get(it.id)! - it.quantity) * 1000) / 1000;
          if (diff === 0) continue;
          await moveStock(t, { itemId: it.id, qty: diff, kind: "INVENTAIRE", note: note ?? "Inventaire", actorId: u.id, allowNegative: true });
          gaps.push(`${it.name} ${fmtQty(it.quantity)} → ${fmtQty(counted.get(it.id)!)} ${it.unit}`);
          value += diff * it.avg_cost;
        }
        await logEvent(t, {
          actorId: u.id,
          action: "STOCK",
          message: `Inventaire par ${u.fullName} : ${items.length} article${items.length > 1 ? "s" : ""} compté${items.length > 1 ? "s" : ""}, ${gaps.length ? `${gaps.length} écart${gaps.length > 1 ? "s" : ""} (${value >= 0 ? "+" : "−"}${fmtQty(Math.abs(Math.round(value * 1000) / 1000))} DT) — ${gaps.join(" ; ").slice(0, 700)}` : "aucun écart"}${note ? ` — ${note}` : ""}`,
        });
        return gaps.length;
      });
    },

    // ── équipe ──
    saveUser: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      const fullName = cleanText(input.fullName, 80, "Le nom")!;
      const username = cleanText(input.username, 40, "L'identifiant")!.toLowerCase();
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw fail("Identifiant : 3 à 40 caractères (lettres, chiffres, . _ -).");
      let role: Role = input.role;
      let pointId: number | null = input.pointId ?? null;
      let departmentId: number | null = input.departmentId ?? null;
      if (!["ADMIN", "MANAGER", "EMPLOYEE", "KITCHEN"].includes(role)) throw fail("Rôle invalide.");
      if (u.role === "MANAGER") {
        role = "EMPLOYEE"; // un manager ne gère que ses employés
        pointId = u.pointId;
      }
      if (input.password != null && input.password !== "" && String(input.password).length < 8) throw fail("Mot de passe : 8 caractères minimum.");
      if (!input.id && !input.password) throw fail("Un mot de passe initial est obligatoire.");
      if (input.id === u.id && (role !== u.role || input.active === false)) throw fail("Vous ne pouvez pas modifier votre propre rôle ni désactiver votre compte.");
      // numéro WhatsApp : chiffres seulement ; un numéro tunisien à 8 chiffres reçoit l'indicatif 216
      const setPhone = "phone" in input;
      let phone: string | null = null;
      if (setPhone && input.phone != null && String(input.phone).trim() !== "") {
        phone = String(input.phone).replace(/\D/g, "").replace(/^00/, "");
        if (phone.length === 8) phone = `216${phone}`;
        if (phone.length < 10 || phone.length > 15) throw fail("Numéro WhatsApp invalide : indiquez-le avec l'indicatif (ex. 216 20 123 456).");
      }
      // heure limite personnelle : la direction seulement
      const setDeadline = u.role === "ADMIN" && "orderDeadline" in input;
      const deadline: string | null = setDeadline && input.orderDeadline ? String(input.orderDeadline) : null;
      if (deadline && !/^([01]\d|2[0-3]):[0-5]\d$/.test(deadline)) throw fail("Heure limite invalide (format HH:MM).");

      return friendly(
        () =>
          tx(async (t) => {
            if (role === "ADMIN") {
              pointId = null;
              departmentId = null;
            } else if (role === "KITCHEN") {
              const c = await t.q1<Row>(`SELECT id FROM points WHERE kind = 'CENTRALE' AND active ORDER BY id LIMIT 1`);
              if (!c) throw fail("Aucune cuisine centrale configurée.");
              pointId = c.id;
              // département de la cuisine facultatif : sans département, la personne voit toute la cuisine
              if (departmentId != null && !(await t.q1(`SELECT 1 FROM departments WHERE id = $1 AND point_id = $2`, [departmentId, c.id]))) throw fail("Choisissez un département de la Cuisine Centrale.");
            } else {
              const p = await t.q1<Row>(`SELECT kind FROM points WHERE id = $1`, [pointId]);
              if (!p || p.kind !== "VENTE") throw fail("Choisissez un point de vente.");
              if (role === "MANAGER") departmentId = null;
              else {
                const d = await t.q1(`SELECT 1 FROM departments WHERE id = $1 AND point_id = $2`, [departmentId, pointId]);
                if (!d) throw fail("Choisissez un département de ce point de vente.");
              }
            }
            const hash = input.password ? await bcrypt.hash(String(input.password), 10) : null;
            let id: number = input.id;
            if (id) {
              const target = await t.q1<Row>(`SELECT role, point_id FROM users WHERE id = $1 FOR UPDATE`, [id]);
              if (!target) throw fail("Utilisateur introuvable.", "NOT_FOUND");
              if (u.role === "MANAGER" && (target.role !== "EMPLOYEE" || target.point_id !== u.pointId)) throw fail("Accès refusé.", "FORBIDDEN");
              // il doit toujours rester au moins un compte direction actif
              if (target.role === "ADMIN" && (role !== "ADMIN" || input.active === false)) {
                const others = await t.q<Row>(`SELECT id FROM users WHERE role = 'ADMIN' AND active AND id <> $1 FOR UPDATE`, [id]);
                if (!others.length) throw fail("Impossible : c'est le dernier compte direction actif.");
              }
              await t.q(
                `UPDATE users SET full_name = $2, username = $3, role = $4, point_id = $5, department_id = $6,
                        active = coalesce($7, active), password_hash = coalesce($8, password_hash), password_enc = coalesce($10, password_enc),
                        must_change_password = CASE WHEN $8::text IS NOT NULL AND $9 THEN TRUE ELSE must_change_password END,
                        face_descriptor = CASE WHEN $8::text IS NOT NULL THEN NULL ELSE face_descriptor END,
                        session_version = session_version + CASE WHEN $8::text IS NOT NULL OR $7 IS FALSE OR role <> $4
                          OR point_id IS DISTINCT FROM $5 OR department_id IS DISTINCT FROM $6 THEN 1 ELSE 0 END,
                        phone = CASE WHEN $11 THEN $12 ELSE phone END, order_deadline = CASE WHEN $13 THEN $14::time ELSE order_deadline END WHERE id = $1`,
                [id, fullName, username, role, pointId, departmentId, input.active ?? null, hash, id !== u.id, hash ? sealPassword(String(input.password)) : null, setPhone, phone, setDeadline, deadline],
              );
            } else {
              id = (await t.q1<Row>(
                `INSERT INTO users (full_name, username, password_hash, role, point_id, department_id, manager_id, active, must_change_password, password_enc, phone, order_deadline)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8, TRUE, $9, $10, $11::time) RETURNING id`,
                [fullName, username, hash, role, pointId, departmentId, u.role === "MANAGER" ? u.id : null, input.active ?? true, sealPassword(String(input.password)), phone, deadline],
              ))!.id;
            }
            await logEvent(t, {
              pointId,
              actorId: u.id,
              action: "TEAM",
              message: `${input.id ? "Compte modifié" : "Compte créé"} : ${fullName} (${username})${input.active === false ? " — désactivé" : ""}${hash && input.id ? " — mot de passe réinitialisé" : ""}`,
            });
            return t.q1(`${USER_LIST_SELECT} WHERE u.id = $1`, [id]);
          }),
        "Cet identifiant est déjà utilisé.",
      );
    },

    /** Mot de passe d'un compte, en clair : la direction pour tous, un manager pour ses employés. Chaque consultation est tracée. */
    revealPassword: async (_: unknown, a: { userId: number }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      if (isLocked(`reveal:${u.id}`, 40)) throw fail("Trop de consultations. Réessayez dans une minute.", "RATE_LIMITED");
      recordFail(`reveal:${u.id}`);
      const target = await q1<Row>(`SELECT id, full_name, username, role, point_id, password_enc FROM users WHERE id = $1`, [a.userId]);
      if (!target) throw fail("Utilisateur introuvable.", "NOT_FOUND");
      if (u.role === "MANAGER" && (target.role !== "EMPLOYEE" || target.point_id !== u.pointId)) throw fail("Accès refusé.", "FORBIDDEN");
      const password = openPassword(target.password_enc);
      if (password != null && target.id !== u.id) {
        await tx((t) => logEvent(t, { pointId: target.point_id, actorId: u.id, action: "TEAM", message: `${u.fullName} a consulté le mot de passe de ${target.full_name} (${target.username})` }));
      }
      return password;
    },

    changePassword: async (_: unknown, a: { current: string; next: string }, ctx: Ctx) => {
      const u = session(ctx); // autorisé même avec un mot de passe provisoire
      if (typeof a.next !== "string" || a.next.length < 8 || a.next.length > 100) throw fail("Nouveau mot de passe : 8 caractères minimum.");
      if (a.next === a.current) throw fail("Le nouveau mot de passe doit être différent de l'ancien.");
      if (a.next.toLowerCase().includes(u.username.toLowerCase())) throw fail("Le mot de passe ne doit pas contenir votre identifiant.");
      await confirmPassword(u, a.current);
      // Toutes les sessions ouvertes doivent se reconnecter, et l'empreinte faciale est effacée :
      // quelqu'un qui aurait eu accès au compte ne garde ni session ni visage enregistré.
      await tx(async (t) => {
        await t.q(`UPDATE users SET password_hash = $2, password_enc = $3, session_version = session_version + 1, must_change_password = FALSE, face_descriptor = NULL WHERE id = $1`, [u.id, await bcrypt.hash(a.next, 10), sealPassword(a.next)]);
        await logEvent(t, { pointId: u.pointId, actorId: u.id, action: "TEAM", message: `${u.fullName} a changé son mot de passe` });
      });
      return true;
    },

    enrollFace: async (_: unknown, a: { descriptor: number[]; userId?: number | null; password: string }, ctx: Ctx) => {
      const u = need(ctx);
      await confirmPassword(u, a.password); // une session empruntée ne suffit pas pour enregistrer un visage
      if (a.descriptor.length !== 128 || a.descriptor.some((n) => !Number.isFinite(n) || Math.abs(n) > 2)) throw fail("Empreinte faciale invalide.");
      const target = await faceTarget(u, a.userId ?? u.id);
      // Deux comptes avec des visages trop proches rendraient la connexion ambiguë : on refuse.
      const others = await q<Row>(`SELECT full_name, face_descriptor FROM users WHERE face_descriptor IS NOT NULL AND id <> $1`, [target.id]);
      const twin = others.find((o) => Math.sqrt((o.face_descriptor as number[]).reduce((s2, v, i) => s2 + (v - a.descriptor[i]) ** 2, 0)) < 0.45);
      // message volontairement sans nom : sinon n'importe quel compte pourrait apprendre à qui appartient un visage
      if (twin) throw fail(u.role === "ADMIN" ? `Ce visage est déjà enregistré pour ${twin.full_name}. Supprimez d'abord son Face ID.` : "Ce visage est déjà enregistré sur un autre compte.");
      await tx(async (t) => {
        await t.q(`UPDATE users SET face_descriptor = $2::float8[] WHERE id = $1`, [target.id, a.descriptor]);
        await logEvent(t, {
          pointId: target.point_id,
          actorId: u.id,
          action: "TEAM",
          message: target.id === u.id ? `${u.fullName} a ${target.had_face ? "mis à jour" : "activé"} son Face ID` : `Face ID ${target.had_face ? "mis à jour" : "activé"} pour ${target.full_name} par ${u.fullName}`,
        });
      });
      return true;
    },

    removeFace: async (_: unknown, a: { userId: number }, ctx: Ctx) => {
      const u = need(ctx);
      const target = await faceTarget(u, a.userId);
      if (!target.had_face) return true;
      await tx(async (t) => {
        await t.q(`UPDATE users SET face_descriptor = NULL WHERE id = $1`, [target.id]);
        await logEvent(t, { pointId: target.point_id, actorId: u.id, action: "TEAM", message: target.id === u.id ? `${u.fullName} a supprimé son Face ID` : `Face ID supprimé pour ${target.full_name} par ${u.fullName}` });
      });
      return true;
    },

    // ── catalogue & configuration ──
    saveArticle: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      // Le catalogue est commun aux restaurants : seule la direction le modifie.
      // (Les managers choisissent, par département, les articles autorisés : setDepartmentArticle.)
      const u = need(ctx, "ADMIN");
      if (!["VETEMENT", "PRODUIT"].includes(input.kind)) throw fail("Type invalide.");
      const name = cleanText(input.name, 80, "Le nom")!;
      const category = cleanText(input.category, 40, "La catégorie")!;
      const unit = cleanText(input.unit, 20, "L'unité")!;
      const icon = cleanText(input.icon, 16, "L'icône")!;
      const sizes = [...new Set((input.sizes as string[]).map((s) => String(s).trim()).filter(Boolean))].slice(0, 30);
      if (sizes.some((s) => s.length > 12)) throw fail("Taille trop longue (12 caractères max).");
      if (input.kind === "VETEMENT" && !sizes.length) throw fail("Un vêtement doit avoir au moins une taille (ex. « Unique »).");
      const setKitchen = "kitchenDepartmentId" in input;
      const kitchenId: number | null = input.kitchenDepartmentId ?? null;
      if (kitchenId != null && !(await q1(`SELECT 1 FROM departments d JOIN points p ON p.id = d.point_id WHERE d.id = $1 AND p.kind = 'CENTRALE'`, [kitchenId]))) throw fail("Choisissez un département de la Cuisine Centrale.");
      return friendly(
        () =>
          tx(async (t) => {
            let id: number = input.id;
            const vals = [input.kind, category, name, unit, input.kind === "VETEMENT" ? sizes : [], icon, input.active ?? (id ? null : true)];
            if (id) {
              const r = await t.q(`UPDATE articles SET kind=$2, category=$3, name=$4, unit=$5, sizes=$6, icon=$7, active=coalesce($8, active) WHERE id=$1 RETURNING id`, [id, ...vals]);
              if (!r.length) throw fail("Article introuvable.", "NOT_FOUND");
            } else {
              id = (await t.q1<Row>(`INSERT INTO articles (kind, category, name, unit, sizes, icon, active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, vals))!.id;
              // un nouvel article rejoint le département qui prépare déjà sa catégorie
              if (!setKitchen) await t.q(`UPDATE articles SET kitchen_department_id = (SELECT kitchen_department_id FROM articles WHERE kind = $2 AND category = $3 AND id <> $1 AND kitchen_department_id IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 1) WHERE id = $1`, [id, input.kind, category]);
            }
            if (setKitchen) await t.q(`UPDATE articles SET kitchen_department_id = $2 WHERE id = $1`, [id, kitchenId]);
            await logEvent(t, { actorId: u.id, action: "CATALOG", message: `Catalogue : « ${name} » ${input.id ? "modifié" : "ajouté"}${input.active === false ? " (désactivé)" : ""}` });
            return t.q1(`${ARTICLE_SELECT} WHERE a.id = $1`, [id]);
          }),
        "Un article du même nom existe déjà.",
      );
    },

    setDepartmentArticle: async (_: unknown, a: { departmentId: number; articleId: number; enabled: boolean; maxQty?: number | null }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      const maxQty = a.maxQty == null ? null : cleanQty(a.maxQty);
      return tx(async (t) => {
        const d = await t.q1<Row>(`SELECT d.name, d.point_id, p.name AS point FROM departments d JOIN points p ON p.id = d.point_id WHERE d.id = $1 AND p.kind = 'VENTE'`, [a.departmentId]);
        if (!d) throw fail("Département introuvable.", "NOT_FOUND");
        if (u.role === "MANAGER" && d.point_id !== u.pointId) throw fail("Accès refusé.", "FORBIDDEN");
        const art = await t.q1<Row>(`SELECT name FROM articles WHERE id = $1`, [a.articleId]);
        if (!art) throw fail("Article introuvable.", "NOT_FOUND");
        if (a.enabled) {
          await t.q(
            `INSERT INTO department_articles (department_id, article_id, max_qty) VALUES ($1,$2,$3)
             ON CONFLICT (department_id, article_id) DO UPDATE SET max_qty = EXCLUDED.max_qty`,
            [a.departmentId, a.articleId, maxQty],
          );
        } else {
          await t.q(`DELETE FROM department_articles WHERE department_id = $1 AND article_id = $2`, [a.departmentId, a.articleId]);
        }
        await logEvent(t, {
          pointId: d.point_id,
          actorId: u.id,
          action: "CATALOG",
          message: `Configuration ${d.point} · ${d.name} : « ${art.name} » ${a.enabled ? `autorisé${maxQty != null ? ` (max ${fmtQty(maxQty)})` : ""}` : "retiré"}`,
        });
        return true;
      });
    },

    savePoint: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN");
      const name = cleanText(input.name, 80, "Le nom")!;
      const address = cleanText(input.address, 160, "L'adresse", false);
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.orderDeadline)) throw fail("Heure limite invalide (format HH:MM).");
      return friendly(
        () =>
          tx(async (t) => {
            const r = await t.q(`UPDATE points SET name = $2, address = $3, order_deadline = $4 WHERE id = $1 RETURNING id`, [input.id, name, address, input.orderDeadline]);
            if (!r.length) throw fail("Point introuvable.", "NOT_FOUND");
            await logEvent(t, { pointId: input.id, actorId: u.id, action: "CATALOG", message: `Structure : ${name} — heure limite ${input.orderDeadline}` });
            return t.q1(`${POINT_SELECT} WHERE id = $1`, [input.id]);
          }),
        "Un point porte déjà ce nom.",
      );
    },

    setDeadline: async (_: unknown, a: { pointId: number; time: string }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN", "MANAGER");
      if (u.role === "MANAGER" && a.pointId !== u.pointId) throw fail("Accès refusé.", "FORBIDDEN");
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(a.time)) throw fail("Heure limite invalide (format HH:MM).");
      return tx(async (t) => {
        const p = await t.q1<Row>(`UPDATE points SET order_deadline = $2 WHERE id = $1 AND kind = 'VENTE' RETURNING name`, [a.pointId, a.time]);
        if (!p) throw fail("Point de vente introuvable.", "NOT_FOUND");
        await logEvent(t, { pointId: a.pointId, actorId: u.id, action: "CATALOG", message: `${p.name} : heure limite de commande fixée à ${a.time} par ${u.fullName}` });
        return t.q1(`${POINT_SELECT} WHERE id = $1`, [a.pointId]);
      });
    },

    saveDepartment: async (_: unknown, { input }: { input: Row }, ctx: Ctx) => {
      const u = need(ctx, "ADMIN");
      const name = cleanText(input.name, 60, "Le nom")!;
      const icon = cleanText(input.icon, 16, "L'icône")!;
      return friendly(
        () =>
          tx(async (t) => {
            const p = await t.q1<Row>(`SELECT name, kind FROM points WHERE id = $1`, [input.pointId]);
            if (!p) throw fail("Point introuvable.", "NOT_FOUND");
            let id: number = input.id;
            if (id) {
              const r = await t.q(`UPDATE departments SET name = $2, icon = $3, active = coalesce($4, active) WHERE id = $1 AND point_id = $5 RETURNING id`, [id, name, icon, input.active ?? null, input.pointId]);
              if (!r.length) throw fail("Département introuvable.", "NOT_FOUND");
            } else {
              id = (await t.q1<Row>(`INSERT INTO departments (point_id, name, icon) VALUES ($1,$2,$3) RETURNING id`, [input.pointId, name, icon]))!.id;
            }
            await logEvent(t, { pointId: input.pointId, actorId: u.id, action: "CATALOG", message: `Structure : département « ${name} » ${input.id ? "modifié" : "créé"} (${p.name})` });
            return t.q1(`${DEPT_SELECT} WHERE d.id = $1`, [id]);
          }),
        "Ce département existe déjà dans ce point.",
      );
    },
  },

  Subscription: {
    liveEvent: {
      subscribe: async function* (_: unknown, __: unknown, ctx: Ctx) {
        const u = need(ctx);
        const open = streams.get(u.id) ?? 0;
        if (open >= MAX_STREAMS) throw fail("Trop d'écrans ouverts en même temps pour ce compte.", "TOO_MANY_STREAMS");
        streams.set(u.id, open + 1);
        try {
          const started = Date.now();
          let checked = started;
          for await (const ev of bus().subscribe("event")) {
            if (Date.now() - started > 12 * 3600_000) return; // pas plus longtemps qu'une session
            // Le compte peut avoir été désactivé, déplacé ou son mot de passe changé depuis l'ouverture du flux.
            if (Date.now() - checked > 5_000) {
              const still = await q1(`SELECT 1 FROM users WHERE id = $1 AND active AND session_version = $2`, [u.id, u.sessionVersion]);
              if (!still) return;
              checked = Date.now();
            }
            if (eventVisible(ev, u)) yield { liveEvent: ev };
          }
        } finally {
          const n = (streams.get(u.id) ?? 1) - 1;
          if (n > 0) streams.set(u.id, n);
          else streams.delete(u.id);
        }
      },
    },
  },
};
