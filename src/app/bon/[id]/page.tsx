"use client";
import { use, useCallback, useEffect, useState } from "react";
import { gql } from "@/lib/client";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";

type Bon = {
  id: number; code: string; kind: string; status: string; note: string | null;
  pointName: string; departmentName: string; createdByName: string; validatedByName: string | null; acceptedByName: string | null; shippedByName: string | null;
  createdAt: string; shippedAt: string | null;
  items: { id: number; name: string; unit: string; category: string; size: string | null; qtyRequested: number; qtyValidated: number | null }[];
};

const Q = `query($id: Int!) { me { role fullName } order(id: $id) { id code kind status note pointName departmentName createdByName validatedByName acceptedByName shippedByName createdAt shippedAt
  items { id name unit category size qtyRequested qtyValidated } } }`;

/** Bon de livraison imprimable (A4). La barre d'outils n'apparaît pas à l'impression. */
export default function BonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [order, setOrder] = useState<Bon | null>(null);
  const [role, setRole] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState("");

  const load = useCallback(async () => {
    try {
      const d = await gql<{ me: { role: string } | null; order: Bon | null }>(Q, { id: Number(id) });
      if (!d.me) return void (window.location.href = "/login");
      if (!d.order) return setError("Commande introuvable ou hors de votre périmètre.");
      if (["EN_ATTENTE", "VALIDEE", "REFUSEE"].includes(d.order.status)) return setError("Le bon de livraison est disponible une fois la commande acceptée par la Cuisine Centrale.");
      setRole(d.me.role);
      setOrder(d.order);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);

  useEffect(() => {
    setNow(new Date().toISOString());
    void load();
  }, [load]);

  const canShip = order?.status === "ACCEPTEE" && (role === "KITCHEN" || role === "ADMIN");

  const shipAndPrint = async () => {
    setBusy(true);
    try {
      await gql(`mutation($id: Int!) { shipOrder(id: $id) { id } }`, { id: Number(id) });
      await load();
      setNow(new Date().toISOString());
      setTimeout(() => window.print(), 150);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (error) return <div className="grid min-h-dvh place-items-center p-6 text-center text-cream/80">{error}</div>;
  if (!order) return <div className="grid min-h-dvh place-items-center text-mute">Chargement du bon…</div>;

  const lines = order.items.filter((i) => (i.qtyValidated ?? i.qtyRequested) > 0);
  return (
    <div className="min-h-dvh bg-neutral-200 py-6 print:bg-white print:py-0">
      <div className="no-print mx-auto mb-4 flex max-w-[210mm] flex-wrap items-center justify-between gap-3 px-4">
        <p className="text-sm font-medium text-neutral-700">
          {canShip ? "Imprimez le bon : la commande passera « En livraison »." : `Bon de livraison ${order.code}`}
        </p>
        <div className="flex gap-2">
          {canShip ? (
            <button onClick={shipAndPrint} disabled={busy} className="btn-primary">
              {busy ? "Un instant…" : "🖨️ Imprimer & marquer en livraison"}
            </button>
          ) : (
            <button onClick={() => window.print()} className="btn-primary">🖨️ Imprimer</button>
          )}
          <button onClick={() => window.close()} className="btn border border-neutral-400 bg-white text-neutral-800">Fermer</button>
        </div>
      </div>

      <article className="mx-auto max-w-[210mm] bg-white p-[14mm] font-sans text-[12.5px] text-black shadow-xl print:max-w-none print:p-0 print:shadow-none" style={{ colorScheme: "light" }}>
        <header className="flex items-start justify-between border-b-2 border-black pb-4">
          <div>
            <p className="font-display text-4xl leading-none font-bold tracking-wide">RED CASTLE</p>
            <p className="mt-1 text-[11px] tracking-[0.25em] text-neutral-600 uppercase">Cuisine Centrale · Dépôt</p>
          </div>
          <div className="text-right">
            <p className="text-xl font-bold tracking-wide uppercase">Bon de livraison</p>
            <p className="font-mono text-base">BL-{order.code.replace("RC-", "")}</p>
            <p className="mt-1 text-[11px] text-neutral-600">Imprimé le {fmtDateTime(now)}</p>
          </div>
        </header>

        <section className="mt-5 grid grid-cols-2 gap-4">
          <div className="rounded border border-neutral-400 p-3">
            <p className="text-[10px] font-bold tracking-widest text-neutral-500 uppercase">Expéditeur</p>
            <p className="mt-1 text-sm font-bold">Cuisine Centrale Red Castle</p>
            <p>Préparé par : {order.acceptedByName ?? "—"}</p>
            <p>Date de livraison : {fmtDate(order.shippedAt ?? now)}</p>
          </div>
          <div className="rounded border border-neutral-400 p-3">
            <p className="text-[10px] font-bold tracking-widest text-neutral-500 uppercase">Destinataire</p>
            <p className="mt-1 text-sm font-bold">{order.pointName}</p>
            <p>Département : <b>{order.departmentName}</b></p>
            <p>Commande {order.code} du {fmtDateTime(order.createdAt)}</p>
            <p>Demandée par {order.createdByName} · validée par {order.validatedByName ?? "—"}</p>
          </div>
        </section>

        <table className="mt-5 w-full border-collapse">
          <thead>
            <tr className="border-y-2 border-black text-left text-[10px] tracking-widest uppercase">
              <th className="w-8 py-2">N°</th>
              <th className="py-2">Désignation</th>
              <th className="py-2">Taille</th>
              <th className="py-2 text-right">Qté à livrer</th>
              <th className="py-2 pl-2">Unité</th>
              <th className="w-24 py-2 text-center">Qté reçue</th>
              <th className="w-10 py-2 text-center">OK</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((i, n) => (
              <tr key={i.id} className="border-b border-neutral-300">
                <td className="py-2 text-neutral-500">{n + 1}</td>
                <td className="py-2 font-semibold">
                  {i.name} <span className="font-normal text-neutral-500">· {i.category}</span>
                </td>
                <td className="py-2">{i.size ?? "—"}</td>
                <td className="py-2 text-right text-base font-bold tabular-nums">{fmtQty(i.qtyValidated ?? i.qtyRequested)}</td>
                <td className="py-2 pl-2">{i.unit}</td>
                <td className="py-2"><div className="mx-auto h-6 w-20 border-b border-neutral-500" /></td>
                <td className="py-2"><div className="mx-auto size-4 border border-neutral-700" /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-right text-[11px] text-neutral-600">{lines.length} ligne{lines.length > 1 ? "s" : ""}</p>

        {order.note && (
          <p className="mt-3 rounded border border-neutral-400 p-2.5">
            <b>Note du département :</b> {order.note}
          </p>
        )}

        <section className="mt-10 grid grid-cols-3 gap-6">
          {["Préparé par (Cuisine Centrale)", "Livreur", "Réceptionné par (Manager)"].map((t) => (
            <div key={t}>
              <p className="text-[10px] font-bold tracking-widest text-neutral-500 uppercase">{t}</p>
              <div className="mt-12 border-t border-neutral-600 pt-1 text-[10px] text-neutral-500">Nom, date et signature</div>
            </div>
          ))}
        </section>
        <p className="mt-8 border-t border-neutral-300 pt-2 text-center text-[10px] text-neutral-500">
          Toute différence doit être signalée à la réception et saisie dans l&apos;application Red Castle · {order.code}
        </p>
      </article>
      <style>{`@page { size: A4; margin: 12mm; }`}</style>
    </div>
  );
}
