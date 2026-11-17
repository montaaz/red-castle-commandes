"use client";
import { useState } from "react";
import { AlarmClock, ChevronRight } from "lucide-react";
import { useQuery } from "@/lib/client";
import { fmtDateTime, fmtQty } from "@/lib/format";
import { PdfButton } from "./pdf-button";
import { ORDER_FIELDS, OrderDrawer, shortPoint, type Order } from "./orders";
import { ErrorBox, Loading, Modal, StatusBadge } from "./ui";

export type OrdersView = { title: string; subtitle?: string; filter: Record<string, unknown>; emptyHint?: string };

/** Fenêtre « voir les commandes derrière ce chiffre » : liste, détail au clic, export PDF. */
export function OrdersModal({ view, onClose }: { view: OrdersView | null; onClose: () => void }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const { data, error, loading } = useQuery<{ orders: Order[] }>(
    `query($filter: OrderFilter) { orders(filter: $filter) { ${ORDER_FIELDS} } }`,
    { filter: { limit: 200, ...(view?.filter ?? {}) } },
    { skip: !view },
  );
  const orders = view ? (data?.orders ?? []) : [];
  const lines = orders.reduce((s, o) => s + o.items.length, 0);

  return (
    <>
      <Modal
        open={!!view && openId == null}
        onClose={onClose}
        size="lg"
        title={view?.title ?? ""}
        eyebrow={view?.subtitle ?? "Commandes"}
        footer={
          <>
            <span className="mr-auto text-xs text-mute">
              {orders.length} commande{orders.length > 1 ? "s" : ""} · {lines} ligne{lines > 1 ? "s" : ""}
            </span>
            <button className="btn-ghost" onClick={onClose}>Fermer</button>
            {view && <PdfButton title={view.title} subtitle={view.subtitle} orders={orders} up />}
          </>
        }
      >
        {error && <ErrorBox message={error} />}
        {loading && !data ? (
          <Loading />
        ) : orders.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-4xl">🏰</p>
            <p className="mt-3 font-display text-2xl font-semibold">Aucune commande</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-mute">{view?.emptyHint ?? "Rien ne correspond à ce chiffre pour le moment."}</p>
          </div>
        ) : (
          <ul className="space-y-3">
            {orders.map((o) => (
              <li key={o.id}>
                <button onClick={() => setOpenId(o.id)} className="group w-full cursor-pointer rounded-2xl border border-white/8 bg-ink-900/60 p-4 text-left transition hover:border-gold-500/50" aria-label={`Ouvrir ${o.code}`}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <span className="text-xl">{o.departmentIcon}</span>
                    <span className="min-w-0 flex-1 basis-44">
                      <span className="block font-display text-lg leading-tight font-semibold break-words text-cream sm:text-xl">
                        {o.departmentName} <span className="font-sans text-sm font-normal text-mute">· {shortPoint(o.pointName)}</span>
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-mute">
                        <span className="font-mono whitespace-nowrap text-gold-400/90">{o.code}</span> · {fmtDateTime(o.createdAt)} · par <b className="font-semibold text-cream">{o.createdByName}</b>
                        {o.validatedByName && <> · {o.status === "REFUSEE" ? "refusée" : "validée"} par <b className="font-semibold text-cream">{o.validatedByName}</b></>}
                      </span>
                    </span>
                    {o.isLate && (
                      <span className="flex items-center gap-1 text-xs font-semibold text-crimson-400">
                        <AlarmClock className="size-3.5" /> Hors délai
                      </span>
                    )}
                    <StatusBadge status={o.status} />
                    <ChevronRight className="size-4 text-mute transition group-hover:translate-x-0.5 group-hover:text-gold-300" />
                  </div>
                  <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    {o.items.map((i) => {
                      const q = i.qtyReceived ?? i.qtyValidated ?? i.qtyRequested;
                      return (
                        <li key={i.id} className="flex items-baseline justify-between gap-3 border-b border-white/5 pb-1">
                          <span className="truncate text-cream/85" dir="auto">
                            {i.name}
                            {i.size && <span className="ml-1.5 text-xs text-gold-300">{i.size}</span>}
                          </span>
                          <span className="shrink-0 font-semibold text-cream tabular-nums">
                            {fmtQty(q)} <span className="text-xs font-normal text-mute">{i.unit}</span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Modal>
      <OrderDrawer id={openId} onClose={() => setOpenId(null)} />
    </>
  );
}
