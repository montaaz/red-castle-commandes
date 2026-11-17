"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, MessageSquareWarning, Plus, Search, Trash2, X } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { AnswerModal, COMPLAINT_FIELDS, CATEGORIES, ComplaintBadge, ComplaintCard, ComplaintForm, ResponseBox, categoryOf, type Complaint } from "@/components/complaints";
import { Empty, ErrorBox, Loading, Modal, PageHeader, Spinner } from "@/components/ui";
import { Select } from "@/components/select";
import { ROLE_LABEL, fmtDateTime } from "@/lib/format";

const TABS: { key: string; label: string; statuses: Complaint["status"][] }[] = [
  { key: "attente", label: "En attente", statuses: ["EN_ATTENTE"] },
  { key: "acceptees", label: "Acceptées", statuses: ["ACCEPTEE"] },
  { key: "refusees", label: "Refusées", statuses: ["REFUSEE"] },
  { key: "toutes", label: "Toutes", statuses: ["EN_ATTENTE", "ACCEPTEE", "REFUSEE"] },
];
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function ReclamationsPage() {
  const { me, toast, sound } = useApp();
  const admin = me.role === "ADMIN";
  const [tab, setTab] = useState("attente");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [writing, setWriting] = useState(false);
  const [answer, setAnswer] = useState<{ c: Complaint; accept: boolean } | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const { data, error, loading, refetch } = useQuery<{ complaints: Complaint[] }>(`{ complaints { ${COMPLAINT_FIELDS} } }`, undefined, { pollMs: 60_000 });
  const all = useMemo(() => data?.complaints ?? [], [data]);

  // lien direct : /reclamations?c=12 ou ?new=1
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const c = Number(p.get("c"));
    if (c) { setOpenId(c); setTab("toutes"); }
    if (p.get("new") && !admin) setWriting(true);
  }, [admin]);

  // l'auteur arrive sur la page : s'il a des réponses non lues, on les lui montre d'abord, puis elles sont marquées lues
  const unseen = !admin && all.some((c) => c.unseen);
  useEffect(() => {
    if (!unseen) return;
    setTab((t) => (t === "attente" ? "toutes" : t));
    const id = setTimeout(() => { gql(`mutation { seeComplaints }`).catch(() => {}); }, 4000);
    return () => clearTimeout(id);
  }, [unseen]);

  const current = TABS.find((t) => t.key === tab) ?? TABS[0];
  const term = plain(search.trim());
  const shown = all.filter((c) => current.statuses.includes(c.status) && (!category || c.category === category)
    && (!term || plain([c.code, c.subject, c.message, c.authorName, c.departmentName, c.pointName, c.orderCode, c.response].filter(Boolean).join(" ")).includes(term)));
  const countOf = (key: string) => (key === "attente" ? all.filter((c) => c.status === "EN_ATTENTE").length : 0);
  const open = all.find((c) => c.id === openId) ?? null;

  const cancel = async (c: Complaint) => {
    setRemoving(c.id);
    try {
      await gql(`mutation($id: Int!) { cancelComplaint(id: $id) }`, { id: c.id });
      sound("rejected");
      toast({ tone: "info", title: "Réclamation retirée", body: c.code });
      setOpenId(null);
      await refetch();
    } catch (e) {
      toast({ tone: "error", title: "Impossible de retirer la réclamation", body: (e as Error).message });
    } finally {
      setRemoving(null);
    }
  };

  const actions = (c: Complaint, wide = false) => {
    if (c.status !== "EN_ATTENTE") return null;
    if (admin)
      return (
        <>
          <button className={`btn-primary ${wide ? "" : "flex-1"}`} onClick={() => setAnswer({ c, accept: true })}><Check className="size-4" /> Accepter</button>
          <button className={`btn-danger ${wide ? "" : "flex-1"}`} onClick={() => setAnswer({ c, accept: false })}><X className="size-4" /> Refuser</button>
        </>
      );
    if (c.authorId !== me.id) return null;
    return (
      <button className="btn-ghost" onClick={() => cancel(c)} disabled={removing === c.id}>
        {removing === c.id ? <Spinner /> : <Trash2 className="size-4" />} Retirer ma réclamation
      </button>
    );
  };

  const pending = all.filter((c) => c.status === "EN_ATTENTE");
  const urgent = pending.filter((c) => c.priority === "URGENTE").length;

  return (
    <>
      <PageHeader eyebrow={admin ? "Demandes des équipes" : "Mes demandes à la direction"} title="Réclamations">
        {admin && urgent > 0 && (
          <span className="inline-flex items-center gap-2 rounded-full border border-crimson-500/50 bg-crimson-500/10 px-3 py-2 text-xs font-semibold text-crimson-400">
            <AlertTriangle className="size-4" /> {urgent} urgente{urgent > 1 ? "s" : ""} à traiter
          </span>
        )}
        {!admin && (
          <button className="btn-primary" onClick={() => setWriting(true)}>
            <Plus className="size-4" /> Nouvelle réclamation
          </button>
        )}
      </PageHeader>

      <div className="seg mb-5 grid grid-cols-2 gap-1 rounded-[1.4rem] p-1 sm:flex sm:rounded-full" role="tablist">
        {TABS.map((t) => {
          const n = countOf(t.key);
          const on = t.key === current.key;
          return (
            <button key={t.key} role="tab" aria-selected={on} onClick={() => setTab(t.key)}
              className={`flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-[13px] font-semibold whitespace-nowrap transition sm:px-4 sm:text-sm ${on ? "seg-active" : "text-mute hover:bg-white/5 hover:text-cream"}`}>
              {t.label}
              {n > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${on ? "bg-onbrand-soft text-onbrand" : "bg-crimson-500 text-onbrand"}`}>{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-mute" />
          <input className="input !pl-10" placeholder={admin ? "Rechercher : objet, personne, département, code…" : "Rechercher : objet, code…"} value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher une réclamation" />
        </div>
        <Select fit ariaLabel="Catégorie" value={category} onChange={setCategory}
          options={[{ value: "", label: "Toutes les catégories" }, ...CATEGORIES.map((c) => ({ value: c.key, label: c.label }))]} />
      </div>

      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : shown.length === 0 ? (
        <Empty icon={<MessageSquareWarning className="size-10 text-gold-300" />}
          title={term || category ? "Aucun résultat" : current.key === "attente" ? (admin ? "Aucune réclamation à traiter" : "Aucune réclamation en attente") : "Aucune réclamation ici"}
          hint={term || category ? "Essayez un autre mot ou une autre catégorie." : admin ? "Les réclamations des équipes arriveront ici, avec une alerte sonore." : "Un problème de livraison, de qualité, de matériel ? Écrivez directement à la direction."}>
          {!admin && !term && !category && (
            <button className="btn-primary mt-3" onClick={() => setWriting(true)}><Plus className="size-4" /> Nouvelle réclamation</button>
          )}
        </Empty>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {shown.map((c) => (
            <ComplaintCard key={c.id} c={c} admin={admin} onOpen={() => setOpenId(c.id)} action={admin ? actions(c) : undefined} />
          ))}
        </div>
      )}

      {/* détail complet */}
      <Modal open={!!open} onClose={() => setOpenId(null)} title={open?.subject ?? ""} eyebrow={open ? `${open.code} · ${categoryOf(open.category).label}` : ""} size="lg"
        footer={open ? actions(open, true) ?? undefined : undefined}>
        {open && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <ComplaintBadge status={open.status} />
              {open.priority === "URGENTE" && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-crimson-500/50 bg-crimson-500/10 px-2.5 py-1 text-xs font-semibold text-crimson-400"><AlertTriangle className="size-3.5" /> Urgente</span>
              )}
              <span className="text-xs text-mute">Envoyée le {fmtDateTime(open.createdAt)}</span>
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-xl border border-white/12 bg-white/5 px-3.5 py-3 text-sm sm:grid-cols-2">
              <div className="min-w-0"><dt className="text-[11px] text-mute">De</dt><dd className="font-semibold break-words text-cream">{open.authorName} <span className="font-normal text-mute">· {ROLE_LABEL[open.authorRole]}</span></dd></div>
              <div className="min-w-0"><dt className="text-[11px] text-mute">Équipe</dt><dd className="break-words text-cream">{[open.departmentName && `${open.departmentIcon ?? ""} ${open.departmentName}`, open.pointName?.replace("Red Castle ", "")].filter(Boolean).join(" · ") || "—"}</dd></div>
              {open.orderCode && (
                <div className="min-w-0 sm:col-span-2"><dt className="text-[11px] text-mute">Commande concernée</dt>
                  <dd>{open.orderId ? <Link href={`/commandes?o=${open.orderId}`} className="font-mono text-sm text-gold-300 underline-offset-2 hover:underline">{open.orderCode}</Link> : open.orderCode}</dd></div>
              )}
            </dl>
            <p className="text-[15px] leading-relaxed break-words whitespace-pre-line text-cream">{open.message}</p>
            {open.status === "EN_ATTENTE" ? (
              <p className="rounded-xl border border-amber-400/30 bg-amber-400/8 px-3.5 py-3 text-sm text-amber-200">{admin ? "En attente de votre décision." : "La direction n'a pas encore répondu. Vous serez prévenu dès sa réponse."}</p>
            ) : (
              <ResponseBox c={open} />
            )}
          </div>
        )}
      </Modal>

      <ComplaintForm open={writing} onClose={() => setWriting(false)} onSent={() => { setTab("attente"); void refetch(); }} />
      <AnswerModal target={answer} onClose={() => setAnswer(null)} onDone={() => { setOpenId(null); void refetch(); }} />
    </>
  );
}
