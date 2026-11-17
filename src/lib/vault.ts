import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Copie lisible des mots de passe, pour que la direction et les managers puissent les retrouver.
 * La connexion continue de se faire sur l'empreinte bcrypt ; ceci est une copie chiffrée (AES-256-GCM)
 * avec une clé qui ne vit que sur le serveur : la base seule ne suffit pas à lire les mots de passe.
 * Clé : PASSWORD_VAULT_KEY si elle est définie, sinon dérivée de JWT_SECRET.
 */
function key() {
  const base = process.env.PASSWORD_VAULT_KEY || process.env.JWT_SECRET;
  if (!base || base.length < 32) throw new Error("JWT_SECRET manquant ou trop court (.env.local)");
  return Buffer.from(hkdfSync("sha256", base, "red-castle", "password-vault-v1", 32));
}

export function sealPassword(password: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(password, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** Renvoie null si la copie est absente, abîmée ou chiffrée avec une ancienne clé. */
export function openPassword(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const [v, iv, tag, data] = sealed.split(".");
    if (v !== "v1") return null;
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}
