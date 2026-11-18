// Appel vocal WhatsApp gratuit, avec un message parlé en français.
// Un Chrome relié à WhatsApp Web (comme un « appareil connecté ») appelle la personne ; son micro est remplacé par
// le fichier assets/rappel-commande.wav : quand elle décroche, elle entend le rappel. Sans réponse, l'appel sonne puis raccroche.
//   npm run whatsapp:link                 → une fois : ouvre une fenêtre Chrome, scannez le QR code avec le téléphone
//   npm run whatsapp:call -- 21620123456  → appel d'essai vers ce numéro
// La session reste dans .whatsapp-call/ (jamais dans git : elle donne accès au compte WhatsApp).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = join(root, ".whatsapp-call");
const PROFILE = join(DIR, "profile");
const AUDIO = join(root, "assets", "rappel-commande.wav");
const CHROME = process.env.CHROME_BIN || "google-chrome";
const PORT = Number(process.env.WHATSAPP_CALL_PORT || 9391);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Lance Chrome sur le profil WhatsApp et renvoie de quoi piloter la page. */
async function browser({ visible = false } = {}) {
  mkdirSync(PROFILE, { recursive: true });
  const version = await new Promise((res) => { const p = spawn(CHROME, ["--version"]); let o = ""; p.stdout.on("data", (d) => (o += d)); p.on("close", () => res(o.match(/(\d+)\./)?.[1] ?? "140")); p.on("error", () => res("140")); });
  const chrome = spawn(CHROME, [
    ...(visible ? [] : ["--headless=new"]), `--remote-debugging-port=${PORT}`, "--no-first-run", "--no-default-browser-check", "--window-size=1280,900", "--lang=fr-FR",
    // micro et caméra factices, autorisés d'office ; le micro lit notre message, une seule fois puis silence
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${AUDIO}%noloop`, "--autoplay-policy=no-user-gesture-required",
    // en mode sans fenêtre Chrome s'annonce « HeadlessChrome », que WhatsApp Web refuse
    `--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`,
    `--user-data-dir=${PROFILE}`, "about:blank",
  ], { stdio: "ignore" });
  let ws;
  for (let i = 0; i < 60 && !ws; i++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const s = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl);
      await new Promise((r, j) => { s.onopen = r; s.onerror = j; });
      ws = s;
    } catch { await sleep(250); }
  }
  if (!ws) { chrome.kill("SIGKILL"); throw new Error("Chrome ne démarre pas (une autre fenêtre utilise peut-être déjà ce profil)."); }
  let id = 0; const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
  await send("Page.enable");
  const close = async () => { try { await send("Browser.close"); } catch {} await sleep(400); chrome.kill(); };
  const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); if (s?.data) writeFileSync(join(DIR, `${name}.png`), Buffer.from(s.data, "base64")); };
  return { send, ev, close, shot, chrome };
}

/** « logged » (conversations visibles), « qr » (à relier) ou « loading ». */
const STATE = `(() => {
  if (document.querySelector('#pane-side, [aria-label="Chat list"], [aria-label="Liste des discussions"], [data-testid="chat-list"]')) return "logged";
  if (document.querySelector('canvas[aria-label], [data-ref] canvas, canvas')) return /scan|scann|log in|connect/i.test(document.body.innerText) ? "qr" : "loading";
  return "loading";
})()`;
async function waitState(b, wanted, seconds) {
  for (let i = 0; i < seconds; i++) { const s = await b.ev(STATE); if (wanted.includes(s)) return s; await sleep(1000); }
  return await b.ev(STATE);
}

/** Relie le compte : fenêtre visible, QR code à scanner, on attend l'ouverture des conversations. */
export async function link() {
  const b = await browser({ visible: true });
  try {
    await b.send("Page.navigate", { url: "https://web.whatsapp.com/" });
    const s = await waitState(b, ["logged", "qr"], 60);
    if (s === "logged") return console.log("Déjà relié : rien à faire."), true;
    console.log("Une fenêtre Chrome est ouverte avec un QR code.\nSur le téléphone : WhatsApp → Appareils connectés → Connecter un appareil → scannez le code. (5 minutes)");
    const done = (await waitState(b, ["logged"], 300)) === "logged";
    if (done) await sleep(12_000); // laisse WhatsApp finir d'enregistrer la session
    console.log(done ? "✔ Compte relié. Les appels peuvent partir." : "✘ Pas de scan : relancez « npm run whatsapp:link ».");
    return done;
  } finally {
    await b.close();
  }
}

// Bouton d'appel vocal de l'en-tête d'une conversation : son libellé change selon la langue et la version.
const CLICK_CALL = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const label = (e) => [e.getAttribute("aria-label"), e.getAttribute("title"), e.querySelector("[data-icon]")?.getAttribute("data-icon"), e.textContent].filter(Boolean).join(" | ").trim().slice(0, 80);
  const head = document.querySelector("#main header") || document.querySelector("header");
  if (!head) return { ok: false, why: "pas d'en-tête de conversation" };
  const btns = [...head.querySelectorAll('button, [role="button"]')].filter(vis);
  const voice = btns.find((e) => /voice.?call|appel vocal|audio.?call|appel audio/i.test(label(e)));
  const any = voice || btns.find((e) => /\\bcall\\b|appel|appeler/i.test(label(e)) && !/video|vidéo/i.test(label(e))) || btns.find((e) => /call|appel/i.test(label(e)));
  if (!any) return { ok: false, why: "bouton d'appel introuvable", seen: btns.map(label) };
  any.click();
  return { ok: true, clicked: label(any), direct: !!voice };
})()`;
// Certaines versions ouvrent un petit menu « Appel vocal / Appel vidéo », ou une fenêtre de confirmation.
const CLICK_MENU = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const items = [...document.querySelectorAll('[role="menuitem"], [role="menu"] [role="button"], [role="dialog"] button, [role="dialog"] [role="button"], [role="application"] li')].filter(vis);
  const t = (e) => (e.getAttribute("aria-label") || e.textContent || "").trim();
  const hit = items.find((e) => /voice|vocal|audio/i.test(t(e))) || items.find((e) => /^(call|appeler|start call|démarrer l.appel)$/i.test(t(e)));
  if (!hit) return { ok: false, seen: items.map(t).slice(0, 12) };
  hit.click();
  return { ok: true, clicked: t(hit).slice(0, 60) };
})()`;
// État de l'appel, lu dans WhatsApp Web lui-même (ses propres noms d'états : Calling, PreacceptReceived = ça sonne, CallActive = décroché).
const CALL_STATE = `(() => { try {
  const c = window.require("WAWebCallCollection"); const a = c.activeCall || c.default?.activeCall; const p = c.pendingOutgoingCall || c.default?.pendingOutgoingCall;
  if (!a) return p ? { on: true, name: "préparation" } : { on: false };
  const st = a.getState ? a.getState() : (a.state ?? a.__x_state);
  const E = window.require("WAWebVoipWaCallEnums").CallState, U = window.require("WAWebVoipCallStateUtils");
  const name = Reflect.ownKeys(E).find((k) => E[k] === st);
  return { on: !U.isCallTerminal(st), name: String(name ?? st), ringing: st === E.PreacceptReceived, connected: U.isCallConnected(st) };
} catch (e) { return { on: false, err: String(e).slice(0, 80) }; } })()`;
const HANG_UP = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const b = [...document.querySelectorAll('button, [role="button"]')].filter(vis).find((e) => /end call|hang up|raccrocher|terminer l.appel|leave call|quitter l.appel|cancel|annuler/i.test([e.getAttribute("aria-label"), e.getAttribute("title"), e.textContent].filter(Boolean).join(" ")));
  if (b) { b.click(); return "bouton"; }
  try { window.require("WAWebVoipCancelOutgoingCall").cancelPendingOutgoingCall(); } catch (e) {}
  return "aucun bouton";
})()`;

/**
 * Appelle `phone` (chiffres, indicatif compris). Sonne `ring` secondes au plus ; dès que la personne décroche,
 * le message est diffusé puis l'appel est coupé. Renvoie { ok, answered, detail }.
 */
export async function placeCall(phone, { ring = 40, talk = 24, debug = false } = {}) {
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length < 10) throw new Error("Numéro invalide.");
  if (!existsSync(join(PROFILE, "Default"))) return { ok: false, detail: "Compte non relié : lancez « npm run whatsapp:link »." };
  const b = await browser();
  try {
    await b.send("Page.navigate", { url: `https://web.whatsapp.com/send?phone=${digits}` });
    const s = await waitState(b, ["logged", "qr"], 90);
    if (s !== "logged") return { ok: false, detail: s === "qr" ? "Compte non relié : lancez « npm run whatsapp:link »." : "WhatsApp Web ne s'est pas chargé." };
    // la conversation s'ouvre (ou WhatsApp annonce que le numéro n'existe pas)
    let open = false;
    for (let i = 0; i < 45 && !open; i++) {
      open = await b.ev(`!!document.querySelector("#main header")`);
      if (!open && (await b.ev(`/invalid|invalide|n.est pas sur WhatsApp|isn.t on WhatsApp/i.test(document.querySelector('[role="dialog"]')?.innerText || "")`))) return { ok: false, detail: "Ce numéro n'est pas sur WhatsApp." };
      if (!open) await sleep(1000);
    }
    if (!open) { if (debug) await b.shot("appel-pas-de-conversation"); return { ok: false, detail: "La conversation ne s'ouvre pas." }; }
    await sleep(1500);
    const c1 = await b.ev(CLICK_CALL);
    if (debug) console.log("bouton :", JSON.stringify(c1));
    if (!c1?.ok) { await b.shot("appel-bouton-introuvable"); return { ok: false, detail: `${c1?.why ?? "échec"} (${(c1?.seen ?? []).join(" ; ")})` }; }
    // jusqu'à 12 s pour que l'appel démarre, en passant par le menu ou la confirmation s'il y en a
    let started = false;
    for (let i = 0; i < 12 && !started; i++) {
      await sleep(1000);
      started = !!(await b.ev(CALL_STATE))?.on;
      if (!started) { const m = await b.ev(CLICK_MENU); if (debug && m?.ok) console.log("menu :", JSON.stringify(m)); }
    }
    if (debug) await b.shot("appel-en-cours");
    if (!started) { await b.shot("appel-non-demarre"); return { ok: false, detail: "L'appel n'a pas démarré (voir .whatsapp-call/appel-non-demarre.png)." }; }
    // sonnerie, puis message si la personne décroche
    let answered = false, rang = false, last = "";
    for (let i = 0; i < ring; i++) {
      const st = await b.ev(CALL_STATE);
      if (!st?.on) break; // refusé ou terminé par la personne
      if (st.name !== last) { last = st.name; if (debug) console.log("état :", st.name); }
      if (st.ringing) rang = true;
      if (st.connected) { answered = true; break; }
      await sleep(1000);
    }
    if (answered) await sleep(talk * 1000);
    const how = await b.ev(HANG_UP);
    await sleep(1500);
    if ((await b.ev(CALL_STATE))?.on) await b.ev(HANG_UP);
    return { ok: true, answered, rang, detail: answered ? "décroché : message diffusé" : rang ? "a sonné, sans réponse" : `le téléphone n'a pas sonné (injoignable ? dernier état : ${last || "?"}, fin : ${how})` };
  } finally {
    await b.close();
  }
}

/** Vérifie sans appeler personne : session reliée ? appels autorisés par WhatsApp Web dans ce Chrome ? */
export async function check() {
  if (!existsSync(join(PROFILE, "Default"))) return { linked: false };
  const b = await browser();
  try {
    await b.send("Page.navigate", { url: "https://web.whatsapp.com/" });
    const s = await waitState(b, ["logged", "qr"], 90);
    if (s !== "logged") return { linked: false, state: s };
    return { linked: true, ...(await b.ev(`(() => { try { const g = window.require("WAWebVoipGatingUtils"); return { calling: g.isCallingEnabled(), callingUi: g.isWebCallingUiEnabled(), blocked: g.getUnsupportedBrowserReason() }; } catch (e) { return { err: String(e).slice(0, 80) }; } })()`)) };
  } finally {
    await b.close();
  }
}

// ── en ligne de commande ──
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "link") process.exit((await link()) ? 0 : 1);
  else if (cmd === "call" && arg) { const r = await placeCall(arg, { debug: true }); console.log(r.ok ? "✔" : "✘", r.detail); process.exit(r.ok ? 0 : 1); }
  else if (cmd === "check") { console.log(JSON.stringify(await check())); process.exit(0); }
  else { console.log("Usage : whatsapp-call.mjs link | check | call <numéro avec indicatif>"); process.exit(2); }
}
