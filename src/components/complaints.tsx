"use client";
import { useEffect, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, Clock3, MessageSquareWarning, Package, Scale, Send, ShieldCheck, Sparkles, Truck, Users, Wrench, X, XCircle } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "./app-context";
import { ROLE_LABEL, fmtDateTime, timeAgo } from "@/lib/format";
import { ErrorBox, Modal, Spinner } from "./ui";
import { Select } from "./select";

export type Complaint = {
  id: number; code: string; status: "EN_ATTENTE" | "ACCEPTEE" | "REFUSEE"; category: string; priority: "NORMALE" | "URGENTE";
  subject: string; message: string; response: string | null;
  authorId: number; authorName: string; authorRole: string; pointName: string | null; departmentName: string | null; departmentIcon: string | null;
  orderId: number | null; orderCode: string | null; answeredByName: string | null; answeredAt: string | null; createdAt: string; unseen: boolean;
};

export const COMPLAINT_FIELDS = `id code status category priority subject message response authorId authorName authorRole pointName departmentName departmentIcon orderId orderCode answeredByName answeredAt createdAt unseen`;

type Icon = React.ComponentType<{ className?: string }>;
export const CATEGORIES: { key: string; label: string; hint: string; icon: Icon }[] = [
  { key: "LIVRAISON", label: "Livraison", hint: "Retard, erreur de livraison", icon: Truck },
  { key: "QUALITE", label: "Qualité", hint: "Produit abîmé ou non conforme", icon: Sparkles },
  { key: "QUANTITE", label: "Quantité", hint: "Manquant ou en trop", icon: Scale },
  { key: "MATERIEL", label: "Matériel", hint: "Équipement, tenue, panne", icon: Wrench },
  { key: "EQUIPE", label: "Équipe", hint: "Organisation, planning", icon: Users },
  { key: "AUTRE", label: "Autre", hint: "Tout autre sujet", icon: Package },
];
export const categoryOf = (key: string) => CATEGORIES.find((c) => c.key === key) ?? CATEGORIES[CATEGORIES.length - 1];

export const COMPLAINT_STATUS: Record<Complaint["status"], { label: string; chip: string; dot: string; icon: Icon }> = {
  EN_ATTENTE: { label: "En attente", chip: "bg-amber-400/12 text-amber-300 border-amber-400/30", dot: "bg-amber-400", icon: Clock3 },
  ACCEPTEE: { label: "Acceptée", chip: "bg-emerald-400/12 text-emerald-300 border-emerald-400/30", dot: "bg-emerald-400", icon: CheckCircle2 },
  REFUSEE: { label: "Refusée", chip: "bg-rose-500/12 text-rose-300 border-rose-500/30", dot: "bg-rose-500", icon: XCircle },
};

const short = (p: string | null) => (p ? p.replace("Red Castle ", "") : "");

export function ComplaintBadge({ status }: { status: Complaint["status"] }) {
  const s = COMPLAINT_STATUS[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${s.chip}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} /> {s.label}
    </span>
  );
}

/** Les trois étapes d'une réclamation : envoyée, à l'étude, décision. */
function Steps({ status }: { status: Complaint["status"] }) {
  const done = status !== "EN_ATTENTE";
  const end = status === "REFUSEE" ? "bg-rose-500" : "bg-emerald-400";
  return (
    <div className="flex items-center gap-1.5" aria-hidden>
      <span className="h-1.5 flex-1 rounded-full bg-amber-400" />
      <span className={`h-1.5 flex-1 rounded-full ${done ? end : "animate-pulse bg-amber-400/50"}`} />
      <span className={`h-1.5 flex-1 rounded-full ${done ? end : "bg-white/10"}`} />
    </div>
  );
}

/** La réponse de la direction, telle que l'auteur la lit. */
export function ResponseBox({ c, clamp = false }: { c: Complaint; clamp?: boolean }) {
  if (c.status === "EN_ATTENTE") return null;
  const ok = c.status === "ACCEPTEE";
  return (
    <div className={`w-full rounded-xl border px-3.5 py-3 ${ok ? "border-emerald-400/35 bg-emerald-400/8" : "border-rose-500/40 bg-rose-500/8"}`}>
      <p className={`flex items-center gap-1.5 text-[11px] font-bold tracking-[0.12em] uppercase ${ok ? "text-emerald-300" : "text-rose-300"}`}>
        <ShieldCheck className="size-3.5" /> Réponse de la direction
      </p>
      <p className={`mt-1.5 text-sm leading-snug break-words whitespace-pre-line text-cream ${clamp ? "line-clamp-3" : ""}`}>
        {c.response || (ok ? "Votre réclamation est acceptée. La direction s'en occupe." : "Réclamation refusée.")}
      </p>
      <p className="mt-1.5 text-[11px] text-mute">
        {c.answeredByName ?? "Direction"} · {fmtDateTime(c.answeredAt)}
      </p>
    </div>
  );
}

/** Carte d'une réclamation, dans l'esprit des cartes de commande. */
export function ComplaintCard({ c, admin, onOpen, action }: { c: Complaint; admin: boolean; onOpen: () => void; action?: React.ReactNode }) {
  const cat = categoryOf(c.category);
  const urgent = c.priority === "URGENTE" && c.status === "EN_ATTENTE";
  return (
    <article className={`card group animate-rise flex flex-col overflow-hidden transition hover:border-gold-500/40 ${urgent ? "!border-crimson-500/60" : ""} ${c.unseen && !admin ? "!border-gold-400/70" : ""}`}>
      <button onClick={onOpen} className="flex flex-1 cursor-pointer flex-col gap-3 p-4 text-left sm:p-5" aria-label={`Ouvrir la réclamation ${c.code}`}>
        <div className="flex w-full items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className={`grid size-11 shrink-0 place-items-center rounded-xl border ${urgent ? "border-crimson-500/50 bg-crimson-500/15 text-crimson-400" : "border-white/8 bg-ink-800 text-gold-300"}`}>
              <cat.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-lg leading-tight font-bold break-words text-cream">{c.subject}</p>
              <p className="text-xs break-words text-mute">
                {cat.label}
                {admin ? (
                  <>
                    {" · par "}
                    <b className="font-semibold text-cream">{c.authorName}</b>
                  </>
                ) : null}
              </p>
              {admin && (
                <p className="truncate text-xs text-mute">
                  {[ROLE_LABEL[c.authorRole], c.departmentName && `${c.departmentIcon ?? ""} ${c.departmentName}`, short(c.pointName)].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
          <ComplaintBadge status={c.status} />
        </div>

        <p className="line-clamp-3 w-full text-sm leading-snug break-words whitespace-pre-line text-cream/85">{c.message}</p>
        <ResponseBox c={c} clamp />

        <div className="mt-auto w-full space-y-2.5 pt-1">
          <Steps status={c.status} />
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs text-mute">
            <span className="flex items-center gap-1.5 font-mono text-[11px] tracking-wide whitespace-nowrap text-gold-400/90">
              <MessageSquareWarning className="size-3.5" /> {c.code}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {urgent && (
                <span className="flex items-center gap-1 font-semibold text-crimson-400">
                  <AlertTriangle className="size-3.5" /> Urgente
                </span>
              )}
              {c.unseen && !admin && <span className="rounded-full bg-gold-400/20 px-2 py-0.5 text-[11px] font-bold text-gold-200">Nouvelle réponse</span>}
              {c.orderCode && <span className="font-mono text-[11px] whitespace-nowrap">{c.orderCode}</span>}
              <span className="whitespace-nowrap">{timeAgo(c.createdAt)}</span>
            </span>
          </div>
        </div>
      </button>
      {action && <div className="flex flex-wrap gap-2 border-t border-white/8 bg-black/10 px-4 py-3 sm:px-5">{action}</div>}
    </article>
  );
}

/** Formulaire de réclamation : va directement à la direction. */
export function ComplaintForm({ open, onClose, onSent }: { open: boolean; onClose: () => void; onSent?: (c: Complaint) => void }) {
  const { me, toast, sound } = useApp();
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState<"NORMALE" | "URGENTE">("NORMALE");
  const [orderId, setOrderId] = useState(0);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data } = useQuery<{ orders: { id: number; code: string; departmentName: string; createdAt: string }[] }>(
    `query($f: OrderFilter) { orders(filter: $f) { id code departmentName createdAt } }`,
    { f: { days: 21, limit: 25 } },
    { skip: !open },
  );

  useEffect(() => {
    if (!open) return;
    setCategory(""); setPriority("NORMALE"); setOrderId(0); setSubject(""); setMessage(""); setError(null);
  }, [open]);

  const ready = !!category && subject.trim().length >= 3 && message.trim().length >= 10;
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError(null);
    try {
      const d = await gql<{ createComplaint: Complaint }>(
        `mutation($input: ComplaintInput!) { createComplaint(input: $input) { ${COMPLAINT_FIELDS} } }`,
        { input: { category, priority, subject: subject.trim(), message: message.trim(), orderId: orderId || null } },
      );
      sound("created");
      toast({ tone: "success", title: "Réclamation envoyée à la direction", body: `${d.createComplaint.code} — vous serez prévenu dès qu'elle aura répondu.` });
      onSent?.(d.createComplaint);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const from = [me.fullName, me.departmentName, short(me.pointName)].filter(Boolean).join(" · ");
  return (
    <Modal open={open} onClose={onClose} title="Nouvelle réclamation" eyebrow="Directement à la direction" size="lg"
      footer={
        <>
          <button className="btn-ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button className="btn-primary" onClick={send} disabled={!ready || busy}>
            {busy ? <Spinner className="!text-current" /> : <Send className="size-4" />} Envoyer à la direction
          </button>
        </>
      }>
      <div className="space-y-5">
        <p className="flex items-start gap-2.5 rounded-xl border border-white/12 bg-white/5 px-3.5 py-3 text-sm text-cream/90">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-gold-300" />
          <span className="min-w-0 break-words">
            De <b className="text-cream">{from}</b>. Seule la direction lit cette réclamation et y répond.
          </span>
        </p>

        <div>
          <p className="label">De quoi s'agit-il ?</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Catégorie">
            {CATEGORIES.map((c) => {
              const on = category === c.key;
              return (
                <button key={c.key} type="button" role="radio" aria-checked={on} onClick={() => setCategory(c.key)}
                  className={`flex min-h-16 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${on ? "border-gold-400/70 bg-gold-400/15" : "border-white/12 bg-white/5 hover:border-white/30"}`}>
                  <c.icon className={`size-5 shrink-0 ${on ? "text-gold-200" : "text-mute"}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-cream">{c.label}</span>
                    <span className="block text-[11px] leading-tight text-mute">{c.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <p className="label">Urgence</p>
            <div className="seg grid grid-cols-2 gap-1 rounded-full p-1" role="radiogroup" aria-label="Urgence">
              {(["NORMALE", "URGENTE"] as const).map((p) => (
                <button key={p} type="button" role="radio" aria-checked={priority === p} onClick={() => setPriority(p)}
                  className={`flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition ${priority === p ? (p === "URGENTE" ? "bg-crimson-500 text-onbrand" : "seg-active") : "text-mute hover:text-cream"}`}>
                  {p === "URGENTE" && <AlertTriangle className="size-4" />} {p === "URGENTE" ? "Urgente" : "Normale"}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="label" htmlFor="rec-order">Commande concernée <span className="font-normal text-mute">(facultatif)</span></label>
            <Select id="rec-order" value={orderId} onChange={setOrderId} ariaLabel="Commande concernée"
              options={[{ value: 0, label: "Aucune commande" }, ...(data?.orders ?? []).map((o) => ({ value: o.id, label: o.code, hint: `${o.departmentName} · ${fmtDateTime(o.createdAt)}` }))]} />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="rec-subject">Objet</label>
          <input id="rec-subject" className="input" maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="ex. Livraison incomplète ce matin" autoComplete="off" />
        </div>
        <div>
          <label className="label" htmlFor="rec-message">Détail</label>
          <textarea id="rec-message" className="input min-h-32 resize-y" maxLength={1500} value={message} onChange={(e) => setMessage(e.target.value)}
            placeholder="Que s'est-il passé, quand, et que souhaitez-vous ?" />
          <p className="mt-1 flex justify-between text-[11px] text-mute">
            <span>{message.trim().length < 10 ? "10 caractères au moins" : "Clair et précis : la direction répondra plus vite."}</span>
            <span className="tabular-nums">{message.length}/1500</span>
          </p>
        </div>
        {error && <ErrorBox message={error} />}
      </div>
    </Modal>
  );
}

const QUICK = {
  accept: ["Bien reçu, nous nous en occupons aujourd'hui.", "Vous avez raison. Le nécessaire sera fait.", "Acceptée : la Cuisine Centrale est prévenue."],
  reject: ["Après vérification, la livraison était conforme à la commande.", "Ce point ne dépend pas de la direction : voyez avec votre manager.", "Demande déjà traitée dans une réclamation précédente."],
};

/** Fenêtre de décision de la direction : accepter ou refuser, avec la réponse que lira l'auteur. */
export function AnswerModal({ target, onClose, onDone }: { target: { c: Complaint; accept: boolean } | null; onClose: () => void; onDone: () => void }) {
  const { toast, sound } = useApp();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setText(""); setError(null); }, [target]);
  if (!target) return null;
  const { c, accept } = target;
  const ready = accept || text.trim().length >= 3;
  const send = async () => {
    if (!ready || busy) return;
    setBusy(true); setError(null);
    try {
      await gql(`mutation($id: Int!, $accept: Boolean!, $response: String) { answerComplaint(id: $id, accept: $accept, response: $response) { id } }`, { id: c.id, accept, response: text.trim() || null });
      sound(accept ? "validated" : "rejected");
      toast({ tone: accept ? "success" : "info", title: accept ? "Réclamation acceptée" : "Réclamation refusée", body: `${c.authorName} est prévenu.` });
      onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} title={accept ? "Accepter la réclamation" : "Refuser la réclamation"} eyebrow={`${c.code} · ${c.authorName}`}
      footer={
        <>
          <button className="btn-ghost" onClick={onClose} disabled={busy}>Annuler</button>
          <button className={accept ? "btn-primary" : "btn-danger"} onClick={send} disabled={!ready || busy}>
            {busy ? <Spinner className="!text-current" /> : accept ? <Check className="size-4" /> : <X className="size-4" />} {accept ? "Accepter et répondre" : "Refuser et répondre"}
          </button>
        </>
      }>
      <div className="space-y-4">
        <div className="rounded-xl border border-white/12 bg-white/5 px-3.5 py-3">
          <p className="text-sm font-semibold break-words text-cream">{c.subject}</p>
          <p className="mt-1 line-clamp-4 text-sm break-words whitespace-pre-line text-cream/80">{c.message}</p>
        </div>
        <div>
          <label className="label" htmlFor="rec-answer">Votre réponse {accept ? <span className="font-normal text-mute">(facultative)</span> : <span className="font-normal text-mute">(obligatoire)</span>}</label>
          <textarea id="rec-answer" className="input min-h-28 resize-y" maxLength={800} value={text} onChange={(e) => setText(e.target.value)} autoFocus
            placeholder={accept ? "Ce qui va être fait, et quand." : "Expliquez pourquoi la réclamation est refusée."} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(accept ? QUICK.accept : QUICK.reject).map((q) => (
              <button key={q} type="button" onClick={() => setText(q)} className="cursor-pointer rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-left text-xs text-cream/90 transition hover:border-gold-400/50">{q}</button>
            ))}
          </div>
        </div>
        {error && <ErrorBox message={error} />}
      </div>
    </Modal>
  );
}
