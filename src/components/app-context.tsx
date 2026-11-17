"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { play, unlockAudio, type Sound } from "@/lib/sound";

export type Me = {
  id: number;
  fullName: string;
  username: string;
  role: "ADMIN" | "MANAGER" | "EMPLOYEE" | "KITCHEN";
  pointId: number | null;
  pointName: string | null;
  pointKind: string | null;
  departmentId: number | null;
  departmentName: string | null;
  hasFace: boolean;
  mustChangePassword?: boolean;
};

export type LiveEvent = {
  id: number;
  orderId: number | null;
  orderCode: string | null;
  orderStatus: string | null;
  pointId: number | null;
  pointName: string | null;
  departmentId: number | null;
  actorId: number | null;
  actorName: string | null;
  action: string;
  message: string;
  createdAt: string;
};

type Toast = { id: number; tone: "info" | "success" | "error" | "alert"; title: string; body?: string };

type App = {
  me: Me;
  /** S'incrémente à chaque événement temps réel : les requêtes vivantes se rechargent. */
  tick: number;
  live: boolean;
  lastEvent: LiveEvent | null;
  soundOn: boolean;
  setSoundOn: (v: boolean) => void;
  sound: (s: Sound) => void;
  toast: (t: Omit<Toast, "id">) => void;
};

const AppCtx = createContext<App | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error("useApp hors AppProvider");
  return c;
};

const SUB = `subscription { liveEvent { id orderId orderCode orderStatus pointId pointName departmentId actorId actorName action message createdAt } }`;

/** Ce que chaque rôle doit entendre / voir quand un événement arrive. */
function reaction(ev: LiveEvent, me: Me): { tone: Toast["tone"]; title: string; sound?: Sound } | null {
  if (ev.actorId === me.id) return null;
  const a = ev.action;
  // réclamations : la direction est prévenue de chaque nouvelle demande, l'auteur de la réponse
  if (a === "COMPLAINT") return me.role === "ADMIN" ? { tone: "alert", title: "Nouvelle réclamation", sound: "complaint" } : null;
  if (a === "COMPLAINT_ACCEPTED") return me.role === "ADMIN" ? null : { tone: "success", title: "Réclamation acceptée", sound: "success" };
  if (a === "COMPLAINT_REJECTED") return me.role === "ADMIN" ? null : { tone: "error", title: "Réclamation refusée", sound: "rejected" };
  if (!ev.orderId) return null;
  if (me.role === "MANAGER") {
    if (a === "CREATED" && ev.orderStatus === "EN_ATTENTE") return { tone: "alert", title: "Nouvelle commande à valider", sound: "chime" };
    if (a === "ACCEPTED") return { tone: "info", title: "Acceptée par la Cuisine Centrale" };
    if (a === "SHIPPED") return { tone: "alert", title: "Livraison en route", sound: "chime" };
  } else if (me.role === "KITCHEN") {
    if (a === "VALIDATED" || (a === "CREATED" && ev.orderStatus === "VALIDEE")) return { tone: "alert", title: "Nouvelle commande reçue", sound: "chime" };
    if (a === "RECEIVED") return { tone: "success", title: "Réception confirmée", sound: "success" };
  } else if (me.role === "EMPLOYEE") {
    if (a === "VALIDATED") return { tone: "success", title: "Commande validée par le manager" };
    if (a === "REJECTED") return { tone: "error", title: "Commande refusée", sound: "chime" };
    if (a === "SHIPPED") return { tone: "info", title: "Commande en livraison" };
    if (a === "RECEIVED") return { tone: "success", title: "Commande réceptionnée" };
  }
  return null;
}

export function AppProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  const [tick, setTick] = useState(0);
  const [live, setLive] = useState(false);
  const [lastEvent, setLastEvent] = useState<LiveEvent | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [soundOn, setSoundState] = useState(true);
  const soundRef = useRef(true);
  const nextId = useRef(1);
  const bump = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    try {
      const v = localStorage.getItem("rc_sound") !== "0";
      soundRef.current = v;
      setSoundState(v);
    } catch {}
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  const setSoundOn = useCallback((v: boolean) => {
    soundRef.current = v;
    setSoundState(v);
    try {
      localStorage.setItem("rc_sound", v ? "1" : "0");
    } catch {}
    if (v) play("chime");
  }, []);

  const sound = useCallback((s: Sound) => {
    if (soundRef.current) play(s);
  }, []);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = nextId.current++;
    setToasts((l) => [...l.slice(-3), { ...t, id }]);
    setTimeout(() => setToasts((l) => l.filter((x) => x.id !== id)), t.tone === "error" ? 7000 : 5000);
  }, []);

  // Abonnement GraphQL (SSE) : le navigateur se reconnecte tout seul en cas de coupure.
  useEffect(() => {
    const es = new EventSource(`/api/graphql?query=${encodeURIComponent(SUB)}`);
    es.onopen = () => {
      setLive(true);
      setTick((t) => t + 1); // rattrape ce qui a pu être manqué pendant une coupure
    };
    es.onerror = () => setLive(false);
    es.addEventListener("next", (e) => {
      try {
        const ev: LiveEvent | undefined = JSON.parse((e as MessageEvent).data)?.data?.liveEvent;
        if (!ev) return;
        setLastEvent(ev);
        // Regroupe les rafales : dix événements en une seconde ne font qu'un seul rechargement des données.
        if (!bump.current) bump.current = setTimeout(() => { bump.current = null; setTick((t) => t + 1); }, 350);
        const r = reaction(ev, me);
        if (r) {
          toast({ tone: r.tone, title: r.title, body: ev.message });
          if (r.sound) sound(r.sound);
        }
      } catch {}
    });
    return () => es.close();
  }, [me, toast, sound]);

  const value = useMemo(
    () => ({ me, tick, live, lastEvent, soundOn, setSoundOn, sound, toast }),
    [me, tick, live, lastEvent, soundOn, setSoundOn, sound, toast],
  );

  const tones: Record<Toast["tone"], string> = {
    info: "border-sky-400/40",
    success: "border-emerald-400/50",
    error: "border-rose-500/60",
    alert: "border-gold-400/60",
  };

  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="no-print pointer-events-none fixed inset-x-3 top-[4.5rem] z-[70] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`animate-rise pointer-events-auto w-full max-w-sm rounded-xl border-l-4 bg-ink-800/95 px-4 py-3 shadow-2xl backdrop-blur ${tones[t.tone]}`}>
            <p className="text-sm font-semibold text-cream">{t.title}</p>
            {t.body && <p className="mt-0.5 line-clamp-3 text-xs text-mute">{t.body}</p>}
          </div>
        ))}
      </div>
    </AppCtx.Provider>
  );
}
