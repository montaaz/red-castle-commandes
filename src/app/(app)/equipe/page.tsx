"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlarmClock, Check, ClipboardList, Copy, Eye, EyeOff, Hourglass, MessageCircle, Mic, Pencil, Send, Plus, ScanFace, Search, ShieldCheck, Trash2, UserX } from "lucide-react";
import { FaceCapture } from "@/components/face-capture";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { OrderDrawer, shortPoint } from "@/components/orders";
import { Empty, ErrorBox, Guard, Loading, Modal, PageHeader, Spinner, PasswordInput } from "@/components/ui";
import { TimePicker } from "@/components/time-picker";
import { ROLE_LABEL, timeAgo } from "@/lib/format";
import { Select } from "@/components/select";

type U = { id: number; fullName: string; username: string; role: string; pointId: number | null; pointName: string | null; departmentId: number | null; departmentName: string | null; hasFace: boolean; active: boolean; lastLoginAt: string | null; phone: string | null; orderDeadline: string | null; remindersToday: string | null };
type P = { id: number; name: string; kind: string; departments: { id: number; name: string; icon: string; active: boolean }[] };
type Form = { id: number | null; fullName: string; username: string; password: string; role: string; pointId: number | null; departmentId: number | null; active: boolean; phone: string; orderDeadline: string };

const Q = `{ users { id fullName username role pointId pointName departmentId departmentName hasFace active lastLoginAt phone orderDeadline remindersToday }
             whatsappStatus { online session }
             points { id name kind departments { id name icon active } } }`;

export default function EquipePage() {
  return (
    <Guard roles={["ADMIN", "MANAGER"]}>
      <Equipe />
    </Guard>
  );
}

function Equipe() {
  const { me, toast } = useApp();
  const admin = me.role === "ADMIN";
  const { data, error, loading, refetch } = useQuery<{ users: U[]; points: P[]; whatsappStatus: { online: boolean; session: string | null } }>(Q, undefined, { pollMs: 60_000 });
  // commande du jour, par département : la carte de chaque employé dit si la sienne est passée
  const { data: today } = useQuery<{ todayStatus: { departmentId: number; state: string; deadline: string }[] }>(`{ todayStatus { departmentId state deadline } }`, undefined, { pollMs: 60_000 });
  const dayOf = useMemo(() => new Map((today?.todayStatus ?? []).map((d) => [d.departmentId, d])), [today]);
  // heure courante du restaurant (minutes depuis minuit) : sert à dire si l'heure limite personnelle est dépassée
  const [nowMin, setNowMin] = useState<number | null>(null);
  useEffect(() => {
    const read = () => { const [h, m] = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Tunis", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()).split(":").map(Number); setNowMin(h * 60 + m); };
    read();
    const id = setInterval(read, 30_000);
    return () => clearInterval(id);
  }, []);
  const [testing, setTesting] = useState(false);
  const testWhatsApp = async (id: number, voice = false) => {
    setTesting(true);
    try {
      await gql(`mutation($id: Int!, $voice: Boolean) { testWhatsApp(userId: $id, voice: $voice) }`, { id, voice });
      const wa = data?.whatsappStatus;
      toast(wa?.online && wa.session === "ready"
        ? { tone: "success", title: "Message d'essai en route", body: "Il arrive sur WhatsApp dans la minute." }
        : { tone: "alert", title: "Essai enregistré, mais WhatsApp n'est pas prêt", body: !wa?.online ? "Le service de rappels ne tourne pas (npm run whatsapp)." : "Le compte WhatsApp doit être relié (QR code à scanner)." });
    } catch (e) {
      toast({ tone: "error", title: "Essai impossible", body: (e as Error).message });
    } finally {
      setTesting(false);
    }
  };
  // dernière commande du département d'un employé, ouverte dans le même tiroir que sur la page Commandes
  const [lastOrder, setLastOrder] = useState<number | null>(null);
  const [looking, setLooking] = useState<number | null>(null);
  const openLast = async (u: U) => {
    setLooking(u.id);
    try {
      const d = await gql<{ orders: { id: number }[] }>(`query($f: OrderFilter) { orders(filter: $f) { id } }`, { f: { departmentId: u.departmentId, limit: 1 } });
      if (d.orders[0]) setLastOrder(d.orders[0].id);
      else toast({ tone: "info", title: "Aucune commande", body: `${u.departmentName ?? "Ce département"} n'a encore passé aucune commande.` });
    } catch (e) {
      toast({ tone: "error", title: "Commande introuvable", body: (e as Error).message });
    } finally {
      setLooking(null);
    }
  };
  const [search, setSearch] = useState("");
  // arrivée depuis la recherche générale : /equipe?q=identifiant
  useEffect(() => { const q = new URLSearchParams(window.location.search).get("q"); if (q) setSearch(q); }, []);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // mot de passe actuel du compte ouvert : demandé au serveur seulement quand on clique sur « Voir » ou « Copier »
  const [secret, setSecret] = useState<{ value: string | null; loaded: boolean; shown: boolean; busy: boolean }>({ value: null, loaded: false, shown: false, busy: false });
  useEffect(() => setSecret({ value: null, loaded: false, shown: false, busy: false }), [form?.id]);
  const loadSecret = async (id: number) => {
    if (secret.loaded) return secret.value;
    setSecret((s) => ({ ...s, busy: true }));
    try {
      const d = await gql<{ revealPassword: string | null }>(`mutation($id: Int!) { revealPassword(userId: $id) }`, { id });
      setSecret((s) => ({ ...s, value: d.revealPassword, loaded: true, busy: false }));
      return d.revealPassword;
    } catch (e) {
      setSecret((s) => ({ ...s, busy: false }));
      toast({ tone: "error", title: "Mot de passe indisponible", body: (e as Error).message });
      return undefined;
    }
  };
  const copySecret = async (id: number) => {
    const v = await loadSecret(id);
    if (v === undefined) return;
    if (v === null) return void toast({ tone: "error", title: "Mot de passe inconnu", body: "Il sera connu après la prochaine connexion de la personne, ou définissez-en un nouveau." });
    try {
      if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(v);
      else {
        // page en HTTP (réseau local) : l'ancien procédé de copie fonctionne encore
        const ta = Object.assign(document.createElement("textarea"), { value: v });
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.append(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove();
        if (!ok) throw new Error("copie refusée");
      }
      toast({ tone: "success", title: "Mot de passe copié" });
    } catch {
      setSecret((s) => ({ ...s, shown: true }));
      toast({ tone: "error", title: "Copie impossible", body: "Le mot de passe est affiché : copiez-le à la main." });
    }
  };
  const [faceFor, setFaceFor] = useState<U | null>(null); // fiche Face ID ouverte
  const [capturing, setCapturing] = useState(false);
  const [facePw, setFacePw] = useState(""); // mot de passe de la personne connectée, exigé pour enregistrer un visage

  const salePoints = useMemo(() => (data?.points ?? []).filter((p) => p.kind === "VENTE"), [data]);
  const users = (data?.users ?? []).filter((u) => !search || `${u.fullName} ${u.username} ${u.departmentName ?? ""} ${u.pointName ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const canEdit = (u: U) => admin || u.role === "EMPLOYEE";

  const blank = (): Form => ({ id: null, fullName: "", username: "", password: "", role: "EMPLOYEE", pointId: admin ? (salePoints[0]?.id ?? null) : me.pointId, departmentId: null, active: true, phone: "", orderDeadline: "" });
  const edit = (u: U): Form => ({ id: u.id, fullName: u.fullName, username: u.username, password: "", role: u.role, pointId: u.pointId, departmentId: u.departmentId, active: u.active, phone: u.phone ? `+${u.phone}` : "", orderDeadline: u.orderDeadline ?? "" });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setFormError(null);
    try {
      await gql(`mutation($input: UserInput!) { saveUser(input: $input) { id } }`, { input: { ...form, password: form.password || null, phone: form.phone.trim() || null, orderDeadline: form.orderDeadline || null } });
      toast({ tone: "success", title: form.id ? "Compte mis à jour" : "Compte créé" });
      setForm(null);
      void refetch();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  // la fiche suit les données fraîches (statut Face ID à jour après chaque action)
  const faceUser = faceFor ? (data?.users.find((x) => x.id === faceFor.id) ?? faceFor) : null;

  const removeFace = async (u: U) => {
    try {
      await gql(`mutation($id: Int!) { removeFace(userId: $id) }`, { id: u.id });
      toast({ tone: "success", title: `Face ID supprimé pour ${u.fullName}` });
      void refetch();
    } catch (err) {
      toast({ tone: "error", title: "Action impossible", body: (err as Error).message });
    }
  };

  const faceId = faceFor?.id;
  const onFace = useCallback(
    async (descriptor: number[]) => {
      try {
        await gql(`mutation($d: [Float!]!, $id: Int, $p: String!) { enrollFace(descriptor: $d, userId: $id, password: $p) }`, { d: descriptor, id: faceId, p: facePw });
        toast({ tone: "success", title: "Face ID enregistré", body: "Elle pourra s'en servir sur tout appareil où elle s'est déjà connectée avec son mot de passe." });
        void refetch();
        setTimeout(() => setCapturing(false), 900);
        return true;
      } catch (err) {
        toast({ tone: "error", title: "Enregistrement impossible", body: (err as Error).message });
        setCapturing(false); // erreur côté serveur (doublon, droits) : inutile de réessayer en boucle
        return true;
      }
    },
    [faceId, facePw, refetch, toast],
  );

  const depts = salePoints.find((p) => p.id === form?.pointId)?.departments.filter((d) => d.active) ?? [];

  return (
    <>
      <PageHeader eyebrow={admin ? "Admin ↔ Managers ↔ Employés" : (me.pointName ?? "")} title={admin ? "Équipe" : "Mes employés"}>
        <button className="btn-primary" onClick={() => { setFormError(null); setForm(blank()); }}>
          <Plus className="size-4" /> {admin ? "Nouveau compte" : "Nouvel employé"}
        </button>
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-52 max-w-md flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-mute" />
          <input className="input !pl-10" placeholder="Rechercher une personne…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher une personne" />
        </div>
        {(() => {
          // bilan du jour, sur les employés affichés
          const followed = users.filter((u) => u.role === "EMPLOYEE" && u.active && u.departmentId != null && dayOf.has(u.departmentId));
          if (!followed.length) return null;
          const passed = followed.filter((u) => dayOf.get(u.departmentId!)!.state === "DONE").length;
          return (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold" role="status">
              {(() => {
                const wa = data?.whatsappStatus;
                const on = !!wa?.online && wa.session === "ready";
                return (
                  <span className={`order-last flex items-center gap-1.5 ${on ? "text-emerald-300" : "text-mute"}`} title={on ? "Les rappels partent automatiquement" : !wa?.online ? "Le service de rappels ne tourne pas" : "Le compte WhatsApp doit être relié (QR code)"}>
                    <MessageCircle className="size-4" /> {on ? "Rappels WhatsApp actifs" : !wa?.online ? "Rappels WhatsApp arrêtés" : "WhatsApp à relier"}
                  </span>
                );
              })()}
              <span className="flex items-center gap-1.5 text-emerald-300"><span className="size-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgb(52_211_153)]" /> {passed} {passed > 1 ? "ont commandé" : "a commandé"}</span>
              <span className="flex items-center gap-1.5 text-rose-300"><span className="size-2.5 rounded-full bg-rose-500 shadow-[0_0_10px_rgb(244_63_94)]" /> {followed.length - passed} pas encore</span>
            </p>
          );
        })()}
      </div>

      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : users.length === 0 ? (
        <Empty icon="👥" title="Personne à afficher" hint="Créez un premier compte pour votre équipe." />
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {users.map((u) => {
            // vert néon : la commande du jour de son département est passée ; rouge : pas encore (plus vif une fois l'heure limite dépassée)
            const day = u.role === "EMPLOYEE" && u.active && u.departmentId != null ? dayOf.get(u.departmentId) : undefined;
            const limit = u.orderDeadline ?? day?.deadline ?? "";
            const [lh, lm] = (u.orderDeadline ?? "").split(":").map(Number);
            const ok = day?.state === "DONE", late = !ok && (u.orderDeadline && nowMin != null ? nowMin >= lh * 60 + lm : day?.state === "LATE");
            const sent = (u.remindersToday ?? "").split(",").filter((x) => x.endsWith(":SENT")).map((x) => x.split(":")[0]);
            const neon = !day ? "" : ok ? "animate-neon-ok !border-emerald-400/70 !bg-emerald-400/[0.07]" : `${late ? "animate-neon-late" : "animate-neon-wait"} !border-rose-500/60 !bg-rose-500/[0.09]`;
            return (
            <li key={u.id} className={`card flex min-w-0 items-start gap-3 p-3.5 sm:p-4 ${u.active ? "" : "opacity-55"} ${neon}`}>
              {ok ? (
                <span key="ok" className="animate-pop-check grid size-11 shrink-0 place-items-center rounded-full border border-emerald-300/80 bg-emerald-400/20 text-emerald-300 shadow-[0_0_16px_rgb(52_211_153/0.7)]" role="img" aria-label="Commande du jour passée">
                  <Check className="size-6" strokeWidth={3} />
                </span>
              ) : (
                <span className={`grid size-11 shrink-0 place-items-center rounded-full border font-display text-xl font-semibold ${day ? "border-rose-400/50 bg-rose-500/10 text-rose-200" : "border-gold-500/30 bg-ink-800 text-gold-300"}`}>
                  {u.fullName.charAt(0).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-cream">
                  {u.fullName} {u.id === me.id && <span className="text-xs font-normal text-mute">(vous)</span>}
                </p>
                <p className="truncate font-mono text-xs text-mute">{u.username}</p>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                  <span className="rounded-full border border-gold-500/30 px-2 py-0.5 text-gold-300">{ROLE_LABEL[u.role]}</span>
                  {u.pointName && u.role !== "KITCHEN" && <span className="rounded-full border border-white/10 px-2 py-0.5 text-cream/90">{shortPoint(u.pointName)}</span>}
                  {u.departmentName && <span className="rounded-full border border-white/10 px-2 py-0.5 text-cream/90">{u.departmentName}</span>}
                  {u.orderDeadline && <span className="flex items-center gap-1 rounded-full border border-gold-500/40 px-2 py-0.5 text-gold-200" title="Heure limite personnelle"><AlarmClock className="size-3" /> {u.orderDeadline}</span>}
                  {u.phone && <span className="flex items-center gap-1 rounded-full border border-emerald-400/30 px-2 py-0.5 text-emerald-300" title={`WhatsApp +${u.phone}`}><MessageCircle className="size-3" /> WhatsApp</span>}
                  {u.hasFace && <span className="flex items-center gap-1 rounded-full border border-emerald-400/30 px-2 py-0.5 text-emerald-300"><ScanFace className="size-3" /> Face ID</span>}
                  {!u.active && <span className="flex items-center gap-1 rounded-full border border-rose-500/40 px-2 py-0.5 text-rose-300"><UserX className="size-3" /> Désactivé</span>}
                </div>
                {day && (
                  <p className={`mt-2 flex items-center gap-1.5 text-xs font-bold ${ok ? "text-emerald-300" : "text-rose-300"}`}>
                    {ok ? <Check className="size-3.5" strokeWidth={3} /> : late ? <AlarmClock className="size-3.5" /> : <Hourglass className="size-3.5" />}
                    {ok ? "Commande du jour passée" : late ? `En retard — limite ${limit} dépassée` : `Pas encore commandé — limite ${limit}`}
                  </p>
                )}
                {!ok && sent.length > 0 && (
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    {sent.includes("VOICE") ? <Mic className="size-3.5" /> : <MessageCircle className="size-3.5" />}
                    {sent.includes("VOICE") ? "Rappel WhatsApp envoyé + appel vocal passé" : "Rappel WhatsApp envoyé"}
                  </p>
                )}
                {u.role === "EMPLOYEE" && u.departmentId != null && (
                  <button className="btn-ghost mt-2.5 !min-h-9 !px-3 !py-1 text-xs" onClick={() => openLast(u)} disabled={looking === u.id}>
                    {looking === u.id ? <Spinner /> : <ClipboardList className="size-4" />} Dernière commande
                  </button>
                )}
                <p className="mt-2 text-xs text-mute">{u.lastLoginAt ? `Dernière connexion ${timeAgo(u.lastLoginAt)}` : "Jamais connecté"}</p>
              </div>
              {canEdit(u) && (
                <div className="flex shrink-0 flex-col gap-1.5">
                  <button className="btn-ghost !min-h-10 !px-2.5" onClick={() => { setFormError(null); setForm(edit(u)); }} aria-label={`Modifier ${u.fullName}`} title="Modifier le compte">
                    <Pencil className="size-4" />
                  </button>
                  <button className="btn-ghost !min-h-10 !px-2.5" onClick={() => { setCapturing(false); setFacePw(""); setFaceFor(u); }} aria-label={`Face ID de ${u.fullName}`} title="Gérer le Face ID">
                    <ScanFace className={`size-4 ${u.hasFace ? "text-emerald-300" : ""}`} />
                  </button>
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? "Modifier le compte" : admin ? "Nouveau compte" : "Nouvel employé"}
        eyebrow="Équipe"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setForm(null)}>Annuler</button>
            <button className="btn-primary" form="user-form" disabled={saving}>
              {saving && <Spinner className="!text-onbrand" />} Enregistrer
            </button>
          </>
        }
      >
        {form && (
          <form id="user-form" onSubmit={save} className="space-y-4">
            <div>
              <label className="label" htmlFor="fn">Nom complet</label>
              <input id="fn" className="input" required maxLength={80} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="un">Identifiant</label>
                <input id="un" className="input" required autoCapitalize="none" pattern="[a-zA-Z0-9._\-]{3,40}" title="3 à 40 caractères : lettres, chiffres, point, tiret" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} />
              </div>
              <div>
                <label className="label" htmlFor="pw">{form.id ? "Nouveau mot de passe" : "Mot de passe initial"}</label>
                <PasswordInput id="pw" autoComplete="new-password" minLength={8} required={!form.id} placeholder={form.id ? "Laisser vide pour ne pas changer" : "8 caractères minimum"} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
              </div>
            </div>
            {form.id != null && (
              <div>
                <p className="label">Mot de passe actuel</p>
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/15 bg-black/20 p-2 pl-3.5">
                  <p className={`min-w-0 flex-1 basis-32 break-all ${secret.shown && secret.value != null ? "font-mono text-[15px] font-semibold text-cream select-all" : "text-sm text-mute"}`} aria-live="polite">
                    {!secret.shown ? "••••••••••" : secret.value != null ? secret.value : "Pas encore connu — il le sera après la prochaine connexion de la personne, ou définissez-en un nouveau."}
                  </p>
                  <button type="button" className="btn-ghost !min-h-10 !px-3" disabled={secret.busy} aria-pressed={secret.shown}
                    onClick={async () => { if (secret.shown) return setSecret((s) => ({ ...s, shown: false })); if ((await loadSecret(form.id!)) !== undefined) setSecret((s) => ({ ...s, shown: true })); }}>
                    {secret.busy ? <Spinner className="!size-4" /> : secret.shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />} {secret.shown ? "Masquer" : "Voir"}
                  </button>
                  <button type="button" className="btn-ghost !min-h-10 !px-3" disabled={secret.busy} onClick={() => copySecret(form.id!)}><Copy className="size-4" /> Copier</button>
                </div>
              </div>
            )}
            {admin && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="role">Rôle</label>
                  <Select id="role" value={form.role} disabled={form.id === me.id} onChange={(v) => setForm({ ...form, role: v, departmentId: null })}
                    options={Object.entries(ROLE_LABEL).map(([k, v]) => ({ value: k, label: v }))} />
                </div>
                {(form.role === "MANAGER" || form.role === "EMPLOYEE") && (
                  <div>
                    <label className="label" htmlFor="pt">Point de vente</label>
                    <Select id="pt" value={form.pointId} onChange={(v) => setForm({ ...form, pointId: v, departmentId: null })}
                      options={salePoints.map((p) => ({ value: p.id, label: p.name }))} />
                  </div>
                )}
              </div>
            )}
            {admin && form.role === "KITCHEN" && (() => {
              const kd = (data?.points ?? []).filter((p) => p.kind === "CENTRALE").flatMap((p) => p.departments).filter((d) => d.active);
              return kd.length ? (
                <div>
                  <label className="label" htmlFor="kd">Département de la cuisine</label>
                  <Select id="kd" value={form.departmentId ?? 0} onChange={(v) => setForm({ ...form, departmentId: v || null })}
                    options={[{ value: 0, label: "Toute la cuisine (chef)", icon: "👨‍🍳" }, ...kd.map((d) => ({ value: d.id, label: d.name, icon: d.icon }))]} />
                  <p className="mt-1.5 text-xs text-mute">Avec un département, la personne ne voit que les commandes et la production qui le concernent.</p>
                </div>
              ) : null;
            })()}
            {form.role === "EMPLOYEE" && (
              <div>
                <label className="label" htmlFor="dp">Département</label>
                <Select id="dp" value={form.departmentId} onChange={(v) => setForm({ ...form, departmentId: v })} placeholder={depts.length ? "Choisir…" : "Choisissez d'abord un point de vente"}
                  options={depts.map((d) => ({ value: d.id, label: d.name, icon: d.icon }))} />
              </div>
            )}
            {form.id && form.id !== me.id && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-white/10 px-3.5">
                <input type="checkbox" className="size-4 accent-[#c8102e]" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                <span className="text-sm text-cream">Compte actif <span className="text-mute">— décochez pour bloquer l&apos;accès immédiatement</span></span>
              </label>
            )}
            {form.id && (() => {
              const fu = data?.users.find((x) => x.id === form.id);
              return fu ? (
                <button type="button" className="btn-ghost w-full justify-between" onClick={() => { setForm(null); setCapturing(false); setFaceFor(fu); }}>
                  <span className="flex items-center gap-2"><ScanFace className="size-4" /> Face ID</span>
                  <span className={`text-xs font-semibold ${fu.hasFace ? "text-emerald-300" : "text-mute"}`}>{fu.hasFace ? "Activé — gérer" : "Non configuré — configurer"}</span>
                </button>
              ) : null;
            })()}
            {form.role === "EMPLOYEE" && (
              <div className="rounded-xl border border-white/12 bg-white/5 p-3.5">
                <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-cream"><MessageCircle className="size-4 text-emerald-300" /> Rappel WhatsApp de la commande du jour</p>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="phone">Numéro WhatsApp</label>
                    <input id="phone" type="tel" inputMode="tel" autoComplete="off" className="input" maxLength={20} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value.replace(/[^0-9+ ]/g, "") })} placeholder="+216 20 123 456" />
                  </div>
                  {admin && (
                    <div>
                      <label className="label" htmlFor="deadline">Heure limite personnelle</label>
                      <TimePicker id="deadline" clearable value={form.orderDeadline} onChange={(v) => setForm({ ...form, orderDeadline: v })} placeholder="Celle du point de vente" ariaLabel="Heure limite personnelle" />
                    </div>
                  )}
                </div>
                <p className="mt-2.5 text-xs leading-snug text-mute">
                  À l&apos;heure limite, si la commande n&apos;est pas passée : un message WhatsApp. Dix minutes plus tard : un appel vocal WhatsApp qui lui dit de passer sa commande.
                  {admin ? " Sans heure personnelle, c'est l'heure limite du point de vente qui compte." : " L'heure limite est fixée par la direction."}
                </p>
                {admin && form.id && (() => {
                  const saved = data?.users.find((x) => x.id === form.id)?.phone;
                  const same = !!saved && saved.endsWith(form.phone.replace(/\D/g, "").slice(-8)) && form.phone.replace(/\D/g, "").length >= 8;
                  return (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" className="btn-ghost" disabled={!same || testing} onClick={() => testWhatsApp(form.id!)} title={same ? "" : "Enregistrez d'abord le numéro"}>
                        {testing ? <Spinner /> : <Send className="size-4" />} Message d&apos;essai
                      </button>
                      <button type="button" className="btn-ghost" disabled={!same || testing} onClick={() => testWhatsApp(form.id!, true)} title={same ? "Envoie le message puis appelle ce numéro" : "Enregistrez d'abord le numéro"}>
                        {testing ? <Spinner /> : <Mic className="size-4" />} Essai de l&apos;appel vocal
                      </button>
                    </div>
                  );
                })()}
              </div>
            )}
            {formError && <ErrorBox message={formError} />}
          </form>
        )}
      </Modal>

      <Modal open={!!faceUser} onClose={() => { setFaceFor(null); setCapturing(false); }} title={faceUser?.fullName ?? ""} eyebrow="Face ID" size="sm">
        {faceUser && (
          capturing ? (
            <div>
              <FaceCapture onDescriptor={onFace} idleHint={`Placez le visage de ${faceUser.fullName.split(" ")[0]} dans le cercle`} />
              <button className="btn-ghost mt-4 w-full" onClick={() => setCapturing(false)}>Annuler</button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className={`flex items-center gap-3 rounded-xl border p-4 ${faceUser.hasFace ? "border-emerald-400/40 bg-emerald-400/10" : "border-white/10 bg-white/4"}`}>
                {faceUser.hasFace ? <ShieldCheck className="size-6 shrink-0 text-emerald-300" /> : <ScanFace className="size-6 shrink-0 text-mute" />}
                <div>
                  <p className="text-sm font-semibold text-cream">{faceUser.hasFace ? "Face ID activé" : "Face ID non configuré"}</p>
                  <p className="text-xs text-mute">
                    {faceUser.hasFace ? "Cette personne peut se connecter avec son visage." : "Cette personne se connecte avec son identifiant et son mot de passe."}
                  </p>
                </div>
              </div>
              <p className="text-xs leading-relaxed text-mute">
                La personne doit être devant la caméra de cet appareil. Aucune photo n&apos;est conservée : seule une empreinte numérique du visage est enregistrée.
              </p>
              <div>
                <label className="label" htmlFor="eq-face-pw">Votre mot de passe (pour confirmer)</label>
                <PasswordInput id="eq-face-pw" autoComplete="current-password" value={facePw} onChange={(e) => setFacePw(e.target.value)} />
              </div>
              <button className="btn-primary w-full" disabled={!facePw} onClick={() => setCapturing(true)}>
                <ScanFace className="size-4" /> {faceUser.hasFace ? "Mettre à jour le visage" : "Enregistrer le visage"}
              </button>
              {faceUser.hasFace && (
                <button className="btn-danger w-full" onClick={() => removeFace(faceUser)}>
                  <Trash2 className="size-4" /> Supprimer le Face ID
                </button>
              )}
            </div>
          )
        )}
      </Modal>
      <OrderDrawer id={lastOrder} onClose={() => setLastOrder(null)} />
    </>
  );
}
