import { NextResponse } from "next/server";
import { q, tx } from "@/lib/db";
import { clientIp, deviceUsers, isLocked, readBody, recordFail, sameOrigin, sessionCookie, signSession } from "@/lib/auth";
import { logEvent } from "@/lib/realtime";

export const runtime = "nodejs";

const THRESHOLD = 0.45; // distance euclidienne max pour accepter un visage (plus bas = plus strict)
const MARGIN = 0.05; // écart minimum avec le 2e candidat, sinon résultat ambigu → refus

export async function POST(req: Request) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Origine refusée." }, { status: 403 });
  // Une empreinte se devine par essais : limite par adresse ET limite globale (l'adresse IP annoncée est falsifiable).
  const ip = clientIp(req);
  const key = `face:${ip}`;
  const all = "face:*";
  // limite par adresse ; la limite d'ensemble est large (elle ne doit pas permettre de couper Face ID à tout le monde)
  if (isLocked(key, ip === "direct" ? 25 : 8) || isLocked(all, 300)) return NextResponse.json({ error: "Trop de tentatives. Utilisez votre mot de passe." }, { status: 429 });

  const text = await readBody(req, 8_000);
  let body: { descriptor?: unknown } | null = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const d: unknown = body?.descriptor;
  if (!Array.isArray(d) || d.length !== 128 || d.some((n) => typeof n !== "number" || !Number.isFinite(n))) {
    return NextResponse.json({ error: "Empreinte faciale invalide." }, { status: 400 });
  }
  const probe = d as number[];

  // Face ID ne fonctionne que sur un appareil où le compte s'est déjà connecté avec son mot de passe.
  const trusted = await deviceUsers(req);
  if (!trusted.length) return NextResponse.json({ error: "Face ID n'est pas encore activé sur cet appareil : connectez-vous une fois avec votre mot de passe." }, { status: 401 });

  const users = await q<{ id: number; full_name: string; point_id: number | null; face_descriptor: number[]; session_version: number }>(
    `SELECT id, full_name, point_id, face_descriptor, session_version FROM users WHERE active AND face_descriptor IS NOT NULL AND id = ANY($1::int[])`,
    [trusted],
  );
  const ranked = users
    .map((u) => ({ u, dist: Math.sqrt(u.face_descriptor.reduce((s, v, i) => s + (v - probe[i]) ** 2, 0)) }))
    .sort((a, b) => a.dist - b.dist);
  const best = ranked[0];
  if (!best || best.dist > THRESHOLD || (ranked[1] && ranked[1].dist - best.dist < MARGIN)) {
    recordFail(key);
    recordFail(all);
    return NextResponse.json({ error: "Visage non reconnu. Réessayez ou utilisez votre mot de passe." }, { status: 401 });
  }
  await tx(async (t) => {
    await t.q(`UPDATE users SET last_login_at = now() WHERE id = $1`, [best.u.id]);
    await logEvent(t, { pointId: best.u.point_id, actorId: best.u.id, action: "LOGIN", message: `${best.u.full_name} s'est connecté (Face ID)` });
  });
  const res = NextResponse.json({ ok: true, name: best.u.full_name });
  res.cookies.set(sessionCookie(await signSession(best.u.id, best.u.session_version), req));
  return res;
}
