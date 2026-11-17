// Sons générés par WebAudio : aucun fichier audio à charger.
let ctx: AudioContext | null = null;

/** À appeler sur un geste utilisateur : les navigateurs bloquent l'audio avant la première interaction. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
  } catch {
    /* audio indisponible */
  }
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = "sine", vol = 0.18) {
  if (!ctx) return;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  const t0 = ctx.currentTime + start;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

/** Verre brisé : petit craquement, éclat de bruit très aigu, puis pluie de tintements cristallins qui retombent. */
function crash() {
  if (!ctx) return;
  const c = ctx;
  const t0 = c.currentTime;
  const noise = (start: number, dur: number, hp: number, vol: number, curve: number) => {
    const len = Math.floor(c.sampleRate * dur);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, curve);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = "highpass";
    f.frequency.value = hp;
    const g = c.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(c.destination);
    src.start(t0 + start);
  };
  noise(0, 0.06, 1800, 0.25, 1.5); // la fissure
  noise(0.17, 0.55, 3200, 0.42, 3); // l'éclatement
  noise(0.2, 0.9, 6500, 0.16, 1.6); // poussière de verre
  // éclats : tintements aigus, de plus en plus espacés et faibles
  for (let i = 0; i < 16; i++) {
    const at = 0.18 + Math.pow(i / 16, 1.6) * 0.95 + Math.random() * 0.03;
    tone(2200 + Math.random() * 5200, at, 0.07 + Math.random() * 0.16, i % 3 ? "sine" : "triangle", 0.075 * (1 - i / 20));
  }
  tone(140, 0.17, 0.12, "sine", 0.16); // léger choc
}

export type Sound = "chime" | "success" | "alarm" | "created" | "validated" | "accepted" | "shipped" | "rejected" | "crash" | "complaint";

export function play(kind: Sound) {
  unlockAudio();
  if (!ctx || ctx.state !== "running") return;
  if (kind === "chime") {
    tone(880, 0, 0.35);
    tone(1318.5, 0.14, 0.5);
  } else if (kind === "success") {
    tone(659.3, 0, 0.2);
    tone(880, 0.12, 0.2);
    tone(1174.7, 0.24, 0.45);
  } else if (kind === "created") {
    tone(740, 0, 0.16, "triangle", 0.16);
    tone(1108.7, 0.09, 0.32, "triangle", 0.14);
  } else if (kind === "validated") {
    tone(587.3, 0, 0.18);
    tone(880, 0.1, 0.4);
  } else if (kind === "accepted") {
    tone(392, 0, 0.2, "triangle", 0.2);
    tone(523.3, 0.13, 0.2, "triangle", 0.2);
    tone(659.3, 0.26, 0.42, "triangle", 0.18);
  } else if (kind === "shipped") {
    // démarrage de la camionnette : grave qui monte, puis deux coups de klaxon courts
    tone(110, 0, 0.5, "sawtooth", 0.07);
    tone(165, 0.18, 0.5, "sawtooth", 0.06);
    tone(659.3, 0.62, 0.11, "square", 0.07);
    tone(659.3, 0.78, 0.16, "square", 0.07);
  } else if (kind === "rejected") {
    tone(311, 0, 0.22, "sawtooth", 0.09);
    tone(233, 0.2, 0.4, "sawtooth", 0.09);
  } else if (kind === "complaint") {
    // réclamation : carillon d'accueil « ding-dong » répété, grave et net, impossible à confondre avec une commande
    for (let i = 0; i < 2; i++) {
      tone(783.99, i * 0.95, 0.5, "sine", 0.2);
      tone(1567.98, i * 0.95, 0.3, "sine", 0.05);
      tone(622.25, i * 0.95 + 0.34, 0.75, "sine", 0.2);
      tone(1244.5, i * 0.95 + 0.34, 0.4, "sine", 0.045);
    }
  } else if (kind === "crash") {
    crash();
  } else {
    // alarme : trois doubles bips insistants
    for (let i = 0; i < 3; i++) {
      tone(988, i * 0.55, 0.18, "square", 0.12);
      tone(740, i * 0.55 + 0.2, 0.22, "square", 0.12);
    }
  }
}

/** Annonce vocale en français (synthèse du navigateur). Sans effet si l'appareil n'a pas de voix. */
export function speak(text: string) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    if (synth.pending) synth.cancel(); // ne laisse pas s'accumuler une file d'annonces
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "fr-FR";
    u.rate = 1.02;
    u.volume = 0.9;
    const fr = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("fr"));
    if (fr) u.voice = fr;
    synth.speak(u);
  } catch {
    /* synthèse vocale indisponible */
  }
}
