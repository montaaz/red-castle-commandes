import { Pool, types, type PoolClient, type QueryResultRow } from "pg";

// NUMERIC → number (les quantités restent de petites valeurs à 2 décimales)
types.setTypeParser(1700, (v) => parseFloat(v));

const g = globalThis as unknown as { __rcPool?: Pool; __rcPoolUrl?: string };

export function pool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL manquant (.env.local) — lancez `npm run db:setup`");
  if (g.__rcPool && g.__rcPoolUrl !== url) {
    // la configuration a changé (ex. passage au compte applicatif) : on repart sur de nouvelles connexions
    void g.__rcPool.end().catch(() => {});
    g.__rcPool = undefined;
  }
  if (!g.__rcPool) {
    // Sur Vercel chaque instance ouvre son propre groupe de connexions : on le garde petit pour ne pas saturer PostgreSQL.
    g.__rcPool = new Pool({ connectionString: url, max: process.env.VERCEL ? 3 : 10, idleTimeoutMillis: process.env.VERCEL ? 10_000 : 30_000, connectionTimeoutMillis: 5_000, statement_timeout: 15_000 });
    g.__rcPoolUrl = url;
    g.__rcPool.on("error", (e) => console.error("[pg] erreur pool", e.message));
  }
  return g.__rcPool;
}

export const TZ = process.env.APP_TIMEZONE || "Africa/Tunis";

export async function q<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool().query<T>(sql, params)).rows;
}

export async function q1<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

export type Tx = {
  q: <T extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) => Promise<T[]>;
  q1: <T extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) => Promise<T | null>;
};

export async function tx<R>(fn: (t: Tx) => Promise<R>): Promise<R> {
  const client: PoolClient = await pool().connect();
  const t: Tx = {
    q: async (sql, params = []) => (await client.query(sql, params)).rows as never,
    q1: async (sql, params = []) => ((await client.query(sql, params)).rows[0] ?? null) as never,
  };
  try {
    await client.query("BEGIN");
    const r = await fn(t);
    await client.query("COMMIT");
    return r;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
