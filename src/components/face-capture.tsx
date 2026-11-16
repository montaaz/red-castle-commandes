"use client";
import { useEffect, useRef, useState } from "react";
import { ScanFace, CameraOff } from "lucide-react";

/* eslint-disable @typescript-eslint/no-explicit-any */
let loader: Promise<any> | null = null;

const MODELS = ["tiny_face_detector_model", "face_landmark_68_model", "face_recognition_model"] as const;
const BYTES: Record<string, number> = { float32: 4, int32: 4, uint8: 1, bool: 1 };

/**
 * Télécharge un modèle en vérifiant sa taille : un fichier coupé (coupure réseau, redémarrage du serveur,
 * copie incomplète restée dans le cache du navigateur) est re-téléchargé au lieu d'être donné au moteur,
 * qui échouerait avec une erreur incompréhensible.
 */
async function fetchWeights(f: any, name: string) {
  const manifest = await (await fetch(`/models/${name}-weights_manifest.json`, { cache: "no-cache" })).json();
  const specs = manifest.flatMap((g: any) => g.weights);
  const paths: string[] = manifest.flatMap((g: any) => g.paths);
  const expected = specs.reduce((n: number, w: any) => n + w.shape.reduce((a: number, b: number) => a * b, 1) * (w.quantization ? BYTES[w.quantization.dtype] ?? 1 : BYTES[w.dtype] ?? 4), 0);
  for (const cache of ["default", "reload", "no-store"] as RequestCache[]) {
    try {
      const parts = await Promise.all(paths.map(async (p) => (await fetch(`/models/${p}`, { cache })).arrayBuffer()));
      const size = parts.reduce((n, x) => n + x.byteLength, 0);
      if (size !== expected) continue; // incomplet : nouvel essai sans le cache
      const buffer = new Uint8Array(size);
      let o = 0;
      for (const x of parts) {
        buffer.set(new Uint8Array(x), o);
        o += x.byteLength;
      }
      return f.tf.io.decodeWeights(buffer.buffer, specs);
    } catch {
      /* nouvel essai */
    }
  }
  throw new Error("Les fichiers de reconnaissance faciale n'ont pas pu être téléchargés en entier. Vérifiez la connexion puis réessayez.");
}

/** Charge face-api (build navigateur local) et les 3 modèles une seule fois. */
function loadFaceApi(): Promise<any> {
  loader ??= (async () => {
    if (!(window as any).faceapi) {
      await new Promise<void>((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "/vendor/face-api.js";
        s.onload = () => resolve();
        s.onerror = () => reject(new Error("Le moteur de reconnaissance faciale n'a pas pu être chargé. Vérifiez la connexion puis réessayez."));
        document.head.appendChild(s);
      });
    }
    const f = (window as any).faceapi;
    await f.tf?.ready?.();
    const nets = [f.nets.tinyFaceDetector, f.nets.faceLandmark68Net, f.nets.faceRecognitionNet];
    const maps = await Promise.all(MODELS.map((m) => fetchWeights(f, m)));
    for (const [i, net] of nets.entries()) await net.loadFromWeightMap(maps[i]);
    return f;
  })().catch((e) => {
    loader = null; // la prochaine tentative repart de zéro
    throw e;
  });
  return loader;
}

const SAMPLES = 3;

/**
 * Caméra + détection : capture 3 empreintes nettes, en fait la moyenne et la remet à `onDescriptor`.
 * Si `onDescriptor` renvoie false (visage non reconnu), la capture reprend automatiquement.
 * Aucune image ne quitte l'appareil : seule l'empreinte numérique (128 nombres) est envoyée.
 */
export function FaceCapture({ onDescriptor, idleHint = "Placez votre visage dans le cercle" }: { onDescriptor: (d: number[]) => Promise<boolean>; idleHint?: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const cb = useRef(onDescriptor);
  cb.current = onDescriptor;
  const [phase, setPhase] = useState<"loading" | "scan" | "busy" | "done" | "error">("loading");
  const [msg, setMsg] = useState("Préparation de la caméra…");
  const [count, setCount] = useState(0);
  const [attempt, setAttempt] = useState(0); // « Réessayer » relance tout le chargement

  useEffect(() => {
    let stop = false;
    setPhase("loading");
    setMsg("Préparation de la caméra…");
    setCount(0);
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout>;

    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("Caméra indisponible : le site doit être ouvert en HTTPS (ou sur localhost).");
        }
        const [f, s] = await Promise.all([
          loadFaceApi(),
          navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false }),
        ]);
        stream = s;
        if (stop || !video.current) return s.getTracks().forEach((t) => t.stop());
        video.current.srcObject = s;
        await video.current.play();
        setPhase("scan");
        setMsg(idleHint);

        let samples: Float32Array[] = [];
        const loop = async () => {
          if (stop || !video.current) return;
          let delay = 300;
          try {
            const det = await f
              .detectSingleFace(video.current, new f.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.6 }))
              .withFaceLandmarks()
              .withFaceDescriptor();
            if (stop) return;
            const box = det?.detection?.box;
            const big = box && box.width > (video.current.videoWidth || 640) * 0.22;
            if (det && big) {
              samples.push(det.descriptor);
              setCount(samples.length);
              setMsg("Ne bougez plus…");
              if (samples.length >= SAMPLES) {
                const avg = Array.from({ length: 128 }, (_, i) => samples.reduce((a, d) => a + d[i], 0) / samples.length);
                samples = [];
                setPhase("busy");
                setMsg("Vérification…");
                const ok = await cb.current(avg);
                if (stop) return;
                if (ok) {
                  setPhase("done");
                  setMsg("Visage reconnu");
                  return;
                }
                setCount(0);
                setPhase("scan");
                setMsg("Non reconnu — nouvel essai…");
                delay = 1800;
              }
            } else {
              if (samples.length) samples = [];
              setCount(0);
              setMsg(det ? "Approchez-vous un peu" : idleHint);
            }
          } catch {
            /* image non exploitable : on réessaie */
          }
          timer = setTimeout(loop, delay);
        };
        void loop();
      } catch (e) {
        if (stop) return;
        const err = e as Error;
        setPhase("error");
        // erreurs internes du moteur (anglais, techniques) : message clair à la place
        const technical = /tensor|shape|backend|webgl|kernel/i.test(err.message);
        setMsg(
          err.name === "NotAllowedError" ? "Accès à la caméra refusé. Autorisez-la dans le navigateur."
          : err.name === "NotFoundError" ? "Aucune caméra détectée sur cet appareil."
          : err.name === "NotReadableError" ? "La caméra est utilisée par une autre application. Fermez-la puis réessayez."
          : technical ? "La reconnaissance faciale n'a pas pu démarrer. Réessayez ; si cela continue, rechargez la page."
          : err.message,
        );
        console.error("[Face ID]", err);
      }
    })();

    return () => {
      stop = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [idleHint, attempt]);

  const ring = phase === "done" ? "border-emerald-400" : phase === "error" ? "border-crimson-500" : count ? "border-gold-300" : "border-gold-500/50";
  return (
    <div className="flex flex-col items-center gap-4">
      <div className={`relative size-56 overflow-hidden rounded-full border-4 bg-ink-900 transition-colors sm:size-64 ${ring}`}>
        <video ref={video} muted playsInline className="size-full -scale-x-100 object-cover" aria-label="Aperçu caméra" />
        {(phase === "loading" || phase === "error") && (
          <div className="absolute inset-0 grid place-items-center bg-ink-900">
            {phase === "error" ? <CameraOff className="size-12 text-crimson-400" /> : <ScanFace className="size-14 animate-pulse text-gold-400" />}
          </div>
        )}
        {phase === "scan" && <div className="pointer-events-none absolute inset-x-0 top-0 h-1/3 animate-[scan_2.2s_ease-in-out_infinite] bg-gradient-to-b from-gold-300/0 via-gold-300/25 to-gold-300/0" />}
      </div>
      <div className="flex gap-1.5" aria-hidden>
        {Array.from({ length: SAMPLES }, (_, i) => (
          <span key={i} className={`h-1.5 w-8 rounded-full transition-colors ${i < count || phase === "busy" || phase === "done" ? "bg-gold-300" : "bg-white/10"}`} />
        ))}
      </div>
      <p className={`min-h-10 max-w-xs text-center text-sm ${phase === "error" ? "text-rose-300" : "text-cream/80"}`} role="status" aria-live="polite">
        {msg}
      </p>
      {phase === "error" && (
        <button type="button" className="btn-primary" onClick={() => setAttempt((n) => n + 1)}>Réessayer</button>
      )}
      <style>{`@keyframes scan { 0%,100% { transform: translateY(-40%); } 50% { transform: translateY(240%); } }`}</style>
    </div>
  );
}
