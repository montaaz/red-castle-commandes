import { Client } from "pg";
import { createPubSub } from "graphql-yoga";
import { q1, type Tx } from "./db";

export type LiveEvent = {
  id: number;
  orderId: number | null;
  orderCode: string | null;
  orderStatus: string | null;
  pointId: number | null;
  pointName: string | null;
  departmentId: number | null;
  kitchen?: boolean;
  /** Destinataire unique (réclamations) : seul lui et la direction reçoivent l'événement. */
  targetUserId?: number | null;
  actorId: number | null;
  actorName: string | null;
  action: string;
  message: string;
  createdAt: Date | string;
};

const CHANNEL = "rc_events";
type Bus = ReturnType<typeof createPubSub<{ event: [LiveEvent] }>>;
const g = globalThis as unknown as { __rcBus?: Bus; __rcListening?: boolean };

export function bus(): Bus {
  g.__rcBus ??= createPubSub<{ event: [LiveEvent] }>();
  ensureListener();
  return g.__rcBus;
}

/** Une connexion dédiée écoute NOTIFY : toutes les instances du serveur reçoivent chaque événement. */
function ensureListener() {
  if (g.__rcListening) return;
  g.__rcListening = true;
  const connect = async () => {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    const retry = () => {
      client.removeAllListeners();
      client.on("error", () => {}); // une erreur tardive de l'ancienne connexion ne doit pas arrêter le serveur
      client.end().catch(() => {});
      setTimeout(connect, 2000);
    };
    client.on("error", retry);
    client.on("end", retry);
    client.on("notification", async (msg) => {
      const id = Number(msg.payload);
      if (!Number.isInteger(id)) return;
      try {
        const ev = await q1<LiveEvent>(`${EVENT_SELECT} WHERE e.id = $1`, [id]);
        if (ev) g.__rcBus!.publish("event", ev);
      } catch (e) {
        console.error("[realtime]", (e as Error).message);
      }
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
    } catch (e) {
      console.error("[realtime] connexion LISTEN impossible :", (e as Error).message);
      retry();
    }
  };
  void connect();
}

export const EVENT_SELECT = `
  SELECT e.id, e.order_id AS "orderId", o.code AS "orderCode", o.status AS "orderStatus",
         e.point_id AS "pointId", p.name AS "pointName", coalesce(o.department_id, e.department_id) AS "departmentId", e.kitchen, e.target_user_id AS "targetUserId",
         e.actor_id AS "actorId", u.full_name AS "actorName",
         e.action, e.message, e.created_at AS "createdAt"
  FROM order_events e
  LEFT JOIN orders o ON o.id = e.order_id
  LEFT JOIN points p ON p.id = e.point_id
  LEFT JOIN users u ON u.id = e.actor_id`;

/** Écrit une ligne de traçabilité et la diffuse en temps réel (NOTIFY part au COMMIT). */
export async function logEvent(
  t: Tx,
  e: { orderId?: number | null; pointId?: number | null; departmentId?: number | null; kitchen?: boolean; targetUserId?: number | null; actorId: number | null; action: string; message: string },
) {
  const row = await t.q1<{ id: number }>(
    `INSERT INTO order_events (order_id, point_id, department_id, kitchen, actor_id, action, message, target_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [e.orderId ?? null, e.pointId ?? null, e.departmentId ?? null, e.kitchen ?? true, e.actorId, e.action, e.message, e.targetUserId ?? null],
  );
  await t.q(`SELECT pg_notify('${CHANNEL}', $1)`, [String(row!.id)]);
}
