"use client";
import { useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Search } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { shortPoint } from "@/components/orders";
import { Empty, ErrorBox, Guard, Loading, Modal, PageHeader, Spinner } from "@/components/ui";
import { KIND_LABEL } from "@/lib/format";
import { Combo, Select } from "@/components/select";

type A = { id: number; kind: string; category: string; name: string; unit: string; sizes: string[]; icon: string; active: boolean; departmentIds: number[] };
type P = { id: number; name: string; kind: string; departments: { id: number; name: string; icon: string; active: boolean }[] };
type Form = { id: number | null; kind: string; category: string; name: string; unit: string; sizes: string; icon: string; active: boolean };

const Q = `{ articles { id kind category name unit sizes icon active departmentIds } points { id name kind departments { id name icon active } } }`;

export default function CataloguePage() {
  return (
    <Guard roles={["ADMIN", "MANAGER"]}>
      <Catalogue />
    </Guard>
  );
}

/** Le manager décide, département par département, quels articles peuvent être commandés. */
function Catalogue() {
  const { toast, me } = useApp();
  const admin = me.role === "ADMIN"; // le catalogue commun n'est modifié que par la direction
  const { data, error, loading, refetch } = useQuery<{ articles: A[]; points: P[] }>(Q);
  const [kind, setKind] = useState("PRODUIT");
  const [pointId, setPointId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  // arrivée depuis la recherche générale : /catalogue?q=article&kind=VETEMENT
  useEffect(() => { const p = new URLSearchParams(window.location.search); const q = p.get("q"); if (q) setSearch(q); if (p.get("kind") === "VETEMENT") setKind("VETEMENT"); }, []);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // bascules en cours : affichage optimiste « articleId:departmentId » → état voulu
  const [pending, setPending] = useState<Record<string, boolean>>({});
  // téléphone : on règle la liste d'un département à la fois (le tableau complet ne tient pas sur un petit écran)
  const [deptId, setDeptId] = useState<number | null>(null);

  const points = useMemo(() => (data?.points ?? []).filter((p) => p.kind === "VENTE"), [data]);
  useEffect(() => {
    if (pointId == null && points.length) setPointId(points[0].id);
  }, [points, pointId]);
  const depts = points.find((p) => p.id === pointId)?.departments.filter((d) => d.active) ?? [];
  const mDept = depts.find((d) => d.id === deptId) ?? depts[0];
  const articles = (data?.articles ?? []).filter((a) => a.kind === kind && (!search || `${a.name} ${a.category}`.toLowerCase().includes(search.toLowerCase())));
  const categories = [...new Set(articles.map((a) => a.category))];
  const allCategories = [...new Set((data?.articles ?? []).map((a) => a.category))].sort();

  const toggle = async (a: A, deptId: number, enabled: boolean) => {
    const k = `${a.id}:${deptId}`;
    setPending((p) => ({ ...p, [k]: enabled }));
    try {
      await gql(`mutation($d: Int!, $a: Int!, $e: Boolean!) { setDepartmentArticle(departmentId: $d, articleId: $a, enabled: $e) }`, { d: deptId, a: a.id, e: enabled });
      await refetch();
    } catch (err) {
      toast({ tone: "error", title: "Modification impossible", body: (err as Error).message });
    } finally {
      setPending((p) => {
        const n = { ...p };
        delete n[k];
        return n;
      });
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setFormError(null);
    try {
      await gql(`mutation($input: ArticleInput!) { saveArticle(input: $input) { id } }`, {
        input: { ...form, sizes: form.kind === "VETEMENT" ? form.sizes.split(/[,;\n]/).map((s) => s.trim()).filter(Boolean) : [] },
      });
      toast({ tone: "success", title: form.id ? "Article mis à jour" : "Article ajouté", body: form.id ? undefined : "Cochez maintenant les départements qui peuvent le commander." });
      setForm(null);
      void refetch();
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const blank = (): Form => ({ id: null, kind, category: "", name: "", unit: kind === "VETEMENT" ? "pièce" : "kg", sizes: kind === "VETEMENT" ? "S, M, L, XL" : "", icon: kind === "VETEMENT" ? "👕" : "📦", active: true });

  return (
    <>
      <PageHeader eyebrow="Configuration" title="Catalogue & listes par département">
        {admin && (
          <button className="btn-primary" onClick={() => { setFormError(null); setForm(blank()); }}>
            <Plus className="size-4" /> Nouvel article
          </button>
        )}
      </PageHeader>

      <div className="mb-5 flex flex-wrap gap-2">
        <div className="grid w-full grid-cols-2 gap-1 seg rounded-full p-1 sm:w-auto" role="tablist" aria-label="Type d'articles">
          {(["PRODUIT", "VETEMENT"] as const).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
              className={`min-h-10 cursor-pointer rounded-full px-4 text-sm font-semibold transition ${kind === k ? "seg-active" : "text-mute hover:text-cream"}`}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        {points.length > 1 && (
          <Select fit ariaLabel="Point de vente" value={pointId} onChange={setPointId} options={points.map((p) => ({ value: p.id, label: shortPoint(p.name) }))} />
        )}
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-mute" />
          <input className="input !pl-10" placeholder="Rechercher un article…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher un article" />
        </div>
      </div>

      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : articles.length === 0 ? (
        <Empty icon="📚" title="Aucun article" hint="Ajoutez un article, puis cochez les départements autorisés à le commander." />
      ) : (
        <>
        {/* téléphone : un département à la fois, un interrupteur par article */}
        <div className="xl:hidden">
          {mDept ? (
            <>
              <div className="card mb-3 p-3">
                <p className="label">Liste du département</p>
                <Select ariaLabel="Département" value={mDept.id} onChange={setDeptId} options={depts.map((d) => ({ value: d.id, label: d.name, icon: d.icon }))} />
                <p className="mt-2 text-xs text-mute"><b className="text-cream tabular-nums">{articles.filter((a) => a.active && ((`${a.id}:${mDept.id}` in pending) ? pending[`${a.id}:${mDept.id}`] : a.departmentIds.includes(mDept.id))).length}</b> article{articles.length > 1 ? "s" : ""} sur {articles.length} peuvent être commandés par ce département.</p>
              </div>
              <div className="card overflow-hidden">
                {categories.map((c) => (
                  <section key={c}>
                    <h2 className="bg-white/3 px-3.5 py-2 text-[11px] font-semibold tracking-[0.18em] text-gold-400 uppercase">{c}</h2>
                    <ul>
                      {articles.filter((a) => a.category === c).map((a) => {
                        const k = `${a.id}:${mDept.id}`;
                        const on = k in pending ? pending[k] : a.departmentIds.includes(mDept.id);
                        return (
                          <li key={a.id} className={`flex items-center gap-2 border-t border-white/12 py-1.5 pr-2 pl-3.5 ${a.active ? "" : "opacity-50"}`}>
                            <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3">
                              <span className="shrink-0 text-xl">{a.icon}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm leading-snug font-medium break-words text-cream" dir="auto">{a.name}{!a.active && <span className="ml-2 text-[10px] text-rose-300">désactivé</span>}</span>
                                <span className="block text-xs text-mute">par {a.unit}{a.sizes.length ? ` · tailles ${a.sizes.join(", ")}` : ""}</span>
                              </span>
                              <input type="checkbox" role="switch" className="peer sr-only" checked={on} disabled={k in pending || !a.active}
                                onChange={(e) => toggle(a, mDept.id, e.target.checked)} aria-label={`${a.name} — ${mDept.name}`} />
                              <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full border border-white/20 bg-white/10 transition peer-checked:border-transparent peer-checked:bg-[#e2452f] peer-focus-visible:outline-2 peer-focus-visible:outline-crimson-400 peer-disabled:opacity-60 after:absolute after:top-[3px] after:left-[3px] after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
                            </label>
                            {admin && (
                              <button className="btn-ghost !min-h-11 shrink-0 !px-3" aria-label={`Modifier ${a.name}`}
                                onClick={() => { setFormError(null); setForm({ id: a.id, kind: a.kind, category: a.category, name: a.name, unit: a.unit, sizes: a.sizes.join(", "), icon: a.icon, active: a.active }); }}>
                                <Pencil className="size-4" />
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            </>
          ) : (
            <Empty icon="🏷️" title="Aucun département" hint="Ce point de vente n'a pas encore de département actif." />
          )}
        </div>
        <div className="card hidden overflow-x-auto xl:block">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-white/10 text-[11px] tracking-wider text-mute uppercase">
                <th className="px-4 py-3 text-left font-semibold">Article</th>
                {depts.map((d) => (
                  <th key={d.id} className="px-2 py-3 text-center font-semibold">
                    <span className="block text-lg leading-none">{d.icon}</span>
                    {d.name}
                  </th>
                ))}
                <th className="w-12 px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => [
                <tr key={c} className="bg-white/3">
                  <td colSpan={depts.length + 2} className="px-4 py-2 text-[11px] font-semibold tracking-[0.18em] text-gold-400 uppercase">{c}</td>
                </tr>,
                ...articles.filter((a) => a.category === c).map((a) => (
                  <tr key={a.id} className={`border-t border-white/12 ${a.active ? "" : "opacity-50"}`}>
                    <td className="px-4 py-2.5">
                      <p className="font-medium text-cream">
                        <span className="mr-2">{a.icon}</span>
                        {a.name}
                        {!a.active && <span className="ml-2 rounded-full border border-rose-500/40 px-2 py-0.5 text-[10px] text-rose-300">désactivé</span>}
                      </p>
                      <p className="text-xs text-mute">par {a.unit}{a.sizes.length ? ` · tailles ${a.sizes.join(", ")}` : ""}</p>
                    </td>
                    {depts.map((d) => {
                      const k = `${a.id}:${d.id}`;
                      const on = k in pending ? pending[k] : a.departmentIds.includes(d.id);
                      return (
                        <td key={d.id} className="px-2 py-1 text-center">
                          <label className="inline-grid size-11 cursor-pointer place-items-center rounded-lg hover:bg-white/5">
                            <input type="checkbox" className="size-5 cursor-pointer accent-[#c8102e]" checked={on} disabled={k in pending || !a.active}
                              onChange={(e) => toggle(a, d.id, e.target.checked)} aria-label={`${a.name} — ${d.name}`} />
                          </label>
                        </td>
                      );
                    })}
                    <td className="px-2">
                      {admin && (
                      <button className="btn-ghost !min-h-10 !px-2.5" aria-label={`Modifier ${a.name}`}
                        onClick={() => { setFormError(null); setForm({ id: a.id, kind: a.kind, category: a.category, name: a.name, unit: a.unit, sizes: a.sizes.join(", "), icon: a.icon, active: a.active }); }}>
                        <Pencil className="size-4" />
                      </button>
                      )}
                    </td>
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
        </>
      )}
      <p className="on-photo mt-3 text-xs">Une case cochée = le département voit l&apos;article dans sa liste de commande. Les changements sont appliqués immédiatement et tracés.</p>

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? "Modifier l'article" : "Nouvel article"} eyebrow="Catalogue"
        footer={
          <>
            <button className="btn-ghost" onClick={() => setForm(null)}>Annuler</button>
            <button className="btn-primary" form="article-form" disabled={saving}>{saving && <Spinner className="!text-onbrand" />} Enregistrer</button>
          </>
        }>
        {form && (
          <form id="article-form" onSubmit={save} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_5.5rem]">
              <div>
                <label className="label" htmlFor="an">Nom</label>
                <input id="an" className="input" required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="ai">Icône</label>
                <input id="ai" className="input text-center text-xl" required maxLength={16} value={form.icon} onChange={(e) => setForm({ ...form, icon: e.target.value })} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="label" htmlFor="ak">Type</label>
                <Select id="ak" value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={[{ value: "PRODUIT", label: "Produit", icon: "🧺" }, { value: "VETEMENT", label: "Vêtement", icon: "👔" }]} />
              </div>
              <div>
                <label className="label" htmlFor="ac">Catégorie</label>
                <Combo id="ac" required maxLength={40} value={form.category} onChange={(v) => setForm({ ...form, category: v })} options={allCategories} />
              </div>
              <div>
                <label className="label" htmlFor="au">Unité</label>
                <Combo id="au" required maxLength={20} value={form.unit} onChange={(v) => setForm({ ...form, unit: v })} options={["unité", "kg", "L", "pièce", "paire", "carton", "bidon", "bouteille", "paquet", "sachet"]} />
              </div>
            </div>
            {form.kind === "VETEMENT" && (
              <div>
                <label className="label" htmlFor="as">Tailles disponibles (séparées par des virgules)</label>
                <input id="as" className="input" required value={form.sizes} onChange={(e) => setForm({ ...form, sizes: e.target.value })} placeholder="S, M, L, XL  — ou « Unique »" />
              </div>
            )}
            {form.id && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-white/10 px-3.5">
                <input type="checkbox" className="size-4 accent-[#c8102e]" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                <span className="text-sm text-cream">Article actif <span className="text-mute">— décoché, il disparaît de toutes les listes</span></span>
              </label>
            )}
            {formError && <ErrorBox message={formError} />}
          </form>
        )}
      </Modal>
    </>
  );
}
