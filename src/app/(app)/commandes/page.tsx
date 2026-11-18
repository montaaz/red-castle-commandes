"use client";
import { useEffect, useMemo, useState } from "react";
import { ChefHat, Search } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp, type Me } from "@/components/app-context";
import { ORDER_FIELDS, OrderCard, OrderDrawer, shortPoint, type Order } from "@/components/orders";
import { Empty, ErrorBox, Loading, PageHeader, Spinner } from "@/components/ui";
import { Select } from "@/components/select";

type Tab = { key: string; label: string; statuses: string[]; history?: boolean; empty: string };

const ACTIVE = ["EN_ATTENTE", "VALIDEE", "ACCEPTEE", "EN_LIVRAISON"];
const TABS: Record<Me["role"], Tab[]> = {
  MANAGER: [
    { key: "valider", label: "À valider", statuses: ["EN_ATTENTE"], empty: "Aucune commande en attente de validation." },
    { key: "cuisine", label: "Chez la cuisine", statuses: ["VALIDEE", "ACCEPTEE"], empty: "Aucune commande en cours à la Cuisine Centrale." },
    { key: "reception", label: "À réceptionner", statuses: ["EN_LIVRAISON"], empty: "Aucune livraison en route." },
    { key: "historique", label: "Historique", statuses: ["RECUE", "REFUSEE"], history: true, empty: "Aucune commande sur cette période." },
  ],
  KITCHEN: [
    { key: "accepter", label: "À accepter", statuses: ["VALIDEE"], empty: "Aucune nouvelle commande. Tout est accepté." },
    { key: "preparation", label: "En préparation", statuses: ["ACCEPTEE"], empty: "Aucune commande en préparation." },
    { key: "livraison", label: "En livraison", statuses: ["EN_LIVRAISON"], empty: "Aucune livraison en cours." },
    { key: "historique", label: "Historique", statuses: ["RECUE"], history: true, empty: "Aucune commande livrée sur cette période." },
  ],
  EMPLOYEE: [
    { key: "cours", label: "En cours", statuses: ACTIVE, empty: "Aucune commande en cours pour votre département." },
    { key: "historique", label: "Historique", statuses: ["RECUE", "REFUSEE"], history: true, empty: "Aucune commande sur cette période." },
  ],
  ADMIN: [
    { key: "cours", label: "En cours", statuses: ACTIVE, empty: "Aucune commande en cours." },
    { key: "historique", label: "Historique", statuses: ["RECUE", "REFUSEE"], history: true, empty: "Aucune commande sur cette période." },
  ],
};

export default function CommandesPage() {
  const { me, toast, sound } = useApp();
  const tabs = TABS[me.role];
  const [tab, setTab] = useState(tabs[0].key);
  const [openId, setOpenId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [kind, setKind] = useState("");
  const [pointId, setPointId] = useState(0);
  const [kitchenDept, setKitchenDept] = useState(0); // département de la Cuisine Centrale
  const [days, setDays] = useState(30);
  const [accepting, setAccepting] = useState<number | null>(null);
  const [crashing, setCrashing] = useState<number[]>([]); // cartes en cours de suppression (animation)
  const [everywhere, setEverywhere] = useState(false); // recherche lancée depuis la barre du haut : tous les statuts
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];

  // lien direct : /commandes?o=12 ou ?tab=reception
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const o = Number(p.get("o"));
    if (o) setOpenId(o);
    const t = p.get("tab");
    if (t && tabs.some((x) => x.key === t)) setTab(t);
    const q = p.get("q");
    if (q) {
      setSearch(q);
      setDebounced(q);
      setEverywhere(true);
    }
  }, [tabs]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(id);
  }, [search]);

  const filter = useMemo(
    () => ({ statuses: everywhere && debounced ? null : current.statuses, search: debounced || null, kind: kind || null, pointId: pointId || null, kitchenDepartmentId: kitchenDept || null, days: everywhere && debounced ? 365 : current.history ? days : null, limit: 200 }),
    [current, debounced, kind, pointId, kitchenDept, days, everywhere],
  );
  const { data, error, loading, refetch } = useQuery<{ orders: Order[] }>(`query($filter: OrderFilter) { orders(filter: $filter) { ${ORDER_FIELDS} } }`, { filter });
  const { data: counts } = useQuery<{ orderCounts: { status: string; count: number }[] }>(`{ orderCounts { status count } }`);
  const multiPoint = me.role === "ADMIN" || me.role === "KITCHEN";
  const { data: pts } = useQuery<{ points: { id: number; name: string; kind: string; departments: { id: number; name: string; icon: string; active: boolean }[] }[] }>(`{ points { id name kind departments { id name icon active } } }`, undefined, { skip: !multiPoint });

  const countOf = (t: Tab) => (t.history ? 0 : t.statuses.reduce((s, st) => s + (counts?.orderCounts.find((c) => c.status === st)?.count ?? 0), 0));

  /** Suppression depuis la carte : la carte se fracasse (animation + son), puis la commande est supprimée. */
  const removeOrder = async (o: Order) => {
    setCrashing((c) => [...c, o.id]);
    sound("crash");
    await new Promise((r) => setTimeout(r, 1250));
    try {
      await gql(`mutation($id: Int!) { deleteOrder(id: $id) }`, { id: o.id });
      toast({ tone: "success", title: `Commande ${o.code} supprimée`, body: "Son contenu reste consultable dans la traçabilité." });
      void refetch();
    } catch (e) {
      setCrashing((c) => c.filter((x) => x !== o.id));
      toast({ tone: "error", title: "Suppression impossible", body: (e as Error).message });
    }
  };

  const accept = async (o: Order) => {
    setAccepting(o.id);
    try {
      await gql(`mutation($id: Int!) { acceptOrder(id: $id) { id } }`, { id: o.id });
      toast({ tone: "success", title: `${o.code} acceptée — en préparation` });
      sound("success");
    } catch (e) {
      toast({ tone: "error", title: "Action impossible", body: (e as Error).message });
    } finally {
      setAccepting(null);
      void refetch();
    }
  };

  const orders = data?.orders ?? [];
  const titles: Record<Me["role"], [string, string]> = {
    MANAGER: ["Mon point de vente", "Commandes"],
    KITCHEN: ["Cuisine Centrale", "Commandes des points de vente"],
    EMPLOYEE: [me.departmentName ?? "Mon département", "Mes commandes"],
    ADMIN: ["Tous les points", "Commandes"],
  };

  return (
    <>
      <PageHeader eyebrow={titles[me.role][0]} title={titles[me.role][1]} />

      <div className={`seg mb-5 grid grid-cols-2 gap-1 p-1 sm:flex sm:rounded-full ${tabs.length > 2 ? "rounded-[1.4rem]" : "rounded-full"}`} role="tablist">
        {tabs.map((t) => {
          const n = countOf(t);
          const on = t.key === current.key;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={on}
              onClick={() => { setTab(t.key); setEverywhere(false); }}
              className={`flex min-h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 rounded-full px-2 text-[13px] font-semibold whitespace-nowrap transition sm:px-4 sm:text-sm ${
                on ? "seg-active" : "text-mute hover:bg-white/5 hover:text-cream"
              }`}
            >
              {t.label}
              {n > 0 && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${on ? "bg-onbrand-soft text-onbrand" : "bg-crimson-500 text-onbrand"}`}>{n}</span>}
            </button>
          );
        })}
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-mute" />
          <input className="input !pl-10" placeholder="Rechercher : code, département, article, personne…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher une commande" />
        </div>
        <Select fit ariaLabel="Type de commande" value={kind} onChange={setKind}
          options={[{ value: "", label: "Produits & vêtements", icon: "🏰" }, { value: "PRODUIT", label: "Produits", icon: "🧺" }, { value: "VETEMENT", label: "Vêtements", icon: "👔" }]} />
        {multiPoint && (
          <Select fit ariaLabel="Point de vente" value={pointId} onChange={setPointId}
            options={[{ value: 0, label: "Tous les points" }, ...(pts?.points ?? []).filter((p) => p.kind === "VENTE").map((p) => ({ value: p.id, label: shortPoint(p.name) }))]} />
        )}
        {multiPoint && !(me.role === "KITCHEN" && me.departmentId != null) && (() => {
          // un membre d'un département ne voit déjà que le sien : le filtre est pour le chef et la direction
          const kd = (pts?.points ?? []).filter((p) => p.kind === "CENTRALE").flatMap((p) => p.departments).filter((d) => d.active);
          return kd.length ? (
            <Select fit ariaLabel="Département de la Cuisine Centrale" value={kitchenDept} onChange={setKitchenDept}
              options={[{ value: 0, label: "Toute la cuisine", icon: "👨‍🍳" }, ...kd.map((d) => ({ value: d.id, label: d.name, icon: d.icon }))]} />
          ) : null;
        })()}
        {current.history && (
          <Select fit ariaLabel="Période" value={days} onChange={setDays}
            options={[{ value: 7, label: "7 derniers jours" }, { value: 30, label: "30 derniers jours" }, { value: 90, label: "3 derniers mois" }, { value: 365, label: "12 derniers mois" }]} />
        )}
      </div>

      {everywhere && debounced && (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-cream/85">
          Résultats pour « {debounced} » dans toutes les commandes (12 derniers mois).
          <button className="btn-ghost !min-h-8 !px-3 !py-0.5 text-xs" onClick={() => { setEverywhere(false); setSearch(""); }}>Effacer</button>
        </p>
      )}
      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : orders.length === 0 ? (
        <Empty icon="🏰" title="Rien à afficher" hint={debounced || kind || pointId ? "Aucune commande ne correspond à ces filtres." : current.empty} />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {orders.map((o) => (
            <OrderCard
              key={o.id}
              order={o}
              crashing={crashing.includes(o.id)}
              onDelete={() => removeOrder(o)}
              onOpen={() => setOpenId(o.id)}
              action={
                me.role === "KITCHEN" && o.status === "VALIDEE" ? (
                  <button className="btn-primary w-full" disabled={accepting === o.id} onClick={() => accept(o)}>
                    {accepting === o.id ? <Spinner className="!text-onbrand" /> : <ChefHat className="size-4" />} Accepter
                  </button>
                ) : me.role === "MANAGER" && o.status === "EN_ATTENTE" ? (
                  <button className="btn-gold w-full" onClick={() => setOpenId(o.id)}>Vérifier & valider</button>
                ) : me.role === "MANAGER" && o.status === "EN_LIVRAISON" ? (
                  <button className="btn-gold w-full" onClick={() => setOpenId(o.id)}>Réceptionner</button>
                ) : me.role === "KITCHEN" && o.status === "ACCEPTEE" ? (
                  <button className="btn-gold w-full" onClick={() => setOpenId(o.id)}>Bon de livraison & expédition</button>
                ) : undefined
              }
            />
          ))}
        </div>
      )}

      <OrderDrawer id={openId} onClose={() => setOpenId(null)} onRemoving={(id) => setCrashing((c) => [...c, id])} onRemoveFailed={(id) => setCrashing((c) => c.filter((x) => x !== id))} />
    </>
  );
}
