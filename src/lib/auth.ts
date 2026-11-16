import { createHash, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { q1 } from "./db";

export const COOKIE = "rc_session";
const MAX_AGE = 60 * 60 * 12; // 12 h : une journée de service

export type Role = "ADMIN" | "MANAGER" | "EMPLOYEE" | "KITCHEN";

export type SessionUser = {
  id: number;
  fullName: string;
  username: string;
  role: Role;
  pointId: number | null;
  pointName: string | null;
  pointKind: string | null;
  departmentId: number | null;
  departmentName: string | null;
  hasFace: boolean;
  sessionVersion: number;
  mustChangePassword: boolean;
};

function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET manquant ou trop court (.env.local)");
  return new TextEncoder().encode(s);
}

/** `version` = users.session_version : le jeton cesse d'être valable dès que cette valeur change. */
export async function signSession(userId: number, version = 0) {
  return new SignJWT({ v: version })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(String(userId))
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
}

/**
 * Les en-têtes X-Forwarded-* sont écrits par le client s'il parle directement à l'application : on ne les croit
 * que si la requête porte le jeton de notre proxy HTTPS (scripts/https-proxy.mjs), dérivé du secret de session.
 */
const proxyToken = () => createHash("sha256").update(`rc-proxy:${process.env.JWT_SECRET ?? ""}`).digest("hex");
export function viaTrustedProxy(req: Request) {
  if (process.env.VERCEL) return true; // les X-Forwarded-* y sont écrits par la plateforme, jamais repris du client
  const got = req.headers.get("x-rc-proxy") ?? "";
  const want = proxyToken();
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

/** Vrai si la requête est arrivée en HTTPS (directement, ou derrière notre proxy). */
export function isHttps(req: Request) {
  if (viaTrustedProxy(req)) return (req.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim() === "https";
  return new URL(req.url).protocol === "https:";
}

/** Le cookie n'est marqué « Secure » qu'en HTTPS : en HTTP (réseau local), le navigateur le refuserait. */
export function sessionCookie(token: string, req: Request) {
  return {
    name: COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isHttps(req),
    path: "/",
    maxAge: MAX_AGE,
  };
}

export const USER_SELECT = `
  SELECT u.id, u.full_name AS "fullName", u.username, u.role,
         u.point_id AS "pointId", p.name AS "pointName", p.kind AS "pointKind",
         u.department_id AS "departmentId", d.name AS "departmentName",
         u.session_version AS "sessionVersion", u.must_change_password AS "mustChangePassword",
         (u.face_descriptor IS NOT NULL) AS "hasFace"
  FROM users u
  LEFT JOIN points p ON p.id = u.point_id
  LEFT JOIN departments d ON d.id = u.department_id`;

/** Vérifie le jeton puis recharge l'utilisateur : un compte désactivé perd l'accès immédiatement. */
export async function userFromToken(token: string | undefined | null): Promise<SessionUser | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    const id = Number(payload.sub);
    if (!Number.isInteger(id)) return null;
    const v = Number.isInteger(payload.v) ? (payload.v as number) : 0;
    return await q1<SessionUser>(`${USER_SELECT} WHERE u.id = $1 AND u.active AND u.session_version = $2`, [id, v]);
  } catch {
    return null;
  }
}

function tokenFromHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
export const tokenFromCookieHeader = (header: string | null) => tokenFromHeader(header, COOKIE);

// --- anti force brute (mémoire du processus) ---------------------------------
const g = globalThis as unknown as { __rcAttempts?: Map<string, { n: number; until: number }> };
const attempts = (g.__rcAttempts ??= new Map());
const LOCK_MS = 60_000;

/** `max` échecs en une minute → verrou d'une minute pour cette clé. */
export function isLocked(key: string, max = 6) {
  const a = attempts.get(key);
  return !!a && a.n >= max && a.until > Date.now();
}
export function recordFail(key: string) {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) attempts.set(key, { n: 1, until: now + LOCK_MS });
  else attempts.set(key, { n: a.n + 1, until: now + LOCK_MS });
  if (attempts.size > 5000) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
}
export function clearFails(key: string) {
  attempts.delete(key);
}
/** Adresse du client : fiable derrière notre proxy ; sinon inconnue (« direct »), jamais celle que le client annonce. */
export function clientIp(req: Request) {
  return viaTrustedProxy(req) ? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "proxy" : "direct";
}

/**
 * Contre les requêtes forgées ou lues depuis un autre site : si le navigateur annonce une origine, elle doit
 * être celle par laquelle l'application est servie (en-tête Host, non falsifiable depuis une page web).
 */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true; // navigation ou requête de même origine en GET, appels serveur à serveur
  try {
    const o = new URL(origin).host;
    const hosts = [req.headers.get("host"), new URL(req.url).host];
    if (viaTrustedProxy(req)) hosts.push(req.headers.get("x-forwarded-host"));
    return hosts.filter(Boolean).includes(o);
  } catch {
    return false;
  }
}

/** Lit le corps d'une requête sans dépasser `max` octets (même sans Content-Length). null = trop gros ou illisible. */
export async function readBody(req: Request, max: number): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const text = Buffer.concat(chunks).toString("utf8");
  // PostgreSQL refuse l'octet nul dans un texte : on écarte ces corps d'emblée
  return text.includes("\u0000") || /\\u0000/i.test(text) ? null : text;
}

// ───────── appareils de confiance (Face ID) ─────────
// Face ID n'ouvre une session QUE sur un appareil où ce compte s'est déjà connecté avec son mot de passe.
// Une photo de quelqu'un ne suffit donc plus : il faut aussi son appareil.
export const DEVICE_COOKIE = "rc_device";
const DEVICE_AGE = 60 * 60 * 24 * 180;

export async function deviceUsers(req: Request): Promise<number[]> {
  const raw = tokenFromHeader(req.headers.get("cookie"), DEVICE_COOKIE);
  if (!raw) return [];
  try {
    const { payload } = await jwtVerify(raw, secret(), { algorithms: ["HS256"], audience: "device" });
    return Array.isArray(payload.u) ? (payload.u as unknown[]).filter((x): x is number => Number.isInteger(x)).slice(0, 40) : [];
  } catch {
    return [];
  }
}

export async function deviceCookie(req: Request, userId: number) {
  const ids = [...new Set([userId, ...(await deviceUsers(req))])].slice(0, 40);
  const value = await new SignJWT({ u: ids }).setProtectedHeader({ alg: "HS256" }).setAudience("device").setIssuedAt().setExpirationTime(`${DEVICE_AGE}s`).sign(secret());
  return { name: DEVICE_COOKIE, value, httpOnly: true, sameSite: "lax" as const, secure: isHttps(req), path: "/", maxAge: DEVICE_AGE };
}
