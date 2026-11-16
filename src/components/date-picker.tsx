"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, Check, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { TZ } from "@/lib/format";

/**
 * Calendrier au style de l'application : un jour, une période, ou plusieurs jours au choix.
 * `value` = liste de dates AAAA-MM-JJ ; liste vide = « aujourd'hui » (vue en direct).
 */

type Mode = "day" | "range" | "multi";
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parse = (s: string) => new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)), 12);
const fromDate = (d: Date) => iso(d.getFullYear(), d.getMonth(), d.getDate());
export const todayIso = () => new Date().toLocaleDateString("fr-CA", { timeZone: TZ });
const shift = (s: string, days: number) => {
  const d = parse(s);
  d.setDate(d.getDate() + days);
  return fromDate(d);
};
const span = (a: string, b: string) => {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  const out: string[] = [];
  for (let d = lo; d <= hi && out.length < 92; d = shift(d, 1)) out.push(d);
  return out;
};
const contiguous = (v: string[]) => v.length > 1 && v.every((d, i) => i === 0 || d === shift(v[i - 1], 1));
const fmt = (s: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("fr-FR", o).format(parse(s));

/** Libellé lisible d'une sélection : « Aujourd'hui », « 15 nov. », « 9 – 15 nov. (7 jours) », « 3 jours choisis ». */
export function periodLabel(value: string[]) {
  if (!value.length) return "Aujourd'hui";
  const v = [...value].sort();
  if (v.length === 1) return v[0] === todayIso() ? "Aujourd'hui" : v[0] === shift(todayIso(), -1) ? "Hier" : fmt(v[0], { weekday: "short", day: "numeric", month: "short" });
  if (contiguous(v)) {
    const sameMonth = v[0].slice(0, 7) === v[v.length - 1].slice(0, 7);
    return `${fmt(v[0], sameMonth ? { day: "numeric" } : { day: "numeric", month: "short" })} – ${fmt(v[v.length - 1], { day: "numeric", month: "short" })} (${v.length} jours)`;
  }
  return `${v.length} jours choisis`;
}

const WEEK = ["L", "M", "M", "J", "V", "S", "D"];

export function DatePicker({ value, onChange }: { value: string[]; onChange: (dates: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("day");
  const [draft, setDraft] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null); // premier clic d'une période
  const [hover, setHover] = useState<string | null>(null);
  const today = todayIso();
  const [month, setMonth] = useState(() => ({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) - 1 }));
  const box = useRef<HTMLDivElement>(null);

  const openPanel = () => {
    const v = [...value].sort();
    setDraft(v);
    setMode(v.length <= 1 ? "day" : contiguous(v) ? "range" : "multi");
    setAnchor(null);
    const focus = v[v.length - 1] ?? today;
    setMonth({ y: Number(focus.slice(0, 4)), m: Number(focus.slice(5, 7)) - 1 });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const apply = (dates: string[]) => {
    const v = [...new Set(dates)].sort();
    onChange(v.length === 1 && v[0] === today ? [] : v);
    setOpen(false);
  };

  const pick = (d: string) => {
    if (mode === "day") return apply([d]);
    if (mode === "multi") return setDraft((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()));
    if (!anchor) {
      setAnchor(d);
      setDraft([d]);
    } else {
      setDraft(span(anchor, d));
      setAnchor(null);
    }
  };

  // jours affichés : semaines complètes, lundi en premier
  const cells = useMemo(() => {
    const first = new Date(month.y, month.m, 1, 12);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(month.y, month.m + 1, 0).getDate();
    return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => (i < lead || i >= lead + days ? null : iso(month.y, month.m, i - lead + 1)));
  }, [month]);

  const preview = mode === "range" && anchor && hover ? span(anchor, hover) : draft;
  const selected = new Set(preview);
  const move = (n: number) => setMonth(({ y, m }) => { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const atCurrentMonth = month.y === Number(today.slice(0, 4)) && month.m === Number(today.slice(5, 7)) - 1;

  const presets: [string, string[]][] = [
    ["Aujourd'hui", [today]],
    ["Hier", [shift(today, -1)]],
    ["7 derniers jours", span(shift(today, -6), today)],
    ["30 derniers jours", span(shift(today, -29), today)],
    ["Ce mois-ci", span(`${today.slice(0, 8)}01`, today)],
  ];
  const custom = value.length > 0;

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => (open ? setOpen(false) : openPanel())} aria-haspopup="dialog" aria-expanded={open}
        className={`glass flex min-h-11 cursor-pointer items-center gap-2.5 rounded-full px-4 text-sm font-semibold text-cream transition hover:brightness-110 ${custom ? "!border-crimson-400/80" : ""}`}>
        <CalendarDays className={`size-4 ${custom ? "text-crimson-400" : ""}`} />
        <span className="first-letter:uppercase">{periodLabel(value)}</span>
        {!custom && <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-300"><span className="size-1.5 animate-pulse rounded-full bg-emerald-400" /> en direct</span>}
      </button>

      {open && (
        <div role="dialog" aria-label="Choisir une date ou une période" className="glass-solid animate-rise absolute top-full left-0 z-40 mt-2 flex w-[min(40rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[1.3rem] sm:flex-row">
          {/* raccourcis */}
          <ul className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-white/12 p-3 sm:w-44 sm:flex-col sm:border-r sm:border-b-0">
            {presets.map(([label, dates]) => {
              const on = (value.length ? [...value].sort() : [today]).join() === dates.join();
              return (
                <li key={label}>
                  <button type="button" onClick={() => apply(dates)}
                    className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-left text-[13px] font-medium whitespace-nowrap transition ${on ? "seg-active" : "text-cream/90 hover:bg-white/10"}`}>
                    {label} {on && <Check className="size-3.5 text-crimson-400" />}
                  </button>
                </li>
              );
            })}
          </ul>

          <div className="min-w-0 flex-1 p-4">
            {/* un jour / une période / plusieurs jours */}
            <div className="seg mb-3 grid grid-cols-3 rounded-full p-0.5" role="tablist" aria-label="Type de sélection">
              {([["day", "Un jour"], ["range", "Période"], ["multi", "Plusieurs jours"]] as [Mode, string][]).map(([m, label]) => (
                <button key={m} type="button" role="tab" aria-selected={mode === m}
                  onClick={() => { setMode(m); setAnchor(null); if (m === "day") setDraft((d) => d.slice(-1)); }}
                  className={`min-h-9 cursor-pointer rounded-full px-2 text-xs font-semibold transition ${mode === m ? "seg-active" : "text-mute hover:text-cream"}`}>
                  {label}
                </button>
              ))}
            </div>

            <div className="mb-2 flex items-center justify-between">
              <button type="button" onClick={() => move(-1)} className="grid size-9 cursor-pointer place-items-center rounded-full border border-white/20 bg-white/8 text-cream hover:bg-white/16" aria-label="Mois précédent"><ChevronLeft className="size-4" /></button>
              <p className="text-sm font-bold text-cream first-letter:uppercase" aria-live="polite">{new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric" }).format(new Date(month.y, month.m, 1))}</p>
              <button type="button" onClick={() => move(1)} disabled={atCurrentMonth} className="grid size-9 cursor-pointer place-items-center rounded-full border border-white/20 bg-white/8 text-cream hover:bg-white/16 disabled:cursor-not-allowed disabled:opacity-30" aria-label="Mois suivant"><ChevronRight className="size-4" /></button>
            </div>

            <div className="grid grid-cols-7 text-center" onMouseLeave={() => setHover(null)}>
              {WEEK.map((w, i) => <span key={i} className="pb-1 text-[11px] font-bold text-mute">{w}</span>)}
              {cells.map((d, i) => {
                if (!d) return <span key={i} />;
                const future = d > today;
                const on = selected.has(d);
                // dans une suite : bandeau continu, extrémités arrondies
                const prev = on && selected.has(shift(d, -1)) && i % 7 !== 0;
                const next = on && selected.has(shift(d, 1)) && i % 7 !== 6;
                return (
                  <span key={d} className={`py-0.5 ${on && (prev || next) ? "bg-crimson-500/20" : ""} ${on && !prev ? "rounded-l-full" : ""} ${on && !next ? "rounded-r-full" : ""}`}>
                    <button type="button" disabled={future} onClick={() => pick(d)} onMouseEnter={() => setHover(d)} onFocus={() => setHover(d)}
                      aria-pressed={on} aria-label={fmt(d, { weekday: "long", day: "numeric", month: "long" })}
                      className={`mx-auto grid size-10 cursor-pointer place-items-center rounded-full text-sm font-semibold tabular-nums transition disabled:cursor-not-allowed disabled:opacity-25 ${
                        on ? "fill-crimson" : d === today ? "border border-crimson-400/80 text-cream hover:bg-white/12" : "text-cream hover:bg-white/12"
                      }`}>
                      {Number(d.slice(8))}
                    </button>
                  </span>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/12 pt-3">
              <p className="text-xs text-mute">
                {mode === "day" ? "Touchez un jour pour l'afficher." : mode === "range" ? (anchor ? "Choisissez le dernier jour." : draft.length > 1 ? `${draft.length} jours sélectionnés` : "Choisissez le premier jour.") : `${draft.length} jour${draft.length > 1 ? "s" : ""} sélectionné${draft.length > 1 ? "s" : ""}`}
              </p>
              <div className="flex gap-2">
                <button type="button" className="btn-ghost !min-h-9 !px-3 text-xs" onClick={() => apply([today])}><RotateCcw className="size-3.5" /> Aujourd&apos;hui</button>
                {mode !== "day" && <button type="button" className="btn-primary !min-h-9 !px-4 text-xs" disabled={!draft.length || !!anchor} onClick={() => apply(draft)}>Afficher</button>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
