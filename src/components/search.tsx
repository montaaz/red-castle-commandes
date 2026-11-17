"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, CornerDownLeft, Search, X } from "lucide-react";
import { gql } from "@/lib/client";
import { ROLE_LABEL, STATUS, fmtDateTime, fmtQty, type Status } from "@/lib/format";
import type { Me } from "./app-context";
import { Spinner } from "./ui";

export type SearchPage = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; keywords?: string };

type Hit = { key: string; group: string; href: string; title: string; hint?: string; icon: React.ReactNode; chip?: { label: string; cls: string } };
type OrderHit = { id: number; code: string; status: Status; departmentName: string; departmentIcon: string; pointName: string; createdByName: string; createdAt: string };
type Static = {
  users: { id: number; fullName: string; username: string; role: string; pointName: string | null; departmentName: string | null }[];
  articles: { id: number; kind: string; name: string; category: string; unit: string; icon: string }[];
  stock: { id: number; name: string; unit: string; quantity: number; low: boolean }[];
};

/** Comparaison sans accents ni majuscules : « epicerie » trouve « Épicerie ». */
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const short = (p: string) => p.replace("Red Castle ", "");

/**
 * Recherche générale (Ctrl K) : pages, commandes, personnes, articles du catalogue et du stock.
 * On tape, les résultats apparaissent, Entrée ou un clic y emmène. Le serveur ne renvoie que ce que
 * le profil a le droit de voir : rien n'est filtré ici pour des raisons de sécurité.
 */
export function GlobalSearch({ me, pages, open, onClose }: { me: Me; pages: SearchPage[]; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [orders, setOrders] = useState<OrderHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<Static | null>(null);
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const staff = me.role === "ADMIN" || me.role === "MANAGER";
  const stockRole = me.role === "ADMIN" || me.role === "KITCHEN";

  // à l'ouverture : champ vidé, curseur dedans, listes de référence chargées une fois
  useEffect(() => {
    if (!open) return;
    setQ(""); setOrders([]); setSel(0);
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    document.body.style.overflow = "hidden";
    if (!data && (staff || stockRole)) {
      const parts = [
        staff && "users { id fullName username role pointName departmentName }",
        staff && "articles { id kind name category unit icon }",
        stockRole && "stockItems { id name unit quantity low }",
      ].filter(Boolean).join(" ");
      gql<{ users?: Static["users"]; articles?: Static["articles"]; stockItems?: Static["stock"] }>(`{ ${parts} }`)
        .then((d) => setData({ users: d.users ?? [], articles: d.articles ?? [], stock: d.stockItems ?? [] }))
        .catch(() => setData({ users: [], articles: [], stock: [] }));
    }
    return () => { clearTimeout(t); document.body.style.overflow = ""; };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // commandes : cherchées côté serveur (code, département, personne, article), après une courte pause de frappe
  useEffect(() => {
    const term = q.trim();
    if (!open || term.length < 2) { setOrders([]); setLoading(false); return; }
    setLoading(true);
    let stale = false;
    const t = setTimeout(() => {
      gql<{ orders: OrderHit[] }>(`query($f: OrderFilter) { orders(filter: $f) { id code status departmentName departmentIcon pointName createdByName createdAt } }`, { f: { search: term, limit: 6 } })
        .then((d) => { if (!stale) setOrders(d.orders); })
        .catch(() => { if (!stale) setOrders([]); })
        .finally(() => { if (!stale) setLoading(false); });
    }, 220);
    return () => { stale = true; clearTimeout(t); };
  }, [q, open]);

  const hits = useMemo<Hit[]>(() => {
    const term = norm(q.trim());
    const has = (...parts: (string | null | undefined)[]) => norm(parts.filter(Boolean).join(" ")).includes(term);
    const out: Hit[] = [];
    for (const p of pages) if (!term || has(p.label, p.keywords)) out.push({ key: `p${p.href}`, group: "Pages", href: p.href, title: p.label, icon: <p.icon className="size-4" /> });
    if (!term) return out;
    for (const o of orders) {
      out.push({
        key: `o${o.id}`, group: "Commandes", href: `/commandes?o=${o.id}`, title: `${o.departmentName} · ${short(o.pointName)}`,
        hint: `${o.code} · ${fmtDateTime(o.createdAt)} · par ${o.createdByName}`, icon: <span className="text-base">{o.departmentIcon}</span>,
        chip: { label: STATUS[o.status]?.label ?? o.status, cls: STATUS[o.status]?.chip ?? "" },
      });
    }
    if (term.length >= 2) {
      for (const u of (data?.users ?? []).filter((u) => has(u.fullName, u.username, u.departmentName)).slice(0, 5)) {
        out.push({ key: `u${u.id}`, group: "Personnes", href: `/equipe?q=${encodeURIComponent(u.username)}`, title: u.fullName, hint: [ROLE_LABEL[u.role], u.pointName && short(u.pointName), u.departmentName].filter(Boolean).join(" · "), icon: <span className="text-xs font-bold">{u.fullName.charAt(0).toUpperCase()}</span> });
      }
      for (const a of (data?.articles ?? []).filter((a) => has(a.name, a.category)).slice(0, 5)) {
        out.push({ key: `a${a.id}`, group: "Catalogue", href: `/catalogue?q=${encodeURIComponent(a.name)}&kind=${a.kind}`, title: a.name, hint: `${a.category} · par ${a.unit}`, icon: <span className="text-base">{a.icon}</span> });
      }
      for (const s of (data?.stock ?? []).filter((s) => has(s.name)).slice(0, 5)) {
        out.push({ key: `s${s.id}`, group: "Stock", href: `/stock?q=${encodeURIComponent(s.name)}`, title: s.name, hint: `En stock : ${fmtQty(s.quantity)} ${s.unit}`, icon: <span className="text-base">📦</span>, chip: s.low ? { label: "à recommander", cls: "border-amber-400/50 text-amber-300" } : undefined });
      }
      out.push({ key: "all", group: "Commandes", href: `/commandes?q=${encodeURIComponent(q.trim())}`, title: `Toutes les commandes pour « ${q.trim()} »`, hint: "Ouvre la liste des commandes avec cette recherche", icon: <Search className="size-4" /> });
    }
    // ce qui est précis (une personne, un article) d'abord ; les commandes, plus nombreuses, ensuite
    const order = ["Pages", "Personnes", "Stock", "Catalogue", "Commandes"];
    return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
  }, [q, pages, orders, data]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => { if (sel >= hits.length) setSel(Math.max(0, hits.length - 1)); }, [hits.length, sel]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [sel]);

  if (!open) return null;
  // navigation complète : la page d'arrivée relit l'adresse (commande à ouvrir, mot recherché)
  const go = (h: Hit) => { onClose(); window.location.assign(h.href); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (hits[sel]) go(hits[sel]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  return (
    <div className="no-print fixed inset-0 z-[60] flex items-start justify-center p-3 sm:p-6 sm:pt-[10vh]" onKeyDown={onKey}>
      <button aria-label="Fermer la recherche" className="animate-fade scrim absolute inset-0 cursor-default backdrop-blur-md" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label="Recherche" className="glass-solid animate-rise relative flex max-h-[min(34rem,calc(100dvh-1.5rem))] w-full max-w-xl flex-col overflow-hidden rounded-[1.5rem]">
        <div className="flex items-center gap-3 border-b border-white/12 px-4">
          {loading ? <Spinner /> : <Search className="size-5 shrink-0 text-mute" />}
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} autoComplete="off" spellCheck={false} enterKeyHint="search"
            role="combobox" aria-expanded="true" aria-controls="gs-list" aria-autocomplete="list" aria-label="Rechercher"
            placeholder={staff ? "Commande, personne, article, page…" : "Commande, article, page…"}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-cream placeholder:text-mute focus:outline-none" />
          <button onClick={onClose} className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-mute hover:bg-white/10 hover:text-cream" aria-label="Fermer"><X className="size-5" /></button>
        </div>
        <div ref={listRef} id="gs-list" role="listbox" aria-label="Résultats" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {hits.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-mute">{loading ? "Recherche…" : `Aucun résultat pour « ${q.trim()} ».`}</p>
          ) : hits.map((h, i) => (
            <div key={h.key}>
              {(i === 0 || hits[i - 1].group !== h.group) && <p className="px-3 pt-3 pb-1.5 text-[10px] font-bold tracking-[0.2em] text-mute uppercase">{h.group}</p>}
              <button role="option" aria-selected={i === sel} onClick={() => go(h)} onMouseMove={() => setSel(i)}
                className={`flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition ${i === sel ? "bg-white/12" : ""}`}>
                <span className={`grid size-9 shrink-0 place-items-center rounded-full border border-white/15 bg-white/8 ${i === sel ? "text-cream" : "text-mute"}`}>{h.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-snug font-semibold break-words text-cream" dir="auto">{h.title}</span>
                  {h.hint && <span className="block text-xs leading-snug break-words text-mute">{h.hint}</span>}
                </span>
                {h.chip && <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${h.chip.cls}`}>{h.chip.label}</span>}
                <ArrowRight className={`size-4 shrink-0 ${i === sel ? "text-crimson-400" : "text-transparent"}`} />
              </button>
            </div>
          ))}
        </div>
        <p className="hidden items-center gap-4 border-t border-white/12 px-4 py-2.5 text-[11px] text-mute sm:flex">
          <span><kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-semibold">↑</kbd> <kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-semibold">↓</kbd> choisir</span>
          <span className="flex items-center gap-1"><kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5"><CornerDownLeft className="size-3" /></kbd> ouvrir</span>
          <span><kbd className="rounded border border-white/20 bg-white/10 px-1.5 py-0.5 font-semibold">Échap</kbd> fermer</span>
        </p>
      </div>
    </div>
  );
}
