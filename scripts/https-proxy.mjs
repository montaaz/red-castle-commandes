// Adresse HTTPS pour le réseau local : https://<ip>:3443 → http://localhost:3000
// Les téléphones n'autorisent le partage de fichiers (PDF) et la caméra (Face ID) que sur une adresse HTTPS.
// Aucun paquet à installer : certificat auto-signé créé avec openssl, proxy écrit avec les modules de Node.
//   npm run https          (à lancer à côté de `npm run dev` ou `npm start`)
import https from "node:https";
import http from "node:http";
import net from "node:net";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "certs");
const PORT = Number(process.env.HTTPS_PORT || 3443);
const TARGET = Number(process.env.PORT || 3000);

const ips = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n.address);
const san = ["DNS:localhost", "IP:127.0.0.1", ...ips.map((i) => `IP:${i}`)].join(",");
const key = join(dir, "key.pem"), cert = join(dir, "cert.pem"), sanFile = join(dir, "san.txt");

// (re)crée le certificat si absent ou si l'adresse de la machine a changé
if (!existsSync(cert) || !existsSync(key) || !existsSync(sanFile) || readFileSync(sanFile, "utf8") !== san) {
  mkdirSync(dir, { recursive: true });
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "820", "-subj", "/CN=Red Castle (reseau local)", "-addext", `subjectAltName=${san}`, "-addext", "extendedKeyUsage=serverAuth"], { stdio: "ignore" });
  writeFileSync(sanFile, san);
  console.log("✔ certificat local créé pour :", san);
}

// Jeton que l'application reconnaît : elle ne croit les en-têtes X-Forwarded-* que s'ils viennent d'ici.
const secret = (readFileSync(join(root, ".env.local"), "utf8").match(/^JWT_SECRET=(.*)$/m) ?? [])[1]?.trim() ?? "";
const TOKEN = createHash("sha256").update(`rc-proxy:${secret}`).digest("hex");

/** En-têtes transmis : ceux du client, sauf tout X-Forwarded-* / jeton qu'il aurait écrit lui-même. */
const forward = (req) => {
  const h = {};
  for (const [k, v] of Object.entries(req.headers)) if (!/^x-forwarded-|^x-rc-proxy$|^forwarded$/i.test(k)) h[k] = v;
  return { ...h, "x-forwarded-proto": "https", "x-forwarded-host": req.headers.host ?? "", "x-forwarded-for": req.socket.remoteAddress ?? "", "x-rc-proxy": TOKEN };
};

const server = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  const up = http.request({ host: "127.0.0.1", port: TARGET, method: req.method, path: req.url, headers: forward(req) }, (r) => {
    res.writeHead(r.statusCode ?? 502, { ...r.headers, "strict-transport-security": "max-age=15552000" });
    r.pipe(res); // diffusé au fil de l'eau : le temps réel (SSE) passe sans tampon
    r.on("error", () => res.destroy());
  });
  up.on("error", () => {
    if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    res.end(`L'application ne répond pas sur le port ${TARGET}. Lancez d'abord « npm run dev » (ou « npm start »).`);
  });
  req.on("error", () => up.destroy());
  res.on("close", () => up.destroy()); // le client est parti : on libère la connexion amont
  req.pipe(up);
});
server.on("clientError", (_e, socket) => socket.destroy());
process.on("uncaughtException", (e) => console.error("[https]", e.message));

// WebSocket (rechargement à chaud en développement)
server.on("upgrade", (req, socket, head) => {
  // Seul le rechargement à chaud de Next (développement) utilise WebSocket. Tout autre « Upgrade » est refusé :
  // sinon la connexion deviendrait un tunnel brut vers l'application, en-têtes de confiance compris.
  if ((req.headers.upgrade ?? "").toLowerCase() !== "websocket" || !(req.url ?? "").startsWith("/_next/")) return socket.destroy();
  const up = net.connect(TARGET, "127.0.0.1", () => {
    const h = forward(req);
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`).join("\r\n")}\r\n\r\n`);
    if (head?.length) up.write(head);
    socket.pipe(up).pipe(socket);
  });
  const close = () => { socket.destroy(); up.destroy(); };
  up.on("error", close);
  socket.on("error", close);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`\n  Adresse sécurisée (partage PDF, Face ID) :`);
  for (const ip of ips) console.log(`    https://${ip}:${PORT}`);
  console.log(`    https://localhost:${PORT}`);
  console.log(`\n  Première visite sur un téléphone : le navigateur affiche un avertissement (certificat local).`);
  console.log(`  Choisissez « Afficher les détails » / « Avancé », puis « Visiter ce site ». C'est à faire une seule fois.\n`);
});
