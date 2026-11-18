"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AlarmClock, ArrowLeft, CheckCircle2, History, MessageSquareWarning, Search, Send, Shirt, ShoppingBasket, Sparkles, Trash2 } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { Empty, ErrorBox, Guard, Loading, Modal, PageHeader, Spinner, Stepper } from "@/components/ui";
import { fmtCountdown, fmtQty } from "@/lib/format";
import { ComplaintForm } from "@/components/complaints";
import { Select } from "@/components/select";

/** Vêtements : le motif de la demande se choisit dans une liste ; « Autre » laisse écrire. */
const REASONS = ["Tenue perdue", "Tenue déchirée", "Nouvel employé"];

type CatalogItem = { id: number; kind: string; category: string; name: string; unit: string; sizes: string[]; icon: string; maxQty: number | null; usualQty: number | null };
type Kind = "VETEMENT" | "PRODUIT";
type Cart = Record<string, number>; // clé « articleId:taille »

const KINDS: { kind: Kind; title: string; text: string; icon: typeof Shirt; emoji: string }[] = [
  { kind: "PRODUIT", title: "Produits", text: "Matières premières, préparations et consommables livrés par la Cuisine Centrale.", icon: ShoppingBasket, emoji: "🧺" },
  { kind: "VETEMENT", title: "Vêtements", text: "Tenues de travail : vestes, tabliers, chemises… avec choix de la taille.", icon: Shirt, emoji: "👔" },
];

function KindChoice({ onPick }: { onPick: (k: Kind) => void }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {KINDS.map((k) => (
        <button
          key={k.kind}
          onClick={() => onPick(k.kind)}
          className="group card-gold relative cursor-pointer overflow-hidden p-6 text-left transition hover:-translate-y-0.5 hover:border-gold-400/70 hover:shadow-[0_24px_60px_-24px_rgb(200_16_46/0.6)]"
        >
          <span className="absolute -top-6 -right-4 text-8xl opacity-15 transition group-hover:scale-110 group-hover:opacity-25" aria-hidden>{k.emoji}</span>
          <span className="grid size-12 place-items-center rounded-xl border border-gold-400/40 bg-crimson-600/30">
            <k.icon className="size-6 text-gold-200" />
          </span>
          <p className="mt-4 font-display text-3xl font-semibold text-cream">{k.title}</p>
          <p className="mt-1.5 text-sm leading-relaxed text-mute">{k.text}</p>
          <span className="mt-4 inline-block text-sm font-semibold text-gold-300">Commander →</span>
        </button>
      ))}
    </div>
  );
}

export default function CommanderPage() {
  return (
    <Guard roles={["EMPLOYEE", "MANAGER"]}>
      <Commander />
    </Guard>
  );
}

function Commander() {
  const { me, toast, sound } = useApp();
  const [kind, setKind] = useState<Kind | null>(null);
  const [complaining, setComplaining] = useState(false); // réclamation à la direction
  const [choiceOpen, setChoiceOpen] = useState(true);
  const [deptId, setDeptId] = useState<number | null>(me.departmentId);
  const [cart, setCart] = useState<Cart>({});
  const [zeros, setZeros] = useState<Record<string, true>>({}); // lignes mises à 0 volontairement (« pas besoin »)
  const [flash, setFlash] = useState<number | null>(null); // ligne à compléter, mise en évidence
  const [note, setNote] = useState("");
  const [otherReason, setOtherReason] = useState(false); // « Autre » choisi : le texte est libre
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [activeSize, setActiveSize] = useState<Record<number, string>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState<{ id: number; code: string; status: string } | null>(null);

  const isManager = me.role === "MANAGER";
  const { data: pts } = useQuery<{ points: { departments: { id: number; name: string; icon: string; active: boolean }[] }[] }>(
    `{ points { departments { id name icon active } } }`, undefined, { skip: !isManager });
  const depts = pts?.points[0]?.departments.filter((d) => d.active) ?? [];

  const { data, error, loading } = useQuery<{ catalog: CatalogItem[] }>(
    `query($kind: String!, $departmentId: Int) { catalog(kind: $kind, departmentId: $departmentId) { id kind category name unit sizes icon maxQty usualQty } }`,
    { kind, departmentId: deptId },
    { skip: !kind || !deptId },
  );
  const { data: st } = useQuery<{ todayStatus: { departmentId: number; deadline: string; minutesLeft: number; state: string }[] }>(
    `{ todayStatus { departmentId deadline minutesLeft state } }`, undefined, { pollMs: 60_000 });
  const status = st?.todayStatus.find((s) => s.departmentId === deptId);

  const catalog = useMemo(() => data?.catalog ?? [], [data]);
  const byId = useMemo(() => new Map(catalog.map((a) => [a.id, a])), [catalog]);
  const categories = useMemo(() => [...new Set(catalog.map((a) => a.category))], [catalog]);

  // brouillon conservé sur l'appareil : un rechargement accidentel ne vide pas le panier
  const draftKey = kind && deptId ? `rc_cart_${me.id}_${kind}_${deptId}` : null;
  useEffect(() => {
    if (!draftKey) return;
    try {
      const d = JSON.parse(localStorage.getItem(draftKey) || "null");
      setCart(d?.cart ?? {});
      setZeros(d?.zeros ?? {});
      setNote(d?.note ?? "");
      setOtherReason(false);
    } catch {
      setCart({});
      setZeros({});
    }
    setCategory("");
    setSearch("");
  }, [draftKey]);
  useEffect(() => {
    if (!draftKey) return;
    try {
      if (Object.keys(cart).length || Object.keys(zeros).length || note) localStorage.setItem(draftKey, JSON.stringify({ cart, zeros, note }));
      else localStorage.removeItem(draftKey);
    } catch {}
  }, [draftKey, cart, zeros, note]);

  /** Quantité d'une ligne. 0 = réponse explicite « pas besoin » (la ligne compte comme renseignée). */
  const setQty = (key: string, v: number) => {
    setCart((c) => {
      const n = { ...c };
      if (v > 0) n[key] = v;
      else delete n[key];
      return n;
    });
    setZeros((z) => {
      const n = { ...z };
      if (v > 0) delete n[key];
      else n[key] = true;
      return n;
    });
  };

  // lignes du panier encore valides par rapport au catalogue courant
  const lines = useMemo(
    () =>
      Object.entries(cart)
        .map(([key, qty]) => {
          const [id, size] = [Number(key.split(":")[0]), key.slice(key.indexOf(":") + 1)];
          const a = byId.get(id);
          return a ? { key, a, size: size || null, qty } : null;
        })
        .filter((l): l is NonNullable<typeof l> => !!l),
    [cart, byId],
  );

  // Un employé doit renseigner toute sa liste de produits (comme le bon papier) : une quantité ou 0 sur chaque ligne.
  const strict = me.role === "EMPLOYEE" && kind === "PRODUIT";
  const answered = (a: CatalogItem) => (cart[`${a.id}:`] ?? 0) > 0 || !!zeros[`${a.id}:`];
  const todo = strict ? catalog.filter((a) => !a.sizes.length && !answered(a)) : [];
  const filled = catalog.length - todo.length;

  /** Ramène l'employé sur la première ligne non renseignée. */
  const goToMissing = () => {
    const first = todo[0];
    if (!first) return;
    setSearch("");
    setCategory("");
    setCartOpen(false);
    setFlash(first.id);
    sound("rejected");
    toast({ tone: "error", title: `Il reste ${todo.length} ligne${todo.length > 1 ? "s" : ""} à remplir`, body: `Indiquez une quantité, ou « 0 » si vous n'en avez pas besoin. Première ligne : ${first.name}.` });
    setTimeout(() => {
      const el = document.getElementById(`art-${first.id}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    }, 120);
    setTimeout(() => setFlash((f) => (f === first.id ? null : f)), 3200);
  };

  const visible = catalog.filter((a) => (!category || a.category === category) && (!search || a.name.toLowerCase().includes(search.toLowerCase())));

  const reorder = async () => {
    try {
      const d = await gql<{ orders: { items: { articleId: number; size: string | null; qtyRequested: number }[] }[] }>(
        `query($filter: OrderFilter) { orders(filter: $filter) { items { articleId size qtyRequested } } }`,
        { filter: { kind, departmentId: deptId, statuses: ["VALIDEE", "ACCEPTEE", "EN_LIVRAISON", "RECUE", "EN_ATTENTE"], limit: 1 } },
      );
      const last = d.orders[0];
      if (!last) return toast({ tone: "info", title: "Aucune commande précédente", body: "Ce département n'a pas encore commandé ce type d'articles." });
      const next: Cart = {};
      for (const i of last.items) if (byId.has(i.articleId)) next[`${i.articleId}:${i.size ?? ""}`] = i.qtyRequested;
      setCart(next);
      toast({ tone: "success", title: "Dernière commande reprise", body: "Vérifiez les quantités avant d'envoyer." });
    } catch (e) {
      toast({ tone: "error", title: "Impossible de reprendre la commande", body: (e as Error).message });
    }
  };

  const submit = async () => {
    if (strict && todo.length) return goToMissing();
    if (!lines.length) return toast({ tone: "error", title: "Commande vide", body: "Toutes les lignes sont à 0 : il n'y a rien à commander." });
    setSending(true);
    try {
      const d = await gql<{ createOrder: { id: number; code: string; status: string } }>(
        `mutation($input: CreateOrderInput!) { createOrder(input: $input) { id code status } }`,
        { input: { kind, departmentId: deptId, note: note || null, items: lines.map((l) => ({ articleId: l.a.id, size: l.size, qty: l.qty })), declinedArticleIds: strict ? catalog.filter((a) => zeros[`${a.id}:`] && !(cart[`${a.id}:`] > 0)).map((a) => a.id) : null } },
      );
      sound("success");
      setCart({});
      setZeros({});
      setNote("");
      setOtherReason(false);
      setCartOpen(false);
      setDone(d.createOrder);
    } catch (e) {
      toast({ tone: "error", title: "Commande non envoyée", body: (e as Error).message });
    } finally {
      setSending(false);
    }
  };

  // ── écran de confirmation ──
  if (done) {
    return (
      <div className="mx-auto max-w-lg py-10">
        <div className="card-gold animate-rise p-8 text-center">
          <CheckCircle2 className="mx-auto size-16 text-emerald-400" />
          <p className="eyebrow mt-5">Commande envoyée</p>
          <p className="mt-2 font-mono text-2xl tracking-wider text-gold-300">{done.code}</p>
          <p className="mt-3 text-sm text-cream/80">
            {done.status === "VALIDEE" ? "Elle est partie directement à la Cuisine Centrale." : "Votre manager doit maintenant la valider avant l'envoi à la Cuisine Centrale."}
          </p>
          <div className="mt-7 flex flex-wrap justify-center gap-2">
            <Link href={`/commandes?o=${done.id}`} className="btn-primary">Suivre la commande</Link>
            <button className="btn-ghost" onClick={() => { setDone(null); setKind(null); setChoiceOpen(true); }}>Nouvelle commande</button>
          </div>
        </div>
      </div>
    );
  }

  // ── choix Vêtements / Produits ──
  if (!kind) {
    return (
      <>
        <PageHeader eyebrow={me.departmentName ?? me.pointName ?? ""} title="Passer une commande">
          <button className="btn-ghost" onClick={() => setComplaining(true)} title="Signaler un problème directement à la direction">
          <MessageSquareWarning className="size-4 text-gold-300" /> Réclamation
        </button>
        </PageHeader>
        <KindChoice onPick={setKind} />
        <ComplaintForm open={complaining} onClose={() => setComplaining(false)} />
        <Modal open={choiceOpen} onClose={() => setChoiceOpen(false)} title="Que souhaitez-vous commander ?" eyebrow="Nouvelle commande" size="lg">
          <KindChoice onPick={(k) => { setKind(k); setChoiceOpen(false); }} />
        </Modal>
      </>
    );
  }

  const meta = KINDS.find((k) => k.kind === kind)!;
  const lateWarn = kind === "PRODUIT" && status && status.minutesLeft < 0;

  const cartPanel = (
    <div className="flex h-full flex-col">
      {lines.length === 0 ? (
        <p className="py-8 text-center text-sm text-mute">Votre panier est vide. Ajoutez des articles depuis la liste.</p>
      ) : (
        <ul className="divide-y divide-white/12">
          {lines.map((l) => (
            <li key={l.key} className="flex items-center gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-cream">
                  {l.a.icon} {l.a.name}
                </p>
                <p className="text-xs text-mute">{l.size ? `Taille ${l.size} · ` : ""}{l.a.unit}</p>
              </div>
              <Stepper compact unit={l.a.unit} max={l.a.maxQty} value={l.qty} onChange={(v) => setQty(l.key, v)} />
              <button className="btn-ghost !min-h-10 !px-2.5" onClick={() => setQty(l.key, 0)} aria-label={`Retirer ${l.a.name}`}>
                <Trash2 className="size-4 text-mute" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4">
        {kind === "VETEMENT" ? (
          (() => {
            // un texte déjà saisi qui n'est pas dans la liste (brouillon repris) s'affiche sous « Autre »
            const other = otherReason || (!!note && !REASONS.includes(note));
            return (
              <>
                <label htmlFor="reason" className="label">Motif de la demande (facultatif)</label>
                <Select id="reason" ariaLabel="Motif de la demande" placeholder="Choisir un motif…" value={other ? "AUTRE" : note}
                  onChange={(v) => { setOtherReason(v === "AUTRE"); setNote(v === "AUTRE" ? "" : v); }}
                  options={[{ value: "", label: "Aucun motif" }, ...REASONS.map((r) => ({ value: r, label: r })), { value: "AUTRE", label: "Autre…", hint: "Écrire le motif" }]} />
                {other && (
                  <textarea id="note" aria-label="Précisez le motif" autoFocus className="input mt-2 min-h-20 resize-y" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Précisez le motif…" />
                )}
              </>
            );
          })()
        ) : (
          <>
            <label htmlFor="note" className="label">Note pour le manager / la cuisine (facultatif)</label>
            <textarea id="note" className="input min-h-20 resize-y" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="ex. livraison avant 10 h, événement samedi…" />
          </>
        )}
      </div>
      {lateWarn && (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-crimson-500/40 bg-crimson-500/10 px-3 py-2 text-xs text-rose-200">
          <AlarmClock className="mt-0.5 size-4 shrink-0" /> L&apos;heure limite ({status!.deadline}) est dépassée : la commande sera marquée « hors délai ».
        </p>
      )}
      {strict && (
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs">
            <span className={todo.length ? "font-semibold text-amber-300" : "font-semibold text-emerald-300"}>{todo.length ? `${todo.length} ligne${todo.length > 1 ? "s" : ""} à remplir` : "Liste complète"}</span>
            <b className="text-cream tabular-nums">{filled}/{catalog.length}</b>
          </div>
          <div className="track mt-1.5 h-1.5"><div className="bar-gold h-1.5 transition-[width] duration-300" style={{ width: `${catalog.length ? (filled / catalog.length) * 100 : 0}%` }} /></div>
        </div>
      )}
      <button className="btn-primary mt-4 w-full !min-h-12" disabled={(!strict && !lines.length) || sending} onClick={submit}>
        {sending ? <Spinner className="!text-onbrand" /> : <Send className="size-4" />}
        Envoyer la commande ({lines.length} ligne{lines.length > 1 ? "s" : ""})
      </button>
    </div>
  );

  return (
    <>
      <PageHeader eyebrow={`Commande · ${meta.title}`} title={isManager ? "Commander pour un département" : `${me.departmentName}`}>
        {kind === "PRODUIT" && status && (
          <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold ${status.minutesLeft < 0 ? "border-crimson-500/50 bg-crimson-500/10 text-crimson-400" : status.minutesLeft <= 30 ? "border-amber-400/50 bg-amber-400/10 text-amber-300" : "border-white/25 text-cream"}`} style={{ backgroundColor: "var(--glass-bg-strong)" }}>
            <AlarmClock className="size-4" /> Heure limite {status.deadline} · {fmtCountdown(status.minutesLeft)}
          </span>
        )}
        <button className="btn-ghost" onClick={() => setComplaining(true)} title="Signaler un problème directement à la direction">
          <MessageSquareWarning className="size-4 text-gold-300" /> Réclamation
        </button>
        <button className="btn-ghost" onClick={() => { setKind(null); setChoiceOpen(false); }}>
          <ArrowLeft className="size-4" /> Changer de type
        </button>
      </PageHeader>
      <ComplaintForm open={complaining} onClose={() => setComplaining(false)} />

      {isManager && (
        <div className="mb-5 flex flex-wrap gap-2" role="radiogroup" aria-label="Département">
          {depts.map((d) => (
            <button key={d.id} role="radio" aria-checked={deptId === d.id} onClick={() => setDeptId(d.id)}
              className={`btn ${deptId === d.id ? "border border-gold-400/70 bg-gold-400/15 text-gold-200" : "btn-ghost"}`}>
              {d.icon} {d.name}
            </button>
          ))}
        </div>
      )}

      {!deptId ? (
        <Empty icon="🏷️" title="Choisissez un département" hint="Sélectionnez le département pour lequel vous passez la commande." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
          <section className="min-w-0">
            <div className="mb-4 flex flex-wrap gap-2">
              <div className="relative min-w-48 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-mute" />
                <input className="input !pl-10" placeholder="Rechercher un article…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher un article" />
              </div>
              <button className="btn-ghost" onClick={reorder} title="Reprendre les articles et quantités de la dernière commande">
                <History className="size-4" /> Reprendre la dernière commande
              </button>
            </div>
            {categories.length > 1 && (
              <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
                {["", ...categories].map((c) => (
                  <button key={c || "all"} onClick={() => setCategory(c)}
                    className={`min-h-9 cursor-pointer rounded-full border px-3.5 text-xs font-semibold whitespace-nowrap transition ${category === c ? "border-gold-400/70 bg-gold-400/15 text-gold-200" : "border-white/25 bg-black/40 text-cream hover:bg-black/55"}`}>
                    {c || "Tout"}
                  </button>
                ))}
              </div>
            )}

            {error && <ErrorBox message={error} />}
            {loading && !data ? (
              <Loading />
            ) : catalog.length === 0 ? (
              <Empty icon="📋" title="Liste non configurée" hint="Aucun article n'est encore autorisé pour ce département. Le manager peut le configurer dans « Catalogue »." />
            ) : visible.length === 0 ? (
              <Empty icon="🔎" title="Aucun article trouvé" hint="Essayez un autre mot ou une autre catégorie." />
            ) : (
              <ul className={kind === "PRODUIT" ? "grid grid-cols-1 gap-2 xl:grid-cols-2" : "grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3"}>
                {visible.map((a) => {
                  const size = a.sizes.length ? (activeSize[a.id] ?? a.sizes[0]) : "";
                  const key = `${a.id}:${size}`;
                  const total = a.sizes.length ? a.sizes.reduce((s, z) => s + (cart[`${a.id}:${z}`] ?? 0), 0) : (cart[key] ?? 0);
                  if (!a.sizes.length) {
                    return (
                      <li key={a.id} id={`art-${a.id}`} className={`card flex scroll-mt-28 flex-wrap items-center gap-x-3 gap-y-1.5 !rounded-xl px-3 py-2 transition sm:flex-nowrap ${flash === a.id ? "animate-alarm !border-crimson-400" : total > 0 ? "!border-gold-400/60 bg-gold-400/[0.06]" : strict && !answered(a) ? "!border-amber-400/70 !border-dashed" : strict ? "opacity-70" : ""}`}>
                        <span className="text-xl" aria-hidden>{a.icon}</span>
                        <div className="min-w-0 flex-1 basis-40">
                          <p className="leading-snug font-semibold break-words text-cream sm:truncate" dir="auto" title={a.name}>{a.name}</p>
                          <p className="flex flex-wrap items-center gap-x-2 text-xs text-mute">
                            <span>{a.unit}{a.maxQty != null && ` · max ${fmtQty(a.maxQty)}`}</span>
                            {strict && !answered(a) && <span className="font-semibold text-amber-300">à remplir</span>}
                            {strict && zeros[key] && !(cart[key] > 0) && <span className="font-semibold text-cream">0 · pas besoin</span>}
                            {a.usualQty != null && (
                              <button onClick={() => setQty(key, Math.min(a.usualQty!, a.maxQty ?? 9999))} className="-my-1 flex min-h-8 cursor-pointer items-center gap-1 font-medium text-gold-300 hover:text-gold-200" title="Appliquer la quantité habituelle de ce département">
                                <Sparkles className="size-3" /> habituel {fmtQty(a.usualQty)}
                              </button>
                            )}
                          </p>
                        </div>
                        {/* téléphone : le nom garde toute la ligne, les boutons passent dessous */}
                        <div className="ml-auto flex shrink-0 items-center gap-2">
                          {strict && !answered(a) && (
                            <button type="button" onClick={() => setQty(key, 0)} className="btn-ghost !min-h-10 shrink-0 !px-3 text-xs" title="Pas besoin de cet article aujourd'hui" aria-label={`${a.name} : pas besoin, mettre 0`}>0</button>
                          )}
                          <Stepper compact unit={a.unit} max={a.maxQty} value={cart[key] ?? 0} blank={strict && !answered(a)} onChange={(v) => setQty(key, v)} />
                        </div>
                      </li>
                    );
                  }
                  return (
                    <li key={a.id} className={`card flex flex-col gap-3 p-4 transition ${total > 0 ? "!border-gold-400/50 bg-gold-400/[0.04]" : ""}`}>
                      <div className="flex items-start gap-3">
                        <span className="grid size-12 shrink-0 place-items-center rounded-xl border border-white/8 bg-ink-800 text-2xl">{a.icon}</span>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold leading-snug text-cream">{a.name}</p>
                          <p className="text-xs text-mute">
                            {a.category} · par {a.unit}
                            {a.maxQty != null && ` · max ${fmtQty(a.maxQty)}`}
                          </p>
                        </div>
                        {total > 0 && <span className="rounded-full bg-gold-400 px-2 py-0.5 text-xs font-bold text-ink-950 tabular-nums">{fmtQty(total)}</span>}
                      </div>
                      {a.sizes.length > 0 && (
                        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Taille pour ${a.name}`}>
                          {a.sizes.map((z) => {
                            const n = cart[`${a.id}:${z}`] ?? 0;
                            return (
                              <button key={z} role="radio" aria-checked={size === z} onClick={() => setActiveSize((s) => ({ ...s, [a.id]: z }))}
                                className={`min-h-10 min-w-10 cursor-pointer rounded-lg border px-2.5 text-sm font-semibold transition ${size === z ? "border-gold-400 bg-gold-400/20 text-gold-100" : n ? "border-gold-500/40 text-gold-300" : "border-white/10 text-cream/90 hover:border-white/25"}`}>
                                {z}
                                {n > 0 && <span className="ml-1 text-[11px] text-gold-300">×{fmtQty(n)}</span>}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <div className="mt-auto flex items-center justify-between gap-2">
                        {a.usualQty != null && !a.sizes.length ? (
                          <button onClick={() => setQty(key, Math.min(a.usualQty!, a.maxQty ?? 9999))} className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-gold-300 hover:bg-white/5" title="Appliquer la quantité habituelle de ce département">
                            <Sparkles className="size-3.5" /> Habituel : {fmtQty(a.usualQty)}
                          </button>
                        ) : (
                          <span className="text-xs text-mute">{a.sizes.length ? `Taille ${size}` : ""}</span>
                        )}
                        <Stepper unit={a.unit} max={a.maxQty} value={cart[key] ?? 0} onChange={(v) => setQty(key, v)} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* panier : colonne fixe sur grand écran */}
          <aside className="hidden lg:block">
            <div className="card-gold sticky top-24 max-h-[calc(100dvh-8rem)] overflow-y-auto p-5">
              <p className="eyebrow mb-1">Panier</p>
              <p className="mb-3 font-display text-2xl font-semibold">Votre commande</p>
              {cartPanel}
            </div>
          </aside>
        </div>
      )}

      {/* panier : barre basse sur mobile */}
      {deptId && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-gold-500/30 bg-ink-900/95 p-3 backdrop-blur lg:hidden">
          <button className="btn-primary w-full !min-h-12" onClick={() => setCartOpen(true)}>
            <ShoppingBasket className="size-4" /> {strict && todo.length ? `Voir le panier · reste ${todo.length} à remplir` : `Voir le panier (${lines.length} ligne${lines.length > 1 ? "s" : ""})`}
          </button>
        </div>
      )}
      <div className="h-20 lg:hidden" />
      <Modal open={cartOpen} onClose={() => setCartOpen(false)} title="Votre commande" eyebrow="Panier">
        {cartPanel}
      </Modal>
    </>
  );
}
