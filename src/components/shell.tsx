"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Castle, LayoutDashboard, ShoppingBasket, ClipboardList, ChefHat, Users, BookOpen, Building2,
  ScrollText, UserRound, Radio, Warehouse, Search, Bell, BellOff, Plus, LogOut, Menu, AlarmClock, BellRing, MessageSquareWarning,
} from "lucide-react";
import { useApp, type Me } from "./app-context";
import { useQuery } from "@/lib/client";
import { ROLE_LABEL, TZ, fmtCountdown } from "@/lib/format";
import { ThemeToggle } from "./ui";
import { speak } from "@/lib/sound";
import { GlobalSearch } from "./search";

type Nav = { group: string; href: string; label: string; icon: React.ComponentType<{ className?: string }>; roles: Me["role"][]; badge?: (c: Record<string, number>, r: Me["role"]) => number; live?: boolean };

const NAV: Nav[] = [
  { group: "Espace", href: "/tableau", label: "Tableau de bord", icon: LayoutDashboard, roles: ["ADMIN", "MANAGER"] },
  { group: "Espace", href: "/live", label: "Red Castle Live", icon: Radio, roles: ["ADMIN"], live: true },
  { group: "Espace", href: "/commander", label: "Commander", icon: ShoppingBasket, roles: ["EMPLOYEE", "MANAGER"] },
  {
    group: "Commandes", href: "/commandes",
    label: "Commandes",
    icon: ClipboardList,
    roles: ["ADMIN", "MANAGER", "EMPLOYEE", "KITCHEN"],
    badge: (c, r) => (r === "MANAGER" ? (c.EN_ATTENTE ?? 0) + (c.EN_LIVRAISON ?? 0) : r === "KITCHEN" ? (c.VALIDEE ?? 0) : 0),
  },
  { group: "Commandes", href: "/production", label: "Production", icon: ChefHat, roles: ["KITCHEN", "ADMIN"] },
  { group: "Commandes", href: "/stock", label: "Stock & factures", icon: Warehouse, roles: ["KITCHEN", "ADMIN"] },
  {
    group: "Commandes", href: "/reclamations", label: "Réclamations", icon: MessageSquareWarning,
    roles: ["ADMIN", "MANAGER", "EMPLOYEE", "KITCHEN"],
    // direction : celles à traiter ; les autres : les réponses pas encore lues
    badge: (c, r) => (r === "ADMIN" ? (c.REC_PENDING ?? 0) : (c.REC_UNSEEN ?? 0)),
  },
  { group: "Gestion", href: "/equipe", label: "Équipe", icon: Users, roles: ["ADMIN", "MANAGER"] },
  { group: "Gestion", href: "/catalogue", label: "Catalogue", icon: BookOpen, roles: ["ADMIN", "MANAGER"] },
  { group: "Gestion", href: "/structure", label: "Structure", icon: Building2, roles: ["ADMIN"] },
  { group: "Gestion", href: "/journal", label: "Traçabilité", icon: ScrollText, roles: ["ADMIN", "MANAGER"] },
  { group: "Compte", href: "/profil", label: "Profil & Face ID", icon: UserRound, roles: ["ADMIN", "MANAGER", "EMPLOYEE", "KITCHEN"] },
];

/** Titre de la barre du haut : salutation sur l'accueil, nom de la page ailleurs (comme la référence). */
function Greeting({ name, title }: { name: string; title?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const hour = now ? Number(new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", hour12: false }).format(now).replace(/\D/g, "")) : 12;
  const hello = hour < 5 || hour >= 18 ? "Bonsoir" : hour < 12 ? "Bonjour" : "Bon après-midi";
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-base leading-tight font-bold tracking-tight text-cream sm:text-lg">{title ?? (now ? `${hello}, ${name}` : name)}</span>
      <span className="block h-4 truncate text-[11px] text-mute first-letter:uppercase">
        <span className="sm:hidden">{now && new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(now)}</span>
        <span className="hidden sm:inline">{now && new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(now)}</span>
      </span>
    </span>
  );
}

type Dept = { departmentId: number; departmentName: string; pointName: string; deadline: string; minutesLeft: number; state: string };

/** Surveille l'heure limite : bandeau + alarme sonore tant qu'un département n'a pas commandé. */
function DeadlineWatch() {
  const { me, sound, soundOn } = useApp();
  const enabled = me.role !== "KITCHEN";
  const { data } = useQuery<{ todayStatus: Dept[] }>(
    `{ todayStatus { departmentId departmentName pointName deadline minutesLeft state } }`,
    undefined,
    { skip: !enabled, pollMs: 30_000 },
  );
  const alerts = useMemo(() => (data?.todayStatus ?? []).filter((d) => d.state === "LATE" || d.state === "SOON"), [data]);
  const seen = useRef(new Set<string>());
  const lastAlarm = useRef(0);

  useEffect(() => {
    if (!alerts.length) return;
    const day = new Date().toDateString();
    const fresh = alerts.filter((a) => {
      const k = `${day}:${a.departmentId}:${a.state}`;
      if (seen.current.has(k)) return false;
      seen.current.add(k);
      return true;
    });
    const late = alerts.some((a) => a.state === "LATE");
    // nouvelle alerte → alarme immédiate ; retard persistant → rappel toutes les 5 minutes
    if (fresh.length || (late && Date.now() - lastAlarm.current > 5 * 60_000)) {
      lastAlarm.current = Date.now();
      sound("alarm");
      // la direction et les managers entendent aussi QUI n'a pas commandé
      const newLate = fresh.filter((x) => x.state === "LATE");
      if (soundOn && me.role !== "EMPLOYEE" && newLate.length) {
        const who = newLate.length > 3 ? `${newLate.length} départements n'ont pas` : `${newLate.map((x) => x.departmentName.replace("|", "")).join(", ")} ${newLate.length > 1 ? "n'ont" : "n'a"} pas`;
        setTimeout(() => speak(`Attention. Heure limite dépassée. ${who} passé la commande du jour.`), 1900);
      }
    }
  }, [alerts, sound, soundOn, me.role]);

  if (!alerts.length) return null;
  const late = alerts.filter((a) => a.state === "LATE");
  const soon = alerts.filter((a) => a.state === "SOON");
  const names = (l: Dept[]) => {
    if (me.role !== "ADMIN") return l.map((a) => a.departmentName).join(", ");
    // direction : regroupé par point pour rester lisible
    const by = new Map<string, string[]>();
    for (const a of l) by.set(a.pointName, [...(by.get(a.pointName) ?? []), a.departmentName]);
    return [...by].map(([p, d]) => `${p.replace("Red Castle ", "")} (${d.length > 3 ? `${d.length} départements` : d.join(", ")})`).join(" · ");
  };
  return (
    <div className="no-print space-y-2 px-4 pt-4 sm:px-8" role="alert">
      {late.length > 0 && (
        <div className="animate-alarm flex flex-wrap items-center gap-3 rounded-xl border border-crimson-500/60 px-4 py-3">
          <AlarmClock className="size-5 shrink-0 text-crimson-400" />
          <p className="min-w-0 flex-1 basis-56 text-sm">
            <b className="text-strong">Heure limite dépassée</b>
            <span className="text-cream/85">
              {" — "}
              {me.role === "EMPLOYEE" ? `votre département n'a pas passé sa commande du jour (limite ${late[0].deadline}).` : `commande du jour non passée : ${names(late)}.`}
            </span>
          </p>
          {me.role !== "ADMIN" && (
            <Link href="/commander" className="btn-primary !min-h-9 !py-1.5">
              Commander maintenant
            </Link>
          )}
        </div>
      )}
      {soon.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-400/50 bg-amber-400/10 px-4 py-3">
          <BellRing className="size-5 shrink-0 text-amber-300" />
          <p className="min-w-0 flex-1 basis-56 text-sm text-cream/90">
            <b className="text-amber-200">Heure limite {fmtCountdown(Math.min(...soon.map((s) => s.minutesLeft)))}</b>
            {" — "}
            {me.role === "EMPLOYEE" ? "pensez à passer la commande du jour." : `en attente : ${names(soon)}.`}
          </p>
        </div>
      )}
    </div>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, live, soundOn, setSoundOn } = useApp();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const { data } = useQuery<{ orderCounts: { status: string; count: number }[]; complaintCounts: { pending: number; unseen: number } }>(`{ orderCounts { status count } complaintCounts { pending unseen } }`);
  const counts = useMemo(() => ({ ...Object.fromEntries((data?.orderCounts ?? []).map((c) => [c.status, c.count])), REC_PENDING: data?.complaintCounts.pending ?? 0, REC_UNSEEN: data?.complaintCounts.unseen ?? 0 }), [data]);
  // avancement de la commande du jour (pour les points de vente et la direction)
  const { data: today } = useQuery<{ todayStatus: { state: string }[] }>(`{ todayStatus { state } }`, undefined, { skip: me.role === "KITCHEN", pollMs: 60_000 });
  const total = today?.todayStatus.length ?? 0;
  const done = today?.todayStatus.filter((d) => d.state === "DONE").length ?? 0;
  const pct = total ? Math.round((done / total) * 100) : 0;

  useEffect(() => setOpen(false), [pathname]);
  // Ctrl/⌘ + K : aller à la recherche
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };
  // pages proposées par la recherche : celles du profil, avec quelques mots proches pour les retrouver
  const WORDS: Record<string, string> = {
    "/tableau": "accueil dashboard statistiques chiffres heure limite", "/live": "direct 3d temps réel", "/commander": "nouvelle commande passer panier produits vêtements",
    "/commandes": "valider accepter livraison réception historique bon", "/production": "préparer imprimer liste cuisine", "/stock": "factures inventaire transformations mouvements fournisseur",
    "/equipe": "utilisateurs comptes employés managers face id mot de passe", "/catalogue": "articles produits vêtements listes départements", "/structure": "points de vente départements heure limite",
    "/reclamations": "réclamation plainte problème signaler direction réponse", "/journal": "historique événements traçabilité qui a fait quoi", "/profil": "mot de passe face id compte",
  };
  const pages = useMemo(() => NAV.filter((n) => n.roles.includes(me.role)).map((n) => ({ href: n.href, label: n.href === "/commandes" && me.role === "EMPLOYEE" ? "Mes commandes" : n.label, icon: n.icon, keywords: WORDS[n.href] })), [me.role]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = NAV.find((n) => pathname === n.href || pathname.startsWith(n.href + "/"));
  const pageTitle = !current || current.href === "/tableau" ? undefined : current.href === "/commandes" && me.role === "EMPLOYEE" ? "Mes commandes" : current.label;
  const initials = me.fullName.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const action = me.role === "ADMIN" ? { href: "/live", label: "Live", icon: Radio } : me.role === "KITCHEN" ? { href: "/production", label: "Production", icon: ChefHat } : { href: "/commander", label: "Commander", icon: Plus };

  const sidebar = (
    <div className="flex h-full flex-col">
      <Link href="/" className="flex items-center gap-2.5 px-4 pt-5 pb-3">
        <span className="fill-crimson grid size-8 place-items-center rounded-xl">
          <Castle className="size-[18px]" />
        </span>
        <span className="flex-1 text-[15px] font-bold tracking-tight text-cream">Red Castle</span>
        <span className="rounded-md border border-white/20 px-1.5 py-0.5 text-[9px] font-bold tracking-[0.14em] text-mute">LIVE</span>
      </Link>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-1" aria-label="Navigation principale">
        {NAV.filter((n) => n.roles.includes(me.role)).map((n, i, list) => {
          const active = pathname === n.href || pathname.startsWith(n.href + "/");
          const badge = n.badge?.(counts, me.role) ?? 0;
          const label = n.href === "/commandes" && me.role === "EMPLOYEE" ? "Mes commandes" : n.label;
          return (
            <div key={n.href}>
              {(i === 0 || list[i - 1].group !== n.group) && <p className="px-3 pt-4 pb-1.5 text-[9px] font-bold tracking-[0.22em] text-mute uppercase">{n.group}</p>}
              <Link
                href={n.href}
                aria-current={active ? "page" : undefined}
                className={`group flex min-h-10 items-center gap-2.5 rounded-xl px-3 text-[13px] font-medium transition ${active ? "nav-active" : "text-cream/90 hover:bg-white/8 hover:text-cream"}`}
              >
                <n.icon className={`size-4 ${active ? "text-crimson-400" : "text-mute group-hover:text-cream"}`} />
                <span className="flex-1 truncate">{label}</span>
                {n.live && <span className="size-1.5 animate-pulse rounded-full bg-crimson-400" aria-label="en direct" />}
                {badge > 0 && <span className="fill-crimson grid size-5 place-items-center rounded-full text-[10px] font-bold tabular-nums">{badge}</span>}
              </Link>
            </div>
          );
        })}
      </nav>

      {me.role !== "KITCHEN" && total > 0 && (
        <div className="px-5 pb-3">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-cream/80"><span className="size-1.5 rounded-full bg-crimson-400" /> Commande du jour</span>
            <b className="text-cream tabular-nums">{pct}%</b>
          </div>
          <div className="track mt-2 h-1.5" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Départements ayant commandé">
            <div className="bar-gold h-1.5 transition-[width] duration-700" style={{ width: `${Math.max(pct, done ? 4 : 0)}%` }} />
          </div>
          <p className="mt-1.5 text-[10px] text-mute tabular-nums">{done} département{done > 1 ? "s" : ""} sur {total} · reste {total - done}</p>
        </div>
      )}

      <div className="mx-2.5 mb-2.5 flex items-center gap-2 rounded-2xl border border-white/12 bg-white/6 p-2">
        <Link href="/profil" className="fill-crimson grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold" aria-label="Mon profil">{initials}</Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-tight font-semibold text-cream">{me.fullName}</p>
          <p className="truncate text-[10px] text-mute">
            {ROLE_LABEL[me.role]}
            {me.pointName && me.role !== "KITCHEN" ? ` · ${me.pointName.replace("Red Castle ", "")}` : ""}
            {me.departmentName ? ` · ${me.departmentName}` : ""}
          </p>
        </div>
        <ThemeToggle className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-mute hover:bg-white/10 hover:text-cream [&>svg]:size-4" />
        <button onClick={logout} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-mute hover:bg-white/10 hover:text-cream" aria-label="Se déconnecter" title="Se déconnecter">
          <LogOut className="size-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh lg:pl-[16.75rem]">
      <aside className="card no-print fixed inset-y-3 left-3 z-40 hidden w-[15.25rem] overflow-hidden lg:block">{sidebar}</aside>
      {open && (
        <div className="no-print fixed inset-0 z-50 lg:hidden">
          <button aria-label="Fermer le menu" className="animate-fade scrim absolute inset-0 backdrop-blur-md" onClick={() => setOpen(false)} />
          <aside className="glass-solid animate-fade relative m-3 h-[calc(100%-1.5rem)] w-[80%] max-w-[17rem] overflow-hidden rounded-[1.3rem]">{sidebar}</aside>
        </div>
      )}

      <header className="glass no-print sticky top-3 z-30 mx-3 flex h-[3.75rem] items-center gap-2 rounded-[1.3rem] px-2.5 sm:gap-3 sm:px-4">
        <button onClick={() => setOpen(true)} className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-white/20 bg-white/8 text-cream lg:hidden" aria-label="Ouvrir le menu">
          <Menu className="size-5" />
        </button>
        <Greeting name={me.fullName.split(" ")[0]} title={pageTitle} />

        {/* la recherche s'ouvre dans une fenêtre : résultats au fil de la frappe, puis on y va */}
        <button type="button" onClick={() => setSearching(true)} aria-haspopup="dialog" aria-keyshortcuts="Control+K"
          className="relative hidden h-10 w-56 cursor-text items-center rounded-full border border-white/15 pr-14 pl-10 text-left text-[13px] text-mute transition hover:border-white/30 focus-visible:border-crimson-400/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson-400/25 md:flex xl:w-80"
          style={{ backgroundColor: "var(--field-bg)" }}>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2" />
          <span className="truncate">Rechercher…</span>
          <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md border border-white/20 bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold">Ctrl K</kbd>
        </button>
        <button type="button" onClick={() => setSearching(true)} aria-label="Rechercher" aria-haspopup="dialog"
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-white/20 bg-white/8 text-cream transition hover:bg-white/16 md:hidden">
          <Search className="size-[18px]" />
        </button>

        <span className={`grid size-10 shrink-0 place-items-center rounded-full border ${live ? "hidden border-emerald-400/40 bg-emerald-400/12 md:grid" : "border-amber-400/40 bg-amber-400/12 max-[359px]:hidden"}`}
          role="status" aria-label={live ? "Connecté en direct" : "Reconnexion en cours"} title={live ? "En direct" : "Reconnexion…"}>
          <span className={`size-2.5 rounded-full ${live ? "animate-pulse-ring bg-emerald-400" : "bg-amber-400"}`} />
        </span>
        <button onClick={() => setSoundOn(!soundOn)} aria-pressed={soundOn} aria-label={soundOn ? "Couper les alertes sonores" : "Activer les alertes sonores"} title={soundOn ? "Alertes sonores activées" : "Alertes sonores coupées"}
          className="relative grid size-10 shrink-0 cursor-pointer place-items-center rounded-full border border-white/20 bg-white/8 text-cream transition hover:bg-white/16">
          {soundOn ? <Bell className="size-[18px]" /> : <BellOff className="size-[18px] text-mute" />}
          {soundOn && <span className="absolute top-2 right-2 size-2 rounded-full bg-crimson-400" />}
        </button>
        <Link href={action.href} className="btn-primary !min-h-10 shrink-0 !px-3 sm:!px-4">
          <action.icon className="size-4" /> <span className="hidden sm:inline">{action.label}</span>
        </Link>
        <Link href="/profil" className="fill-crimson hidden size-10 shrink-0 place-items-center rounded-full text-xs font-bold sm:grid" aria-label="Mon profil" title={me.fullName}>{initials}</Link>
      </header>

      <GlobalSearch me={me} pages={pages} open={searching} onClose={() => setSearching(false)} />
      <DeadlineWatch />
      <main className="mx-auto w-full max-w-[1500px] px-3 py-5 sm:px-4 sm:py-6">{children}</main>
    </div>
  );
}
