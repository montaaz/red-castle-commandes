"use client";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { shortPoint } from "@/components/orders";
import { Empty, ErrorBox, Guard, Loading, PageHeader } from "@/components/ui";
import { fmtDate, fmtTime } from "@/lib/format";
import { Select } from "@/components/select";

type E = { id: number; orderId: number | null; orderCode: string | null; pointName: string | null; actorName: string | null; action: string; message: string; createdAt: string };

const ACTIONS: Record<string, { label: string; chip: string }> = {
  CREATED: { label: "Commande", chip: "border-amber-400/30 text-amber-300" },
  VALIDATED: { label: "Validation", chip: "border-sky-400/30 text-sky-300" },
  REJECTED: { label: "Refus", chip: "border-rose-500/40 text-rose-300" },
  ACCEPTED: { label: "Acceptation", chip: "border-violet-400/30 text-violet-300" },
  SHIPPED: { label: "Livraison", chip: "border-orange-400/30 text-orange-300" },
  RECEIVED: { label: "Réception", chip: "border-emerald-400/30 text-emerald-300" },
  UPDATED: { label: "Modification", chip: "border-amber-400/30 text-amber-300" },
  DELETED: { label: "Suppression", chip: "border-rose-500/40 text-rose-300" },
  STOCK: { label: "Stock", chip: "border-emerald-400/30 text-emerald-300" },
  LOGIN: { label: "Connexion", chip: "border-white/15 text-mute" },
  TEAM: { label: "Équipe", chip: "border-white/15 text-cream/80" },
  CATALOG: { label: "Configuration", chip: "border-gold-500/40 text-gold-300" },
  COMPLAINT: { label: "Réclamation", chip: "border-amber-400/30 text-amber-300" },
  COMPLAINT_ACCEPTED: { label: "Réclamation", chip: "border-emerald-400/30 text-emerald-300" },
  COMPLAINT_REJECTED: { label: "Réclamation", chip: "border-rose-500/40 text-rose-300" },
  COMPLAINT_CANCELLED: { label: "Réclamation", chip: "border-white/15 text-mute" },
};

export default function JournalPage() {
  return (
    <Guard roles={["ADMIN", "MANAGER"]}>
      <Journal />
    </Guard>
  );
}

function Journal() {
  const { me } = useApp();
  const [limit, setLimit] = useState(100);
  const [group, setGroup] = useState("");
  const { data, error, loading } = useQuery<{ events: E[] }>(
    `query($limit: Int) { events(limit: $limit) { id orderId orderCode pointName actorName action message createdAt } }`,
    { limit },
  );
  const GROUPS: Record<string, string[]> = { orders: ["CREATED", "VALIDATED", "REJECTED", "ACCEPTED", "SHIPPED", "RECEIVED", "UPDATED", "DELETED"], complaints: ["COMPLAINT", "COMPLAINT_ACCEPTED", "COMPLAINT_REJECTED", "COMPLAINT_CANCELLED"], logins: ["LOGIN"], config: ["TEAM", "CATALOG", "STOCK"] };
  const events = (data?.events ?? []).filter((e) => !group || GROUPS[group].includes(e.action));
  const days = [...new Set(events.map((e) => fmtDate(e.createdAt)))];

  return (
    <>
      <PageHeader eyebrow="Qui a fait quoi, et quand" title="Traçabilité">
        <Select fit ariaLabel="Type d'événement" value={group} onChange={setGroup}
          options={[{ value: "", label: "Tous les événements" }, { value: "orders", label: "Commandes" }, ...(me.role === "ADMIN" ? [{ value: "complaints", label: "Réclamations" }] : []), { value: "logins", label: "Connexions" }, { value: "config", label: "Équipe & configuration" }]} />
      </PageHeader>
      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : events.length === 0 ? (
        <Empty icon="📜" title="Journal vide" hint="Chaque action (commande, validation, livraison, connexion…) apparaîtra ici." />
      ) : (
        <div className="space-y-6">
          {days.map((day) => (
            <section key={day}>
              <h2 className="tag-glass mb-2.5">{day}</h2>
              <ul className="card divide-y divide-white/12">
                {events.filter((e) => fmtDate(e.createdAt) === day).map((e) => {
                  const a = ACTIONS[e.action] ?? { label: e.action, chip: "border-white/15 text-mute" };
                  return (
                    <li key={e.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3">
                      <span className="w-12 shrink-0 pt-0.5 text-sm font-semibold text-cream tabular-nums">{fmtTime(e.createdAt)}</span>
                      <span className={`w-32 shrink-0 rounded-full border px-2 py-1 text-center text-xs font-bold ${a.chip}`}>{a.label}</span>
                      <span className="min-w-0 flex-1 basis-60 text-[15px] leading-snug text-cream">
                        {e.message}
                        <span className="mt-0.5 block text-[13px] text-mute">
                          {e.actorName ?? "Système"}
                          {me.role === "ADMIN" && e.pointName ? ` · ${shortPoint(e.pointName)}` : ""}
                        </span>
                      </span>
                      {e.orderId && (
                        <Link href={`/commandes?o=${e.orderId}`} className="-my-2 flex min-h-10 shrink-0 items-center font-mono text-[13px] font-semibold text-cream hover:text-crimson-400">
                          {e.orderCode} →
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {(data?.events.length ?? 0) >= limit && limit < 300 && (
            <button className="btn-ghost mx-auto flex" onClick={() => setLimit(300)}>Afficher plus d&apos;événements</button>
          )}
        </div>
      )}
    </>
  );
}
