// Rappels WhatsApp de la commande du jour (via OpenWA).
//   npm run whatsapp                  → tourne en continu, vérifie toutes les 30 secondes
//   npm run whatsapp -- --once        → une seule vérification puis s'arrête
//   npm run whatsapp -- --dry         → montre ce qui serait envoyé, sans rien envoyer ni noter
//   ENV_FILE=.env.vercel npm run whatsapp   → sur la base du site en ligne
//
// À l'heure limite d'une personne (la sienne, sinon celle de son point de vente), si la commande du jour de son
// département n'est pas passée : un message. Dix minutes plus tard, toujours rien : un appel vocal WhatsApp qui diffuse
// le rappel en français (scripts/whatsapp-call.mjs), doublé d'une note vocale.
// Ce service est le seul à parler à OpenWA : il doit tourner sur une machine qui voit OpenWA ET la base de données.
// Réglages (fichier .env.local) : OPENWA_URL, OPENWA_API_KEY, OPENWA_SESSION (facultatif), APP_URL (lien dans le message).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { placeCall } from "./whatsapp-call.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => {
  try {
    return Object.fromEntries(readFileSync(join(root, file), "utf8").split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]));
  } catch {
    return {};
  }
};
// la clé OpenWA reste dans .env.local même quand la base visée est celle d'un autre fichier
const env = { ...read(".env.local"), ...(process.env.ENV_FILE ? read(process.env.ENV_FILE) : {}), ...process.env };
const local = read(".env.local");
const OPENWA = (env.OPENWA_URL || local.OPENWA_URL || "http://localhost:2785").replace(/\/$/, "");
const KEY = env.OPENWA_API_KEY || local.OPENWA_API_KEY;
const TZ = env.APP_TIMEZONE || "Africa/Tunis";
const APP_URL = (env.APP_URL || "https://red-castle-commandes.vercel.app").replace(/\/$/, "");
const DRY = process.argv.includes("--dry");
const ONCE = process.argv.includes("--once") || DRY;
const VOICE_AFTER = 10; // minutes après l'heure limite
const WINDOW = 180; // au-delà de 3 h de retard on n'envoie plus rien (service relancé tard le soir, par exemple)

if (!env.DATABASE_URL) { console.error("DATABASE_URL manquant."); process.exit(2); }
if (!KEY) { console.error("OPENWA_API_KEY manquant dans .env.local."); process.exit(2); }

const db = new pg.Pool({ connectionString: env.DATABASE_URL, max: 2 });
db.on("error", (e) => console.error("[base]", e.message));
const sql = async (q, p = []) => (await db.query(q, p)).rows;
const stamp = () => new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date());
const log = (...a) => console.log(`[${stamp()}]`, ...a);
const mask = (phone) => `${phone.slice(0, 5)}…${phone.slice(-2)}`;

const wa = async (path, body) => {
  const r = await fetch(`${OPENWA}/api${path}`, { method: body ? "POST" : "GET", headers: { "X-API-Key": KEY, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(90_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`OpenWA ${r.status} : ${Array.isArray(j.message) ? j.message.join(", ") : (j.message ?? "erreur")}`);
  return j;
};

let voice = null;
const voiceNote = () => (voice ??= readFileSync(join(root, "assets", "rappel-commande.ogg")).toString("base64"));
const first = (name) => name.trim().split(/\s+/)[0];

const TEXT = {
  MESSAGE: (u) => `🔔 *Red Castle — commande du jour*\n\nBonjour ${first(u.full_name)}, l'heure limite (${u.deadline}) est passée et la commande du jour de *${u.dept}* n'est pas encore envoyée.\n\nMerci de la passer maintenant :\n${APP_URL}/commander`,
  VOICE: (u) => `⏰ ${first(u.full_name)}, dernier rappel : la commande de *${u.dept}* n'est toujours pas passée (limite ${u.deadline}). Écoutez le message vocal et commandez tout de suite :\n${APP_URL}/commander`,
  TEST: (u) => `✅ *Red Castle* — message d'essai.\n\nBonjour ${first(u.full_name)}, ce numéro recevra les rappels de la commande du jour${u.deadline ? ` (heure limite ${u.deadline})` : ""}.${u.voice ? "\n\n🎙️ Le message vocal de rappel suit." : ""}`,
};

async function send(session, u, kind) {
  const chatId = `${u.phone}@c.us`;
  // le message vocal part d'abord : s'il est refusé, le texte ne l'annonce pas
  let voiceError = null;
  if (kind === "VOICE" || u.voice) {
    try {
      await wa(`/sessions/${session}/messages/send-audio`, { chatId, base64: voiceNote(), mimetype: "audio/ogg; codecs=opus", filename: "rappel-commande.ogg", ptt: true });
    } catch (e) {
      voiceError = e.message;
    }
  }
  // puis l'appel vocal : le téléphone sonne, et la personne entend le rappel si elle décroche
  let call = null;
  if (kind === "VOICE" || u.voice) {
    call = await placeCall(u.phone).catch((e) => ({ ok: false, detail: e.message }));
    log(`appel ${call.ok ? "passé" : "impossible"} → ${u.full_name} : ${call.detail}`);
  }
  const text = TEXT[kind](u);
  await wa(`/sessions/${session}/messages/send-text`, { chatId, text: voiceError ? text.replace(" Écoutez le message vocal et commandez", " Commandez").replace("\n\n🎙️ Le message vocal de rappel suit.", "") : text });
  return [call && !call.ok ? `appel impossible : ${call.detail}` : call ? `appel : ${call.detail}` : null, voiceError ? `message vocal refusé : ${voiceError}` : null].filter(Boolean).join(" · ") || null;
}

/** Marque le rappel comme pris (une seule fois par personne, par jour et par type), l'envoie, note le résultat. */
async function remind(session, u, kind) {
  if (DRY) return log(`(essai à blanc) ${kind} → ${u.full_name} (${mask(u.phone)}), ${u.dept}, limite ${u.deadline}, retard ${Math.round(u.late)} min`);
  const claim = await sql(`INSERT INTO order_reminders (user_id, day, kind) VALUES ($1, (now() AT TIME ZONE $2)::date, $3) ON CONFLICT DO NOTHING RETURNING id`, [u.id, TZ, kind]);
  // déjà noté : on ne réessaie que si l'envoi avait échoué (trois tentatives au plus)
  const row = claim[0] ?? (await sql(`SELECT id FROM order_reminders WHERE user_id = $1 AND day = (now() AT TIME ZONE $2)::date AND kind = $3 AND status = 'FAILED' AND attempts < 3`, [u.id, TZ, kind]))[0];
  if (row) await deliver(session, u, kind, row.id);
}
async function deliver(session, u, kind, id) {
  try {
    const voiceError = await send(session, u, kind);
    await sql(`UPDATE order_reminders SET status = 'SENT', sent_at = now(), error = $2, attempts = attempts + 1 WHERE id = $1`, [id, voiceError ? voiceError.slice(0, 300) : null]);
    log(`${kind} envoyé → ${u.full_name} (${mask(u.phone)})${voiceError ? ` — ${voiceError}` : ""}`);
  } catch (e) {
    await sql(`UPDATE order_reminders SET status = 'FAILED', error = $2, attempts = attempts + 1 WHERE id = $1`, [id, String(e.message).slice(0, 300)]);
    log(`${kind} en échec → ${u.full_name} : ${e.message}`);
  }
}

let lastState = "";
async function tick() {
  // 1. le compte WhatsApp est-il prêt ?
  let session = null, state = "injoignable";
  try {
    const list = await wa("/sessions");
    const s = (env.OPENWA_SESSION && list.find((x) => x.id === env.OPENWA_SESSION || x.name === env.OPENWA_SESSION)) || list.find((x) => x.status === "ready") || list[0];
    state = s ? s.status : "aucune session";
    if (s?.status === "ready") session = s.id;
  } catch (e) {
    state = `injoignable (${e.message})`;
  }
  if (state !== lastState) log(`WhatsApp : ${state}${state === "qr_ready" ? ` — scannez le QR code sur ${OPENWA}` : ""}`);
  lastState = state;
  if (!DRY) await sql(`INSERT INTO app_state (key, value, updated_at) VALUES ('whatsapp', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ session: state.split(" ")[0] })]);

  // 2. qui est en retard ? (employés actifs avec un numéro, dont le département n'a pas de commande de produits aujourd'hui)
  const late = await sql(
    `SELECT u.id, u.full_name, u.phone, d.name AS dept, to_char(coalesce(u.order_deadline, p.order_deadline), 'HH24:MI') AS deadline,
            extract(epoch FROM (now() AT TIME ZONE $1) - ((now() AT TIME ZONE $1)::date + coalesce(u.order_deadline, p.order_deadline))) / 60 AS late
     FROM users u JOIN departments d ON d.id = u.department_id JOIN points p ON p.id = d.point_id
     WHERE u.active AND u.role = 'EMPLOYEE' AND u.phone IS NOT NULL AND d.active AND p.active AND p.kind = 'VENTE'
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.department_id = d.id AND o.kind = 'PRODUIT' AND o.status <> 'REFUSEE'
                       AND (o.created_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date)
     ORDER BY u.id`,
    [TZ],
  );
  const due = late.filter((u) => u.late >= 0 && u.late <= WINDOW);
  if (DRY) log(`${late.length} employé(s) avec numéro n'ont pas encore commandé, dont ${due.length} après leur heure limite.`);
  if (!session && !DRY) return;
  for (const u of due) {
    await remind(session, u, "MESSAGE");
    if (u.late >= VOICE_AFTER) await remind(session, u, "VOICE");
  }

  // 3. essais demandés depuis l'écran Équipe
  if (DRY) return;
  const tests = await sql(
    `UPDATE order_reminders r SET status = 'FAILED', error = 'pris en charge' FROM users u
     WHERE r.kind = 'TEST' AND r.status = 'PENDING' AND r.created_at > now() - interval '15 minutes' AND u.id = r.user_id AND u.phone IS NOT NULL
     RETURNING r.id, r.voice, u.id AS user_id, u.full_name, u.phone, to_char(u.order_deadline, 'HH24:MI') AS deadline`,
  );
  for (const t of tests) await deliver(session, { id: t.user_id, full_name: t.full_name, phone: t.phone, deadline: t.deadline, voice: t.voice }, "TEST", t.id);
}

log(`Rappels WhatsApp — OpenWA ${OPENWA} · fuseau ${TZ}${DRY ? " · essai à blanc" : ONCE ? " · une seule vérification" : " · toutes les 30 s"}`);
const run = () => tick().catch((e) => log("erreur :", e.message));
await run();
if (ONCE) { await db.end(); process.exit(0); }
setInterval(run, 30_000);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { await db.end().catch(() => {}); process.exit(0); });
