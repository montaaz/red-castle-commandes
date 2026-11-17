"use client";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRight, ClipboardCheck, Factory, FileText, Pencil, Plus, Search, Trash2, Warehouse } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { Select, Combo } from "@/components/select";
import { Empty, ErrorBox, Guard, Loading, Modal, Spinner } from "@/components/ui";
import { fmtQty, TZ } from "@/lib/format";

type Item = { id: number; name: string; unit: string; links: Link[]; quantity: number; minQty: number; avgCost: number; lastPrice: number | null; value: number; low: boolean; active: boolean };
type Link = { articleId: number; articleName: string; icon: string; unit: string; perUnit: number };
type Recipe = { id: number; inputItemId: number; inputName: string; inputUnit: string; inputQty: number; inputCost: number; outputItemId: number; outputName: string; outputUnit: string; ratio: number };
type Invoice = { id: number; number: string; supplier: string; date: string; note: string | null; total: number; createdByName: string | null; lines: { id: number; name: string; unit: string; qty: number; unitPrice: number }[] };
type Move = { id: number; name: string; unit: string; kind: string; qty: number; balanceAfter: number; unitCost: number | null; date: string; note: string | null; actorName: string | null };
type Data = { stockItems: Item[]; recipes: Recipe[]; invoices: Invoice[]; stockMovements: Move[] };

const Q = `{
  stockItems { id name unit links { articleId articleName icon unit perUnit } quantity minQty avgCost lastPrice value low active }
  recipes { id inputItemId inputName inputUnit inputQty inputCost outputItemId outputName outputUnit ratio }
  invoices(limit: 100) { id number supplier date note total createdByName lines { id name unit qty unitPrice } }
  stockMovements(limit: 150) { id name unit kind qty balanceAfter unitCost date note actorName }
}`;

const money = (n: number | null | undefined) => (n == null ? "—" : `${new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(n)} DT`);
const today = () => new Date().toLocaleDateString("fr-CA", { timeZone: TZ });
const day = (d: string) => new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(`${d}T12:00:00`));
const num = (s: string) => parseFloat(s.replace(",", "."));
const KIND: Record<string, { label: string; chip: string }> = {
  FACTURE: { label: "Facture", chip: "border-emerald-400/40 text-emerald-300" },
  ANNULATION: { label: "Annulation", chip: "border-rose-500/40 text-rose-300" },
  TRANSFO_SORTIE: { label: "Transformation", chip: "border-violet-400/40 text-violet-300" },
  TRANSFO_ENTREE: { label: "Transformation", chip: "border-violet-400/40 text-violet-300" },
  LIVRAISON: { label: "Livraison", chip: "border-orange-400/40 text-orange-300" },
  INVENTAIRE: { label: "Inventaire", chip: "border-sky-400/40 text-sky-300" },
};
const UNITS = ["kg", "L", "pièce", "unité", "carton", "paquet", "bidon", "bouteille", "sachet"];

export default function StockPage() {
  return (
    <Guard roles={["KITCHEN", "ADMIN"]}>
      <Stock />
    </Guard>
  );
}

type ItemForm = { id: number | null; name: string; unit: string; minQty: string; links: { articleId: number; perUnit: string }[]; active: boolean };
/** Ligne de facture : on tape le nom ; s'il correspond à un article du stock il est repris, sinon il sera créé. */
type Line = { name: string; unit: string; qty: string; unitPrice: string };
type InvoiceForm = { number: string; supplier: string; date: string; note: string; lines: Line[] };
type Transform = { recipe: Recipe; inputQty: string; outputQty: string; date: string };

function Stock() {
  const { toast, sound } = useApp();
  const { data, error, loading, refetch } = useQuery<Data>(Q);
  const { data: cat } = useQuery<{ articles: { id: number; name: string; icon: string; kind: string; unit: string; active: boolean }[] }>(`{ articles { id name icon kind unit active } }`, undefined, { skip: false });
  const [tab, setTab] = useState<"stock" | "factures" | "transfo" | "moves">("stock");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [itemForm, setItemForm] = useState<ItemForm | null>(null);
  const [invoice, setInvoice] = useState<InvoiceForm | null>(null);
  const [recipe, setRecipe] = useState<{ inputItemId: number | null; outputItemId: number | null; ratio: string } | null>(null);
  const [transform, setTransform] = useState<Transform | null>(null);
  const [count, setCount] = useState<{ item: Item; quantity: string; note: string } | null>(null);
  const [openInvoice, setOpenInvoice] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState<number | null>(null);
  // filtre de la liste du stock (aussi rempli par la recherche générale : /stock?q=article)
  const [find, setFind] = useState("");
  useEffect(() => { const q = new URLSearchParams(window.location.search).get("q"); if (q) setFind(q); }, []);
  // inventaire complet : quantité comptée par article (vide = pas encore compté), filtre et note
  const [inv, setInv] = useState<{ counted: Record<number, string>; search: string; note: string } | null>(null);

  const items = useMemo(() => data?.stockItems ?? [], [data]);
  const active = items.filter((i) => i.active);
  const itemOptions = active.map((i) => ({ value: i.id, label: i.name, hint: `${fmtQty(i.quantity)} ${i.unit} en stock` }));
  const low = active.filter((i) => i.low);
  const totalValue = active.reduce((n, i) => n + i.value, 0);
  const made = new Set((data?.recipes ?? []).map((r) => r.outputItemId)); // articles obtenus par une recette
  const suppliers = [...new Set((data?.invoices ?? []).map((v) => v.supplier))];

  /** Lance une mutation, ferme la fenêtre si tout va bien, sinon affiche l'erreur dans la fenêtre. */
  const run = async (mutation: string, variables: Record<string, unknown>, done: string, close: () => void) => {
    setBusy(true);
    setFormError(null);
    try {
      await gql(mutation, variables);
      toast({ tone: "success", title: done });
      sound("success");
      close();
      await refetch();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const blankLine = (): Line => ({ name: "", unit: "kg", qty: "", unitPrice: "" });
  /** Article du stock portant ce nom (sans tenir compte des majuscules). */
  const findItem = (name: string) => active.find((i) => i.name.toLowerCase() === name.trim().toLowerCase());
  // suggestions : d'abord les articles du stock, puis les noms du catalogue qui n'y sont pas encore
  const nameOptions = useMemo(() => {
    const inStock = active.map((i) => i.name);
    const known = new Set(inStock.map((n) => n.toLowerCase()));
    return [...inStock, ...(cat?.articles ?? []).filter((a) => a.active && a.kind === "PRODUIT" && !known.has(a.name.toLowerCase())).map((a) => a.name)];
  }, [active, cat]);

  const invoiceTotal = invoice ? invoice.lines.reduce((n, l) => n + (num(l.qty) || 0) * (num(l.unitPrice) || 0), 0) : 0;
  const saveInvoice = () => {
    if (!invoice) return;
    const lines = invoice.lines
      .filter((l) => l.name.trim() && num(l.qty) > 0)
      .map((l) => {
        const it = findItem(l.name);
        const base = { qty: num(l.qty), unitPrice: num(l.unitPrice) || 0 };
        return it ? { stockItemId: it.id, ...base } : { newName: l.name.trim(), newUnit: l.unit.trim() || "kg", ...base };
      });
    if (!lines.length) return setFormError("Ajoutez au moins une ligne avec un article et une quantité.");
    void run(`mutation($input: InvoiceInput!) { saveInvoice(input: $input) { id } }`, { input: { number: invoice.number, supplier: invoice.supplier, date: invoice.date, note: invoice.note || null, lines } }, "Facture enregistrée — stock mis à jour", () => setInvoice(null));
  };

  const plain = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const shown = items.filter((i) => !find.trim() || plain(`${i.name} ${i.links.map((l) => l.articleName).join(" ")}`).includes(plain(find.trim())));
  const tabs = [
    ["stock", "Stock", "Stock", Warehouse, low.length],
    ["factures", "Factures", "Factures", FileText, 0],
    ["transfo", "Transformations", "Transfo.", Factory, 0],
    ["moves", "Mouvements", "Mouvem.", ClipboardCheck, 0],
  ] as const;

  if (loading && !data) return <Loading label="Chargement du stock…" />;

  return (
    <>
      <h1 className="sr-only">Stock et factures de la Cuisine Centrale</h1>
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}

      <section className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Résumé du stock">
        {[
          ["Valeur du stock", money(totalValue), "Au coût moyen d'achat"],
          ["Articles suivis", String(active.length), `${data?.recipes.length ?? 0} recette${(data?.recipes.length ?? 0) > 1 ? "s" : ""} de transformation`],
          ["Sous le seuil", String(low.length), low.length ? low.slice(0, 3).map((i) => i.name).join(", ") : "Rien à recommander"],
          ["Factures saisies", String(data?.invoices.length ?? 0), data?.invoices[0] ? `Dernière : ${day(data.invoices[0].date)}` : "Aucune pour le moment"],
        ].map(([label, value, hint], i) => (
          <div key={label} className={`card min-w-0 p-3.5 sm:p-4 ${i === 2 && low.length ? "!border-amber-400/70" : ""}`}>
            <p className="text-xs font-medium text-cream/90">{label}</p>
            <p className="mt-3 text-[1.25rem] leading-none font-bold tracking-tight whitespace-nowrap text-cream tabular-nums min-[400px]:text-[1.45rem] sm:text-[1.7rem]">{value}</p>
            <p className="mt-1.5 line-clamp-2 text-[11px] text-mute sm:line-clamp-1">{hint}</p>
          </div>
        ))}
      </section>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {/* téléphone : 4 onglets sur toute la largeur (icône + libellé court) ; les actions passent en dessous */}
        <div className="seg grid w-full grid-cols-4 gap-1 rounded-[1.4rem] p-1 lg:flex lg:w-auto lg:flex-1 lg:rounded-full" role="tablist">
          {tabs.map(([key, label, short, Icon, badge]) => (
            <button key={key} role="tab" aria-selected={tab === key} aria-label={label} onClick={() => setTab(key)}
              className={`relative flex min-h-13 min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl px-1 text-[11px] font-semibold whitespace-nowrap transition sm:min-h-11 sm:flex-row sm:gap-2 sm:rounded-full sm:px-3 sm:text-sm lg:flex-1 ${tab === key ? "seg-active" : "text-mute hover:text-cream"}`}>
              <Icon className="size-4 shrink-0" /> <span className="sm:hidden">{short}</span><span className="hidden sm:inline">{label}</span>
              {badge > 0 && <span className="absolute top-1 right-1 grid size-[1.1rem] place-items-center rounded-full bg-amber-400 text-[10px] font-bold text-ink-950 sm:static sm:size-5 sm:text-[11px]">{badge}</span>}
            </button>
          ))}
        </div>
        {(tab === "stock" || tab === "moves") && <button className="btn-gold flex-1 whitespace-nowrap lg:flex-none" disabled={!active.length} onClick={() => { setFormError(null); setInv({ counted: {}, search: "", note: "" }); }}><ClipboardCheck className="size-4" /> Faire l'inventaire</button>}
        {tab === "stock" && <button className="btn-primary flex-1 whitespace-nowrap lg:flex-none" onClick={() => { setFormError(null); setItemForm({ id: null, name: "", unit: "kg", minQty: "", links: [], active: true }); }}><Plus className="size-4" /> Nouvel article</button>}
        {tab === "factures" && <button className="btn-primary flex-1 lg:flex-none" onClick={() => { setFormError(null); setInvoice({ number: "", supplier: "", date: today(), note: "", lines: [blankLine()] }); }}><Plus className="size-4" /> Nouvelle facture</button>}
        {tab === "transfo" && <button className="btn-primary flex-1 lg:flex-none" disabled={active.length < 2} onClick={() => { setFormError(null); setRecipe({ inputItemId: null, outputItemId: null, ratio: "" }); }}><Plus className="size-4" /> Nouvelle recette</button>}
      </div>

      {/* ── stock ── */}
      {tab === "stock" && (items.length === 0 ? (
        <Empty icon="📦" title="Aucun article en stock" hint="Créez vos matières premières (escalope, farine…) et vos produits finis (brochettes…), puis saisissez les factures d'achat : les quantités entrent en stock toutes seules." />
      ) : (
        <>
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-mute" />
          <input className="input !pl-10" placeholder="Rechercher un article du stock…" aria-label="Rechercher un article du stock" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
        {shown.length === 0 && <Empty icon="🔎" title="Aucun article trouvé" hint="Essayez un autre mot." />}
        {/* téléphone : une carte par article, sans défilement horizontal */}
        <ul className="space-y-2.5 md:hidden">
          {shown.map((i) => (
            <li key={i.id} className={`card p-3.5 ${i.low ? "!border-amber-400/60" : ""} ${i.active ? "" : "opacity-50"}`}>
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-[15px] leading-snug font-semibold break-words text-cream" dir="auto">{i.name}</p>
                <p className="shrink-0 text-right whitespace-nowrap">
                  <span className={`text-xl leading-none font-bold tabular-nums ${i.quantity < 0 ? "text-crimson-400" : i.low ? "text-amber-300" : "text-cream"}`}>{fmtQty(i.quantity)}</span> <span className="text-xs text-mute">{i.unit}</span>
                </p>
              </div>
              {i.low && <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-amber-300"><AlertTriangle className="size-3 shrink-0" /> {i.quantity < 0 ? "Stock négatif : inventaire à faire" : "À recommander"}</p>}
              <p className="mt-1.5 text-xs leading-relaxed text-mute">
                {i.links.length ? <>Sort du stock à chaque livraison de : {i.links.map((l, n) => <span key={l.articleId} dir="auto">{n > 0 && " · "}<b className="font-semibold text-cream">{l.articleName}</b> ({fmtQty(l.perUnit)} {l.unit} = 1 {i.unit})</span>)}</> : made.has(i.id) ? "Produit fabriqué à la cuisine" : "Matière première"}
                {!i.active && " · désactivé"}
              </p>
              <dl className="mt-3 grid grid-cols-[0.7fr_1fr_1.2fr] gap-1 rounded-xl border border-white/12 bg-black/20 px-1.5 py-2.5 text-center">
                <div className="min-w-0"><dt className="text-[10px] font-semibold tracking-wider text-mute uppercase">Seuil</dt><dd className="mt-0.5 text-[13px] whitespace-nowrap text-cream tabular-nums">{i.minQty ? fmtQty(i.minQty) : "—"}</dd></div>
                <div className="min-w-0"><dt className="text-[10px] font-semibold tracking-wider text-mute uppercase">Coût moyen</dt><dd className="mt-0.5 text-[13px] whitespace-nowrap text-cream tabular-nums">{i.avgCost ? money(i.avgCost) : "—"}</dd></div>
                <div className="min-w-0"><dt className="text-[10px] font-semibold tracking-wider text-mute uppercase">Valeur</dt><dd className="mt-0.5 text-[13px] font-semibold whitespace-nowrap text-cream tabular-nums">{money(i.value)}</dd></div>
              </dl>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button className="btn-ghost !min-h-11" onClick={() => { setFormError(null); setCount({ item: i, quantity: String(i.quantity).replace(".", ","), note: "" }); }}><ClipboardCheck className="size-4" /> Inventaire</button>
                <button className="btn-ghost !min-h-11" onClick={() => { setFormError(null); setItemForm({ id: i.id, name: i.name, unit: i.unit, minQty: i.minQty ? String(i.minQty).replace(".", ",") : "", links: i.links.map((l) => ({ articleId: l.articleId, perUnit: String(l.perUnit).replace(".", ",") })), active: i.active }); }}><Pencil className="size-4" /> Modifier</button>
              </div>
            </li>
          ))}
        </ul>
        <div className={`card overflow-x-auto ${shown.length ? "hidden md:block" : "hidden"}`}>
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-white/12 text-left text-[11px] tracking-wider text-mute uppercase">
                <th className="px-4 py-3 font-semibold">Article</th>
                <th className="px-3 py-3 text-right font-semibold">En stock</th>
                <th className="px-3 py-3 text-right font-semibold">Seuil</th>
                <th className="px-3 py-3 text-right font-semibold whitespace-nowrap">Coût moyen</th>
                <th className="px-3 py-3 text-right font-semibold">Valeur</th>
                <th className="w-28 px-3 py-3" />
              </tr>
            </thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id} className={`border-t border-white/12 ${i.active ? "" : "opacity-50"}`}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-cream" dir="auto">{i.name}</p>
                    <p className="text-xs text-mute">
                      {i.links.length ? <>Sort du stock à chaque livraison de : {i.links.map((l, n) => <span key={l.articleId} dir="auto">{n > 0 && " · "}<b className="font-semibold text-cream">{l.articleName}</b> ({fmtQty(l.perUnit)} {l.unit} = 1 {i.unit})</span>)}</> : made.has(i.id) ? "Produit fabriqué à la cuisine" : "Matière première"}
                      {!i.active && " · désactivé"}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    <span className={`text-base font-bold tabular-nums ${i.quantity < 0 ? "text-crimson-400" : i.low ? "text-amber-300" : "text-cream"}`}>{fmtQty(i.quantity)}</span> <span className="text-xs text-mute">{i.unit}</span>
                    {i.low && <span className="mt-0.5 flex items-center justify-end gap-1 text-[11px] font-semibold text-amber-300"><AlertTriangle className="size-3" /> {i.quantity < 0 ? "négatif : inventaire à faire" : "à recommander"}</span>}
                  </td>
                  <td className="px-3 py-3 text-right text-mute tabular-nums">{fmtQty(i.minQty)}</td>
                  <td className="px-3 py-3 text-right whitespace-nowrap text-cream tabular-nums">{i.avgCost ? money(i.avgCost) : "—"}</td>
                  <td className="px-3 py-3 text-right font-semibold whitespace-nowrap text-cream tabular-nums">{money(i.value)}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1.5">
                      <button className="btn-ghost !min-h-10 !px-2.5" title="Inventaire : corriger la quantité comptée" aria-label={`Inventaire de ${i.name}`} onClick={() => { setFormError(null); setCount({ item: i, quantity: String(i.quantity).replace(".", ","), note: "" }); }}><ClipboardCheck className="size-4" /></button>
                      <button className="btn-ghost !min-h-10 !px-2.5" title="Modifier" aria-label={`Modifier ${i.name}`} onClick={() => { setFormError(null); setItemForm({ id: i.id, name: i.name, unit: i.unit, minQty: i.minQty ? String(i.minQty).replace(".", ",") : "", links: i.links.map((l) => ({ articleId: l.articleId, perUnit: String(l.perUnit).replace(".", ",") })), active: i.active }); }}><Pencil className="size-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      ))}

      {/* ── factures ── */}
      {tab === "factures" && ((data?.invoices.length ?? 0) === 0 ? (
        <Empty icon="🧾" title="Aucune facture" hint="Saisissez une facture d'achat : date, fournisseur, articles, quantités et prix. Le stock est mis à jour automatiquement, et un article qui n'existe pas encore est créé en même temps.">
          <button className="btn-primary mt-3" onClick={() => { setFormError(null); setInvoice({ number: "", supplier: "", date: today(), note: "", lines: [blankLine()] }); }}><Plus className="size-4" /> Nouvelle facture</button>
        </Empty>
      ) : (
        <ul className="space-y-3">
          {data!.invoices.map((v) => (
            <li key={v.id} className="card overflow-hidden">
              <button className="flex w-full cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 p-4 text-left" onClick={() => setOpenInvoice(openInvoice === v.id ? null : v.id)} aria-expanded={openInvoice === v.id}>
                <FileText className="size-5 shrink-0 text-mute" />
                <span className="min-w-0 flex-1 basis-48">
                  <span className="block font-semibold break-words text-cream">{v.supplier} <span className="font-mono text-xs whitespace-nowrap text-mute">n° {v.number}</span></span>
                  <span className="block text-xs text-mute">{day(v.date)} · {v.lines.length} ligne{v.lines.length > 1 ? "s" : ""}{v.createdByName ? ` · saisie par ${v.createdByName}` : ""}</span>
                </span>
                <span className="ml-auto text-lg font-bold whitespace-nowrap text-cream tabular-nums">{money(v.total)}</span>
              </button>
              {openInvoice === v.id && (
                <div className="border-t border-white/12 bg-black/20 p-4">
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-[11px] tracking-wider text-mute uppercase"><th className="pb-2 font-semibold">Article</th><th className="hidden pb-2 text-right font-semibold sm:table-cell">Quantité</th><th className="hidden pb-2 text-right font-semibold sm:table-cell">Prix unitaire</th><th className="pb-2 text-right font-semibold">Total</th></tr></thead>
                    <tbody>
                      {v.lines.map((l) => (
                        <tr key={l.id} className="border-t border-white/12">
                          <td className="py-2 pr-2 text-cream"><span dir="auto">{l.name}</span><span className="block text-xs text-mute tabular-nums sm:hidden">{fmtQty(l.qty)} {l.unit} × {money(l.unitPrice)}</span></td>
                          <td className="hidden py-2 text-right tabular-nums sm:table-cell">{fmtQty(l.qty)} <span className="text-xs text-mute">{l.unit}</span></td>
                          <td className="hidden py-2 text-right tabular-nums sm:table-cell">{money(l.unitPrice)}</td>
                          <td className="py-2 text-right font-semibold whitespace-nowrap tabular-nums">{money(l.qty * l.unitPrice)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {v.note && <p className="mt-3 text-sm text-mute">Note : {v.note}</p>}
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    {confirmDel === v.id ? (
                      <>
                        <span className="mr-auto text-sm font-semibold text-cream">Annuler cette facture ? Les quantités ressortent du stock.</span>
                        <button className="btn-ghost" onClick={() => setConfirmDel(null)}>Non</button>
                        <button className="btn-primary" disabled={busy} onClick={async () => {
                          setBusy(true);
                          try { await gql(`mutation($id: Int!) { deleteInvoice(id: $id) }`, { id: v.id }); toast({ tone: "success", title: "Facture annulée" }); setConfirmDel(null); await refetch(); }
                          catch (e) { toast({ tone: "error", title: "Annulation impossible", body: (e as Error).message }); }
                          finally { setBusy(false); }
                        }}><Trash2 className="size-4" /> Oui, annuler</button>
                      </>
                    ) : (
                      <button className="btn-danger" onClick={() => setConfirmDel(v.id)}><Trash2 className="size-4" /> Annuler la facture</button>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ))}

      {/* ── transformations ── */}
      {tab === "transfo" && ((data?.recipes.length ?? 0) === 0 ? (
        <Empty icon="🍢" title="Aucune recette" hint="Une recette dit combien on obtient à partir d'une matière : par exemple 1 kg d'escalope → 12 brochettes. Ensuite, « Transformer » retire la matière du stock et ajoute le produit obtenu." />
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data!.recipes.map((r) => (
            <li key={r.id} className="card flex flex-col gap-3 p-4">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/20 p-3">
                  <p className="text-[10px] font-bold tracking-[0.14em] text-mute uppercase">Avec 1 {r.inputUnit} de</p>
                  <p className="leading-snug font-semibold text-cream" dir="auto">{r.inputName}</p>
                </div>
                <ArrowRight className="size-5 shrink-0 text-crimson-400" />
                <div className="min-w-0 flex-1 rounded-xl border border-white/12 bg-black/20 p-3">
                  <p className="text-[10px] font-bold tracking-[0.14em] text-mute uppercase">On obtient {fmtQty(r.ratio)} {r.outputUnit}</p>
                  <p className="leading-snug font-semibold text-cream" dir="auto">{r.outputName}</p>
                </div>
              </div>
              <p className="text-xs text-mute">
                En stock : <b className="text-cream">{fmtQty(r.inputQty)} {r.inputUnit}</b> de {r.inputName}
                {r.inputCost > 0 && <> · prix de revient ≈ <b className="text-cream">{money(r.inputCost / r.ratio)}</b> / {r.outputUnit}</>}
              </p>
              <div className="mt-auto flex gap-2">
                <button className="btn-primary flex-1" disabled={r.inputQty <= 0} onClick={() => { setFormError(null); setTransform({ recipe: r, inputQty: "", outputQty: "", date: today() }); }}><Factory className="size-4" /> Transformer</button>
                <button className="btn-ghost !px-3" aria-label="Supprimer la recette" title="Supprimer la recette" onClick={async () => { await gql(`mutation($id: Int!) { deleteRecipe(id: $id) }`, { id: r.id }).catch(() => {}); void refetch(); }}><Trash2 className="size-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      ))}

      {/* ── mouvements ── */}
      {tab === "moves" && ((data?.stockMovements.length ?? 0) === 0 ? (
        <Empty icon="📒" title="Aucun mouvement" hint="Chaque entrée et sortie de stock apparaîtra ici : factures, transformations, livraisons, inventaires." />
      ) : (
        <>
        <ul className="card divide-y divide-white/12 md:hidden">
          {data!.stockMovements.map((m) => (
            <li key={m.id} className="p-3.5">
              <div className="flex items-start justify-between gap-3">
                <p className="min-w-0 text-[15px] leading-snug font-semibold break-words text-cream" dir="auto">{m.name}</p>
                <p className={`shrink-0 text-base font-bold whitespace-nowrap tabular-nums ${m.qty >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{m.qty >= 0 ? "+" : "−"}{fmtQty(Math.abs(m.qty))} <span className="text-xs font-normal text-mute">{m.unit}</span></p>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-mute">
                <span className={`rounded-full border px-2 py-0.5 font-semibold whitespace-nowrap ${KIND[m.kind]?.chip ?? ""}`}>{KIND[m.kind]?.label ?? m.kind}</span>
                <span className="whitespace-nowrap tabular-nums">{day(m.date)}</span>
                <span className="ml-auto whitespace-nowrap">Solde <b className="text-cream tabular-nums">{fmtQty(m.balanceAfter)}</b> {m.unit}</span>
              </div>
              {(m.note || m.actorName) && <p className="mt-1.5 text-xs leading-relaxed break-words text-mute">{m.note}{m.note && m.actorName ? " · " : ""}{m.actorName}</p>}
            </li>
          ))}
        </ul>
        <div className="card hidden overflow-x-auto md:block">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b border-white/12 text-left text-[11px] tracking-wider text-mute uppercase"><th className="px-4 py-3 font-semibold">Date</th><th className="px-3 py-3 font-semibold">Type</th><th className="px-3 py-3 font-semibold">Article</th><th className="px-3 py-3 text-right font-semibold">Mouvement</th><th className="px-3 py-3 text-right font-semibold">Solde</th><th className="px-4 py-3 font-semibold">Détail</th></tr></thead>
            <tbody>
              {data!.stockMovements.map((m) => (
                <tr key={m.id} className="border-t border-white/12">
                  <td className="px-4 py-2.5 whitespace-nowrap text-cream tabular-nums">{day(m.date)}</td>
                  <td className="px-3 py-2.5"><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${KIND[m.kind]?.chip ?? ""}`}>{KIND[m.kind]?.label ?? m.kind}</span></td>
                  <td className="px-3 py-2.5 font-medium text-cream" dir="auto">{m.name}</td>
                  <td className={`px-3 py-2.5 text-right font-bold whitespace-nowrap tabular-nums ${m.qty >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{m.qty >= 0 ? "+" : "−"}{fmtQty(Math.abs(m.qty))} <span className="text-xs font-normal text-mute">{m.unit}</span></td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap text-cream tabular-nums">{fmtQty(m.balanceAfter)}</td>
                  <td className="px-4 py-2.5 text-xs text-mute">{m.note}{m.actorName ? ` · ${m.actorName}` : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      ))}

      {/* ── fenêtres ── */}
      <Modal open={!!itemForm} onClose={() => setItemForm(null)} title={itemForm?.id ? "Modifier l'article" : "Nouvel article de stock"} eyebrow="Stock" size="md"
        footer={<><button className="btn-ghost" onClick={() => setItemForm(null)}>Annuler</button><button className="btn-primary" form="item-form" disabled={busy}>{busy && <Spinner className="!text-onbrand" />} Enregistrer</button></>}>
        {itemForm && (
          <form id="item-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); void run(`mutation($input: StockItemInput!) { saveStockItem(input: $input) { id } }`, { input: { id: itemForm.id, name: itemForm.name, unit: itemForm.unit, minQty: num(itemForm.minQty) || 0, links: itemForm.links.filter((l) => num(l.perUnit) > 0).map((l) => ({ articleId: l.articleId, perUnit: num(l.perUnit) })), active: itemForm.active } }, itemForm.id ? "Article mis à jour" : "Article créé", () => setItemForm(null)); }}>
            <div className="grid grid-cols-[1fr_7rem] gap-3">
              <div><label className="label" htmlFor="si-n">Nom</label><input id="si-n" className="input" required maxLength={80} autoFocus placeholder="ex. Escalope de poulet" value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} /></div>
              <div><label className="label" htmlFor="si-u">Unité</label><Combo id="si-u" required maxLength={20} value={itemForm.unit} onChange={(v) => setItemForm({ ...itemForm, unit: v })} options={UNITS} /></div>
            </div>
            <div>
              <label className="label" htmlFor="si-m">Seuil d&apos;alerte (facultatif)</label>
              <input id="si-m" className="input" inputMode="decimal" placeholder="ex. 5" value={itemForm.minQty} onChange={(e) => setItemForm({ ...itemForm, minQty: e.target.value })} />
              <p className="mt-1 text-xs text-mute">En dessous de cette quantité, l&apos;article est signalé « à recommander ».</p>
            </div>
            <div>
              <p className="label">Articles du catalogue fabriqués avec cet article (facultatif)</p>
              <p className="mb-2 text-xs text-mute">Pour chacun, indiquez combien on en obtient avec 1 {itemForm.unit || "unité"}. À chaque livraison aux restaurants, la quantité correspondante sort du stock toute seule.</p>
              {itemForm.links.length > 0 && (
                <ul className="mb-2 space-y-2">
                  {itemForm.links.map((l, i) => {
                    const a = cat?.articles.find((x) => x.id === l.articleId);
                    const set = (perUnit: string) => setItemForm({ ...itemForm, links: itemForm.links.map((x, j) => (j === i ? { ...x, perUnit } : x)) });
                    const cost = itemForm.id ? items.find((x) => x.id === itemForm.id)?.avgCost : 0;
                    return (
                      <li key={l.articleId} className="rounded-xl border border-white/15 bg-black/20 p-2.5">
                        <div className="flex items-center gap-2">
                          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-cream" dir="auto">{a?.icon} {a?.name ?? "Article"}</p>
                          <button type="button" className="btn-ghost !min-h-9 !px-2.5" aria-label={`Retirer ${a?.name ?? "l'article"}`} onClick={() => setItemForm({ ...itemForm, links: itemForm.links.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></button>
                        </div>
                        <div className="mt-2 flex items-center gap-2 text-sm text-cream">
                          <input className="input !w-24 text-right font-bold" inputMode="decimal" required aria-label={`Nombre de ${a?.name ?? "pièces"} pour 1 ${itemForm.unit}`} placeholder="12" value={l.perUnit} onChange={(e) => set(e.target.value)} />
                          <span>{a?.unit ?? "unité"} = <b>1 {itemForm.unit || "unité"}</b></span>
                          {num(l.perUnit) > 0 && !!cost && <span className="ml-auto text-xs text-mute">≈ {money(cost / num(l.perUnit))} / {a?.unit}</span>}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <Select id="si-a" value={null} placeholder="+ Ajouter un article du catalogue…" onChange={(v: number) => setItemForm({ ...itemForm, links: [...itemForm.links, { articleId: v, perUnit: "" }] })}
                options={(cat?.articles ?? []).filter((a) => a.active && a.kind === "PRODUIT" && !itemForm.links.some((l) => l.articleId === a.id)).map((a) => ({ value: a.id, label: a.name, icon: a.icon, hint: `par ${a.unit}` }))} />
            </div>
            {itemForm.id && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-white/15 px-3.5">
                <input type="checkbox" className="size-4 accent-[#f0503a]" checked={itemForm.active} onChange={(e) => setItemForm({ ...itemForm, active: e.target.checked })} />
                <span className="text-sm text-cream">Article actif</span>
              </label>
            )}
            {formError && <ErrorBox message={formError} />}
          </form>
        )}
      </Modal>

      <Modal open={!!invoice} onClose={() => setInvoice(null)} title="Nouvelle facture d'achat" eyebrow="Entrée en stock" size="lg"
        footer={<><span className="mr-auto text-sm text-mute">Total <b className="text-lg text-cream tabular-nums">{money(invoiceTotal)}</b></span><button className="btn-ghost" onClick={() => setInvoice(null)}>Annuler</button><button className="btn-primary" disabled={busy} onClick={saveInvoice}>{busy && <Spinner className="!text-onbrand" />} Enregistrer la facture</button></>}>
        {invoice && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div><label className="label" htmlFor="iv-s">Fournisseur</label><Combo id="iv-s" required maxLength={80} value={invoice.supplier} onChange={(v) => setInvoice({ ...invoice, supplier: v })} options={suppliers} placeholder="ex. Boucherie Ben Ali" /></div>
              <div><label className="label" htmlFor="iv-n">N° de facture</label><input id="iv-n" className="input" required maxLength={40} value={invoice.number} onChange={(e) => setInvoice({ ...invoice, number: e.target.value })} /></div>
              <div><label className="label" htmlFor="iv-d">Date de la facture</label><input id="iv-d" type="date" className="input" required max={today()} value={invoice.date} onChange={(e) => setInvoice({ ...invoice, date: e.target.value })} /></div>
            </div>
            <div>
              <p className="label">Articles reçus</p>
              <ul className="space-y-2">
                {invoice.lines.map((l, i) => {
                  const it = findItem(l.name);
                  const set = (patch: Partial<Line>) => setInvoice({ ...invoice, lines: invoice.lines.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                  /** Nom tapé ou choisi : un article existant impose son unité et propose son dernier prix. */
                  const setName = (name: string) => {
                    const hit = findItem(name);
                    set(hit ? { name, unit: hit.unit, unitPrice: l.unitPrice || (hit.lastPrice != null ? String(hit.lastPrice).replace(".", ",") : "") } : { name });
                  };
                  return (
                    <li key={i} className="grid grid-cols-3 items-start gap-2 rounded-xl border border-white/12 bg-black/20 p-2.5 sm:grid-cols-[1fr_5.5rem_6rem_7rem_6.5rem_2.75rem]">
                      <div className="col-span-3 min-w-0 sm:col-span-1">
                        <Combo maxLength={80} value={l.name} onChange={setName} options={nameOptions} placeholder="Rechercher ou saisir un article…" />
                        {l.name.trim() !== "" && (
                          <p className={`mt-1 px-1 text-[11px] font-semibold ${it ? "text-emerald-300" : "text-amber-300"}`}>
                            {it ? `En stock : ${fmtQty(it.quantity)} ${it.unit}` : "Nouvel article — il sera créé avec cette facture"}
                          </p>
                        )}
                      </div>
                      <div className={it ? "pointer-events-none opacity-60" : ""} title={it ? "Unité de l'article existant" : undefined}><Combo maxLength={20} value={l.unit} onChange={(v) => set({ unit: v })} options={UNITS} /></div>
                      <div><input className="input text-right" inputMode="decimal" placeholder={`Qté${l.unit ? ` (${l.unit})` : ""}`} aria-label="Quantité" value={l.qty} onChange={(e) => set({ qty: e.target.value })} /></div>
                      <div><input className="input text-right" inputMode="decimal" placeholder="Prix unit." aria-label="Prix unitaire en dinars" value={l.unitPrice} onChange={(e) => set({ unitPrice: e.target.value })} /></div>
                      <p className="col-span-2 self-center text-sm font-semibold whitespace-nowrap text-cream tabular-nums sm:col-span-1 sm:self-start sm:pt-3 sm:text-right"><span className="font-normal text-mute sm:hidden">Total ligne : </span>{money((num(l.qty) || 0) * (num(l.unitPrice) || 0))}</p>
                      <button className="btn-ghost !min-h-11 !px-0" aria-label="Retirer la ligne" disabled={invoice.lines.length === 1} onClick={() => setInvoice({ ...invoice, lines: invoice.lines.filter((_, j) => j !== i) })}><Trash2 className="size-4" /></button>
                    </li>
                  );
                })}
              </ul>
              <button className="btn-ghost mt-2" onClick={() => setInvoice({ ...invoice, lines: [...invoice.lines, blankLine()] })}><Plus className="size-4" /> Ajouter une ligne</button>
            </div>
            <div><label className="label" htmlFor="iv-o">Note (facultatif)</label><input id="iv-o" className="input" maxLength={300} value={invoice.note} onChange={(e) => setInvoice({ ...invoice, note: e.target.value })} /></div>
            {formError && <ErrorBox message={formError} />}
          </div>
        )}
      </Modal>

      <Modal open={!!recipe} onClose={() => setRecipe(null)} title="Nouvelle recette" eyebrow="Transformation" size="sm"
        footer={<><button className="btn-ghost" onClick={() => setRecipe(null)}>Annuler</button><button className="btn-primary" disabled={busy || !recipe?.inputItemId || !recipe?.outputItemId || !(num(recipe?.ratio ?? "") > 0)}
          onClick={() => recipe && run(`mutation($i: Int!, $o: Int!, $r: Float!) { saveRecipe(inputItemId: $i, outputItemId: $o, ratio: $r) { id } }`, { i: recipe.inputItemId, o: recipe.outputItemId, r: num(recipe.ratio) }, "Recette enregistrée", () => setRecipe(null))}>Enregistrer</button></>}>
        {recipe && (() => {
          const i = items.find((x) => x.id === recipe.inputItemId), o = items.find((x) => x.id === recipe.outputItemId);
          return (
            <div className="space-y-4">
              <div><label className="label" htmlFor="rc-i">Matière utilisée</label><Select id="rc-i" value={recipe.inputItemId} onChange={(v) => setRecipe({ ...recipe, inputItemId: v })} options={itemOptions} placeholder="ex. Escalope" /></div>
              <div><label className="label" htmlFor="rc-o">Produit obtenu</label><Select id="rc-o" value={recipe.outputItemId} onChange={(v) => setRecipe({ ...recipe, outputItemId: v })} options={itemOptions.filter((x) => x.value !== recipe.inputItemId)} placeholder="ex. Brochette" /></div>
              <div>
                <label className="label" htmlFor="rc-r">Avec 1 {i?.unit ?? "unité"} de {i?.name ?? "matière"}, on obtient</label>
                <div className="flex items-center gap-2"><input id="rc-r" className="input text-right" inputMode="decimal" placeholder="ex. 12" value={recipe.ratio} onChange={(e) => setRecipe({ ...recipe, ratio: e.target.value })} /><span className="shrink-0 text-sm text-cream">{o?.unit ?? "unité"}{o ? ` de ${o.name}` : ""}</span></div>
              </div>
              {formError && <ErrorBox message={formError} />}
            </div>
          );
        })()}
      </Modal>

      <Modal open={!!transform} onClose={() => setTransform(null)} title={transform ? `${transform.recipe.inputName} → ${transform.recipe.outputName}` : ""} eyebrow="Transformer" size="sm"
        footer={<><button className="btn-ghost" onClick={() => setTransform(null)}>Annuler</button><button className="btn-primary" disabled={busy || !(num(transform?.inputQty ?? "") > 0) || !(num(transform?.outputQty ?? "") > 0)}
          onClick={() => transform && run(`mutation($r: Int!, $i: Float!, $o: Float!, $d: String!) { transformStock(recipeId: $r, inputQty: $i, outputQty: $o, date: $d) }`, { r: transform.recipe.id, i: num(transform.inputQty), o: num(transform.outputQty), d: transform.date }, "Transformation enregistrée — stock mis à jour", () => setTransform(null))}>Valider la transformation</button></>}>
        {transform && (() => {
          const r = transform.recipe, used = num(transform.inputQty) || 0, got = num(transform.outputQty) || 0;
          return (
            <div className="space-y-4">
              <div>
                <label className="label" htmlFor="tf-i">Quantité de {r.inputName} utilisée ({r.inputUnit})</label>
                <input id="tf-i" className="input text-right !text-lg !font-bold" inputMode="decimal" autoFocus value={transform.inputQty}
                  onChange={(e) => { const v = num(e.target.value); setTransform({ ...transform, inputQty: e.target.value, outputQty: v > 0 ? String(Math.round(v * r.ratio * 1000) / 1000).replace(".", ",") : "" }); }} />
                <p className={`mt-1 text-xs ${used > r.inputQty ? "font-semibold text-crimson-400" : "text-mute"}`}>En stock : {fmtQty(r.inputQty)} {r.inputUnit}{used > r.inputQty ? " — quantité insuffisante" : ""}</p>
              </div>
              <div>
                <label className="label" htmlFor="tf-o">Quantité de {r.outputName} obtenue ({r.outputUnit})</label>
                <input id="tf-o" className="input text-right !text-lg !font-bold" inputMode="decimal" value={transform.outputQty} onChange={(e) => setTransform({ ...transform, outputQty: e.target.value })} />
                <p className="mt-1 text-xs text-mute">Prévu par la recette : {fmtQty(used * r.ratio)} {r.outputUnit}. Corrigez avec la quantité réellement obtenue.</p>
              </div>
              <div><label className="label" htmlFor="tf-d">Date</label><input id="tf-d" type="date" className="input" max={today()} value={transform.date} onChange={(e) => setTransform({ ...transform, date: e.target.value })} /></div>
              {used > 0 && got > 0 && r.inputCost > 0 && <p className="rounded-xl border border-white/12 bg-black/20 p-3 text-sm text-cream">Prix de revient : <b>{money((used * r.inputCost) / got)}</b> par {r.outputUnit}</p>}
              {formError && <ErrorBox message={formError} />}
            </div>
          );
        })()}
      </Modal>

      <Modal open={!!inv} onClose={() => setInv(null)} title="Inventaire du stock" eyebrow={`Comptage du ${day(today())}`} size="lg"
        footer={inv && (() => {
          const rows = active.filter((i) => (inv.counted[i.id] ?? "") !== "" && num(inv.counted[i.id]) >= 0);
          const gaps = rows.filter((i) => Math.abs(num(inv.counted[i.id]) - i.quantity) > 0.0005);
          const value = gaps.reduce((n, i) => n + (num(inv.counted[i.id]) - i.quantity) * i.avgCost, 0);
          return (
            <>
              <span className="mr-auto text-sm text-mute">
                <b className="text-cream">{rows.length}/{active.length}</b> comptés · <b className={gaps.length ? "text-amber-300" : "text-emerald-300"}>{gaps.length} écart{gaps.length > 1 ? "s" : ""}</b>
                {gaps.length > 0 && <> · <b className={value < 0 ? "text-rose-300" : "text-emerald-300"}>{value < 0 ? "−" : "+"}{money(Math.abs(value))}</b></>}
              </span>
              <button className="btn-ghost" onClick={() => setInv(null)}>Annuler</button>
              <button className="btn-primary" disabled={busy || !rows.length}
                onClick={() => run(`mutation($l: [InventoryLineInput!]!, $n: String) { inventoryStock(lines: $l, note: $n) }`, { l: rows.map((i) => ({ itemId: i.id, quantity: num(inv.counted[i.id]) })), n: inv.note || null }, gaps.length ? `Inventaire enregistré — ${gaps.length} écart${gaps.length > 1 ? "s" : ""} corrigé${gaps.length > 1 ? "s" : ""}` : "Inventaire enregistré — aucun écart", () => setInv(null))}>
                {busy && <Spinner className="!text-onbrand" />} Valider l&apos;inventaire
              </button>
            </>
          );
        })()}>
        {inv && (
          <div className="space-y-3">
            <p className="text-sm text-mute">Saisissez pour chaque article la quantité réellement comptée. Les écarts sont calculés tout de suite ; à la validation, le stock est corrigé et tout est inscrit dans les mouvements. Un article laissé vide n&apos;est pas modifié.</p>
            <div className="flex flex-wrap gap-2">
              <input className="input min-w-40 flex-1" placeholder="Filtrer les articles…" aria-label="Filtrer les articles" value={inv.search} onChange={(e) => setInv({ ...inv, search: e.target.value })} />
              <button className="btn-ghost" title="Remplit les cases vides avec la quantité théorique : il ne reste qu'à corriger les différences" onClick={() => setInv({ ...inv, counted: { ...Object.fromEntries(active.map((i) => [i.id, String(i.quantity).replace(".", ",")])), ...Object.fromEntries(Object.entries(inv.counted).filter(([, v]) => v !== "")) } })}>Tout conforme</button>
            </div>
            <ul className="divide-y divide-white/12 rounded-xl border border-white/12 bg-black/20">
              {active.filter((i) => !inv.search || i.name.toLowerCase().includes(inv.search.toLowerCase())).map((i) => {
                const raw = inv.counted[i.id] ?? "";
                const diff = raw !== "" && num(raw) >= 0 ? Math.round((num(raw) - i.quantity) * 1000) / 1000 : null;
                return (
                  <li key={i.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 sm:grid-cols-[1fr_7rem_8rem_7rem]">
                    <p className="min-w-0 truncate text-sm font-semibold text-cream" dir="auto">{i.name}</p>
                    <p className="text-right text-xs text-mute sm:text-sm">Théorique <b className="text-cream tabular-nums">{fmtQty(i.quantity)}</b> {i.unit}</p>
                    <input className={`input col-span-1 text-right font-bold ${diff != null && diff !== 0 ? "!border-amber-400/80" : ""}`} inputMode="decimal" placeholder="Compté" aria-label={`Quantité comptée de ${i.name} (${i.unit})`}
                      value={raw} onChange={(e) => setInv({ ...inv, counted: { ...inv.counted, [i.id]: e.target.value.replace(/[^0-9.,]/g, "") } })} />
                    <p className={`text-right text-sm font-bold tabular-nums ${diff == null ? "text-mute" : diff === 0 ? "text-emerald-300" : diff < 0 ? "text-rose-300" : "text-amber-300"}`}>
                      {diff == null ? "—" : diff === 0 ? "conforme" : `${diff > 0 ? "+" : "−"}${fmtQty(Math.abs(diff))} ${i.unit}`}
                    </p>
                  </li>
                );
              })}
            </ul>
            <div><label className="label" htmlFor="inv-note">Note (facultatif)</label><input id="inv-note" className="input" maxLength={200} placeholder="ex. inventaire de fin de mois" value={inv.note} onChange={(e) => setInv({ ...inv, note: e.target.value })} /></div>
            {formError && <ErrorBox message={formError} />}
          </div>
        )}
      </Modal>

      <Modal open={!!count} onClose={() => setCount(null)} title={count?.item.name ?? ""} eyebrow="Inventaire" size="sm"
        footer={<><button className="btn-ghost" onClick={() => setCount(null)}>Annuler</button><button className="btn-primary" disabled={busy || !(num(count?.quantity ?? "") >= 0)}
          onClick={() => count && run(`mutation($i: Int!, $q: Float!, $n: String) { adjustStock(itemId: $i, quantity: $q, note: $n) { id } }`, { i: count.item.id, q: num(count.quantity), n: count.note || null }, "Stock corrigé", () => setCount(null))}>Enregistrer</button></>}>
        {count && (
          <div className="space-y-4">
            <p className="text-sm text-mute">Le stock théorique est de <b className="text-cream">{fmtQty(count.item.quantity)} {count.item.unit}</b>. Saisissez la quantité réellement comptée : la différence est inscrite dans les mouvements.</p>
            <div><label className="label" htmlFor="ct-q">Quantité comptée ({count.item.unit})</label><input id="ct-q" className="input text-right !text-lg !font-bold" inputMode="decimal" autoFocus value={count.quantity} onChange={(e) => setCount({ ...count, quantity: e.target.value })} /></div>
            <div><label className="label" htmlFor="ct-n">Raison (facultatif)</label><input id="ct-n" className="input" maxLength={200} placeholder="ex. perte, casse, erreur de saisie" value={count.note} onChange={(e) => setCount({ ...count, note: e.target.value })} /></div>
            {formError && <ErrorBox message={formError} />}
          </div>
        )}
      </Modal>
    </>
  );
}
