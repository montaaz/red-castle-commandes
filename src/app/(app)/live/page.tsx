"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlarmClock, Castle, ChefHat, ClipboardCheck, Hourglass, LocateFixed, Maximize, Megaphone, Minimize, PackageCheck,
  PanelRightClose, PanelRightOpen, Play, Rotate3d, ShoppingBasket, Sparkles, Truck,
} from "lucide-react";
import { useQuery } from "@/lib/client";
import { speak, type Sound } from "@/lib/sound";
import { TZ, timeAgo } from "@/lib/format";
import { getTheme, useTheme } from "@/lib/theme";
import { useApp } from "@/components/app-context";
import { Insights } from "@/components/insights";
import { OrdersModal, type OrdersView } from "@/components/orders-modal";
import { shortPoint } from "@/components/orders";
import { Guard, Spinner } from "@/components/ui";
import type { DeptState, LiveScene, Pick } from "@/components/live/scene";

type Data = {
  points: { id: number; name: string; kind: string; departments: { id: number; name: string; icon: string; active: boolean }[] }[];
  todayStatus: { departmentId: number; departmentName: string; icon: string; pointId: number; pointName: string; deadline: string; minutesLeft: number; state: DeptState["state"]; ordersCount: number }[];
  orders: { id: number; code: string; status: string; pointId: number; pointName: string; departmentId: number; departmentName: string; shippedAt: string | null }[];
  dashboard: { kpis: { ordersToday: number; pendingValidation: number; toAccept: number; inPreparation: number; inDelivery: number; receivedToday: number; lateToday: number } };
  events: { id: number; orderId: number | null; orderCode: string | null; pointName: string | null; actorName: string | null; action: string; message: string; createdAt: string }[];
};

const ACTIVE = ["EN_ATTENTE", "VALIDEE", "ACCEPTEE", "EN_LIVRAISON"];
const Q = `{
  points { id name kind departments { id name icon active } }
  todayStatus { departmentId departmentName icon pointId pointName deadline minutesLeft state ordersCount }
  orders(filter: { statuses: ["EN_ATTENTE", "VALIDEE", "ACCEPTEE", "EN_LIVRAISON"], limit: 250 }) { id code status pointId pointName departmentId departmentName shippedAt }
  dashboard { kpis { ordersToday pendingValidation toAccept inPreparation inDelivery receivedToday lateToday } }
  events(limit: 120) { id orderId orderCode pointName actorName action message createdAt }
}`;

const SOUND: Record<string, Sound> = { CREATED: "created", VALIDATED: "validated", ACCEPTED: "accepted", SHIPPED: "shipped", RECEIVED: "success", REJECTED: "rejected" };
const DOT: Record<string, string> = { CREATED: "bg-amber-400", VALIDATED: "bg-sky-400", ACCEPTED: "bg-violet-400", SHIPPED: "bg-orange-400", RECEIVED: "bg-emerald-400", REJECTED: "bg-rose-500" };
const STATE_RING: Record<string, string> = {
  DONE: "border-emerald-400/70 bg-emerald-950/80",
  PENDING: "border-white/20 bg-ink-900/80",
  SOON: "border-amber-400 bg-amber-950/80",
  LATE: "border-crimson-400 bg-crimson-900/90 animate-pulse",
};
const STATE_TEXT: Record<string, string> = { DONE: "a commandé", PENDING: "pas encore commandé", SOON: "heure limite proche", LATE: "en retard" };
const glass = "glass";

export default function LivePage() {
  return (
    <Guard roles={["ADMIN"]}>
      <Live />
    </Guard>
  );
}

function Clock() {
  const [now, setNow] = useState("");
  useEffect(() => {
    const f = () => setNow(new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date()));
    f();
    const id = setInterval(f, 1000);
    return () => clearInterval(id);
  }, []);
  return <span className="tabular-nums">{now}</span>;
}

function Live() {
  const { me, live, lastEvent, sound } = useApp();
  const [theme] = useTheme();
  const { data } = useQuery<Data>(Q, undefined, { pollMs: 45_000 });
  const stage = useRef<HTMLDivElement>(null);
  const canvasHost = useRef<HTMLDivElement>(null);
  const scene = useRef<LiveScene | null>(null);
  const labels = useRef(new Map<string, HTMLElement>());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setView] = useState<OrdersView | null>(null);
  const [tab, setTab] = useState<"feed" | "advice">("feed");
  const [panel, setPanel] = useState(false);
  const [rotate, setRotate] = useState(false);
  const [voice, setVoice] = useState(false);
  const [full, setFull] = useState(false);

  const depts = useMemo(() => new Map((data?.todayStatus ?? []).map((d) => [d.departmentId, d])), [data]);
  const salePoints = useMemo(() => (data?.points ?? []).filter((p) => p.kind === "VENTE"), [data]);
  const orders = useMemo(() => data?.orders ?? [], [data]);
  const count = useCallback((f: (o: Data["orders"][number]) => boolean) => orders.filter(f).length, [orders]);

  // ── ouverture des commandes derrière un élément ──
  const openPick = useCallback(
    (p: Pick) => {
      if (p.type === "dept") {
        const d = depts.get(p.id);
        setView({ title: d ? `${d.departmentName} · ${shortPoint(d.pointName)}` : "Département", subtitle: "Commandes d'aujourd'hui", filter: { departmentId: p.id, today: true }, emptyHint: "Ce département n'a pas encore passé de commande aujourd'hui." });
      } else if (p.type === "point") {
        const pt = salePoints.find((x) => x.id === p.id);
        setView({ title: pt?.name ?? "Point de vente", subtitle: "Commandes en cours", filter: { pointId: p.id, statuses: ACTIVE } });
      } else if (p.type === "kitchen") {
        setView({ title: "Cuisine Centrale", subtitle: "À accepter et en préparation", filter: { statuses: ["VALIDEE", "ACCEPTEE"] } });
      } else {
        const o = orders.find((x) => x.id === p.id);
        setView({ title: o ? `Livraison ${o.code}` : "Livraison", subtitle: o ? `${o.departmentName} · ${shortPoint(o.pointName)}` : undefined, filter: o ? { search: o.code, statuses: ["EN_LIVRAISON"] } : { statuses: ["EN_LIVRAISON"] } });
      }
    },
    [depts, salePoints, orders],
  );
  const pickRef = useRef(openPick);
  pickRef.current = openPick;

  // ── création de la scène (three.js chargé à la demande) ──
  useEffect(() => {
    let dead = false;
    let s: LiveScene | null = null;
    (async () => {
      try {
        const { LiveScene } = await import("@/components/live/scene");
        if (dead || !canvasHost.current) return;
        s = new LiveScene(canvasHost.current, getTheme());
        s.labels = labels.current;
        s.onPick = (p) => pickRef.current(p);
        scene.current = s;
        setReady(true);
      } catch (e) {
        if (!dead) setFailed((e as Error).message || "WebGL indisponible");
      }
    })();
    setPanel(window.innerWidth >= 1280);
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFs);
    return () => {
      dead = true;
      document.removeEventListener("fullscreenchange", onFs);
      s?.dispose();
      scene.current = null;
    };
  }, []);

  // ── état → scène ──
  useEffect(() => {
    const s = scene.current;
    if (!s || !ready || !data) return;
    s.setLayout(salePoints.map((p) => ({ id: p.id, name: p.name, departments: p.departments.filter((d) => d.active) })));
    const states = new Map<number, DeptState>();
    for (const d of data.todayStatus) states.set(d.departmentId, { state: d.state, waiting: count((o) => o.departmentId === d.departmentId && o.status === "EN_ATTENTE") });
    s.setDeptStates(states);
    s.setOrders(orders);
  }, [ready, data, salePoints, orders, count]);

  useEffect(() => scene.current?.setAutoRotate(rotate), [rotate, ready]);
  useEffect(() => scene.current?.setTheme(theme), [theme, ready]);
  // le panneau masque la droite : la scène se recentre dans l'espace libre (sur grand écran seulement)
  useEffect(() => {
    const apply = () => scene.current?.setInset(panel && window.innerWidth >= 1100 ? 22 * 16 + 24 : 0);
    apply();
    window.addEventListener("resize", apply);
    return () => window.removeEventListener("resize", apply);
  }, [panel, ready]);
  // l'activité du Live ne montre que les commandes (pas les connexions ni la configuration)
  const feed = useMemo(() => (data?.events ?? []).filter((e) => e.orderId).slice(0, 30), [data]);

  // ── événements temps réel → animation, son, voix ──
  const seen = useRef<number | null>(lastEvent?.id ?? null);
  const react = useCallback(
    (action: string, pointId: number | null, departmentId: number | null, pointName: string | null) => {
      scene.current?.pulse(action, pointId, departmentId);
      if (SOUND[action]) sound(SOUND[action]);
      if (!voice) return;
      const dept = departmentId != null ? depts.get(departmentId)?.departmentName.replace("|", "") : null;
      const point = pointName ? shortPoint(pointName) : "";
      const where = [dept, point].filter(Boolean).join(", ");
      if (action === "CREATED") speak(`Nouvelle commande. ${where}.`);
      else if (action === "SHIPPED") speak(`Livraison en route vers ${point}.`);
      else if (action === "RECEIVED") speak(`Livraison reçue. ${where}.`);
      else if (action === "REJECTED") speak(`Commande refusée. ${where}.`);
    },
    [sound, voice, depts],
  );
  useEffect(() => {
    if (!lastEvent || lastEvent.id === seen.current) return;
    seen.current = lastEvent.id;
    if (lastEvent.orderId) react(lastEvent.action, lastEvent.pointId, lastEvent.departmentId, lastEvent.pointName);
  }, [lastEvent, react]);

  /** Rejoue le parcours complet d'une commande, sans rien écrire en base : utile pour montrer l'écran. */
  const demo = () => {
    const list = [...depts.values()];
    if (!list.length) return;
    const d = list[Math.floor(Math.random() * list.length)];
    ["CREATED", "VALIDATED", "ACCEPTED", "SHIPPED", "RECEIVED"].forEach((a, i) => setTimeout(() => react(a, d.pointId, d.departmentId, d.pointName), i * 2600));
  };

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.current?.requestFullscreen?.().catch(() => {});
  };

  const label = (id: string) => (el: HTMLElement | null) => {
    if (el) labels.current.set(id, el);
    else labels.current.delete(id);
  };

  const k = data?.dashboard.kpis;
  const done = (data?.todayStatus ?? []).filter((d) => d.state === "DONE").length;
  const total = data?.todayStatus.length ?? 0;
  const lateDepts = (data?.todayStatus ?? []).filter((d) => d.state === "LATE").length;

  const kpis: { icon: typeof Truck; label: string; value: number | string; view: OrdersView; alert?: boolean }[] = k
    ? [
        { icon: ShoppingBasket, label: "Commandes du jour", value: k.ordersToday, view: { title: "Commandes du jour", filter: { today: true } } },
        { icon: ClipboardCheck, label: "À valider", value: k.pendingValidation, view: { title: "À valider", subtitle: "En attente du manager", filter: { statuses: ["EN_ATTENTE"] } } },
        { icon: Hourglass, label: "À accepter", value: k.toAccept, view: { title: "À accepter", subtitle: "En attente de la Cuisine Centrale", filter: { statuses: ["VALIDEE"] } } },
        { icon: ChefHat, label: "En préparation", value: k.inPreparation, view: { title: "En préparation", filter: { statuses: ["ACCEPTEE"] } } },
        { icon: Truck, label: "En livraison", value: k.inDelivery, view: { title: "En livraison", filter: { statuses: ["EN_LIVRAISON"] } } },
        { icon: PackageCheck, label: "Reçues", value: k.receivedToday, view: { title: "Reçues aujourd'hui", filter: { statuses: ["RECUE"], receivedToday: true } } },
        { icon: AlarmClock, label: "Hors délai", value: k.lateToday, alert: k.lateToday > 0, view: { title: "Hors délai aujourd'hui", filter: { today: true, late: true } } },
      ]
    : [];

  const pipeline: { label: string; n: number; dot: string; view: OrdersView }[] = k
    ? [
        { label: "À valider", n: k.pendingValidation, dot: "bg-amber-400", view: kpis[1].view },
        { label: "À accepter", n: k.toAccept, dot: "bg-sky-400", view: kpis[2].view },
        { label: "En préparation", n: k.inPreparation, dot: "bg-violet-400", view: kpis[3].view },
        { label: "En livraison", n: k.inDelivery, dot: "bg-orange-400", view: kpis[4].view },
        { label: "Reçues aujourd'hui", n: k.receivedToday, dot: "bg-emerald-400", view: kpis[5].view },
      ]
    : [];

  const ctl = (on: boolean) => `grid size-10 cursor-pointer place-items-center rounded-xl transition focus-visible:outline-2 focus-visible:outline-gold-400 ${on ? "bg-gold-400/20 text-gold-200" : "text-cream/90 hover:bg-white/8 hover:text-cream"}`;

  return (
    <div ref={stage} className="fixed inset-x-3 top-[5.25rem] bottom-3 z-20 overflow-hidden rounded-[1.3rem] border border-white/20 bg-ink-950 shadow-2xl lg:left-[16.75rem] [&:fullscreen]:inset-0 [&:fullscreen]:rounded-none [&:fullscreen]:border-0">
      <div ref={canvasHost} className="absolute inset-0" />
      {/* vignette pour détacher les panneaux du décor */}
      <div className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(120% 90% at 50% 45%, transparent 55%, var(--vignette))" }} />

      {!ready && !failed && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="flex items-center gap-3 text-sm text-mute"><Spinner /> Construction de la scène 3D…</div>
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 grid place-items-center p-6 text-center">
          <div className={`max-w-md rounded-2xl p-6 ${glass}`}>
            <p className="font-display text-2xl font-semibold">La vue 3D ne peut pas démarrer</p>
            <p className="mt-2 text-sm text-mute">Ce navigateur ou cet appareil ne prend pas en charge WebGL. Les chiffres et l&apos;activité ci-dessous restent en direct.</p>
          </div>
        </div>
      )}

      {/* ── étiquettes accrochées à la scène ── */}
      {ready && data && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          {salePoints.slice(0, 2).map((p) => {
            const mine = (data.todayStatus ?? []).filter((d) => d.pointId === p.id);
            const ok = mine.filter((d) => d.state === "DONE").length;
            const toValidate = count((o) => o.pointId === p.id && o.status === "EN_ATTENTE");
            const onRoad = count((o) => o.pointId === p.id && o.status === "EN_LIVRAISON");
            return (
              <button key={p.id} ref={label(`point:${p.id}`)} data-below="1" onClick={() => openPick({ type: "point", id: p.id })}
                className={`pointer-events-auto absolute top-0 left-0 invisible origin-top cursor-pointer rounded-2xl px-4 py-2.5 text-left transition-colors hover:border-gold-400/60 ${glass}`}>
                <span className="block text-[10px] font-bold tracking-[0.2em] text-gold-400 uppercase">Point de vente</span>
                <span className="block font-display text-xl leading-tight font-semibold whitespace-nowrap text-cream">{shortPoint(p.name)}</span>
                <span className="mt-1 flex items-center gap-2 text-[11px] font-semibold whitespace-nowrap">
                  <span className={ok === mine.length ? "text-emerald-300" : "text-cream/80"}>{ok}/{mine.length} commandés</span>
                  {toValidate > 0 && <span className="rounded-full bg-amber-400/20 px-1.5 py-0.5 text-amber-300">{toValidate} à valider</span>}
                  {onRoad > 0 && <span className="rounded-full bg-orange-400/20 px-1.5 py-0.5 text-orange-300">{onRoad} en route</span>}
                </span>
              </button>
            );
          })}
          <button ref={label("kitchen")} onClick={() => openPick({ type: "kitchen" })}
            className={`pointer-events-auto absolute top-0 left-0 invisible origin-bottom cursor-pointer rounded-2xl px-4 py-2.5 text-left transition-colors hover:border-gold-400/60 ${glass}`}>
            <span className="block text-[10px] font-bold tracking-[0.2em] text-gold-400 uppercase">Dépôt & production</span>
            <span className="block font-display text-xl leading-tight font-semibold whitespace-nowrap text-cream">Cuisine Centrale</span>
            <span className="mt-1 flex items-center gap-2 text-[11px] font-semibold whitespace-nowrap">
              <span className="rounded-full bg-sky-400/20 px-1.5 py-0.5 text-sky-300">{count((o) => o.status === "VALIDEE")} à accepter</span>
              <span className="rounded-full bg-violet-400/20 px-1.5 py-0.5 text-violet-300">{count((o) => o.status === "ACCEPTEE")} en préparation</span>
            </span>
          </button>
          {data.todayStatus.map((d) => {
            const waiting = count((o) => o.departmentId === d.departmentId && o.status === "EN_ATTENTE");
            return (
              <button key={d.departmentId} ref={label(`dept:${d.departmentId}`)} onClick={() => openPick({ type: "dept", id: d.departmentId })}
                aria-label={`${d.departmentName}, ${shortPoint(d.pointName)} : ${STATE_TEXT[d.state]}`}
                className={`group pointer-events-auto absolute top-0 left-0 invisible flex h-8 origin-bottom cursor-pointer items-center gap-1.5 rounded-full border-2 px-1.5 text-sm shadow-lg backdrop-blur hover:z-10 ${STATE_RING[d.state]}`}>
                <span className="text-base leading-none">{d.icon}</span>
                <span className="hidden pr-1.5 text-xs font-semibold whitespace-nowrap text-cream group-hover:inline group-focus-visible:inline">
                  {d.departmentName} · {STATE_TEXT[d.state]}
                </span>
                {waiting > 0 && <span className="grid size-5 place-items-center rounded-full bg-amber-400 text-[11px] font-bold text-ink-950">{waiting}</span>}
              </button>
            );
          })}
          {orders.filter((o) => o.status === "EN_LIVRAISON").map((o) => (
            <button key={o.id} ref={label(`van:${o.id}`)} onClick={() => openPick({ type: "van", id: o.id })}
              className="pointer-events-auto absolute top-0 left-0 invisible flex origin-bottom cursor-pointer items-center gap-1.5 rounded-full border border-orange-400/60 bg-ink-900/85 px-2.5 py-1 font-mono text-[11px] font-semibold whitespace-nowrap text-orange-200 shadow-lg backdrop-blur">
              <Truck className="size-3.5" /> {o.code.replace("RC-", "")}
            </button>
          ))}
        </div>
      )}

      {/* ── haut : marque + indicateurs ── */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex flex-col-reverse gap-2 p-3 sm:p-4 xl:flex-row xl:items-start">
        <div className="pointer-events-auto flex min-w-0 items-stretch gap-2 overflow-x-auto pb-1 [scrollbar-width:none] xl:flex-1">
          <div className={`flex shrink-0 items-center gap-3 rounded-2xl py-2 pr-4 pl-2 ${glass}`}>
            <span className="grid size-10 place-items-center rounded-xl border border-gold-400/50 fill-crimson-deep"><Castle className="size-5 text-onbrand-gold" /></span>
            <span>
              <span className="block font-display text-lg leading-none font-bold tracking-wide whitespace-nowrap">Red Castle <span className="text-crimson-400">Live</span></span>
              <span className="mt-0.5 block text-[11px] whitespace-nowrap text-mute">Bonjour {me.fullName.split(" ")[0]} · {done}/{total} départements ont commandé</span>
            </span>
          </div>
          {kpis.map((x) => (
            <button key={x.label} onClick={() => setView(x.view)} className={`flex shrink-0 cursor-pointer items-center gap-2.5 rounded-2xl px-3 py-2 text-left transition hover:border-gold-400/60 ${glass} ${x.alert ? "!border-crimson-500/60" : ""}`}>
              <span className={`grid size-9 place-items-center rounded-full ${x.alert ? "bg-crimson-500/20 text-crimson-400" : "bg-white/6 text-gold-300"}`}><x.icon className="size-4" /></span>
              <span>
                <span className="block text-[9px] font-bold tracking-[0.14em] whitespace-nowrap text-mute uppercase">{x.label}</span>
                <span className="block font-display text-2xl leading-none font-semibold text-cream tabular-nums">{x.value}</span>
              </span>
            </button>
          ))}
        </div>
        <div className={`pointer-events-auto flex shrink-0 items-center gap-1 self-end rounded-2xl p-1 xl:self-auto ${glass}`}>
          <span className="hidden items-center gap-2 px-2.5 text-sm font-semibold text-cream sm:flex">
            <span className={`size-2 rounded-full ${live ? "animate-pulse-ring bg-emerald-400" : "bg-amber-400"}`} />
            <Clock />
          </span>
          <button className={ctl(voice)} onClick={() => { setVoice(!voice); if (!voice) speak("Annonces vocales activées."); }} aria-pressed={voice} title="Annonces vocales des événements" aria-label="Annonces vocales"><Megaphone className="size-[18px]" /></button>
          <button className={ctl(rotate)} onClick={() => setRotate(!rotate)} aria-pressed={rotate} title="Rotation automatique (mode vitrine)" aria-label="Rotation automatique"><Rotate3d className="size-[18px]" /></button>
          <button className={ctl(false)} onClick={() => scene.current?.resetView()} title="Recentrer la vue" aria-label="Recentrer la vue"><LocateFixed className="size-[18px]" /></button>
          <button className={ctl(false)} onClick={demo} title="Démo : rejoue le parcours d'une commande (rien n'est enregistré)" aria-label="Démo des animations"><Play className="size-[18px]" /></button>
          <button className={ctl(full)} onClick={toggleFull} aria-pressed={full} title="Plein écran" aria-label="Plein écran">{full ? <Minimize className="size-[18px]" /> : <Maximize className="size-[18px]" />}</button>
          <button className={ctl(panel)} onClick={() => setPanel(!panel)} aria-pressed={panel} title="Activité & conseiller" aria-label="Panneau activité et conseiller">{panel ? <PanelRightClose className="size-[18px]" /> : <PanelRightOpen className="size-[18px]" />}</button>
        </div>
      </div>

      {lateDepts > 0 && (
        <button onClick={() => { setTab("advice"); setPanel(true); }} className="animate-alarm absolute top-[8.6rem] left-3 xl:top-[4.9rem] flex cursor-pointer items-center gap-2 rounded-full border border-crimson-500/60 px-3 py-1.5 text-xs font-semibold text-strong sm:left-4">
          <AlarmClock className="size-4 text-crimson-400" /> {lateDepts} département{lateDepts > 1 ? "s" : ""} en retard sur la commande du jour
        </button>
      )}

      {/* ── panneau droit : activité / conseiller ── */}
      {panel && (
        <aside className={`absolute top-[8.6rem] right-3 bottom-24 xl:top-[4.9rem] flex w-[min(22rem,calc(100%-1.5rem))] flex-col rounded-2xl sm:right-4 ${glass}`}>
          <div className="grid grid-cols-2 gap-1 p-1.5" role="tablist">
            {([["feed", "Activité"], ["advice", "Conseiller"]] as const).map(([id, text]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                className={`flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition ${tab === id ? "seg-active" : "text-mute hover:text-cream"}`}>
                {id === "advice" && <Sparkles className="size-3.5" />} {text}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            {tab === "advice" ? (
              <Insights compact onOpen={setView} />
            ) : feed.length === 0 ? (
              <p className="py-8 text-center text-sm text-mute">Aucune activité pour le moment.</p>
            ) : (
              <ul className="space-y-1">
                {feed.map((e) => (
                  <li key={e.id} className="animate-rise">
                    <button disabled={!e.orderCode} onClick={() => e.orderCode && setView({ title: `Commande ${e.orderCode}`, filter: { search: e.orderCode } })}
                      className="flex w-full gap-2.5 rounded-lg p-2 text-left enabled:cursor-pointer enabled:hover:bg-white/5">
                      <span className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[e.action] ?? "bg-white/30"}`} />
                      <span className="min-w-0">
                        <span className="block text-[13px] leading-snug text-cream/90">{e.message}</span>
                        <span className="text-[11px] text-mute">{timeAgo(e.createdAt)} · {e.actorName ?? "Système"}{e.pointName ? ` · ${shortPoint(e.pointName)}` : ""}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      )}

      {/* ── bas : le parcours des commandes ── */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 p-3 sm:p-4">
        <p className="mb-2 hidden text-[11px] text-mute md:block">Glisser : tourner · molette : zoom · clic droit : déplacer · clic sur un élément : voir ses commandes</p>
        <ol className={`pointer-events-auto flex items-stretch overflow-x-auto rounded-2xl px-2 py-1.5 [scrollbar-width:none] ${glass}`}>
          {pipeline.map((p, i) => (
            <li key={p.label} className="flex min-w-28 flex-1 items-center">
              {i > 0 && <span className="h-px w-3 shrink-0 bg-gradient-to-r from-gold-500/10 to-gold-500/60 sm:w-8" />}
              <button onClick={() => setView(p.view)} className="flex flex-1 cursor-pointer items-center justify-center gap-2.5 rounded-xl px-2 py-1.5 transition hover:bg-white/6">
                <span className={`size-2.5 shrink-0 rounded-full ${p.dot} ${p.n ? "" : "opacity-30"}`} />
                <span className={`font-display text-2xl leading-none font-semibold tabular-nums ${p.n ? "text-cream" : "text-mute"}`}>{p.n}</span>
                <span className="text-[10px] font-bold tracking-[0.12em] whitespace-nowrap text-mute uppercase">{p.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>

      {/* dans le conteneur : reste visible en plein écran */}
      <OrdersModal view={view} onClose={() => setView(null)} />
    </div>
  );
}
