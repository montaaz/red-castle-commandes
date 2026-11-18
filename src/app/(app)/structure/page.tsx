"use client";
import { useState } from "react";
import { AlarmClock, ChefHat, Pencil, Plus, Shuffle, Store } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { ErrorBox, Guard, Loading, Modal, PageHeader, Spinner } from "@/components/ui";
import { TimePicker } from "@/components/time-picker";
import { Select } from "@/components/select";
import { KIND_LABEL } from "@/lib/format";

type D = { id: number; pointId: number; name: string; icon: string; active: boolean };
type P = { id: number; name: string; kind: string; address: string | null; orderDeadline: string; active: boolean; departments: D[] };
type PForm = { id: number; name: string; address: string; orderDeadline: string };
type KCat = { kind: string; category: string; articles: number; kitchenDepartmentId: number | null; mixed: boolean };
type DForm = { id: number | null; pointId: number; name: string; icon: string; active: boolean };

export default function StructurePage() {
  return (
    <Guard roles={["ADMIN"]}>
      <Structure />
    </Guard>
  );
}

function Structure() {
  const { toast } = useApp();
  const { data, error, loading, refetch } = useQuery<{ points: P[]; kitchenCategories: KCat[] }>(`{ points { id name kind address orderDeadline active departments { id pointId name icon active } } kitchenCategories { kind category articles kitchenDepartmentId mixed } }`);
  const [sharing, setSharing] = useState(false); // fenêtre « qui prépare quoi »
  const [moving, setMoving] = useState<string | null>(null);
  const cats = data?.kitchenCategories ?? [];
  const assign = async (c: KCat, departmentId: number) => {
    setMoving(`${c.kind}|${c.category}`);
    try {
      await gql(`mutation($kind: String!, $category: String!, $d: Int) { setCategoryKitchen(kind: $kind, category: $category, departmentId: $d) }`, { kind: c.kind, category: c.category, d: departmentId || null });
      await refetch();
    } catch (e) {
      toast({ tone: "error", title: "Répartition impossible", body: (e as Error).message });
    } finally {
      setMoving(null);
    }
  };
  const [pf, setPf] = useState<PForm | null>(null);
  const [df, setDf] = useState<DForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const save = async (mutation: string, input: unknown, done: string, close: () => void) => {
    setSaving(true);
    setFormError(null);
    try {
      await gql(mutation, { input });
      toast({ tone: "success", title: done });
      close();
      void refetch();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader eyebrow="Organisation" title="Points & départements" />
      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2 2xl:grid-cols-3">
          {data?.points.map((p) => (
            <section key={p.id} className="card-gold min-w-0 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-gold-400/40 bg-crimson-600/30">
                    {p.kind === "CENTRALE" ? <ChefHat className="size-5 text-gold-200" /> : <Store className="size-5 text-gold-200" />}
                  </span>
                  <div className="min-w-0">
                    <h2 className="font-display text-xl leading-tight font-semibold break-words sm:text-2xl">{p.name}</h2>
                    <p className="text-xs break-words text-mute">{p.kind === "CENTRALE" ? "Cuisine centrale & dépôt" : "Point de vente"}{p.address ? ` · ${p.address}` : ""}</p>
                  </div>
                </div>
                <button className="btn-ghost !min-h-10 shrink-0 !px-2.5" aria-label={`Modifier ${p.name}`} onClick={() => { setFormError(null); setPf({ id: p.id, name: p.name, address: p.address ?? "", orderDeadline: p.orderDeadline }); }}>
                  <Pencil className="size-4" />
                </button>
              </div>
              {p.kind === "VENTE" && (
                  <p className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl border border-white/8 bg-ink-900/60 px-3.5 py-2.5 text-sm">
                    <AlarmClock className="size-4 text-gold-300" />
                    Heure limite de commande : <b className="text-cream tabular-nums">{p.orderDeadline}</b>
                  </p>
              )}
              {p.kind === "CENTRALE" && (
                <p className="mt-4 rounded-xl border border-white/8 bg-ink-900/60 px-3.5 py-2.5 text-sm text-cream/90">
                  Les commandes reçues se répartissent entre ces départements : chacun prépare les catégories d&apos;articles qui lui sont confiées.
                </p>
              )}
              {(
                <>
                  <p className="eyebrow mt-5 mb-2">Départements</p>
                  {p.kind === "CENTRALE" && p.departments.length === 0 && <p className="mb-2 text-sm text-mute">Aucun département pour le moment : toute la cuisine prépare tout.</p>}
                  <ul className="space-y-1.5">
                    {p.departments.map((d) => (
                      <li key={d.id} className={`flex items-center justify-between gap-2 rounded-xl border border-white/8 px-3 py-1.5 ${d.active ? "" : "opacity-50"}`}>
                        <span className="min-w-0 truncate text-sm text-cream">
                          <span className="mr-2 text-lg">{d.icon}</span>
                          {d.name}
                          {!d.active && <span className="ml-2 text-xs text-rose-300">désactivé</span>}
                          {p.kind === "CENTRALE" && (() => { const n = cats.filter((c) => c.kitchenDepartmentId === d.id).length; return <span className="ml-2 text-xs text-mute">{n} catégorie{n > 1 ? "s" : ""}</span>; })()}
                        </span>
                        <button className="btn-ghost !min-h-10 shrink-0 !px-2.5" aria-label={`Modifier ${d.name}`} onClick={() => { setFormError(null); setDf({ id: d.id, pointId: p.id, name: d.name, icon: d.icon, active: d.active }); }}>
                          <Pencil className="size-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <button className="btn-ghost mt-3 w-full" onClick={() => { setFormError(null); setDf({ id: null, pointId: p.id, name: "", icon: "🏷️", active: true }); }}>
                    <Plus className="size-4" /> Ajouter un département
                  </button>
                  {p.kind === "CENTRALE" && p.departments.some((d) => d.active) && (
                    <button className="btn-primary mt-2 w-full" onClick={() => setSharing(true)}>
                      <Shuffle className="size-4" /> Répartir les catégories d&apos;articles
                      {cats.some((c) => c.kitchenDepartmentId == null) && <span className="rounded-full bg-onbrand-soft px-2 py-0.5 text-[11px] font-bold text-onbrand">{cats.filter((c) => c.kitchenDepartmentId == null).length} à répartir</span>}
                    </button>
                  )}
                </>
              )}
            </section>
          ))}
        </div>
      )}

      {/* qui prépare quoi : chaque catégorie du catalogue est confiée à un département de la cuisine */}
      <Modal open={sharing} onClose={() => setSharing(false)} title="Qui prépare quoi ?" eyebrow="Cuisine Centrale" size="lg"
        footer={<button className="btn-primary" onClick={() => setSharing(false)}>Terminé</button>}>
        {(() => {
          const kd = (data?.points ?? []).filter((p) => p.kind === "CENTRALE").flatMap((p) => p.departments).filter((d) => d.active);
          return (
            <div className="space-y-4">
              <p className="text-sm text-cream/85">Choisissez, pour chaque catégorie, le département de la cuisine qui la prépare. Les lignes des commandes suivent aussitôt : chaque département ne voit que les siennes.</p>
              {["PRODUIT", "VETEMENT"].filter((k) => cats.some((c) => c.kind === k)).map((k) => (
                <div key={k}>
                  <p className="eyebrow mb-2">{KIND_LABEL[k]}</p>
                  <ul className="divide-y divide-white/12 rounded-xl border border-white/8 bg-ink-900/60">
                    {cats.filter((c) => c.kind === k).map((c) => (
                      <li key={c.category} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
                        <span className="min-w-0 flex-1 basis-40 text-sm break-words text-cream">
                          {c.category} <span className="text-xs text-mute">· {c.articles} article{c.articles > 1 ? "s" : ""}{c.mixed ? " · partagée entre plusieurs départements" : ""}</span>
                        </span>
                        <span className="flex items-center gap-2">
                          {moving === `${c.kind}|${c.category}` && <Spinner />}
                          <Select fit ariaLabel={`Département pour ${c.category}`} value={c.kitchenDepartmentId ?? 0} onChange={(v) => assign(c, v)} disabled={moving != null}
                            options={[{ value: 0, label: c.mixed ? "Partagée" : "Non répartie" }, ...kd.map((d) => ({ value: d.id, label: d.name, icon: d.icon }))]} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          );
        })()}
      </Modal>

      <Modal open={!!pf} onClose={() => setPf(null)} title="Modifier le point" eyebrow="Structure" size="sm"
        footer={<><button className="btn-ghost" onClick={() => setPf(null)}>Annuler</button><button className="btn-primary" form="pf" disabled={saving}>{saving && <Spinner className="!text-onbrand" />} Enregistrer</button></>}>
        {pf && (
          <form id="pf" className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(`mutation($input: PointInput!) { savePoint(input: $input) { id } }`, { ...pf, address: pf.address || null }, "Point mis à jour", () => setPf(null)); }}>
            <div><label className="label" htmlFor="pn">Nom</label><input id="pn" className="input" required maxLength={80} value={pf.name} onChange={(e) => setPf({ ...pf, name: e.target.value })} /></div>
            <div><label className="label" htmlFor="pa">Adresse</label><input id="pa" className="input" maxLength={160} value={pf.address} onChange={(e) => setPf({ ...pf, address: e.target.value })} /></div>
            <div>
              <label className="label" htmlFor="pd">Heure limite de commande</label>
              <TimePicker id="pd" value={pf.orderDeadline} onChange={(v) => setPf({ ...pf, orderDeadline: v })} ariaLabel="Heure limite" />
              <p className="mt-1.5 text-xs text-mute">Passé cette heure, les départements sans commande déclenchent une alerte sonore.</p>
            </div>
            {formError && <ErrorBox message={formError} />}
          </form>
        )}
      </Modal>

      <Modal open={!!df} onClose={() => setDf(null)} title={df?.id ? "Modifier le département" : "Nouveau département"} eyebrow="Structure" size="sm"
        footer={<><button className="btn-ghost" onClick={() => setDf(null)}>Annuler</button><button className="btn-primary" form="df" disabled={saving}>{saving && <Spinner className="!text-onbrand" />} Enregistrer</button></>}>
        {df && (
          <form id="df" className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(`mutation($input: DepartmentInput!) { saveDepartment(input: $input) { id } }`, df, df.id ? "Département mis à jour" : "Département créé", () => setDf(null)); }}>
            <div className="grid grid-cols-[1fr_5.5rem] gap-4">
              <div><label className="label" htmlFor="dn">Nom</label><input id="dn" className="input" required maxLength={60} value={df.name} onChange={(e) => setDf({ ...df, name: e.target.value })} /></div>
              <div><label className="label" htmlFor="di">Icône</label><input id="di" className="input text-center text-xl" required maxLength={16} value={df.icon} onChange={(e) => setDf({ ...df, icon: e.target.value })} /></div>
            </div>
            {df.id && (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-white/10 px-3.5">
                <input type="checkbox" className="size-4 accent-[#c8102e]" checked={df.active} onChange={(e) => setDf({ ...df, active: e.target.checked })} />
                <span className="text-sm text-cream">Département actif</span>
              </label>
            )}
            {formError && <ErrorBox message={formError} />}
          </form>
        )}
      </Modal>
    </>
  );
}
