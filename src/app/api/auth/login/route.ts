import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { q1, tx } from "@/lib/db";
import { clearFails, clientIp, deviceCookie, isLocked, readBody, recordFail, sameOrigin, sessionCookie, signSession } from "@/lib/auth";
import { logEvent } from "@/lib/realtime";
import { sealPassword } from "@/lib/vault";

export const runtime = "nodejs";

// Hash factice : même temps de réponse que l'identifiant existe ou non.
const DUMMY = bcrypt.hashSync("red-castle-dummy", 10);

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Origine refusée." }, { status: 403 });
  const text = await readBody(req, 2_000);
  let body: { username?: unknown; password?: unknown } | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const username = typeof body?.username === "string" ? body.username.trim().toLowerCase().slice(0, 40) : "";
  const password = typeof body?.password === "string" ? body.password.slice(0, 200) : "";
  if (!username || !password) return NextResponse.json({ error: "Identifiant et mot de passe requis." }, { status: 400 });

  // Deux limites : stricte par (compte, adresse) — et plus large par compte, pour qu'un attaquant qui change
  // d'adresse ne puisse pas deviner sans fin, sans pour autant bloquer le compte avec six essais.
  const ip = clientIp(req);
  const key = `pw:${username}:${ip}`;
  const ipKey = `pw:${username}`;
  if (isLocked(key, ip === "direct" ? 10 : 6) || isLocked(ipKey, 30)) return NextResponse.json({ error: "Trop de tentatives. Réessayez dans une minute." }, { status: 429 });

  const user = await q1<{ id: number; full_name: string; password_hash: string; point_id: number | null; session_version: number; has_copy: boolean }>(
    `SELECT id, full_name, password_hash, point_id, session_version, password_enc IS NOT NULL AS has_copy FROM users WHERE username = $1 AND active`,
    [username],
  );
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY);
  if (!user || !ok) {
    recordFail(key);
    recordFail(ipKey);
    return NextResponse.json({ error: "Identifiant ou mot de passe incorrect." }, { status: 401 });
  }
  clearFails(key);
  await tx(async (t) => {
    await t.q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]);
    // comptes créés avant la copie lisible : elle est enregistrée à la première connexion réussie
    if (!user.has_copy) await t.q(`UPDATE users SET password_enc = $2 WHERE id = $1`, [user.id, sealPassword(password)]);
    await logEvent(t, { pointId: user.point_id, actorId: user.id, action: "LOGIN", message: `${user.full_name} s'est connecté (mot de passe)` });
  });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(sessionCookie(await signSession(user.id, user.session_version), req));
  res.cookies.set(await deviceCookie(req, user.id)); // cet appareil pourra utiliser Face ID pour ce compte
  return res;
}
