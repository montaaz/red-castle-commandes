// Données FICTIVES pour tester : noms réalistes sur les comptes + 14 jours de commandes dans tous les statuts.
//   npm run db:demo     → ajoute les données de test (refuse si des commandes existent déjà)
//   npm run db:reset    → efface tout et revient aux données de départ (sans commandes)
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(
  readFileSync(join(root, ".env.local"), "utf8").split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const TZ = env.APP_TIMEZONE || "Africa/Tunis";
const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

if ((await q("SELECT count(*)::int AS n FROM orders"))[0].n > 0) {
  console.log("✖ Des commandes existent déjà. Lancez `npm run db:reset` d'abord si vous voulez repartir de zéro.");
  await db.end();
  process.exit(1);
}

// générateur pseudo-aléatoire fixe : les mêmes données à chaque lancement
let seed = 20261115;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[int(0, arr.length - 1)];
const shuffle = (arr) => arr.map((v) => [rnd(), v]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// ── noms fictifs ──
const NAMES = {
  admin: "Meher Ben Salah",
  cuisine: "Chef Hatem Jlassi",
  "manager.aouina": "Sami Trabelsi",
  "manager.menzah": "Ines Gharbi",
  "froid.aouina": "Amine Bouzid", "chaud.aouina": "Yassine Hammami", "sandwich.aouina": "Khalil Mejri", "four.aouina": "Nizar Chaabane",
  "rang.aouina": "Rania Ben Amor", "plonge.aouina": "Mounir Sassi", "menage.aouina": "Latifa Dridi", "dessert.aouina": "Salma Karoui",
  "caisse.aouina": "Nour Jaziri", "snack.aouina": "Walid Ferchichi",
  "froid.menzah": "Oussama Belhadj", "chaud.menzah": "Firas Mansouri", "sandwich.menzah": "Aymen Zouari", "four.menzah": "Hedi Khemiri",
  "rang.menzah": "Mariem Ayari", "plonge.menzah": "Ridha Oueslati", "menage.menzah": "Samia Toumi", "dessert.menzah": "Yosra Baccar",
  "caisse.menzah": "Amal Riahi", "snack.menzah": "Bilel Nasri",
};
const NOTES = [null, null, null, null, "Livraison avant 11 h si possible", "Événement samedi soir — prévoir large", "Rupture depuis hier, urgent", "Groupe de 40 personnes demain midi", "Merci de vérifier les dates de péremption"];
const REFUSALS = ["Quantités trop élevées, refaire la commande", "Doublon avec la commande du matin", "Stock suffisant jusqu'à demain"];

await db.query("BEGIN");
try {
  for (const [username, name] of Object.entries(NAMES)) await db.query("UPDATE users SET full_name = $2 WHERE username = $1", [username, name]);

  const midnight = (await q("SELECT ((now() AT TIME ZONE $1)::date::timestamp AT TIME ZONE $1) AS m", [TZ]))[0].m.getTime();
  const now = Date.now();
  const kitchen = (await q("SELECT id, full_name FROM users WHERE role = 'KITCHEN' ORDER BY id LIMIT 1"))[0];
  const depts = await q(
    `SELECT d.id, d.name, d.point_id, extract(epoch FROM p.order_deadline)::int / 60 AS deadline,
            (SELECT id FROM users u WHERE u.department_id = d.id AND u.role = 'EMPLOYEE' ORDER BY id LIMIT 1) AS emp,
            (SELECT id FROM users u WHERE u.point_id = d.point_id AND u.role = 'MANAGER' ORDER BY id LIMIT 1) AS mgr
     FROM departments d JOIN points p ON p.id = d.point_id WHERE p.kind = 'VENTE' ORDER BY d.id`,
  );
  const catalog = {};
  for (const r of await q(
    `SELECT da.department_id, a.id, a.kind, a.name, a.sizes FROM department_articles da JOIN articles a ON a.id = da.article_id ORDER BY da.id`,
  )) ((catalog[r.department_id] ??= { PRODUIT: [], VETEMENT: [] })[r.kind]).push(r);

  const fmt = (n) => String(n).replace(".", ",");
  const event = (orderId, pointId, actorId, action, message, at) =>
    db.query("INSERT INTO order_events (order_id, point_id, actor_id, action, message, created_at) VALUES ($1,$2,$3,$4,$5,$6)", [orderId, pointId, actorId, action, message, new Date(at)]);

  let count = 0;
  /** Crée une commande et la fait avancer jusqu'à `target`, avec horodatages et journal cohérents. */
  async function makeOrder(d, kind, day, createdMin, target) {
    const list = catalog[d.id]?.[kind] ?? [];
    if (!list.length) return;
    const created = midnight - day * 86400000 + createdMin * 60000;
    if (created > now - 120000) return;
    const late = kind === "PRODUIT" && createdMin > d.deadline;
    const chosen = shuffle(list).slice(0, kind === "VETEMENT" ? int(1, 3) : int(3, Math.min(9, list.length)));
    const items = chosen.map((a) => ({ a, size: a.sizes.length ? pick(a.sizes) : null, req: kind === "VETEMENT" ? int(1, 4) : pick([1, 2, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20]) }));

    // durées de chaque étape (minutes), resserrées si la commande est trop récente pour tenir avant « maintenant »
    let steps = [int(4, 45), int(5, 50), int(45, 170), int(25, 80)];
    const avail = (now - created) / 60000 - 2;
    const total = steps.reduce((a, b) => a + b, 0);
    if (total > avail) steps = steps.map((s) => Math.max(0.5, (s * avail) / total));
    const tV = created + steps[0] * 60000, tA = tV + steps[1] * 60000, tS = tA + steps[2] * 60000, tR = tS + steps[3] * 60000;
    const reached = (s) => ["VALIDEE", "ACCEPTEE", "EN_LIVRAISON", "RECUE"].indexOf(target) >= ["VALIDEE", "ACCEPTEE", "EN_LIVRAISON", "RECUE"].indexOf(s) && target !== "EN_ATTENTE" && target !== "REFUSEE";

    const note = pick(NOTES);
    const reason = target === "REFUSEE" ? pick(REFUSALS) : null;
    const o = (await q(
      `INSERT INTO orders (kind, point_id, department_id, created_by, status, note, is_late, reject_reason,
                           validated_by, validated_at, accepted_by, accepted_at, shipped_by, shipped_at, received_by, received_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17)
       RETURNING id, to_char(created_at AT TIME ZONE $18, 'YYMMDD') AS ymd`,
      [kind, d.point_id, d.id, d.emp, target, note, late, reason,
        target === "EN_ATTENTE" ? null : d.mgr, target === "EN_ATTENTE" ? null : new Date(tV),
        reached("ACCEPTEE") ? kitchen.id : null, reached("ACCEPTEE") ? new Date(tA) : null,
        reached("EN_LIVRAISON") ? kitchen.id : null, reached("EN_LIVRAISON") ? new Date(tS) : null,
        reached("RECUE") ? d.mgr : null, reached("RECUE") ? new Date(tR) : null, new Date(created), TZ],
    ))[0];
    const code = `RC-${o.ymd}-${String(o.id).padStart(4, "0")}`;
    await db.query("UPDATE orders SET code = $2 WHERE id = $1", [o.id, code]);

    const adjust = [], gaps = [];
    for (const it of items) {
      let val = null, rec = null;
      if (reached("VALIDEE")) {
        val = it.req;
        if (it.req > 2 && rnd() < 0.12) { val = Math.max(1, it.req - int(1, Math.ceil(it.req / 3))); adjust.push(`${it.a.name}${it.size ? ` (${it.size})` : ""} ${fmt(it.req)} → ${fmt(val)}`); }
      }
      if (reached("RECUE")) {
        rec = val;
        if (val > 1 && rnd() < 0.06) { rec = val - 1; gaps.push(`${it.a.name}${it.size ? ` (${it.size})` : ""} attendu ${fmt(val)}, reçu ${fmt(rec)}`); }
      }
      await db.query("INSERT INTO order_items (order_id, article_id, size, qty_requested, qty_validated, qty_received) VALUES ($1,$2,$3,$4,$5,$6)", [o.id, it.a.id, it.size, it.req, val, rec]);
    }

    await event(o.id, d.point_id, d.emp, "CREATED", `${d.name} a passé la commande ${code} (${items.length} ligne${items.length > 1 ? "s" : ""})${late ? " — hors délai" : ""}`, created);
    if (target === "REFUSEE") await event(o.id, d.point_id, d.mgr, "REJECTED", `Commande ${code} refusée — ${reason}`, tV);
    if (reached("VALIDEE")) await event(o.id, d.point_id, d.mgr, "VALIDATED", `Commande ${code} validée et envoyée à la Cuisine Centrale${adjust.length ? ` — ajustements : ${adjust.join(" ; ")}` : ""}`, tV);
    if (reached("ACCEPTEE")) await event(o.id, d.point_id, kitchen.id, "ACCEPTED", `Commande ${code} acceptée par la Cuisine Centrale — en préparation`, tA);
    if (reached("EN_LIVRAISON")) await event(o.id, d.point_id, kitchen.id, "SHIPPED", `Commande ${code} partie en livraison (bon de livraison édité)`, tS);
    if (reached("RECUE")) await event(o.id, d.point_id, d.mgr, "RECEIVED", `Réception de ${code} confirmée${gaps.length ? ` — écarts : ${gaps.join(" ; ")}` : " — conforme"}`, tR);
    count++;
  }

  // ── 13 jours d'historique ──
  for (let day = 13; day >= 1; day--) {
    for (const d of depts) {
      if (rnd() < 0.86) {
        const lateOrder = rnd() < 0.1;
        const m = lateOrder ? d.deadline + int(5, 90) : int(9 * 60, d.deadline - 10);
        await makeOrder(d, "PRODUIT", day, m, rnd() < 0.04 ? "REFUSEE" : "RECUE");
      }
      if (rnd() < 0.05) await makeOrder(d, "VETEMENT", day, int(10 * 60, 16 * 60), "RECUE");
    }
  }

  // ── aujourd'hui : un peu de tout, et des départements qui n'ont pas encore commandé (pour voir les alertes) ──
  const nowMin = Math.floor((now - midnight) / 60000);
  const TODAY = ["EN_ATTENTE", "EN_ATTENTE", "VALIDEE", "ACCEPTEE", "ACCEPTEE", "EN_LIVRAISON", "RECUE", "RECUE", null, null];
  for (const pointId of [...new Set(depts.map((d) => d.point_id))]) {
    const plan = shuffle(TODAY);
    const list = depts.filter((d) => d.point_id === pointId);
    for (let i = 0; i < list.length; i++) {
      const target = plan[i % plan.length];
      if (!target) continue;
      const d = list[i];
      const max = Math.min(nowMin - 6, d.deadline + 40);
      if (max < 8 * 60) continue; // lancé trop tôt le matin : pas de commande du jour
      // les commandes encore « à valider » sont les plus récentes
      const m = target === "EN_ATTENTE" ? int(Math.max(8 * 60, max - 90), max) : int(8 * 60, Math.max(8 * 60, max - 120));
      await makeOrder(d, "PRODUIT", 0, m, target);
    }
    await makeOrder(pick(list), "VETEMENT", 0, Math.min(nowMin - 10, 11 * 60), "EN_ATTENTE");
  }

  await db.query("COMMIT");
  const byStatus = await q("SELECT status, count(*)::int AS n FROM orders GROUP BY status ORDER BY n DESC");
  console.log(`✔ ${count} commandes fictives créées : ${byStatus.map((r) => `${r.status} ${r.n}`).join(" · ")}`);
  console.log("✔ noms fictifs appliqués aux 24 comptes (mot de passe inchangé)");
} catch (e) {
  await db.query("ROLLBACK");
  throw e;
} finally {
  await db.end();
}
