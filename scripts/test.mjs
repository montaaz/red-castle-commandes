// Suite de tests Red Castle : fonctionnement, contrôle d'accès, injections, sessions, limites, charge.
//   npm test                         → contre http://localhost:3000
//   BASE=https://… npm test          → contre une autre adresse
//   npm test -- --load               → ajoute le test de charge
// La suite crée ses propres comptes (test.*) et ses propres commandes, puis supprime tout ce qu'elle a créé.
// À lancer de préférence hors service : les commandes de test apparaissent quelques secondes à l'écran.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import pg from "pg";
import bcrypt from "bcryptjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(readFileSync(join(root, ".env.local"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const BASE = (process.env.BASE || "http://localhost:3000").replace(/\/$/, "");
const host = new URL(BASE).hostname;
const local = host === "localhost" || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
if (BASE.startsWith("https") && local) process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // certificat local auto-signé uniquement
if (!local && !process.argv.includes("--yes")) {
  console.error(`La suite crée et supprime des comptes « test.* » dans la base configurée. Adresse non locale (${host}) : ajoutez --yes pour confirmer.`);
  process.exit(2);
}
const LOAD = process.argv.includes("--load");

const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();
const sql = async (q, p = []) => (await db.query(q, p)).rows;

let pass = 0;
const failures = [];
let section = "";
const group = (name) => { section = name; console.log(`\n── ${name}`); };
const ok = (cond, label, detail = "") => {
  if (cond) { pass++; console.log(`  ✔ ${label}`); }
  else { failures.push(`${section} › ${label}${detail ? ` — ${detail}` : ""}`); console.log(`  ✘ ${label}${detail ? ` — ${detail}` : ""}`); }
};

const PW = `T-${randomBytes(9).toString("base64url")}`;
// Après un refus de corps démesuré, le serveur ferme la connexion : la requête suivante peut tomber sur ce
// canal fermé. On la rejoue une fois (un navigateur fait de même).
const send = (path, init) => fetch(BASE + path, init).catch(() => new Promise((r) => setTimeout(r, 150)).then(() => fetch(BASE + path, init)));
const post = (path, body, cookie, headers = {}) => send(path, { method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body), redirect: "manual" });
const login = async (username, password = PW) => {
  const r = await post("/api/auth/login", { username, password });
  const all = r.headers.getSetCookie?.() ?? [];
  const pick = (n) => all.find((c) => c.startsWith(n + "="))?.split(";")[0] ?? null;
  return { status: r.status, cookie: pick("rc_session"), device: pick("rc_device"), raw: all.find((c) => c.startsWith("rc_session=")) ?? "" };
};
const gql = async (cookie, query, variables) => {
  const r = await post("/api/graphql", { query, variables }, cookie);
  const j = await r.json().catch(() => ({}));
  return { status: r.status, data: j.data, error: j.errors?.[0]?.message, code: j.errors?.[0]?.extensions?.code };
};
const denied = (r) => ["FORBIDDEN", "UNAUTHENTICATED"].includes(r.code);

// ───────────────────────── préparation ─────────────────────────
const cleanup = async () => {
  const ids = (await sql(`SELECT id FROM users WHERE username LIKE 'test.%'`)).map((u) => u.id);
  if (!ids.length) return;
  await sql(`DELETE FROM order_events WHERE actor_id = ANY($1) OR order_id IN (SELECT id FROM orders WHERE created_by = ANY($1))`, [ids]);
  await sql(`DELETE FROM orders WHERE created_by = ANY($1)`, [ids]);
  await sql(`UPDATE orders SET validated_by = NULL WHERE validated_by = ANY($1)`, [ids]);
  await sql(`DELETE FROM users WHERE id = ANY($1)`, [ids]);
  await sql(`DELETE FROM invoices WHERE supplier LIKE 'ZZ-TEST-%'`).catch(() => {});
  await sql(`DELETE FROM stock_items WHERE name LIKE 'ZZ-TEST-%'`).catch(() => {});
  await sql(`DELETE FROM articles WHERE name LIKE 'ZZ-TEST-%'`);
  await sql(`DELETE FROM departments WHERE name LIKE 'ZZ-TEST-%'`);
};
await cleanup();
// Le stock réel (hors articles ZZ-TEST) est photographié : les commandes de test livrées en font sortir
// des quantités, qui sont remises en place à la fin, mouvements compris.
const stockBefore = await sql(`SELECT id, quantity, avg_cost FROM stock_items`).catch(() => []);
const lastMove = (await sql(`SELECT COALESCE(max(id), 0) AS id FROM stock_movements`).catch(() => [{ id: 0 }]))[0].id;
const restoreStock = async () => {
  if (!stockBefore.length) return;
  await sql(`DELETE FROM stock_movements WHERE id > $1 AND stock_item_id = ANY($2)`, [lastMove, stockBefore.map((r) => r.id)]);
  for (const r of stockBefore) await sql(`UPDATE stock_items SET quantity = $2, avg_cost = $3 WHERE id = $1`, [r.id, r.quantity, r.avg_cost]);
};

const [pA, pB] = await sql(`SELECT id, name FROM points WHERE kind = 'VENTE' AND active ORDER BY id LIMIT 2`);
const central = (await sql(`SELECT id FROM points WHERE kind = 'CENTRALE' LIMIT 1`))[0];
const deptA = (await sql(`SELECT d.id, d.name FROM departments d WHERE d.point_id = $1 AND d.active AND (SELECT count(*) FROM department_articles da JOIN articles a ON a.id = da.article_id WHERE da.department_id = d.id AND a.kind = 'PRODUIT' AND a.active) > 0 ORDER BY d.id LIMIT 1`, [pA.id]))[0];
const deptB = (await sql(`SELECT id FROM departments WHERE point_id = $1 AND active ORDER BY id LIMIT 1`, [pB.id]))[0];
const hash = await bcrypt.hash(PW, 10);
const mk = async (username, role, point, dept) => (await sql(`INSERT INTO users (full_name, username, password_hash, role, point_id, department_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [`Test ${role}`, username, hash, role, point, dept]))[0].id;
const ids = {
  admin: await mk("test.admin", "ADMIN", null, null),
  mgrA: await mk("test.manager.a", "MANAGER", pA.id, null),
  mgrB: await mk("test.manager.b", "MANAGER", pB.id, null),
  emp: await mk("test.employee", "EMPLOYEE", pA.id, deptA.id),
  empB: await mk("test.employee.b", "EMPLOYEE", pB.id, deptB.id),
  kitchen: await mk("test.kitchen", "KITCHEN", central.id, null),
};
const C = {};
for (const [k, u] of Object.entries({ admin: "test.admin", mgrA: "test.manager.a", mgrB: "test.manager.b", emp: "test.employee", empB: "test.employee.b", kitchen: "test.kitchen" })) C[k] = (await login(u)).cookie;

try {
  // ───────────────────────── 1. authentification ─────────────────────────
  group("Authentification");
  ok(Object.values(C).every(Boolean), "les 6 comptes de test se connectent");
  ok((await login("test.admin", "mauvais-mot-de-passe")).status === 401, "mot de passe faux refusé");
  ok((await login("' OR 1=1 --", "x")).status === 401, "injection SQL dans l'identifiant refusée");
  ok((await post("/api/auth/login", "{ pas du json")).status === 400, "corps illisible → 400, pas de plantage");
  const raw = (await login("test.admin")).raw ?? "";
  ok(/HttpOnly/i.test(raw) && /SameSite=lax/i.test(raw), "cookie de session HttpOnly + SameSite");
  if (BASE.startsWith("https")) ok(/Secure/i.test(raw), "cookie marqué Secure en HTTPS");
  let locked = 0;
  for (let i = 0; i < 14; i++) locked = (await login("test.compte.inexistant", "x" + i)).status;
  ok(locked === 429, "verrou après échecs répétés sur un même compte (anti force brute)", `dernier statut ${locked}`);
  const spoof = await post("/api/auth/login", { username: "test.compte.inexistant", password: "x" }, null, { "x-forwarded-for": "9.9.9.9" });
  ok(spoof.status === 429, "le verrou ne se contourne pas en falsifiant l'adresse IP");
  ok((await gql(null, "{ orders { id } }")).code === "UNAUTHENTICATED", "API refusée sans session");
  ok((await gql("rc_session=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.faux", "{ me { id } }")).data?.me == null, "jeton falsifié ignoré");
  ok((await gql("rc_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.", "{ users { id } }")).code === "UNAUTHENTICATED", "jeton « alg: none » refusé");
  for (const p of ["/tableau", "/commandes", "/equipe", "/live"]) {
    const r = await fetch(BASE + p, { redirect: "manual" });
    ok([302, 303, 307, 308].includes(r.status) && (r.headers.get("location") ?? "").includes("/login"), `page ${p} redirige vers la connexion sans session`);
  }
  const face = await post("/api/auth/face", { descriptor: [1, 2, 3] });
  ok(face.status === 400, "Face ID : empreinte malformée refusée");
  const face2 = await post("/api/auth/face", { descriptor: Array.from({ length: 128 }, () => Math.random() - 0.5) });
  ok(face2.status === 401 || face2.status === 429, "Face ID : visage inconnu refusé");

  // ───────────────────────── 2. contrôle d'accès ─────────────────────────
  group("Contrôle d'accès (qui peut voir / faire quoi)");
  for (const [who, c] of [["employé", C.emp], ["cuisine", C.kitchen]]) {
    ok(denied(await gql(c, "{ users { id username } }")), `${who} : liste des comptes refusée`);
    ok(denied(await gql(c, "{ dashboard { kpis { ordersToday } } }")), `${who} : tableau de bord refusé`);
    ok(denied(await gql(c, "{ events { id message } }")), `${who} : traçabilité refusée`);
    ok(denied(await gql(c, `mutation { saveArticle(input: { kind: "PRODUIT", category: "T", name: "ZZ-TEST-x", unit: "u", sizes: [], icon: "x" }) { id } }`)), `${who} : modification du catalogue refusée`);
    if (who === "employé") ok(denied(await gql(c, "{ stockItems { id } invoices { id } }")), "employé : stock et factures refusés");
    ok(denied(await gql(c, `mutation { saveUser(input: { fullName: "X", username: "test.intrus", password: "motdepasse9", role: "ADMIN" }) { id } }`)), `${who} : création de compte refusée`);
    ok(denied(await gql(c, `mutation { setDeadline(pointId: ${pA.id}, time: "23:59") { id } }`)), `${who} : heure limite refusée`);
    ok(denied(await gql(c, `mutation { savePoint(input: { id: ${pA.id}, name: "Piraté", orderDeadline: "10:00" }) { id } }`)), `${who} : structure refusée`);
  }
  ok(denied(await gql(C.emp, "{ production { key } }")), "employé : liste de production refusée");
  ok(denied(await gql(C.mgrA, `mutation { savePoint(input: { id: ${pA.id}, name: "X", orderDeadline: "10:00" }) { id } }`)), "manager : structure réservée à la direction");
  ok(denied(await gql(C.mgrA, `mutation { setDeadline(pointId: ${pB.id}, time: "10:00") { id } }`)), "manager : heure limite de l'autre restaurant refusée");
  const esc = await gql(C.mgrA, `mutation { saveUser(input: { fullName: "Test Escalade", username: "test.escalade", password: "motdepasse9", role: "ADMIN", departmentId: ${deptA.id} }) { role pointId } }`);
  ok(esc.data?.saveUser.role === "EMPLOYEE" && esc.data?.saveUser.pointId === pA.id, "manager : ne peut créer que des employés de son restaurant (demande « ADMIN » rabattue)");
  ok(denied(await gql(C.mgrA, `mutation { saveUser(input: { id: ${ids.admin}, fullName: "X", username: "test.admin", role: "EMPLOYEE", departmentId: ${deptA.id} }) { id } }`)), "manager : ne peut pas modifier un compte direction");
  ok(denied(await gql(C.mgrA, `mutation { saveUser(input: { id: ${ids.empB}, fullName: "X", username: "test.employee.b", role: "EMPLOYEE", departmentId: ${deptA.id} }) { id } }`)), "manager : ne peut pas modifier un employé de l'autre restaurant");
  ok(denied(await gql(C.mgrA, `mutation { removeFace(userId: ${ids.empB}) }`)), "manager : Face ID d'un employé de l'autre restaurant refusé");
  ok(denied(await gql(C.emp, `mutation { removeFace(userId: ${ids.admin}) }`)), "employé : Face ID d'un autre compte refusé");
  const usersA = (await gql(C.mgrA, "{ users { pointId role } }")).data?.users ?? [];
  ok(usersA.length > 0 && usersA.every((u) => u.pointId === pA.id), "manager : ne voit que les comptes de son restaurant");
  const dump = JSON.stringify((await gql(C.admin, "{ users { id username fullName role hasFace } }")).data ?? {});
  ok(!/password|hash|descriptor/i.test(dump), "aucun mot de passe ni empreinte faciale dans les réponses");
  ok((await gql(C.admin, "{ users { passwordHash } }")).error != null && (await gql(C.admin, "{ users { faceDescriptor } }")).error != null, "ces champs n'existent pas dans l'API");

  // ───────────────────────── 3. parcours d'une commande ─────────────────────────
  group("Parcours d'une commande et règles métier");
  const catalog = (await gql(C.emp, `{ catalog(kind: "PRODUIT") { id name } }`)).data.catalog;
  const [a1, a2] = catalog;
  const rest = catalog.slice(2).map((a) => a.id);
  const create = (items, declined, cookie = C.emp, extra = "") => gql(cookie, `mutation($i: [OrderItemInput!]!, $d: [Int!]) { createOrder(input: { kind: "PRODUIT", items: $i, declinedArticleIds: $d ${extra} }) { id code status items { id articleId qtyRequested } } }`, { i: items, d: declined });
  ok((await create([{ articleId: a1.id, qty: 3 }], [])).code === "INCOMPLETE" || catalog.length === 1, "employé : liste incomplète refusée");
  for (const [bad, label] of [[-5, "négative"], [0, "nulle"], [1e9, "démesurée"]]) ok((await create([{ articleId: a1.id, qty: bad }], [a2?.id, ...rest].filter(Boolean))).error != null, `quantité ${label} refusée`);
  const foreign = (await sql(`SELECT a.id FROM articles a WHERE a.kind = 'PRODUIT' AND NOT EXISTS (SELECT 1 FROM department_articles da WHERE da.article_id = a.id AND da.department_id = $1) LIMIT 1`, [deptA.id]))[0];
  if (foreign) ok((await create([{ articleId: foreign.id, qty: 1 }], catalog.map((a) => a.id))).error != null, "article hors de la liste du département refusé");
  const xss = `<script>alert(1)</script><img src=x onerror=alert(2)>`;
  const made = await gql(C.emp, `mutation($i: [OrderItemInput!]!, $d: [Int!], $n: String) { createOrder(input: { kind: "PRODUIT", items: $i, declinedArticleIds: $d, note: $n }) { id code status note items { id articleId } } }`, { i: [{ articleId: a1.id, qty: 4 }, ...(a2 ? [{ articleId: a2.id, qty: 2 }] : [])], d: rest, n: xss });
  const o = made.data?.createOrder;
  ok(!!o && o.status === "EN_ATTENTE", "commande complète acceptée (en attente du manager)", made.error);
  ok(o?.note === xss, "une note contenant du HTML est conservée telle quelle (l'affichage l'échappe, voir test navigateur)");
  const oid = o.id;
  ok((await gql(C.empB, `{ order(id: ${oid}) { id } }`)).data?.order == null, "employé d'un autre restaurant : commande invisible");
  ok((await gql(C.mgrB, `{ order(id: ${oid}) { id } }`)).data?.order == null, "manager de l'autre restaurant : commande invisible");
  ok((await gql(C.kitchen, `{ order(id: ${oid}) { id } }`)).data?.order == null, "cuisine : commande non validée invisible");
  ok(denied(await gql(C.emp, `mutation { validateOrder(id: ${oid}, items: []) { id } }`)), "employé : ne peut pas valider sa propre commande");
  ok(denied(await gql(C.mgrB, `mutation { validateOrder(id: ${oid}, items: []) { id } }`)), "manager de l'autre restaurant : validation refusée");
  ok(denied(await gql(C.mgrB, `mutation { deleteOrder(id: ${oid}) }`)), "manager de l'autre restaurant : suppression refusée");
  ok(denied(await gql(C.kitchen, `mutation { acceptOrder(id: ${oid}) { id } }`)) || (await gql(C.kitchen, `mutation { acceptOrder(id: ${oid}) { id } }`)).code === "CONFLICT", "cuisine : ne peut pas accepter une commande non validée");
  const upd = await gql(C.mgrA, `mutation { updateOrder(id: ${oid}, items: [{ itemId: ${o.items[0].id}, qty: 7 }], note: "note corrigée") { note items { id qtyRequested } } }`);
  ok(upd.data?.updateOrder.items.find((i) => i.id === o.items[0].id)?.qtyRequested === 7, "manager : modification des quantités");
  const both = await Promise.all([gql(C.mgrA, `mutation { validateOrder(id: ${oid}, items: []) { status } }`), gql(C.admin, `mutation { validateOrder(id: ${oid}, items: []) { status } }`)]);
  ok(both.filter((r) => r.data).length === 1 && both.filter((r) => r.code === "CONFLICT").length === 1, "deux validations simultanées : une seule passe");
  ok((await gql(C.kitchen, `{ order(id: ${oid}) { id } }`)).data?.order?.id === oid, "cuisine : voit la commande une fois validée");
  ok(denied(await gql(C.mgrA, `mutation { acceptOrder(id: ${oid}) { id } }`)), "manager : ne peut pas accepter à la place de la cuisine");
  ok((await gql(C.kitchen, `mutation { acceptOrder(id: ${oid}) { status } }`)).data?.acceptOrder.status === "ACCEPTEE", "cuisine : acceptation");
  ok((await gql(C.mgrA, `mutation { updateOrder(id: ${oid}, items: []) { id } }`)).code === "CONFLICT", "manager : plus de modification après acceptation");
  ok((await gql(C.mgrA, `mutation { deleteOrder(id: ${oid}) }`)).code === "CONFLICT", "manager : plus de suppression après acceptation");
  ok((await gql(C.mgrA, `mutation { receiveOrder(id: ${oid}, items: []) { id } }`)).code === "CONFLICT", "réception impossible avant l'expédition");
  ok((await gql(C.kitchen, `mutation { shipOrder(id: ${oid}) { status } }`)).data?.shipOrder.status === "EN_LIVRAISON", "cuisine : expédition");
  const rec = await gql(C.mgrA, `mutation { receiveOrder(id: ${oid}, items: [{ itemId: ${o.items[0].id}, qty: 6 }]) { status events { action message } } }`);
  ok(rec.data?.receiveOrder.status === "RECUE", "manager : réception");
  const acts = rec.data?.receiveOrder.events.map((e) => e.action) ?? [];
  ok(["CREATED", "UPDATED", "VALIDATED", "ACCEPTED", "SHIPPED", "RECEIVED"].every((a) => acts.includes(a)), "traçabilité : chaque étape est inscrite", acts.join(","));
  ok(/écart/i.test(rec.data?.receiveOrder.events.at(-1)?.message ?? ""), "traçabilité : l'écart de réception est noté");
  ok((await gql(C.admin, `mutation { deleteOrder(id: ${oid}) }`)).data?.deleteOrder === true, "direction : suppression d'une commande terminée");
  const trace = (await sql(`SELECT message FROM order_events WHERE action = 'DELETED' AND actor_id = $1 ORDER BY id DESC LIMIT 1`, [ids.admin]))[0]?.message ?? "";
  ok(trace.includes(o.code), "la suppression laisse une trace durable avec le contenu");

  // ───────────────────────── 4. injections ─────────────────────────
  group("Injections et entrées hostiles");
  const before = (await sql(`SELECT count(*)::int AS n FROM users`))[0].n;
  for (const payload of ["' OR '1'='1", "'; DROP TABLE users; --", "%' UNION SELECT password_hash FROM users --", "\\", "%_%", "\u0000", "a".repeat(5000)]) {
    const r = await gql(C.admin, `query($s: String) { orders(filter: { search: $s, limit: 5 }) { id } }`, { s: payload });
    ok(r.error == null || !/syntax|pg_|relation|column/i.test(r.error), `recherche hostile neutralisée (${JSON.stringify(payload.slice(0, 22))})`, r.error);
  }
  ok((await sql(`SELECT count(*)::int AS n FROM users`))[0].n === before && (await sql(`SELECT to_regclass('users') AS t`))[0].t === "users", "la table des comptes est intacte");
  const inj = await gql(C.admin, `query($d: [String!]) { dashboard(dates: $d) { kpis { ordersToday } } }`, { d: ["2026-11-15'); DROP TABLE orders; --", "pas-une-date"] });
  ok(inj.error == null && inj.data?.dashboard, "dates hostiles ignorées par le tableau de bord");
  const far = await gql(C.admin, `query($d: [String!]) { dashboard(dates: $d) { kpis { ordersToday } } }`, { d: Array.from({ length: 400 }, (_, i) => `2025-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`) });
  ok(far.error == null || /trop longue/i.test(far.error), "période démesurée bornée");
  const name = await gql(C.admin, `mutation($n: String!) { saveArticle(input: { kind: "PRODUIT", category: "Test", name: $n, unit: "u", sizes: [], icon: "x" }) { id name } }`, { n: `ZZ-TEST-<b>${"x".repeat(200)}` });
  ok(name.error != null, "nom d'article trop long refusé");
  ok((await gql(C.admin, `mutation { setDeadline(pointId: ${pA.id}, time: "25:99") { id } }`)).error != null, "heure invalide refusée");
  ok((await gql(C.admin, `mutation { saveUser(input: { fullName: "T", username: "test.court", password: "123", role: "EMPLOYEE", pointId: ${pA.id}, departmentId: ${deptA.id} }) { id } }`)).error != null, "mot de passe trop court refusé");

  // ───────────────────────── 5. requêtes abusives ─────────────────────────
  group("Requêtes abusives et forgées");
  const deep = `{ points { departments { __typename ${"... on Department { __typename ".repeat(1)} } ${"}".repeat(1)} } } }`;
  void deep;
  const bomb = `{ ${Array.from({ length: 400 }, (_, i) => `a${i}: dashboard { kpis { ordersToday } }`).join(" ")} }`;
  const b = await gql(C.admin, bomb);
  ok(b.code === "QUERY_TOO_COMPLEX" || b.status === 413 || (b.error && !b.data), "400 alias dans une requête : refusé avant exécution", b.error);
  const batch = await post("/api/graphql", [{ query: "{ me { id } }" }, { query: "{ me { id } }" }], C.admin);
  ok(batch.status >= 400 || !Array.isArray(await batch.json().catch(() => null)), "requêtes groupées (batch) refusées");
  const big = await post("/api/graphql", { query: "{ me { id } }", variables: { x: "y".repeat(300_000) } }, C.admin);
  ok(big.status === 413 || big.status >= 400, "corps démesuré refusé", String(big.status));
  const csrf = await post("/api/graphql", { query: `mutation { deleteOrder(id: 1) }` }, C.admin, { origin: "https://site-pirate.example" });
  ok(csrf.status === 403, "requête forgée depuis un autre site (CSRF) refusée");
  const csrfLogin = await post("/api/auth/login", { username: "test.admin", password: PW }, null, { origin: "https://site-pirate.example" });
  ok(csrfLogin.status === 403, "connexion depuis un autre site refusée");
  const get = await fetch(`${BASE}/api/graphql?query=${encodeURIComponent("mutation { deleteOrder(id: 1) }")}`, { headers: { cookie: C.admin, accept: "application/json" } });
  const gj = await get.json().catch(() => ({}));
  ok(get.status >= 400 || gj.errors, "mutation par simple lien (GET) refusée");
  const page = await fetch(BASE + "/login");
  const h = page.headers;
  ok(h.get("x-frame-options") === "DENY" && h.get("x-content-type-options") === "nosniff", "en-têtes anti-détournement de clic et anti-MIME");
  ok(!h.get("x-powered-by"), "la technologie du serveur n'est pas annoncée");
  ok((await fetch(BASE + "/.env.local")).status === 404 && (await fetch(BASE + "/db/schema.sql")).status === 404 && (await fetch(BASE + "/certs/key.pem")).status === 404, "fichiers sensibles (.env, schéma, clé) non servis");
  ok(/no-store/.test((await post("/api/graphql", { query: "{ me { id } }" }, C.admin)).headers.get("cache-control") ?? ""), "réponses de l'API non mises en cache");

  // ───────────────────────── 6. sessions ─────────────────────────
  group("Sessions");
  const tmp = await mk("test.session", "EMPLOYEE", pA.id, deptA.id);
  const s1 = (await login("test.session")).cookie;
  ok((await gql(s1, "{ me { id } }")).data?.me?.id === tmp, "session ouverte");
  const NEW = PW + "-nouveau";
  ok((await gql(s1, `mutation($c: String!, $n: String!) { changePassword(current: $c, next: $n) }`, { c: "faux", n: NEW })).error != null, "changement de mot de passe : ancien mot de passe exigé");
  ok((await gql(s1, `mutation($c: String!, $n: String!) { changePassword(current: $c, next: $n) }`, { c: PW, n: NEW })).data?.changePassword === true, "changement de mot de passe");
  ok((await gql(s1, "{ me { id } }")).data?.me == null, "l'ancienne session est invalidée après le changement");
  ok((await login("test.session", PW)).status === 401 && (await login("test.session", NEW)).status === 200, "seul le nouveau mot de passe fonctionne");
  const s2 = (await login("test.session", NEW)).cookie;
  await gql(C.admin, `mutation { saveUser(input: { id: ${tmp}, fullName: "Test EMPLOYEE", username: "test.session", role: "EMPLOYEE", pointId: ${pA.id}, departmentId: ${deptA.id}, active: false }) { id } }`);
  ok((await gql(s2, "{ me { id } }")).data?.me == null, "compte désactivé : accès coupé immédiatement");
  ok((await login("test.session", NEW)).status === 401, "compte désactivé : connexion refusée");
  const out = await post("/api/auth/logout", {}, C.empB);
  ok(/rc_session=;/.test(out.headers.get("set-cookie") ?? ""), "déconnexion : cookie effacé");

  // ───────────────────────── 7. correctifs issus de l'audit ─────────────────────────
  group("Correctifs de l'audit de sécurité");
  const evil = { origin: "https://site-pirate.example" };
  const getEvil = await fetch(`${BASE}/api/graphql?query=${encodeURIComponent("{ users { username } }")}`, { headers: { cookie: C.admin, ...evil } });
  ok(getEvil.status === 403, "lecture (GET) depuis une autre origine refusée");
  ok(!getEvil.headers.get("access-control-allow-origin") && !getEvil.headers.get("access-control-allow-credentials"), "aucun en-tête CORS : une autre origine ne peut pas lire l'API");
  const pre = await fetch(`${BASE}/api/graphql`, { method: "OPTIONS", headers: { ...evil, "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-forwarded-host" } });
  ok(!pre.headers.get("access-control-allow-origin"), "pré-vérification CORS d'une autre origine non accordée");
  const xfh = await post("/api/graphql", { query: "{ me { id } }" }, C.admin, { ...evil, "x-forwarded-host": "site-pirate.example" });
  ok(xfh.status === 403, "X-Forwarded-Host falsifié : l'origine reste refusée");
  const sse = await fetch(`${BASE}/api/graphql?query=${encodeURIComponent("subscription { liveEvent { id } }")}`, { headers: { cookie: C.admin, accept: "text/event-stream", ...evil } });
  ok(sse.status === 403, "flux temps réel depuis une autre origine refusé");
  await sse.body?.cancel().catch(() => {});
  // corps envoyé par morceaux, sans Content-Length
  const chunk = "x".repeat(64_000);
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"query":"{ me { id } }","variables":{"x":"')); for (let i = 0; i < 6; i++) c.enqueue(new TextEncoder().encode(chunk)); c.enqueue(new TextEncoder().encode('"}}')); c.close(); } });
  const chunked = await fetch(`${BASE}/api/graphql`, { method: "POST", headers: { "content-type": "application/json", cookie: C.admin }, body: stream, duplex: "half" }).catch(() => ({ status: 0 }));
  ok(chunked.status === 413 || chunked.status === 0, "corps démesuré envoyé par morceaux (sans Content-Length) refusé", String(chunked.status));
  const bigLogin = await post("/api/auth/login", { username: "test.admin", password: "x".repeat(50_000) });
  ok(bigLogin.status >= 400 && bigLogin.status !== 401, "connexion : corps démesuré refusé avant toute vérification", String(bigLogin.status));
  const amp = await gql(C.kitchen, `{ orders(filter: { limit: 300 }) { ${Array.from({ length: 100 }, (_, i) => `e${i}: events { id }`).join(" ")} } }`);
  ok(amp.code === "QUERY_TOO_COMPLEX", "amplification par alias répétés (300 commandes × 100 fois le même champ) refusée avant exécution", amp.error ?? "exécutée");
  const few = await gql(C.kitchen, `{ orders(filter: { limit: 300 }) { a: events { id } b: events { id } c: events { id } } }`);
  ok(few.data != null, "une requête normale avec quelques alias reste acceptée", few.error);
  ok((await post("/api/graphql", { query: "{ me { id } }", variables: { n: "a\u0000b" } }, C.admin)).status >= 400, "octet nul refusé");
  const badDates = await gql(C.admin, `query($d: [String!]) { todayStatus(dates: $d) { state } dashboard(dates: $d) { kpis { ordersToday } } }`, { d: ["2026-02-30", "0000-01-01", "9999-99-99"] });
  ok(badDates.error == null, "dates impossibles (30 février, an 0) ignorées sans erreur", badDates.error);
  ok(denied(await gql(C.mgrA, `mutation { saveArticle(input: { kind: "PRODUIT", category: "Test", name: "ZZ-TEST-mgr", unit: "u", sizes: [], icon: "x" }) { id } }`)), "manager : ne peut plus modifier le catalogue commun aux restaurants");
  ok(((await gql(C.kitchen, "{ todayStatus { state } }")).data?.todayStatus ?? [1]).length === 0, "cuisine : état des commandes non validées masqué");

  // Face ID lié à l'appareil
  const desc = Array.from({ length: 128 }, (_, i) => Math.sin(i * 7.3) * 0.2);
  const noPw = await gql(C.emp, `mutation($d: [Float!]!) { enrollFace(descriptor: $d, password: "faux-mot-de-passe") }`, { d: desc });
  ok(noPw.error != null, "enregistrer un visage exige le mot de passe (une session empruntée ne suffit pas)");
  ok((await gql(C.emp, `mutation($d: [Float!]!, $p: String!) { enrollFace(descriptor: $d, password: $p) }`, { d: desc, p: PW })).data?.enrollFace === true, "enregistrement du visage avec le mot de passe");
  ok((await post("/api/auth/face", { descriptor: desc })).status === 401, "Face ID : le bon visage SANS appareil de confiance est refusé (une photo ne suffit plus)");
  const dev = (await login("test.employee")).device;
  ok(!!dev, "la connexion par mot de passe marque l'appareil comme étant de confiance");
  ok((await post("/api/auth/face", { descriptor: desc }, dev)).status === 200, "Face ID : accepté sur l'appareil de confiance");
  const devB = (await login("test.employee.b")).device;
  ok((await post("/api/auth/face", { descriptor: desc }, devB)).status === 401, "Face ID : refusé sur l'appareil de quelqu'un d'autre");
  ok((await post("/api/auth/face", { descriptor: desc }, "rc_device=eyJhbGciOiJIUzI1NiJ9.eyJ1IjpbMV19.faux")).status === 401, "Face ID : jeton d'appareil falsifié refusé");

  // mot de passe provisoire
  const prov = await login("test.escalade", "motdepasse9");
  ok(prov.status === 200 && (await gql(prov.cookie, "{ orders { id } }")).code === "PASSWORD_CHANGE_REQUIRED", "compte créé par un tiers : rien n'est accessible avant le changement du mot de passe provisoire");
  ok((await gql(prov.cookie, `mutation { changePassword(current: "motdepasse9", next: "${PW}-def") }`)).data?.changePassword === true, "changement du mot de passe provisoire");
  const after = await login("test.escalade", `${PW}-def`);
  ok((await gql(after.cookie, "{ orders { id } }")).error == null, "accès normal après le changement");

  // flux temps réel coupé quand le compte est désactivé
  // mots de passe consultables : la direction pour tous, un manager pour ses employés, personne d'autre
  const reveal = (c, id) => gql(c, `mutation { revealPassword(userId: ${id}) }`);
  ok((await reveal(C.admin, ids.emp)).data?.revealPassword === PW, "direction : voit le mot de passe d'un employé (copie créée à la connexion)");
  ok((await reveal(C.mgrA, ids.emp)).data?.revealPassword === PW, "manager : voit le mot de passe de son employé");
  ok(denied(await reveal(C.mgrA, ids.empB)) && denied(await reveal(C.mgrA, ids.mgrB)) && denied(await reveal(C.mgrA, ids.admin)), "manager : pas les mots de passe d'un autre point, d'un manager ou de la direction");
  ok(denied(await reveal(C.emp, ids.emp)) && denied(await reveal(C.kitchen, ids.emp)) && denied(await reveal(null, ids.emp)), "employé, cuisine, anonyme : consultation refusée");
  const neverSeen = await mk("test.jamais", "EMPLOYEE", pA.id, deptA.id);
  ok((await reveal(C.admin, neverSeen)).data?.revealPassword === null && (await reveal(C.admin, neverSeen)).error == null, "compte jamais connecté : mot de passe inconnu, sans erreur");
  await gql(C.admin, `mutation { saveUser(input: { id: ${neverSeen}, fullName: "Test EMPLOYEE", username: "test.jamais", password: "nouveau-secret-42", role: "EMPLOYEE", pointId: ${pA.id}, departmentId: ${deptA.id} }) { id } }`);
  ok((await reveal(C.mgrA, neverSeen)).data?.revealPassword === "nouveau-secret-42", "mot de passe redéfini : la nouvelle valeur est consultable");
  const stored = (await sql(`SELECT password_enc FROM users WHERE id = $1`, [neverSeen]))[0].password_enc;
  ok(stored.startsWith("v1.") && !stored.includes("nouveau-secret-42"), "la copie est chiffrée en base, jamais en clair");
  ok((await gql(C.admin, `{ users { id fullName } }`)).error == null && (await gql(C.admin, `{ users { passwordEnc } }`)).error != null, "la copie n'est exposée par aucune requête de liste");

  const sid = await mk("test.stream", "EMPLOYEE", pA.id, deptA.id);
  const sc = (await login("test.stream")).cookie;
  const ctl = new AbortController();
  let leaked = 0;
  const live = await fetch(`${BASE}/api/graphql?query=${encodeURIComponent("subscription { liveEvent { id action } }")}`, { headers: { cookie: sc, accept: "text/event-stream" }, signal: ctl.signal });
  (async () => { try { const dec = new TextDecoder(); for await (const c of live.body) if (dec.decode(c).includes("event: next")) leaked++; } catch {} })();
  await new Promise((r) => setTimeout(r, 5600));
  await sql(`UPDATE users SET active = FALSE, session_version = session_version + 1 WHERE id = $1`, [sid]);
  const o2 = (await gql(C.emp, `mutation($i: [OrderItemInput!]!, $d: [Int!]) { createOrder(input: { kind: "PRODUIT", items: $i, declinedArticleIds: $d }) { id } }`, { i: [{ articleId: a1.id, qty: 1 }], d: catalog.slice(1).map((a) => a.id) })).data?.createOrder;
  await new Promise((r) => setTimeout(r, 1500));
  ctl.abort();
  ok(!!o2 && leaked === 0, "flux temps réel : plus aucun événement après désactivation du compte", `reçus : ${leaked}`);
  if (o2) await gql(C.admin, `mutation { deleteOrder(id: ${o2.id}) }`);

  // changer de mot de passe efface le visage enregistré
  await gql(C.emp, `mutation { changePassword(current: "${PW}", next: "${PW}-emp") }`);
  ok((await sql(`SELECT face_descriptor FROM users WHERE id = $1`, [ids.emp]))[0].face_descriptor == null, "changer de mot de passe efface le visage enregistré");

  // ───────────────────────── réclamations ─────────────────────────
  group("Réclamations (vers la direction)");
  {
    // le test précédent a changé le mot de passe de l'employé : nouvelle session
    const emp = (await login("test.employee", `${PW}-emp`)).cookie;
    const F = `id code status category priority subject message response authorId authorName orderCode unseen`;
    const mk = (cookie, input) => gql(cookie, `mutation($input: ComplaintInput!) { createComplaint(input: $input) { ${F} } }`, { input });
    const base = { category: "LIVRAISON", subject: "Livraison incomplète", message: "Il manque deux cartons dans la livraison de ce matin." };
    const c1 = await mk(emp, { ...base, priority: "URGENTE" });
    ok(c1.data?.createComplaint?.status === "EN_ATTENTE" && /^REC-\d{6}-\d{4,}$/.test(c1.data.createComplaint.code), "un employé envoie une réclamation (code REC-…)", c1.error);
    const id1 = c1.data?.createComplaint?.id;
    ok((await mk(C.mgrA, { ...base, category: "MATERIEL", subject: "Four en panne" })).data?.createComplaint != null, "un manager peut réclamer");
    const ck = await mk(C.kitchen, { ...base, category: "EQUIPE", subject: "Planning" });
    ok(ck.data?.createComplaint != null, "la cuisine peut réclamer");
    ok(denied(await mk(C.admin, base)), "la direction ne s'écrit pas à elle-même");
    ok(denied(await mk(null, base)), "réclamation refusée sans session");
    ok((await mk(emp, { ...base, category: "PIRATE" })).error != null, "catégorie inconnue refusée");
    ok((await mk(emp, { ...base, message: "court" })).error != null, "détail trop court refusé");
    ok((await mk(emp, { ...base, subject: "x".repeat(200) })).error != null, "objet trop long refusé");
    const inj = await mk(emp, { ...base, subject: "'); DROP TABLE complaints; --", message: "<script>alert(1)</script> test d'injection" });
    ok(inj.data?.createComplaint?.subject === "'); DROP TABLE complaints; --" && (await sql(`SELECT count(*)::int n FROM complaints`))[0].n > 0, "injection SQL stockée comme simple texte");
    const foreign = (await sql(`SELECT id FROM orders WHERE department_id <> $1 AND point_id <> $2 LIMIT 1`, [deptA.id, pA.id]))[0];
    if (foreign) ok((await mk(emp, { ...base, orderId: foreign.id })).error != null, "impossible de rattacher la commande d'un autre restaurant");

    const list = (cookie) => gql(cookie, `{ complaints { ${F} } complaintCounts { pending unseen } }`);
    const lEmp = await list(emp), lEmpB = await list(C.empB), lMgr = await list(C.mgrA), lAdm = await list(C.admin);
    ok(lEmp.data?.complaints.every((c) => c.authorId === ids.emp) && lEmp.data.complaints.some((c) => c.id === id1), "l'employé ne voit que ses réclamations");
    ok(lEmpB.data?.complaints.length === 0, "un autre employé n'en voit aucune");
    ok(lMgr.data?.complaints.every((c) => c.authorId === ids.mgrA), "le manager ne voit pas celles de ses employés (direct à la direction)");
    ok([id1, ck.data?.createComplaint?.id].every((id) => lAdm.data?.complaints.some((c) => c.id === id)), "la direction les voit toutes");
    ok(lAdm.data?.complaints[0]?.priority === "URGENTE" || lAdm.data?.complaints.find((c) => c.status === "EN_ATTENTE")?.priority === "URGENTE", "les urgentes en tête de liste");
    ok(lAdm.data?.complaintCounts.pending >= 4 && lEmp.data?.complaintCounts.pending === 2, "compteurs « à traiter » corrects");

    const ans = (cookie, id, accept, response) => gql(cookie, `mutation($id: Int!, $accept: Boolean!, $response: String) { answerComplaint(id: $id, accept: $accept, response: $response) { ${F} } }`, { id, accept, response });
    ok(denied(await ans(emp, id1, true, "ok")), "un employé ne peut pas répondre");
    ok(denied(await ans(C.mgrA, id1, true, "ok")), "un manager ne peut pas répondre");
    ok((await ans(C.admin, id1, false, "")).error != null, "refus sans explication refusé");
    const a1 = await ans(C.admin, id1, true, "Nous renvoyons les cartons cet après-midi.");
    ok(a1.data?.answerComplaint?.status === "ACCEPTEE" && a1.data.answerComplaint.response.includes("cartons"), "la direction accepte avec une réponse", a1.error);
    ok((await ans(C.admin, id1, false, "trop tard")).error != null, "une réclamation ne reçoit qu'une seule réponse");
    const a2 = await ans(C.admin, inj.data?.createComplaint?.id, false, "Sans objet.");
    ok(a2.data?.answerComplaint?.status === "REFUSEE", "la direction refuse avec un motif");
    const after = await list(emp);
    ok(after.data?.complaints.find((c) => c.id === id1)?.unseen === true && after.data.complaintCounts.unseen === 2, "l'auteur voit la réponse, marquée « non lue »");
    ok((await gql(C.empB, `mutation { seeComplaints }`)).data?.seeComplaints === 0, "marquer comme lu ne touche pas les réponses des autres");
    ok((await gql(emp, `mutation { seeComplaints }`)).data?.seeComplaints === 2 && (await list(emp)).data?.complaintCounts.unseen === 0, "réponses marquées comme lues");

    const cancel = (cookie, id) => gql(cookie, `mutation($id: Int!) { cancelComplaint(id: $id) }`, { id });
    ok((await cancel(emp, id1)).error != null, "impossible de retirer une réclamation déjà traitée");
    ok((await cancel(emp, ck.data?.createComplaint?.id)).error != null, "impossible de retirer la réclamation de quelqu'un d'autre");
    ok((await cancel(C.kitchen, ck.data?.createComplaint?.id)).data?.cancelComplaint === true, "l'auteur retire sa réclamation en attente");

    const evMgr = await gql(C.mgrA, `{ events(limit: 300) { action } }`);
    ok(evMgr.data?.events.every((e) => !e.action.startsWith("COMPLAINT")), "le journal du manager ne montre pas les réclamations");
    const evAdm = await gql(C.admin, `{ events(limit: 300) { action } }`);
    ok(["COMPLAINT", "COMPLAINT_ACCEPTED", "COMPLAINT_REJECTED", "COMPLAINT_CANCELLED"].every((a) => evAdm.data?.events.some((e) => e.action === a)), "chaque étape est tracée pour la direction");
  }

  // ───────────────────────── rappels WhatsApp ─────────────────────────
  group("Rappels WhatsApp (numéro, heure limite personnelle)");
  {
    const save = (cookie, extra) => gql(cookie, `mutation($input: UserInput!) { saveUser(input: $input) { id phone orderDeadline } }`, { input: { id: ids.empB, fullName: "Test EMPLOYEE", username: "test.employee.b", role: "EMPLOYEE", pointId: pB.id, departmentId: deptB.id, ...extra } });
    const s1 = await save(C.admin, { phone: "+216 20 123 456", orderDeadline: "15:00" });
    ok(s1.data?.saveUser?.phone === "21620123456" && s1.data.saveUser.orderDeadline === "15:00", "direction : numéro et heure limite personnelle enregistrés", s1.error);
    ok((await save(C.admin, { phone: "20 123 456" })).data?.saveUser?.phone === "21620123456", "numéro à 8 chiffres : indicatif 216 ajouté");
    ok((await save(C.admin, { phone: "123" })).error != null, "numéro trop court refusé");
    ok((await save(C.admin, { orderDeadline: "25:99" })).error != null && (await save(C.admin, { orderDeadline: "15:00'; DROP TABLE users; --" })).error != null, "heure limite invalide refusée");
    const s2 = await save(C.mgrB, { orderDeadline: "09:00", phone: "+216 22 333 444" });
    ok(s2.data?.saveUser?.orderDeadline === "15:00" && s2.data.saveUser.phone === "21622333444", "manager : peut changer le numéro, pas l'heure limite");
    ok((await save(C.admin, {})).data?.saveUser?.phone === "21622333444", "une modification sans numéro ne l'efface pas");
    const test = (cookie, id) => gql(cookie, `mutation($id: Int!) { testWhatsApp(userId: $id) }`, { id });
    ok(denied(await test(C.mgrB, ids.empB)) && denied(await test(C.empB, ids.empB)) && denied(await test(null, ids.empB)), "essai WhatsApp réservé à la direction");
    ok((await test(C.admin, ids.emp)).error != null, "essai refusé sans numéro enregistré");
    ok((await test(C.admin, ids.empB)).data?.testWhatsApp === true && (await sql(`SELECT count(*)::int n FROM order_reminders WHERE user_id = $1 AND kind = 'TEST' AND status = 'PENDING'`, [ids.empB]))[0].n === 1, "essai mis en file pour le service de rappels");
    await sql(`DELETE FROM order_reminders WHERE user_id = $1`, [ids.empB]); // le service ne doit rien envoyer à ce faux numéro
    ok(denied(await gql(C.emp, `{ whatsappStatus { online } }`)) && (await gql(C.admin, `{ whatsappStatus { online session } }`)).data?.whatsappStatus != null, "état du service visible par la direction, pas par un employé");
    const cleared = await save(C.admin, { phone: "", orderDeadline: null });
    ok(cleared.data?.saveUser?.phone == null && cleared.data.saveUser.orderDeadline == null, "numéro et heure limite effaçables");
  }

  // ───────────────────────── départements de la Cuisine Centrale ─────────────────────────
  group("Départements de la Cuisine Centrale (répartition des commandes)");
  {
    const dep = (cookie, input) => gql(cookie, `mutation($input: DepartmentInput!) { saveDepartment(input: $input) { id name } }`, { input });
    const k1 = await dep(C.admin, { pointId: central.id, name: "ZZ-TEST-K1", icon: "🍳" });
    const k2 = await dep(C.admin, { pointId: central.id, name: "ZZ-TEST-K2", icon: "📦" });
    ok(k1.data?.saveDepartment?.id && k2.data?.saveDepartment?.id, "direction : deux départements créés dans la Cuisine Centrale", k1.error ?? k2.error);
    const K1 = k1.data?.saveDepartment?.id, K2 = k2.data?.saveDepartment?.id;
    ok(denied(await dep(C.mgrA, { pointId: central.id, name: "ZZ-TEST-K3", icon: "x" })) && denied(await dep(C.kitchen, { pointId: central.id, name: "ZZ-TEST-K3", icon: "x" })), "manager et cuisine ne créent pas de département");
    const art = (name, kd) => gql(C.admin, `mutation($input: ArticleInput!) { saveArticle(input: $input) { id kitchenDepartmentId } }`, { input: { kind: "PRODUIT", category: "ZZ-TEST-KC", name, unit: "kg", sizes: [], icon: "🧪", kitchenDepartmentId: kd } });
    const aA = await art("ZZ-TEST-KA", K1), aB = await art("ZZ-TEST-KB", K2);
    ok(aA.data?.saveArticle?.kitchenDepartmentId === K1 && aB.data?.saveArticle?.kitchenDepartmentId === K2, "un article est confié à un département de la cuisine", aA.error ?? aB.error);
    ok((await art("ZZ-TEST-KX", deptA.id)).error != null, "un département de point de vente n'est pas accepté comme département de cuisine");
    const link = (d, a) => gql(C.admin, `mutation($d: Int!, $a: Int!) { setDepartmentArticle(departmentId: $d, articleId: $a, enabled: true) }`, { d, a });
    ok((await link(K1, aA.data?.saveArticle?.id)).error != null, "un département de cuisine ne reçoit pas de liste d'articles à commander");
    await link(deptA.id, aA.data.saveArticle.id); await link(deptB.id, aB.data.saveArticle.id);
    // une commande par restaurant, chacune avec une seule ligne : l'une pour K1, l'autre pour K2
    const order = async (cookie, dept, articleId) => {
      const cat = (await gql(cookie, `query($d: Int) { catalog(kind: "PRODUIT", departmentId: $d) { id } }`, { d: dept })).data?.catalog ?? [];
      return gql(cookie, `mutation($i: [OrderItemInput!]!, $x: [Int!], $d: Int) { createOrder(input: { kind: "PRODUIT", departmentId: $d, items: $i, declinedArticleIds: $x }) { id status items { name kitchenDepartmentId kitchenDepartmentName } } }`, { i: [{ articleId, qty: 2 }], x: cat.filter((c) => c.id !== articleId).map((c) => c.id), d: dept });
    };
    const oA = await order(C.mgrA, deptA.id, aA.data.saveArticle.id), oB = await order(C.mgrB, deptB.id, aB.data.saveArticle.id);
    ok(oA.data?.createOrder?.status === "VALIDEE" && oB.data?.createOrder?.status === "VALIDEE", "commandes de test passées et validées", oA.error ?? oB.error);
    ok((await order(C.mgrA, K1, aA.data.saveArticle.id)).error != null, "impossible de commander au nom d'un département de la cuisine");
    const idA = oA.data?.createOrder?.id, idB = oB.data?.createOrder?.id;
    const seen = async (cookie, extra = "") => (await gql(cookie, `{ orders(filter: { limit: 300${extra} }) { id items { name kitchenDepartmentName } } production { name kitchenDepartmentId } }`)).data;
    const chef = await seen(C.kitchen);
    ok(chef?.orders.some((o) => o.id === idA) && chef.orders.some((o) => o.id === idB), "le chef (sans département) voit les deux commandes");
    ok(chef?.orders.find((o) => o.id === idA)?.items[0]?.kitchenDepartmentName === "ZZ-TEST-K1", "chaque ligne indique son département de cuisine");
    const kp = await gql(C.kitchen, `{ points { kind departments { id } } }`);
    ok(kp.data?.points.find((p) => p.kind === "CENTRALE")?.departments.some((d) => d.id === K1), "la cuisine voit les départements de son propre point (pour son filtre)");
    const only = await seen(C.kitchen, `, kitchenDepartmentId: ${K2}`);
    ok(only?.orders.some((o) => o.id === idB) && !only.orders.some((o) => o.id === idA), "filtre par département de cuisine");
    // la cuisine de test rejoint K1 : elle ne voit plus que ce qui concerne K1
    const move = (dept) => gql(C.admin, `mutation($input: UserInput!) { saveUser(input: $input) { id departmentId } }`, { input: { id: ids.kitchen, fullName: "Test KITCHEN", username: "test.kitchen", role: "KITCHEN", departmentId: dept } });
    ok((await move(deptA.id)).error != null, "un compte cuisine ne peut pas rejoindre un département de point de vente");
    ok((await move(K1)).data?.saveUser?.departmentId === K1, "un compte cuisine rejoint un département de la cuisine");
    const member = (await login("test.kitchen")).cookie;
    const m = await seen(member);
    ok(m?.orders.some((o) => o.id === idA) && !m.orders.some((o) => o.id === idB), "membre de K1 : seulement les commandes qui ont une ligne pour K1");
    ok((await gql(member, `query($id: Int!) { order(id: $id) { id } }`, { id: idB })).data?.order == null, "membre de K1 : la commande de K2 est introuvable par son numéro");
    ok(m?.production.length > 0 && m.production.every((l) => l.kitchenDepartmentId === K1), "membre de K1 : production limitée à son département");
    ok(chef?.production.some((l) => l.name === "ZZ-TEST-KA") && chef.production.some((l) => l.name === "ZZ-TEST-KB"), "chef : production de toute la cuisine");
    // répartition par catégorie
    const cat = (cookie, d) => gql(cookie, `mutation($d: Int) { setCategoryKitchen(kind: "PRODUIT", category: "ZZ-TEST-KC", departmentId: $d) }`, { d });
    ok(denied(await cat(C.mgrA, K2)) && denied(await cat(member, K2)), "répartition des catégories réservée à la direction");
    ok((await cat(C.admin, deptA.id)).error != null, "catégorie refusée pour un département de point de vente");
    ok((await cat(C.admin, K2)).data?.setCategoryKitchen === 2, "toute une catégorie confiée à un département");
    const after = await seen(member);
    ok(!after?.orders.some((o) => o.id === idA) && after?.production.length === 0, "après changement, K1 ne voit plus ces lignes");
    const cats = await gql(C.admin, `{ kitchenCategories { kind category articles kitchenDepartmentId mixed } }`);
    ok(cats.data?.kitchenCategories.find((c) => c.category === "ZZ-TEST-KC")?.kitchenDepartmentId === K2, "la direction voit qui prépare chaque catégorie");
    const st = await gql(C.mgrA, `{ todayStatus { departmentId } }`);
    ok(st.data?.todayStatus.every((d) => d.departmentId !== K1 && d.departmentId !== K2), "les départements de cuisine ne sont pas attendus pour la commande du jour");
    await move(null); // retour à « toute la cuisine » pour la suite des tests
    C.kitchen = (await login("test.kitchen")).cookie;
  }

  // ───────────────────────── stock de la Cuisine Centrale ─────────────────────────
  group("Stock, factures et transformations");
  ok(denied(await gql(C.mgrA, "{ stockItems { id } }")), "manager : stock de la cuisine refusé");
  const mkItem = async (name, unit, links = []) => (await gql(C.kitchen, `mutation($i: StockItemInput!) { saveStockItem(input: $i) { id links { articleId perUnit } } }`, { i: { name, unit, links } })).data?.saveStockItem.id;
  const sRaw = await mkItem("ZZ-TEST-escalope", "kg"), sFin = await mkItem("ZZ-TEST-brochette", "pièce", [{ articleId: a1.id, perUnit: 1 }]);
  ok(!!sRaw && !!sFin, "cuisine : création d'articles de stock");
  const sInv = (n, qty, price) => gql(C.kitchen, `mutation($i: InvoiceInput!) { saveInvoice(input: $i) { id total } }`, { i: { number: n, supplier: "ZZ-TEST-fournisseur", date: "2026-11-10", lines: [{ stockItemId: sRaw, qty, unitPrice: price }] } });
  const sF1 = await sInv("T-1", 10, 20);
  ok(sF1.data?.saveInvoice.total === 200, "facture : total calculé (10 kg × 20 DT)");
  ok((await sInv("T-1", 1, 1)).error != null, "facture en double (même fournisseur, même numéro) refusée");
  await sInv("T-2", 10, 30);
  const sQty = async (id) => (await gql(C.kitchen, "{ stockItems { id quantity avgCost value } }")).data.stockItems.find((x) => x.id === id);
  ok((await sQty(sRaw)).quantity === 20 && (await sQty(sRaw)).avgCost === 25, "facture : stock +20 kg et coût moyen pondéré 25 DT");
  ok((await sInv("T-3", -5, 1)).error != null && (await gql(C.kitchen, `mutation($i: InvoiceInput!) { saveInvoice(input: $i) { id } }`, { i: { number: "T-4", supplier: "x", date: "2026-02-30", lines: [{ stockItemId: sRaw, qty: 1, unitPrice: 1 }] } })).error != null, "facture : quantité négative et date impossible refusées");
  const sRec = (await gql(C.kitchen, `mutation { saveRecipe(inputItemId: ${sRaw}, outputItemId: ${sFin}, ratio: 12) { id } }`)).data?.saveRecipe.id;
  ok((await gql(C.kitchen, `mutation { transformStock(recipeId: ${sRec}, inputQty: 500, outputQty: 10, date: "2026-11-11") }`)).code === "CONFLICT", "transformation : refusée si la matière manque");
  ok((await gql(C.kitchen, `mutation { transformStock(recipeId: ${sRec}, inputQty: 4, outputQty: 50, date: "2026-11-11") }`)).data?.transformStock === true, "transformation : 4 kg → 50 brochettes");
  ok((await sQty(sRaw)).quantity === 16 && (await sQty(sFin)).quantity === 50 && (await sQty(sFin)).avgCost === 2, "transformation : stocks mis à jour, prix de revient 2 DT la brochette");
  const sTwo = await Promise.all([1, 2].map(() => gql(C.kitchen, `mutation { transformStock(recipeId: ${sRec}, inputQty: 10, outputQty: 100, date: "2026-11-11") }`)));
  ok(sTwo.filter((r) => r.data).length === 1 && (await sQty(sRaw)).quantity === 6, "deux transformations simultanées : le stock ne passe pas sous zéro");
  // livraison → sortie de stock automatique
  const sOrd = (await gql(C.mgrA, `mutation($i: [OrderItemInput!]!) { createOrder(input: { kind: "PRODUIT", departmentId: ${deptA.id}, items: $i }) { id } }`, { i: [{ articleId: a1.id, qty: 30 }] })).data?.createOrder;
  await gql(C.kitchen, `mutation { acceptOrder(id: ${sOrd.id}) { id } }`);
  await gql(C.kitchen, `mutation { shipOrder(id: ${sOrd.id}) { id } }`);
  ok((await sQty(sFin)).quantity === 120, "livraison d'une commande : 30 brochettes sorties du stock automatiquement", String((await sQty(sFin)).quantity));
  // un article de stock relié à plusieurs articles du catalogue, avec un rendement : 12 pièces = 1 kg
  const multi = await gql(C.kitchen, `mutation($i: StockItemInput!) { saveStockItem(input: $i) { links { articleId perUnit } } }`, { i: { id: sRaw, name: "ZZ-TEST-escalope", unit: "kg", links: [{ articleId: a1.id, perUnit: 12 }, ...(a2 ? [{ articleId: a2.id, perUnit: 8 }] : [])] } });
  ok(multi.data?.saveStockItem.links.length === (a2 ? 2 : 1), "article de stock relié à plusieurs articles du catalogue, chacun avec son rendement");
  const sBefore = (await sQty(sRaw)).quantity;
  const so2 = (await gql(C.mgrA, `mutation($i: [OrderItemInput!]!) { createOrder(input: { kind: "PRODUIT", departmentId: ${deptA.id}, items: $i }) { id } }`, { i: [{ articleId: a1.id, qty: 30 }] })).data?.createOrder;
  await gql(C.kitchen, `mutation { acceptOrder(id: ${so2.id}) { id } }`);
  await gql(C.kitchen, `mutation { shipOrder(id: ${so2.id}) { id } }`);
  ok(Math.abs(sBefore - (await sQty(sRaw)).quantity - 2.5) < 0.001, "livraison de 30 pièces à 12 par kg : 2,5 kg sortis du stock", String(sBefore - (await sQty(sRaw)).quantity));
  await gql(C.admin, `mutation { deleteOrder(id: ${so2.id}) }`);
  ok((await gql(C.kitchen, `mutation($i: StockItemInput!) { saveStockItem(input: $i) { id } }`, { i: { id: sRaw, name: "ZZ-TEST-escalope", unit: "kg", links: [{ articleId: a1.id, perUnit: 0 }] } })).error != null, "rendement nul refusé");
  ok((await gql(C.kitchen, `mutation { deleteInvoice(id: ${sF1.data.saveInvoice.id}) }`)).code === "CONFLICT", "annulation de facture refusée si la marchandise est déjà consommée");
  ok((await gql(C.kitchen, `mutation { adjustStock(itemId: ${sRaw}, quantity: 5.5, note: "test") { quantity } }`)).data?.adjustStock.quantity === 5.5, "inventaire : quantité corrigée");
  const invAll = await gql(C.kitchen, `mutation($l: [InventoryLineInput!]!) { inventoryStock(lines: $l, note: "test") }`, { l: [{ itemId: sRaw, quantity: 5.5 }, { itemId: sFin, quantity: 88 }] });
  ok(invAll.data?.inventoryStock === 1 && (await sQty(sFin)).quantity === 88 && (await sQty(sRaw)).quantity === 5.5, "inventaire complet : seuls les écarts sont corrigés (1 sur 2)", invAll.error);
  ok((await gql(C.kitchen, `mutation($l: [InventoryLineInput!]!) { inventoryStock(lines: $l) }`, { l: [{ itemId: sRaw, quantity: 1 }, { itemId: 99999999, quantity: 1 }] })).error != null && (await sQty(sRaw)).quantity === 5.5, "inventaire complet : tout ou rien si une ligne est invalide");
  const sMv = (await gql(C.kitchen, `{ stockMovements(itemId: ${sFin}) { kind qty balanceAfter } }`)).data.stockMovements;
  ok(sMv[0].kind === "INVENTAIRE" && sMv[0].qty === -2 && sMv[0].balanceAfter === 88, "journal du stock : chaque mouvement avec son solde");
  await gql(C.admin, `mutation { deleteOrder(id: ${sOrd.id}) }`);
  const direct = await gql(C.kitchen, `mutation($i: InvoiceInput!) { saveInvoice(input: $i) { lines { name unit qty } } }`, { i: { number: "T-9", supplier: "ZZ-TEST-fournisseur", date: "2026-11-12", lines: [{ newName: "ZZ-TEST-farine", newUnit: "kg", qty: 50, unitPrice: 1.2 }, { newName: "zz-test-FARINE", newUnit: "kg", qty: 10, unitPrice: 1.2 }] } });
  const farine = (await gql(C.kitchen, "{ stockItems { name quantity } }")).data.stockItems.filter((x) => x.name.toLowerCase() === "zz-test-farine");
  ok(direct.error == null && farine.length === 1 && farine[0].quantity === 60, "facture directe : l'article absent du stock est créé une seule fois et reçoit les quantités", direct.error);
  await sql(`DELETE FROM invoices WHERE supplier LIKE 'ZZ-TEST-%'`);
  await sql(`DELETE FROM stock_items WHERE name LIKE 'ZZ-TEST-%'`);

  // ───────────────────────── 8. charge ─────────────────────────
  if (LOAD) {
    group("Charge");
    const run = async (n, conc, fn) => {
      const times = [];
      let errors = 0, i = 0;
      const t0 = performance.now();
      await Promise.all(Array.from({ length: conc }, async () => {
        while (i < n) {
          i++;
          const t = performance.now();
          try { if (!(await fn())) errors++; } catch { errors++; }
          times.push(performance.now() - t);
        }
      }));
      times.sort((a, b) => a - b);
      return { rps: Math.round((n / (performance.now() - t0)) * 1000), p50: Math.round(times[Math.floor(n * 0.5)]), p95: Math.round(times[Math.floor(n * 0.95)]), max: Math.round(times.at(-1)), errors };
    };
    const dashQ = `{ dashboard { kpis { ordersToday pendingValidation } byPoint { pointName ordersToday } perDay { day count } topArticles { name lines } } todayStatus { departmentName state } }`;
    const d = await run(400, 40, async () => (await gql(C.admin, dashQ)).data != null);
    console.log(`    tableau de bord : 400 requêtes, 40 en parallèle → ${d.rps}/s · médiane ${d.p50} ms · p95 ${d.p95} ms · max ${d.max} ms · erreurs ${d.errors}`);
    ok(d.errors === 0 && d.p95 < 2500, "tableau de bord sous charge : aucune erreur, p95 < 2,5 s");
    const l = await run(600, 60, async () => (await gql(C.mgrA, `{ orders(filter: { limit: 100 }) { id code status items { name qtyRequested } } orderCounts { status count } }`)).data != null);
    console.log(`    liste des commandes : 600 requêtes, 60 en parallèle → ${l.rps}/s · médiane ${l.p50} ms · p95 ${l.p95} ms · max ${l.max} ms · erreurs ${l.errors}`);
    ok(l.errors === 0 && l.p95 < 2500, "liste des commandes sous charge : aucune erreur, p95 < 2,5 s");
    // 80 écrans connectés au temps réel reçoivent-ils tous un événement ?
    const ctrl = new AbortController();
    let got = 0;
    const streams = await Promise.all(Array.from({ length: 80 }, async () => {
      const r = await fetch(`${BASE}/api/graphql?query=${encodeURIComponent("subscription { liveEvent { id action } }")}`, { headers: { cookie: C.admin, accept: "text/event-stream" }, signal: ctrl.signal });
      (async () => { try { const dec = new TextDecoder(); for await (const chunk of r.body) if (dec.decode(chunk).includes("event: next")) { got++; break; } } catch {} })();
      return r.status;
    }));
    await new Promise((r) => setTimeout(r, 1200));
    await gql(C.admin, `mutation { setDeadline(pointId: ${pA.id}, time: "${(await sql(`SELECT to_char(order_deadline,'HH24:MI') t FROM points WHERE id=$1`, [pA.id]))[0].t}") { id } }`);
    await new Promise((r) => setTimeout(r, 2500));
    ctrl.abort();
    console.log(`    temps réel : ${streams.filter((s) => s === 200).length}/80 connexions ouvertes, ${got}/80 ont reçu l'événement`);
    ok(got === 80, "80 écrans en temps réel reçoivent l'événement");
    const pool = (await sql(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database()`))[0].n;
    console.log(`    connexions PostgreSQL ouvertes après la charge : ${pool}`);
    ok(pool <= 30, "le nombre de connexions à la base reste borné");
  }
} catch (e) {
  failures.push(`${section} › erreur inattendue : ${e.message}`);
  console.error(e);
} finally {
  await cleanup();
  await restoreStock().catch((e) => console.error("Stock non restauré :", e.message));
  await db.end();
}

console.log(`\n${"═".repeat(60)}\n  ${pass} tests réussis, ${failures.length} en échec  (${BASE})`);
for (const f of failures) console.log(`  ✘ ${f}`);
process.exit(failures.length ? 1 : 0);
