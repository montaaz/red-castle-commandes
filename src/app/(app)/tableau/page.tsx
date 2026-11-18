"use client";
import Link from "next/link";
import { useState } from "react";
import { AlarmClock, Check, ChefHat, ClipboardCheck, Hourglass, PackageCheck, Pencil, ShoppingBasket, Timer, Truck } from "lucide-react";
import { gql, useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { shortPoint } from "@/components/orders";
import { OrdersModal, type OrdersView } from "@/components/orders-modal";
import { Insights } from "@/components/insights";
import { DatePicker, periodLabel } from "@/components/date-picker";
import { ErrorBox, Guard, Loading, Modal } from "@/components/ui";
import { TimePicker } from "@/components/time-picker";
import { STATUS, fmtCountdown, fmtDuration, fmtQty, fmtTime, timeAgo } from "@/lib/format";

type Dash = {
  dashboard: {
    kpis: { ordersToday: number; pendingValidation: number; toAccept: number; inPreparation: number; inDelivery: number; receivedToday: number; lateToday: number; discrepancies30d: number };
    stageTimes: { validation: number | null; acceptance: number | null; preparation: number | null; delivery: number | null; total: number | null };
    byPoint: { pointId: number; pointName: string; ordersToday: number; enAttente: number; validee: number; acceptee: number; enLivraison: number; recueToday: number }[];
    perDay: { day: string; count: number; late: number }[];
    topArticles: { name: string; icon: string; unit: string; lines: number; qty: number }[];
  };
  todayStatus: { departmentId: number; departmentName: string; icon: string; pointId: number; pointName: string; deadline: string; ordersCount: number; lastOrderAt: string | null; minutesLeft: number; state: string; daysOrdered: number; daysTotal: number }[];
  events: { id: number; orderId: number | null; pointName: string | null; actorName: string | null; action: string; message: string; createdAt: string }[];
};

const Q = `query($dates: [String!]) {
  dashboard(dates: $dates) {
    kpis { ordersToday pendingValidation toAccept inPreparation inDelivery receivedToday lateToday discrepancies30d }
    stageTimes { validation acceptance preparation delivery total }
    byPoint { pointId pointName ordersToday enAttente validee acceptee enLivraison recueToday }
    perDay { day count late }
    topArticles { name icon unit lines qty }
  }
  todayStatus(dates: $dates) { departmentId departmentName icon pointId pointName deadline ordersCount lastOrderAt minutesLeft state daysOrdered daysTotal }
  events(limit: 90, dates: $dates) { id orderId pointName actorName action message createdAt }
}`;

// Couleurs de série validées (CVD + contraste) sur la surface sombre.

const PIPE_LABEL: Record<string, string> = { EN_ATTENTE: "À valider", VALIDEE: "À accepter", ACCEPTEE: "En préparation", EN_LIVRAISON: "En livraison", RECUE: "Reçues" };

const ACTION_DOT: Record<string, string> = {
  CREATED: "bg-amber-400", VALIDATED: "bg-sky-400", ACCEPTED: "bg-violet-400", SHIPPED: "bg-orange-400", RECEIVED: "bg-emerald-400", REJECTED: "bg-rose-500",
  LOGIN: "bg-white/30", TEAM: "bg-white/30", CATALOG: "bg-gold-400",
};

/** Mini-courbe sans axes, comme sur les cartes de la référence. */
function Spark({ values, color = "#ff7a5c" }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 96 + 2},${30 - (v / max) * 24}`).join(" ");
  return (
    <svg viewBox="0 0 100 34" className="h-9 w-24 shrink-0" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ filter: `drop-shadow(0 3px 5px ${color}88)` }} />
    </svg>
  );
}

function Delta({ value }: { value: number | null | undefined }) {
  if (value == null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  return (
    <span className={`flex shrink-0 items-center gap-0.5 text-[11px] font-semibold tabular-nums ${up ? "text-emerald-300" : "text-rose-300"}`} title="Par rapport à hier">
      {up ? "↗" : "↘"} {Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0).replace(".", ",")} %
    </span>
  );
}

function Tile({ icon: Icon, label, value, hint, alert, onClick, spark, color, delta }: { icon: typeof Check; label: string; value: number | string; hint?: string; alert?: boolean; onClick?: () => void; spark?: number[]; color?: string; delta?: number | null }) {
  return (
    <button type="button" onClick={onClick} className={`card lift group cursor-pointer p-4 text-left focus-visible:outline-2 focus-visible:outline-crimson-400 ${alert ? "!border-crimson-400/70" : ""}`} aria-label={`${label} : ${value}. Voir les commandes`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-xs font-medium text-cream/90">
          <Icon className={`size-3.5 shrink-0 ${alert ? "text-crimson-400" : ""}`} />
          <span className="line-clamp-2 leading-tight sm:line-clamp-1">{label}</span>
        </span>
        <Delta value={delta} />
      </div>
      <div className="mt-4 flex items-end justify-between gap-3">
        <p className="text-[2rem] leading-none font-bold tracking-tight text-cream tabular-nums">{value}</p>
        {spark && <Spark values={spark} color={color} />}
      </div>
      <p className="mt-1.5 line-clamp-2 min-h-4 text-[11px] leading-snug text-mute sm:line-clamp-1">{hint}</p>
    </button>
  );
}

/** Carte « jauge » : part des départements ayant passé la commande du jour. */
function RingTile({ done, total, late, onClick, unit = "ont commandé" }: { done: number; total: number; late: number; onClick: () => void; unit?: string }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <button type="button" onClick={onClick} className="card lift cursor-pointer p-4 text-left focus-visible:outline-2 focus-visible:outline-crimson-400" aria-label={`${done} départements sur ${total} ont commandé. Voir les commandes du jour`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-xs font-medium text-cream/90"><Timer className="size-3.5" /> Départements</span>
        {late > 0 && <span className="text-[11px] font-semibold text-rose-300">{late} en retard</span>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <div className="relative grid size-[3.75rem] shrink-0 place-items-center">
          <svg viewBox="0 0 64 64" className="absolute inset-0 -rotate-90" aria-hidden>
            <circle cx="32" cy="32" r="26" fill="none" stroke="var(--track)" strokeWidth="6" />
            <circle cx="32" cy="32" r="26" fill="none" stroke="#f0503a" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(pct / 100) * 163.4} 163.4`} style={{ filter: "drop-shadow(0 0 5px rgb(240 80 58 / 0.8))" }} />
          </svg>
          <span className="text-sm font-bold text-cream tabular-nums">{pct}%</span>
        </div>
        <p className="min-w-0 text-[11px] leading-snug text-mute">
          <b className="text-cream">{done} sur {total}</b> {unit},
          <br />
          {total - done} manquant{total - done > 1 ? "s" : ""}
        </p>
      </div>
    </button>
  );
}

/** Grande carte « Commandes » : total de la période, courbe lissée, commutateur 7 J / 14 J. */
function OrdersChart({ data }: { data: Dash["dashboard"]["perDay"] }) {
  const [range, setRange] = useState<7 | 14>(14);
  const [hover, setHover] = useState<number | null>(null);
  const rows = data.slice(-range);
  const total = rows.reduce((a, d) => a + d.count, 0);
  const late = rows.reduce((a, d) => a + d.late, 0);
  const max = Math.max(4, ...rows.map((d) => d.count));
  const W = 700, H = 210, P = 10;
  const n = rows.length;
  const x = (i: number) => P + (Math.min(Math.max(i, 0), n - 1) / Math.max(n - 1, 1)) * (W - 2 * P);
  const y = (v: number) => H - P - (Math.min(Math.max(v, 0), max) / max) * (H - 2 * P - 6);
  // courbe lissée (Catmull-Rom → Bézier)
  const path = (vals: number[]) =>
    vals.map((v, i) => {
      if (i === 0) return `M${x(0)},${y(v)}`;
      const p0 = vals[i - 2] ?? vals[i - 1], p1 = vals[i - 1], p3 = vals[i + 1] ?? v;
      return `C${x(i - 1) + (x(i) - x(i - 2)) / 6},${y(p1 + (v - p0) / 6)} ${x(i) - (x(i + 1) - x(i - 1)) / 6},${y(v - (p3 - p1) / 6)} ${x(i)},${y(v)}`;
    }).join(" ");
  const counts = rows.map((d) => d.count), lates = rows.map((d) => d.late);
  const label = (day: string, long = false) =>
    new Intl.DateTimeFormat("fr-FR", long ? { weekday: "long", day: "numeric", month: "long" } : { day: "2-digit", month: "2-digit" }).format(new Date(day + "T12:00:00"));
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-cream"><ShoppingBasket className="size-4" /> Commandes</p>
          <p className="text-[11px] text-mute">Passées par les départements, {range} derniers jours</p>
        </div>
        <div className="seg flex rounded-full p-0.5" role="tablist" aria-label="Période">
          {([7, 14] as const).map((r) => (
            <button key={r} role="tab" aria-selected={range === r} onClick={() => setRange(r)}
              className={`min-h-8 cursor-pointer rounded-full px-3 text-[11px] font-semibold transition ${range === r ? "seg-active" : "text-mute hover:text-cream"}`}>
              {r} J
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-3xl leading-none font-bold tracking-tight text-cream tabular-nums">{total}</p>
        <span className="rounded-full border border-white/15 bg-white/8 px-2 py-0.5 text-[11px] font-semibold text-cream/85">{late} hors délai</span>
        <span className="ml-auto flex items-center gap-4 text-[11px] text-cream/80">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded-full bg-[#ff7a5c]" /> Commandes</span>
          <span className="flex items-center gap-1.5"><span className="h-0 w-4 border-t-2 border-dashed border-[#9db8d8]" /> Hors délai</span>
        </span>
      </div>
      <div className="relative mt-4" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-52 w-full" aria-hidden>
          <defs>
            <linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f0503a" stopOpacity="0.32" /><stop offset="1" stopColor="#f0503a" stopOpacity="0" /></linearGradient>
          </defs>
          {[0.25, 0.5, 0.75, 1].map((f) => <line key={f} x1={P} x2={W - P} y1={y(max * f)} y2={y(max * f)} stroke="rgb(255 255 255 / 0.1)" strokeDasharray="3 5" vectorEffect="non-scaling-stroke" />)}
          <path d={`${path(counts)} L${x(n - 1)},${H - P} L${x(0)},${H - P} Z`} fill="url(#area)" />
          <path d={path(lates)} fill="none" stroke="#9db8d8" strokeWidth="2" strokeDasharray="5 5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          <path d={path(counts)} fill="none" stroke="#ff7a5c" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ filter: "drop-shadow(0 4px 6px rgb(240 80 58 / 0.55))" }} />
          {hover != null && <line x1={x(hover)} x2={x(hover)} y1={P} y2={H - P} stroke="rgb(255 255 255 / 0.35)" vectorEffect="non-scaling-stroke" />}
        </svg>
        {/* zones de survol : centrées sur chaque point, plus larges que lui */}
        {rows.map((d, i) => (
          <button key={d.day} type="button" className="absolute inset-y-0 cursor-default focus-visible:outline-2 focus-visible:outline-crimson-400"
            style={{ left: `${(x(i) / W) * 100}%`, width: `${100 / Math.max(n - 1, 1)}%`, transform: "translateX(-50%)" }}
            onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
            aria-label={`${label(d.day, true)} : ${d.count} commandes dont ${d.late} hors délai`}>
            {hover === i && (
              <>
                <span className="absolute left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-[#f0503a]" style={{ top: `${(y(d.count) / H) * 100}%` }} />
                <span className={`glass-solid absolute top-1 z-10 w-max rounded-xl px-2.5 py-1.5 text-left text-xs ${i > n / 2 ? "right-1/2" : "left-1/2"}`}>
                  <b className="block text-cream first-letter:uppercase">{label(d.day, true)}</b>
                  <span className="text-cream/80">{d.count} commande{d.count > 1 ? "s" : ""} · {d.late} hors délai</span>
                </span>
              </>
            )}
          </button>
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[10px] text-mute">
        {rows.map((d, i) => (n <= 7 || i % 2 === (n - 1) % 2 ? <span key={d.day} className="absolute -translate-x-1/2 tabular-nums" style={{ left: `${(x(i) / W) * 100}%` }}>{label(d.day)}</span> : null))}
      </div>
      <details className="mt-2 text-xs text-mute">
        <summary className="cursor-pointer hover:text-cream">Voir les chiffres</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <thead><tr className="text-cream/90"><th className="py-1 font-medium">Jour</th><th className="font-medium">Commandes</th><th className="font-medium">Hors délai</th></tr></thead>
          <tbody>{rows.map((d) => (<tr key={d.day} className="border-t border-white/8"><td className="py-1">{label(d.day)}</td><td>{d.count}</td><td>{d.late}</td></tr>))}</tbody>
        </table>
      </details>
    </section>
  );
}

function HBars({ rows }: { rows: { key: string; label: React.ReactNode; value: number; text: string; note?: string; title?: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 0.0001);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.key} title={r.title}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-cream/90">{r.label}</span>
            <span className="shrink-0 font-semibold text-cream tabular-nums">
              {r.text}
              {r.note && <span className="ml-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">{r.note}</span>}
            </span>
          </div>
          <div className="track h-2.5">
            <div className="bar-gold h-2.5 transition-[width] duration-500" style={{ width: `${Math.max((r.value / max) * 100, r.value > 0 ? 3 : 0)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function TableauPage() {
  return (
    <Guard roles={["ADMIN", "MANAGER"]}>
      <Tableau />
    </Guard>
  );
}

function Tableau() {
  const { me, live, toast } = useApp();
  const saveDeadline = async () => {
    if (!deadline) return;
    setSavingDeadline(true);
    try {
      await gql(`mutation($p: Int!, $t: String!) { setDeadline(pointId: $p, time: $t) { id } }`, { p: deadline.pointId, t: deadline.time });
      toast({ tone: "success", title: `Heure limite : ${deadline.time}`, body: `${deadline.name} — passé cette heure, les départements sans commande déclenchent l'alerte.` });
      setDeadline(null);
    } catch (e) {
      toast({ tone: "error", title: "Modification impossible", body: (e as Error).message });
    } finally {
      setSavingDeadline(false);
    }
  };
  const [dates, setDates] = useState<string[]>([]); // vide = aujourd'hui, en direct
  const custom = dates.length > 0;
  const { data, error, loading } = useQuery<Dash>(Q, { dates: custom ? dates : null }, { pollMs: 60_000 });
  const [view, setView] = useState<OrdersView | null>(null);
  const [deadline, setDeadline] = useState<{ pointId: number; name: string; time: string } | null>(null);
  const [savingDeadline, setSavingDeadline] = useState(false);
  const period = periodLabel(dates);
  /** Ouvre des commandes ; si des dates sont choisies, la liste est limitée à ces dates. */
  const open = (v: OrdersView) => {
    if (!custom) return setView(v);
    const { today: t, receivedToday: r, ...rest } = v.filter as Record<string, unknown>;
    void t;
    setView({ ...v, subtitle: [v.subtitle, period].filter(Boolean).join(" · "), filter: { ...rest, ...(r ? { receivedDates: dates } : { dates }) } });
  };
  if (loading && !data) return <Loading label="Chargement du tableau de bord…" />;
  if (!data) return <ErrorBox message={error ?? "Données indisponibles."} />;
  const { kpis: k, stageTimes: st, byPoint, perDay, topArticles } = data.dashboard;
  const admin = me.role === "ADMIN";

  const points = [...new Map(data.todayStatus.map((d) => [d.pointId, d.pointName])).entries()];
  const yesterday = perDay.length > 1 ? perDay[perDay.length - 2].count : 0;
  const feed = data.events.filter((e) => e.action !== "LOGIN").slice(0, 30);
  const doneCount = data.todayStatus.filter((d) => d.state === "DONE").length;
  const lateCount = data.todayStatus.filter((d) => d.state === "LATE").length;

  const stages = [
    { key: "validation", label: "Validation par le manager", value: st.validation },
    { key: "acceptance", label: "Acceptation par la cuisine", value: st.acceptance },
    { key: "preparation", label: "Préparation & expédition", value: st.preparation },
    { key: "delivery", label: "Livraison & réception", value: st.delivery },
  ].filter((s) => s.value != null) as { key: string; label: string; value: number }[];
  const slowest = stages.length > 1 ? stages.reduce((a, b) => (b.value > a.value ? b : a)) : null;

  const stateStyle: Record<string, string> = {
    DONE: "!border-emerald-400/60",
    PENDING: "",
    SOON: "!border-amber-400/80",
    LATE: "!border-crimson-500/80 animate-alarm",
  };

  return (
    <>
      <h1 className="sr-only">Tableau de bord</h1>
      <div className="relative z-20 mb-4 flex flex-wrap items-center gap-3">
        <DatePicker value={dates} onChange={setDates} />
        {custom && <p className="on-photo text-sm">Chiffres des journées choisies — les alertes en direct restent sur aujourd&apos;hui.</p>}
      </div>
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Indicateurs">
        <Tile icon={ShoppingBasket} label={custom ? "Commandes" : "Commandes du jour"} value={k.ordersToday} hint={custom ? period : `Hier : ${yesterday}`} delta={!custom && yesterday ? ((k.ordersToday - yesterday) / yesterday) * 100 : null} spark={perDay.map((d) => d.count)} color="#7fb6ff" onClick={() => open({ title: "Commandes du jour", filter: { today: true } })} />
        <Tile icon={ClipboardCheck} label="À valider" value={k.pendingValidation} hint="En attente du manager" alert={k.pendingValidation > 0 && !admin} onClick={() => open({ title: "À valider", subtitle: "En attente du manager", filter: { statuses: ["EN_ATTENTE"] } })} />
        <RingTile done={custom ? data.todayStatus.reduce((n, d) => n + d.daysOrdered, 0) : doneCount} total={custom ? data.todayStatus.reduce((n, d) => n + d.daysTotal, 0) : data.todayStatus.length} late={custom ? 0 : lateCount} unit={custom ? "commandes quotidiennes passées" : "ont commandé"} onClick={() => open({ title: "Commandes du jour", filter: { today: true }, emptyHint: "Aucun département n'a encore commandé aujourd'hui." })} />
        <Tile icon={AlarmClock} label={custom ? "Hors délai" : "Hors délai aujourd'hui"} value={k.lateToday} hint="Passées après l'heure limite" alert={k.lateToday > 0} spark={perDay.map((d) => d.late)} color="#ff7a5c" onClick={() => open({ title: "Hors délai aujourd'hui", subtitle: "Passées après l'heure limite", filter: { today: true, late: true } })} />
        <Tile icon={Hourglass} label="À accepter" value={k.toAccept} hint="En attente de la cuisine" onClick={() => open({ title: "À accepter", subtitle: "En attente de la Cuisine Centrale", filter: { statuses: ["VALIDEE"] } })} />
        <Tile icon={ChefHat} label="En préparation" value={k.inPreparation} hint="Cuisine Centrale" onClick={() => open({ title: "En préparation", subtitle: "Cuisine Centrale", filter: { statuses: ["ACCEPTEE"] } })} />
        <Tile icon={Truck} label="En livraison" value={k.inDelivery} hint="À réceptionner" onClick={() => open({ title: "En livraison", subtitle: "À réceptionner", filter: { statuses: ["EN_LIVRAISON"] } })} />
        <Tile icon={PackageCheck} label={custom ? "Reçues" : "Reçues aujourd'hui"} value={k.receivedToday} hint={`${k.discrepancies30d} écart${k.discrepancies30d > 1 ? "s" : ""} de réception sur 30 j`} onClick={() => open({ title: "Reçues aujourd'hui", filter: { statuses: ["RECUE"], receivedToday: true } })} />
      </section>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <OrdersChart data={perDay} />

          {/* commande du jour par département */}
          <section className="card p-5">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="eyebrow">Commande quotidienne</p>
                <h2 className="text-2xl font-semibold first-letter:uppercase">{custom ? `Départements · ${period}` : "Départements aujourd'hui"}</h2>
              </div>
              <p className="text-xs text-mute">{custom ? "Nombre de journées où chaque département a commandé" : "Alerte sonore 30 min avant l'heure limite, puis à chaque dépassement"}</p>
            </div>
            <div className="space-y-5">
              {points.map(([pid, pname]) => {
                const rows = data.todayStatus.filter((d) => d.pointId === pid);
                return (
                  <div key={pid}>
                    <p className="mb-2 flex items-center justify-between text-sm font-semibold text-cream">
                      {pname}
                      <button type="button" onClick={() => setDeadline({ pointId: pid, name: pname, time: rows[0]?.deadline ?? "15:00" })} className="btn-ghost !min-h-9 !px-3 !py-1 text-xs" title="Modifier l'heure limite de commande">
                        <AlarmClock className="size-3.5" /> Heure limite {rows[0]?.deadline}{custom ? "" : ` · ${fmtCountdown(rows[0]?.minutesLeft ?? 0)}`} <Pencil className="size-3" />
                      </button>
                    </p>
                    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-cols-5">
                      {rows.map((d) => (
                        <li key={d.departmentId}>
                          <button type="button" onClick={() => open({ title: `${d.departmentName} · ${shortPoint(d.pointName)}`, subtitle: "Commandes d'aujourd'hui", filter: { departmentId: d.departmentId, today: true }, emptyHint: "Ce département n'a pas encore passé de commande aujourd'hui." })}
                            className={`chip3d w-full cursor-pointer p-3 text-left focus-visible:outline-2 focus-visible:outline-gold-400 ${stateStyle[d.state]}`}>
                          <p className="flex min-h-9 items-center gap-2 text-sm font-semibold text-cream">
                            <span className="text-lg">{d.icon}</span>
                            <span className="leading-tight">{d.departmentName}</span>
                          </p>
                          <p className="mt-1.5 flex items-center gap-1 text-xs">
                            {custom ? (
                              <span className={`flex items-center gap-1 font-semibold ${d.daysOrdered >= d.daysTotal ? "text-emerald-300" : d.daysOrdered ? "text-amber-300" : "text-crimson-400"}`}>
                                {d.daysOrdered >= d.daysTotal && <Check className="size-3.5 shrink-0" />}
                                {d.daysTotal === 1 ? (d.daysOrdered ? "A commandé" : "N'a pas commandé") : `${d.daysOrdered} jour${d.daysOrdered > 1 ? "s" : ""} sur ${d.daysTotal}`}
                              </span>
                            ) : d.state === "DONE" ? (
                              <span className="flex items-center gap-1 text-emerald-300"><Check className="size-3.5 shrink-0" /> Commandé à {fmtTime(d.lastOrderAt)}</span>
                            ) : d.state === "LATE" ? (
                              <span className="flex items-center gap-1 font-semibold text-crimson-400"><AlarmClock className="size-3.5 shrink-0" /> Non passée · en retard</span>
                            ) : d.state === "SOON" ? (
                              <span className="flex items-center gap-1 font-semibold text-amber-300"><Timer className="size-3.5" /> Bientôt l&apos;heure limite</span>
                            ) : (
                              <span className="text-mute">Pas encore commandé</span>
                            )}
                          </p>
                        </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>

          {/* pipeline par point */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {byPoint.map((p) => (
              <div key={p.pointId} className="card-gold p-5">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-2xl font-semibold">{shortPoint(p.pointName)}</h2>
                  <p className="text-xs text-mute">{p.ordersToday} commande{p.ordersToday > 1 ? "s" : ""} · {period.toLowerCase()}</p>
                </div>
                <ol className="mt-4 space-y-1.5">
                  {(
                    [
                      ["EN_ATTENTE", p.enAttente], ["VALIDEE", p.validee], ["ACCEPTEE", p.acceptee], ["EN_LIVRAISON", p.enLivraison], ["RECUE", p.recueToday],
                    ] as const
                  ).map(([s, n]) => (
                    <li key={s}>
                      <button type="button" onClick={() => open({ title: `${PIPE_LABEL[s]} · ${shortPoint(p.pointName)}`, filter: s === "RECUE" ? { pointId: p.pointId, statuses: ["RECUE"], receivedToday: true } : { pointId: p.pointId, statuses: [s] } })}
                        className="chip3d flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-gold-400">
                      <span className="flex items-center gap-2 text-sm text-cream/80">
                        <span className={`size-2 shrink-0 rounded-full ${STATUS[s].dot}`} />
                        {PIPE_LABEL[s]}
                      </span>
                      <span className={`text-2xl leading-none font-semibold tabular-nums ${n ? "text-cream" : "text-mute"}`}>{n}</span>
                    </button>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </section>



          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            <section className="card p-5">
              <p className="eyebrow">Délais moyens · 30 jours</p>
              <h2 className="text-2xl font-semibold">Où le temps se perd</h2>
              <p className="mt-1 mb-4 text-sm text-mute">
                De la commande à la réception : <b className="text-cream">{fmtDuration(st.total)}</b> en moyenne.
              </p>
              {stages.length ? (
                <HBars rows={stages.map((s) => ({ key: s.key, label: s.label, value: s.value, text: fmtDuration(s.value), note: slowest?.key === s.key ? "Étape la plus lente" : undefined }))} />
              ) : (
                <p className="text-sm text-mute">Pas encore assez de commandes terminées pour calculer les délais.</p>
              )}
            </section>

            <section className="card p-5">
              <p className="eyebrow">30 derniers jours</p>
              <h2 className="mb-4 text-2xl font-semibold">Articles les plus commandés</h2>
              {topArticles.length ? (
                <HBars rows={topArticles.map((a) => ({ key: a.name, label: <>{a.icon} {a.name}</>, value: a.lines, text: `${a.lines} fois`, title: `${fmtQty(a.qty)} ${a.unit} au total` }))} />
              ) : (
                <p className="text-sm text-mute">Aucune commande sur la période.</p>
              )}
            </section>
          </div>
        </div>

        <div className="space-y-6">
          {/* flux en direct */}
          <section className="card flex max-h-[34rem] flex-col p-5">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="eyebrow">Temps réel</p>
                <h2 className="text-2xl font-semibold">{custom ? "Activité de la période" : "Activité en direct"}</h2>
              </div>
              <span className={`size-2.5 rounded-full ${live ? "animate-pulse-ring bg-emerald-400" : "bg-amber-400"}`} aria-label={live ? "En direct" : "Reconnexion"} />
            </div>
            {feed.length === 0 ? (
              <p className="py-8 text-center text-sm text-mute">Aucune activité pour le moment.</p>
            ) : (
              <ul className="-mr-2 flex-1 space-y-3 overflow-y-auto pr-2">
                {feed.map((e) => {
                  const body = (
                    <>
                      <span className={`mt-1.5 size-2 shrink-0 rounded-full ${ACTION_DOT[e.action] ?? "bg-white/30"}`} />
                      <span className="min-w-0">
                        <span className="block text-sm leading-snug text-cream/90">{e.message}</span>
                        <span className="text-xs text-mute">
                          {timeAgo(e.createdAt)} · {e.actorName ?? "Système"}
                          {admin && e.pointName ? ` · ${shortPoint(e.pointName)}` : ""}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <li key={e.id} className="animate-rise">
                      {e.orderId ? <Link href={`/commandes?o=${e.orderId}`} className="flex gap-3 rounded-lg hover:bg-white/4">{body}</Link> : <div className="flex gap-3">{body}</div>}
                    </li>
                  );
                })}
              </ul>
            )}
            <Link href="/journal" className="mt-1 flex min-h-10 items-center text-xs font-semibold text-gold-300 hover:text-gold-200">Toute la traçabilité →</Link>
          </section>

          <Insights onOpen={setView} />

        </div>
      </div>
      <Modal open={!!deadline} onClose={() => setDeadline(null)} title={deadline?.name ?? ""} eyebrow="Heure limite de commande" size="sm"
        footer={<><button className="btn-ghost" onClick={() => setDeadline(null)}>Annuler</button><button className="btn-primary" disabled={savingDeadline || !deadline?.time} onClick={saveDeadline}>Enregistrer</button></>}>
        {deadline && (
          <div>
            <label htmlFor="deadline-time" className="label">Les départements doivent avoir commandé avant</label>
            <TimePicker id="deadline-time" className="!text-lg" value={deadline.time} onChange={(v) => setDeadline({ ...deadline, time: v })} ariaLabel="Heure limite" />
            <p className="mt-3 text-sm leading-relaxed text-mute">
              30 minutes avant cette heure, les départements qui n&apos;ont pas encore commandé sont signalés. Une fois l&apos;heure passée, une alarme sonne chez le manager et la direction, avec le nom des départements, et se répète toutes les 5 minutes jusqu&apos;à ce que la commande soit passée.
            </p>
          </div>
        )}
      </Modal>
      <OrdersModal view={view} onClose={() => setView(null)} />
    </>
  );
}
