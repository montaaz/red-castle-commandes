"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlarmClock, Check, ChefHat, Clock3, PackageCheck, Pencil, Printer, Shirt, ShoppingBasket, Trash2, Truck, XCircle } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { FLOW, STATUS, fmtDateTime, fmtQty, fmtTime, timeAgo, type Status } from "@/lib/format";
import { shatter } from "@/lib/shatter";
import { useApp } from "./app-context";
import { PdfButton } from "./pdf-button";
import { ErrorBox, Loading, Modal, Spinner, StatusBadge, Stepper } from "./ui";

export type Item = { id: number; articleId: number; name: string; icon: string; unit: string; category: string; size: string | null; qtyRequested: number; qtyValidated: number | null; qtyReceived: number | null; kitchenDepartmentId: number | null; kitchenDepartmentName: string | null; kitchenDepartmentIcon: string | null };
export type Order = {
  id: number; code: string; kind: string; status: Status; note: string | null; isLate: boolean; rejectReason: string | null;
  pointId: number; pointName: string; departmentId: number; departmentName: string; departmentIcon: string;
  createdById: number; createdByName: string; validatedByName: string | null; acceptedByName: string | null; shippedByName: string | null; receivedByName: string | null;
  createdAt: string; validatedAt: string | null; acceptedAt: string | null; shippedAt: string | null; receivedAt: string | null;
  items: Item[];
  events?: { id: number; actorName: string | null; action: string; message: string; createdAt: string }[];
};

export const ORDER_FIELDS = `
  id code kind status note isLate rejectReason pointId pointName departmentId departmentName departmentIcon
  createdById createdByName validatedByName acceptedByName shippedByName receivedByName
  createdAt validatedAt acceptedAt shippedAt receivedAt
  items { id articleId name icon unit category size qtyRequested qtyValidated qtyReceived kitchenDepartmentId kitchenDepartmentName kitchenDepartmentIcon }`;

export const shortPoint = (n: string) => n.replace("Red Castle ", "");
const effQty = (i: Item) => i.qtyReceived ?? i.qtyValidated ?? i.qtyRequested;

function Track({ status }: { status: Status }) {
  const idx = FLOW.indexOf(status);
  return (
    <div className="flex gap-1" aria-hidden>
      {FLOW.map((s, i) => (
        <span key={s} className="h-1 flex-1 rounded-full" style={{ background: status === "REFUSEE" ? "#f43f5e55" : i <= idx ? STATUS[status].bar : "rgb(255 255 255 / 0.08)" }} />
      ))}
    </div>
  );
}

/** Qui peut supprimer : la direction toujours ; le manager tant que la cuisine n'a pas pris la commande (ou si elle est refusée). */
export const canDeleteOrder = (role: string, status: string) => role === "ADMIN" || (role === "MANAGER" && ["EN_ATTENTE", "VALIDEE", "REFUSEE"].includes(status));

export function OrderCard({ order, onOpen, action, crashing = false, onDelete }: { order: Order; onOpen: () => void; action?: React.ReactNode; crashing?: boolean; onDelete?: () => void }) {
  const { me } = useApp();
  const [confirm, setConfirm] = useState(false);
  const card = useRef<HTMLElement>(null);
  const impact = useRef<{ x: number; y: number } | undefined>(undefined); // où l'on a cliqué « Supprimer »
  // suppression : la carte éclate comme du verre ; si la suppression échoue, elle réapparaît
  useEffect(() => {
    const el = card.current;
    if (!el) return;
    if (crashing) shatter(el, impact.current);
    else el.style.visibility = "";
  }, [crashing]);
  const deletable = !!onDelete && canDeleteOrder(me.role, order.status);
  const shown = order.items.filter((i) => effQty(i) > 0).slice(0, 4);
  const more = order.items.length - shown.length;
  return (
    <article ref={card} className={`card group flex flex-col overflow-hidden transition hover:border-gold-500/40 ${crashing ? "" : "animate-rise"}`} aria-hidden={crashing || undefined}>
      <button onClick={onOpen} className="flex flex-1 cursor-pointer flex-col gap-3 p-4 text-left sm:p-5" aria-label={`Ouvrir la commande ${order.code}`}>
        <div className="flex w-full items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/8 bg-ink-800 text-xl">{order.departmentIcon}</span>
            <div className="min-w-0">
              <p className="text-lg leading-tight font-bold text-cream">{order.departmentName}</p>
              <p className="truncate text-xs text-mute">
                {shortPoint(order.pointName)} · par <b className="font-semibold text-cream">{order.createdByName}</b>
              </p>
              {order.validatedByName && (
                <p className="truncate text-xs text-mute">
                  {order.status === "REFUSEE" ? "Refusée" : "Validée"} par <b className="font-semibold text-cream">{order.validatedByName}</b>
                </p>
              )}
            </div>
          </div>
          <StatusBadge status={order.status} kitchen={me.role === "KITCHEN"} />
        </div>

        {/* cuisine et direction : entre quels départements de la Cuisine Centrale la commande se répartit */}
        {(me.role === "KITCHEN" || me.role === "ADMIN") && (() => {
          const parts = new Map<string, number>();
          for (const i of order.items) if (effQty(i) > 0 && i.kitchenDepartmentName) parts.set(`${i.kitchenDepartmentIcon ?? ""} ${i.kitchenDepartmentName}`, (parts.get(`${i.kitchenDepartmentIcon ?? ""} ${i.kitchenDepartmentName}`) ?? 0) + 1);
          return parts.size ? (
            <div className="flex w-full flex-wrap gap-1.5">
              {[...parts].map(([name, n]) => (
                <span key={name} className="rounded-full border border-gold-500/35 bg-gold-400/10 px-2 py-0.5 text-[11px] font-semibold text-gold-200">{name} · {n}</span>
              ))}
            </div>
          ) : null;
        })()}
        <ul className="w-full space-y-1 text-sm">
          {shown.map((i) => (
            <li key={i.id} className="flex items-baseline justify-between gap-3">
              <span className="truncate text-cream/85">
                <span className="mr-1.5">{i.icon}</span>
                {i.name}
                {i.size && <span className="ml-1.5 rounded bg-white/8 px-1.5 py-0.5 text-[11px] font-semibold text-gold-300">{i.size}</span>}
              </span>
              <span className="shrink-0 font-semibold text-cream tabular-nums">
                {fmtQty(effQty(i))} <span className="text-xs font-normal text-mute">{i.unit}</span>
              </span>
            </li>
          ))}
          {more > 0 && <li className="text-xs text-mute">+ {more} autre{more > 1 ? "s" : ""} ligne{more > 1 ? "s" : ""}</li>}
        </ul>

        <div className="mt-auto w-full space-y-2.5 pt-1">
          <Track status={order.status} />
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-mute">
            <span className="flex items-center gap-1.5 font-mono text-[11px] tracking-wide whitespace-nowrap text-gold-400/90">
              {order.kind === "VETEMENT" ? <Shirt className="size-3.5" /> : <ShoppingBasket className="size-3.5" />}
              {order.code}
            </span>
            <span className="flex items-center gap-2">
              {order.isLate && (
                <span className="flex items-center gap-1 font-semibold text-crimson-400">
                  <AlarmClock className="size-3.5" /> Hors délai
                </span>
              )}
              <span className="flex items-center gap-1">
                <Clock3 className="size-3.5" /> {timeAgo(order.createdAt)}
              </span>
            </span>
          </div>
        </div>
      </button>
      {(action || deletable) && (
        <div className="border-t border-white/12 bg-black/20 p-3">
          {confirm ? (
            <div role="alertdialog" aria-label={`Supprimer la commande ${order.code}`} className="animate-fade flex flex-wrap items-center gap-2">
              <p className="w-full text-sm font-semibold text-cream">Supprimer définitivement cette commande ?</p>
              <button className="btn-ghost !min-h-10 flex-1 !px-3.5" autoFocus onClick={() => setConfirm(false)}>Annuler</button>
              <button className="btn-primary !min-h-10 flex-1 !px-3.5" onClick={(e) => { impact.current = { x: e.clientX, y: e.clientY }; setConfirm(false); onDelete?.(); }}>
                <Trash2 className="size-4" /> Supprimer
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">{action}</div>
              {deletable && (
                <button className={`btn-danger !min-h-11 shrink-0 ${action ? "!px-3" : "!px-4"}`} onClick={() => setConfirm(true)} aria-label={`Supprimer la commande ${order.code}`} title="Supprimer la commande">
                  <Trash2 className="size-4" /> {!action && "Supprimer"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

function Person({ role, name, detail, waiting, tone }: { role: string; name: string | null; detail?: string; waiting?: string; tone?: "good" | "bad" }) {
  const initials = name ? name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase() : "?";
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/6 p-3">
      <span className={`grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold ${name ? "fill-crimson" : "border border-dashed border-white/35 text-mute"}`}>{initials}</span>
      <div className="min-w-0">
        <p className="text-[10px] font-bold tracking-[0.14em] text-mute uppercase">{role}</p>
        {name ? (
          <>
            <p className={`truncate text-base leading-tight font-bold ${tone === "bad" ? "text-rose-300" : "text-cream"}`}>{name}</p>
            {detail && <p className="truncate text-xs text-mute">{detail}</p>}
          </>
        ) : (
          <p className="text-sm font-semibold text-amber-300">{waiting}</p>
        )}
      </div>
    </div>
  );
}

const STEPS: { status: Status; label: string; icon: typeof Check; at: keyof Order; by: keyof Order }[] = [
  { status: "EN_ATTENTE", label: "Commande passée", icon: ShoppingBasket, at: "createdAt", by: "createdByName" },
  { status: "VALIDEE", label: "Validée par le manager", icon: Check, at: "validatedAt", by: "validatedByName" },
  { status: "ACCEPTEE", label: "Acceptée par la Cuisine Centrale", icon: ChefHat, at: "acceptedAt", by: "acceptedByName" },
  { status: "EN_LIVRAISON", label: "Partie en livraison", icon: Truck, at: "shippedAt", by: "shippedByName" },
  { status: "RECUE", label: "Réception confirmée", icon: PackageCheck, at: "receivedAt", by: "receivedByName" },
];

/** Fiche complète d'une commande : parcours, lignes, actions selon le rôle, journal. */
/**
 * `onRemoving` : prévenu juste avant une suppression, pour que la liste joue l'animation de la carte ;
 * `onRemoveFailed` : la suppression a échoué, la carte doit revenir.
 */
export function OrderDrawer({ id, onClose, onRemoving, onRemoveFailed }: { id: number | null; onClose: () => void; onRemoving?: (id: number) => void; onRemoveFailed?: (id: number) => void }) {
  const { me, toast, sound } = useApp();
  const { data, error, loading, refetch } = useQuery<{ order: Order | null }>(
    `query($id: Int!) { order(id: $id) { ${ORDER_FIELDS} events { id actorName action message createdAt } } }`,
    { id },
    { skip: id == null },
  );
  const order = id != null && data?.order?.id === id ? data.order : null;
  const [qty, setQty] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false); // correction des quantités / de la note
  const [note, setNote] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isBoss = me.role === "MANAGER" || me.role === "ADMIN";
  const isKitchen = me.role === "KITCHEN" || me.role === "ADMIN";
  const admin = me.role === "ADMIN";
  const canEdit = !!order && isBoss && (admin ? ["EN_ATTENTE", "VALIDEE", "ACCEPTEE"] : ["EN_ATTENTE", "VALIDEE"]).includes(order.status);
  const canDelete = !!order && isBoss && (admin || ["EN_ATTENTE", "VALIDEE", "REFUSEE"].includes(order.status));
  const editMode: "validate" | "receive" | "edit" | null = !order || !isBoss ? null : editing ? "edit" : order.status === "EN_ATTENTE" ? "validate" : order.status === "EN_LIVRAISON" ? "receive" : null;
  /** quantité « actuelle » d'une ligne selon l'étape */
  const currentQty = (i: Item) => (order?.status === "EN_ATTENTE" ? i.qtyRequested : (i.qtyValidated ?? i.qtyRequested));

  // initialise les quantités modifiables quand la commande (ou son statut) change
  const sig = order ? `${order.id}:${order.status}` : "";
  useEffect(() => {
    if (!order) return;
    setQty(Object.fromEntries(order.items.map((i) => [i.id, order.status === "EN_LIVRAISON" ? (i.qtyValidated ?? 0) : i.qtyRequested])));
    setRejecting(false);
    setReason("");
    setEditing(false);
    setConfirmDelete(false);
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = useMemo(() => {
    if (!order || !editMode) return 0;
    return order.items.filter((i) => qty[i.id] !== (editMode === "receive" ? (i.qtyValidated ?? 0) : editMode === "edit" ? currentQty(i) : i.qtyRequested)).length;
  }, [order, qty, editMode]);

  const run = async (name: string, mutation: string, variables: Record<string, unknown>, done: string) => {
    setBusy(name);
    try {
      await gql(mutation, variables);
      toast({ tone: "success", title: done });
      sound("success");
      await refetch();
    } catch (e) {
      toast({ tone: "error", title: "Action impossible", body: (e as Error).message });
      await refetch();
    } finally {
      setBusy(null);
    }
  };
  const itemsInput = () => order!.items.map((i) => ({ itemId: i.id, qty: qty[i.id] ?? 0 }));

  const startEdit = () => {
    if (!order) return;
    setQty(Object.fromEntries(order.items.map((i) => [i.id, currentQty(i)])));
    setNote(order.note ?? "");
    setConfirmDelete(false);
    setEditing(true);
  };
  const cancelEdit = () => {
    if (!order) return;
    setEditing(false);
    setQty(Object.fromEntries(order.items.map((i) => [i.id, order.status === "EN_LIVRAISON" ? (i.qtyValidated ?? 0) : i.qtyRequested])));
  };
  const saveEdit = async () => {
    if (!order) return;
    setBusy("save");
    try {
      await gql(`mutation($id: Int!, $items: [ItemQtyInput!]!, $note: String) { updateOrder(id: $id, items: $items, note: $note) { id } }`, { id: order.id, items: itemsInput(), note: note.trim() || null });
      toast({ tone: "success", title: "Commande modifiée", body: "Le changement est inscrit dans la traçabilité." });
      sound("success");
      setEditing(false);
    } catch (e) {
      toast({ tone: "error", title: "Modification impossible", body: (e as Error).message });
    } finally {
      setBusy(null);
      await refetch();
    }
  };
  /** Suppression : la fiche se ferme, la carte « se fracasse » (son + animation), puis la commande est supprimée. */
  const remove = async () => {
    if (!order) return;
    const { id: oid, code } = order;
    onClose();
    onRemoving?.(oid);
    sound("crash");
    await new Promise((r) => setTimeout(r, onRemoving ? 1250 : 250));
    try {
      await gql(`mutation($id: Int!) { deleteOrder(id: $id) }`, { id: oid });
      toast({ tone: "success", title: `Commande ${code} supprimée`, body: "Son contenu reste consultable dans la traçabilité." });
    } catch (e) {
      onRemoveFailed?.(oid);
      toast({ tone: "error", title: "Suppression impossible", body: (e as Error).message });
    }
  };

  let footer: React.ReactNode = null;
  if (order && editing) {
    const empty = order.items.every((i) => !(qty[i.id] > 0));
    footer = (
      <>
        <span className="mr-auto text-xs text-mute">{empty ? "Il doit rester au moins une ligne." : "Quantité à 0 = ligne retirée."}</span>
        <button className="btn-ghost" onClick={cancelEdit} disabled={!!busy}>Annuler</button>
        <button className="btn-primary" onClick={saveEdit} disabled={!!busy || empty || (!changed && note.trim() === (order.note ?? ""))}>
          {busy === "save" ? <Spinner className="!text-onbrand" /> : <Check className="size-4" />} Enregistrer{changed ? ` (${changed})` : ""}
        </button>
      </>
    );
  } else if (order) {
    const bon = (
      <a href={`/bon/${order.id}`} target="_blank" rel="noopener" className="btn-ghost">
        <Printer className="size-4" /> Bon de livraison
      </a>
    );
    if (order.status === "EN_ATTENTE" && isBoss) {
      footer = rejecting ? (
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          <input autoFocus className="input flex-1" placeholder="Motif du refus (obligatoire)" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} aria-label="Motif du refus" />
          <button className="btn-ghost" onClick={() => setRejecting(false)}>Annuler</button>
          <button className="btn-danger" disabled={!reason.trim() || !!busy} onClick={() => run("reject", `mutation($id: Int!, $reason: String!) { rejectOrder(id: $id, reason: $reason) { id } }`, { id: order.id, reason }, "Commande refusée")}>
            {busy === "reject" ? <Spinner /> : <XCircle className="size-4" />} Confirmer le refus
          </button>
        </div>
      ) : (
        <>
          <button className="btn-danger" disabled={!!busy} onClick={() => setRejecting(true)}>
            <XCircle className="size-4" /> Refuser
          </button>
          <button className="btn-primary" disabled={!!busy} onClick={() => run("validate", `mutation($id: Int!, $items: [ItemQtyInput!]!) { validateOrder(id: $id, items: $items) { id } }`, { id: order.id, items: itemsInput() }, "Commande validée — envoyée à la Cuisine Centrale")}>
            {busy === "validate" ? <Spinner className="!text-onbrand" /> : <Check className="size-4" />}
            Valider{changed ? ` (${changed} ajustement${changed > 1 ? "s" : ""})` : ""} & envoyer
          </button>
        </>
      );
    } else if (order.status === "VALIDEE" && isKitchen) {
      footer = (
        <button className="btn-primary" disabled={!!busy} onClick={() => run("accept", `mutation($id: Int!) { acceptOrder(id: $id) { id } }`, { id: order.id }, "Commande acceptée — en préparation")}>
          {busy === "accept" ? <Spinner className="!text-onbrand" /> : <ChefHat className="size-4" />} Accepter la commande
        </button>
      );
    } else if (order.status === "ACCEPTEE" && isKitchen) {
      footer = (
        <>
          <a href={`/bon/${order.id}?expedier=1`} target="_blank" rel="noopener" className="btn-gold">
            <Printer className="size-4" /> Imprimer le bon & expédier
          </a>
          <button className="btn-ghost" disabled={!!busy} onClick={() => run("ship", `mutation($id: Int!) { shipOrder(id: $id) { id } }`, { id: order.id }, "Commande en livraison")}>
            {busy === "ship" ? <Spinner /> : <Truck className="size-4" />} Expédier sans imprimer
          </button>
        </>
      );
    } else if (order.status === "EN_LIVRAISON" && isBoss) {
      footer = (
        <>
          {bon}
          <button className="btn-primary" disabled={!!busy} onClick={() => run("receive", `mutation($id: Int!, $items: [ItemQtyInput!]!) { receiveOrder(id: $id, items: $items) { id } }`, { id: order.id, items: itemsInput() }, changed ? "Réception confirmée avec écarts" : "Réception confirmée — conforme")}>
            {busy === "receive" ? <Spinner className="!text-onbrand" /> : <PackageCheck className="size-4" />}
            Confirmer la réception{changed ? ` (${changed} écart${changed > 1 ? "s" : ""})` : ""}
          </button>
        </>
      );
    } else if (["EN_LIVRAISON", "RECUE"].includes(order.status) && me.role !== "EMPLOYEE") {
      footer = bon;
    }
  }

  const stepIdx = order ? FLOW.indexOf(order.status) : -1;

  return (
    <Modal
      open={id != null}
      onClose={onClose}
      side
      size="lg"
      title={order ? `${order.departmentName} · ${shortPoint(order.pointName)}` : "Commande"}
      eyebrow={order ? <span className="font-mono tracking-wider">{order.code}</span> : undefined}
      footer={footer}
    >
      {error && <ErrorBox message={error} />}
      {!order && loading && <Loading />}
      {!order && !loading && !error && <p className="py-10 text-center text-sm text-mute">Commande introuvable ou hors de votre périmètre.</p>}
      {order && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={order.status} kitchen={me.role === "KITCHEN"} />
            <span className="rounded-full border border-white/10 px-2.5 py-1 text-xs font-semibold text-cream/80">{order.kind === "VETEMENT" ? "👔 Vêtements" : "🧺 Produits"}</span>
            {order.isLate && <span className="rounded-full border border-crimson-500/40 bg-crimson-500/10 px-2.5 py-1 text-xs font-semibold text-crimson-400">⏰ Passée hors délai</span>}
            <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {canEdit && !editing && (
                <button className="btn-ghost !min-h-9 !px-3.5 !py-1" onClick={startEdit}><Pencil className="size-4" /> Modifier</button>
              )}
              {canDelete && !editing && (
                <button className="btn-danger !min-h-9 !px-3.5 !py-1" onClick={() => setConfirmDelete(true)}><Trash2 className="size-4" /> Supprimer</button>
              )}
              <PdfButton title={`Commande ${order.code}`} subtitle={`${order.departmentName} · ${order.pointName}`} orders={[order]} className="btn-gold !min-h-9 !py-1" />
            </span>
          </div>

          {confirmDelete && (
            <div role="alertdialog" aria-label="Confirmer la suppression" className="animate-rise rounded-2xl border border-crimson-400/70 bg-crimson-500/15 p-4">
              <p className="flex items-center gap-2 text-base font-bold text-cream"><Trash2 className="size-5 text-crimson-400" /> Supprimer la commande {order.code} ?</p>
              <p className="mt-1 text-sm text-cream/90">
                Elle disparaît pour tout le monde{order.status !== "EN_ATTENTE" && order.status !== "REFUSEE" ? ", y compris pour la Cuisine Centrale" : ""}. C&apos;est définitif ; son contenu reste écrit dans la traçabilité.
              </p>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <button className="btn-ghost" autoFocus onClick={() => setConfirmDelete(false)}>Annuler</button>
                <button className="btn-primary" onClick={remove}><Trash2 className="size-4" /> Oui, supprimer</button>
              </div>
            </div>
          )}

          {/* qui a passé la commande, qui l'a validée */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Person role="Commande passée par" name={order.createdByName} detail={`${order.departmentName} · ${fmtDateTime(order.createdAt)}`} />
            {order.status === "EN_ATTENTE" ? (
              <Person role="Validation du manager" name={null} waiting="En attente de validation" />
            ) : (
              <Person role={order.status === "REFUSEE" ? "Refusée par le manager" : "Validée par le manager"} name={order.validatedByName} detail={fmtDateTime(order.validatedAt)} tone={order.status === "REFUSEE" ? "bad" : "good"} />
            )}
          </div>

          {order.status === "REFUSEE" && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm">
              <p className="font-semibold text-rose-200">Commande refusée par {order.validatedByName}</p>
              <p className="mt-1 text-rose-100/80">Motif : {order.rejectReason}</p>
            </div>
          )}
          {editing && (
            <div>
              <label htmlFor="edit-note" className="label">Note du département</label>
              <textarea id="edit-note" className="input min-h-20 resize-y" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Aucune note" />
            </div>
          )}
          {order.note && !editing && (
            <div className="rounded-xl border border-gold-500/25 bg-gold-500/5 p-4 text-sm text-cream/90">
              <p className="eyebrow mb-1">Note du département</p>
              {order.note}
            </div>
          )}

          {/* parcours */}
          {order.status !== "REFUSEE" && (
            <ol className="grid gap-0">
              {STEPS.map((s, i) => {
                const done = i <= stepIdx;
                const at = order[s.at] as string | null;
                return (
                  <li key={s.status} className="relative flex gap-3 pb-4 last:pb-0">
                    {i < STEPS.length - 1 && <span className={`absolute top-8 left-[15px] h-[calc(100%-2rem)] w-px ${i < stepIdx ? "bg-gold-400/60" : "bg-white/10"}`} />}
                    <span className={`grid size-8 shrink-0 place-items-center rounded-full border ${done ? "border-gold-400/70 bg-gold-400/15 text-gold-300" : "border-white/10 text-mute"}`}>
                      <s.icon className="size-4" />
                    </span>
                    <div className="min-w-0 pt-1">
                      <p className={`text-sm font-semibold ${done ? "text-cream" : "text-mute"}`}>{s.label}</p>
                      {done && at && (
                        <p className="text-[13px] text-mute">
                          <b className="font-semibold text-cream">{order[s.by] as string}</b> · {fmtDateTime(at)}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}

          {/* lignes */}
          <div>
            <div className="mb-2 flex items-end justify-between">
              <p className="eyebrow">Articles ({order.items.length})</p>
              {editMode && <p className="text-xs font-semibold text-cream">{editMode === "edit" ? "Corrigez les quantités — 0 retire la ligne" : editMode === "validate" ? "Ajustez les quantités avant de valider" : "Indiquez les quantités réellement reçues"}</p>}
            </div>
            <ul className="divide-y divide-white/12 rounded-xl border border-white/8 bg-ink-900/60">
              {order.items.map((i) => {
                const base = editMode === "receive" ? (i.qtyValidated ?? 0) : editMode === "edit" ? currentQty(i) : i.qtyRequested;
                const diff = editMode && qty[i.id] !== base;
                return (
                  <li key={i.id} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-3 ${me.role === "KITCHEN" && me.departmentId != null && i.kitchenDepartmentId !== me.departmentId ? "opacity-45" : ""}`}>
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate text-sm font-medium text-cream">
                        <span className="mr-2">{i.icon}</span>
                        {i.name}
                        {i.size && <span className="ml-2 rounded bg-white/8 px-1.5 py-0.5 text-[11px] font-semibold text-gold-300">Taille {i.size}</span>}
                      </p>
                      {(me.role === "KITCHEN" || me.role === "ADMIN") && i.kitchenDepartmentName && (
                        <p className="mt-0.5"><span className="rounded-full border border-gold-500/35 bg-gold-400/10 px-2 py-0.5 text-[11px] font-semibold text-gold-200">{i.kitchenDepartmentIcon} {i.kitchenDepartmentName}</span></p>
                      )}
                      <p className="mt-0.5 text-xs text-mute tabular-nums">
                        Demandé {fmtQty(i.qtyRequested)} {i.unit}
                        {i.qtyValidated != null && i.qtyValidated !== i.qtyRequested && <span className="text-amber-300"> → validé {fmtQty(i.qtyValidated)}</span>}
                        {i.qtyReceived != null && i.qtyReceived !== i.qtyValidated && <span className="text-rose-300"> → reçu {fmtQty(i.qtyReceived)}</span>}
                      </p>
                    </div>
                    {editMode ? (
                      <div className="flex items-center gap-2">
                        {diff && <span className="text-xs font-semibold text-amber-300">modifié</span>}
                        <Stepper compact unit={i.unit} value={qty[i.id] ?? 0} onChange={(v) => setQty((q) => ({ ...q, [i.id]: v }))} />
                        <span className="w-12 text-xs text-mute">{i.unit}</span>
                      </div>
                    ) : (
                      <p className="text-right text-base font-semibold text-cream tabular-nums">
                        {fmtQty(effQty(i))} <span className="text-xs font-normal text-mute">{i.unit}</span>
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {/* journal */}
          {order.events && order.events.length > 0 && (
            <div>
              <p className="eyebrow mb-2">Traçabilité</p>
              <ul className="space-y-2.5">
                {order.events.map((e) => (
                  <li key={e.id} className="flex gap-3 text-sm">
                    <span className="w-11 shrink-0 pt-0.5 text-xs text-mute tabular-nums">{fmtTime(e.createdAt)}</span>
                    <span className="min-w-0 text-cream/85">
                      {e.message}
                      <span className="block text-xs text-mute">{e.actorName ?? "Système"} · {fmtDateTime(e.createdAt)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
