#!/usr/bin/env node
// Rend consultable (bouton « Voir » de la page Équipe) le mot de passe des comptes créés avant cette fonction,
// pour ceux qui utilisent encore le mot de passe de départ. Les autres le deviennent à leur prochaine connexion.
//   npm run db:passwords                      (base de .env.local, mot de passe de départ « redcastle123 »)
//   ENV_FILE=.env.vercel npm run db:passwords -- autre-mot-de-passe
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import pg from "pg";
import bcrypt from "bcryptjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(
  readFileSync(join(root, process.env.ENV_FILE ?? ".env.local"), "utf8").split("\n").filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const base = env.PASSWORD_VAULT_KEY || env.JWT_SECRET;
if (!env.DATABASE_URL || !base || base.length < 32) { console.error("DATABASE_URL ou JWT_SECRET manquant dans le fichier d'environnement."); process.exit(1); }
const password = process.argv[2] ?? "redcastle123";

// même chiffrement que src/lib/vault.ts
const key = Buffer.from(hkdfSync("sha256", base, "red-castle", "password-vault-v1", 32));
const seal = (text) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
};

const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();
const { rows } = await db.query(`SELECT id, username, password_hash FROM users WHERE password_enc IS NULL ORDER BY id`);
let done = 0;
for (const u of rows) {
  if (!(await bcrypt.compare(password, u.password_hash))) continue;
  await db.query(`UPDATE users SET password_enc = $2 WHERE id = $1 AND password_enc IS NULL`, [u.id, seal(password)]);
  done++;
}
console.log(`✔ ${done} compte(s) mis à jour sur ${rows.length} sans copie — les ${rows.length - done} autres le seront à leur prochaine connexion.`);
await db.end();
