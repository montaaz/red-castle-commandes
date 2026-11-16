"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-context";

export async function gql<T = any>(query: string, variables?: Record<string, unknown>): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await fetch("/api/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    credentials: "same-origin",
  });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error("Le serveur ne répond pas. Vérifiez la connexion.");
  if (json.errors?.length) {
    const e = json.errors[0];
    if (e.extensions?.code === "UNAUTHENTICATED" && typeof window !== "undefined") window.location.href = "/login";
    throw new Error(e.message === "Unexpected error." ? "Erreur inattendue du serveur." : e.message);
  }
  return json.data as T;
}

/** Requête GraphQL vivante : se recharge à chaque événement temps réel (et optionnellement toutes les `pollMs`). */
export function useQuery<T = any>( // eslint-disable-line @typescript-eslint/no-explicit-any
  query: string,
  variables?: Record<string, unknown>,
  opts: { skip?: boolean; pollMs?: number } = {},
) {
  const { tick } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!opts.skip);
  const key = JSON.stringify(variables ?? {});
  const seq = useRef(0);

  const run = useCallback(async () => {
    if (opts.skip) return;
    const n = ++seq.current;
    try {
      const d = await gql<T>(query, JSON.parse(key));
      if (n === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [query, key, opts.skip]);

  useEffect(() => {
    void run();
  }, [run, tick]);

  useEffect(() => {
    if (!opts.pollMs) return;
    const id = setInterval(run, opts.pollMs);
    return () => clearInterval(id);
  }, [run, opts.pollMs]);

  return { data, error, loading, refetch: run };
}
