// Copie les modèles de reconnaissance faciale vers public/models (servis en local, aucun CDN).
import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "node_modules", "@vladmandic", "face-api", "model");
const dest = join(root, "public", "models");
const wanted = ["tiny_face_detector_model", "face_landmark_68_model", "face_recognition_model"];

if (!existsSync(src)) {
  console.log("[models] @vladmandic/face-api pas encore installé — ignoré.");
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
let n = 0;
for (const f of readdirSync(src)) {
  if (wanted.some((w) => f.startsWith(w))) {
    cpSync(join(src, f), join(dest, f));
    n++;
  }
}
// build navigateur (IIFE → window.faceapi), chargé à la demande par une balise <script>
const vendor = join(root, "public", "vendor");
mkdirSync(vendor, { recursive: true });
cpSync(join(src, "..", "dist", "face-api.js"), join(vendor, "face-api.js"));
console.log(`[models] ${n} fichiers copiés vers public/models, face-api.js vers public/vendor`);
