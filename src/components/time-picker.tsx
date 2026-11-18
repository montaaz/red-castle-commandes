"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Clock3 } from "lucide-react";

const pad = (n: number) => String(n).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

/**
 * Choix d'une heure au format 24 h, dans le style de l'application (le sélecteur du navigateur
 * s'affichait en AM/PM et hors thème). `value` : « HH:MM » ou vide.
 */
export function TimePicker({ id, value, onChange, clearable = false, placeholder = "Choisir l'heure", ariaLabel, className = "" }: {
  id?: string; value: string; onChange: (v: string) => void; clearable?: boolean; placeholder?: string; ariaLabel?: string; className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const ok = /^\d{2}:\d{2}$/.test(value);
  const h = ok ? Number(value.slice(0, 2)) : null;
  const m = ok ? Number(value.slice(3)) : null;
  // une heure enregistrée hors pas de 5 minutes (ex. 15:12) reste proposée
  const minutes = m != null && !MINUTES.includes(m) ? [...MINUTES, m].sort((a, b) => a - b) : MINUTES;

  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const W = Math.min(304, window.innerWidth - 16), H = panel.current?.offsetHeight ?? 372;
    const up = r.bottom + 8 + H > window.innerHeight && r.top - 8 - H > 0;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - W - 8)), top: up ? r.top - 8 - H : Math.min(r.bottom + 8, Math.max(8, window.innerHeight - H - 8)), up });
  };
  useLayoutEffect(() => { if (open) place(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { const t = e.target as Node; if (!panel.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    // Échap ferme d'abord ce sélecteur, pas la fenêtre qui le contient
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); btn.current?.focus(); } };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  const cell = (on: boolean) => `grid h-9 cursor-pointer place-items-center rounded-lg text-sm font-semibold tabular-nums transition focus-visible:outline-2 focus-visible:outline-gold-400 ${on ? "fill-crimson shadow-[0_0_14px_rgb(239_68_68/0.45)]" : "text-cream/90 hover:bg-white/12"}`;

  return (
    <>
      <button ref={btn} id={id} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen(!open)}
        className={`input flex cursor-pointer items-center justify-between gap-2 text-left ${className}`}>
        <span className={`tabular-nums ${ok ? "font-semibold text-cream" : "text-mute"}`}>{ok ? value : placeholder}</span>
        <Clock3 className={`size-[18px] shrink-0 ${open ? "text-gold-300" : "text-mute"}`} />
      </button>
      {open && createPortal(
        <div ref={panel} role="dialog" aria-label="Choisir une heure" style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? "visible" : "hidden", width: "min(19rem, calc(100vw - 1rem))" }}
          className="no-print glass-solid animate-fade fixed z-[80] rounded-2xl p-3.5">
          <p className="text-center font-display text-4xl leading-none font-bold tracking-tight text-cream tabular-nums" aria-live="polite">
            <span className={h == null ? "text-mute" : ""}>{h == null ? "--" : pad(h)}</span>
            <span className="mx-1 text-gold-300">:</span>
            <span className={m == null ? "text-mute" : ""}>{m == null ? "--" : pad(m)}</span>
          </p>
          <p className="mt-3 mb-1.5 text-[10px] font-bold tracking-[0.2em] text-mute uppercase">Heure</p>
          <div className="grid grid-cols-6 gap-1" role="listbox" aria-label="Heure">
            {HOURS.map((x) => (
              <button key={x} type="button" role="option" aria-selected={h === x} className={cell(h === x)} onClick={() => onChange(`${pad(x)}:${pad(m ?? 0)}`)}>{pad(x)}</button>
            ))}
          </div>
          <p className="mt-3 mb-1.5 text-[10px] font-bold tracking-[0.2em] text-mute uppercase">Minutes</p>
          <div className="grid grid-cols-6 gap-1" role="listbox" aria-label="Minutes">
            {minutes.map((x) => (
              <button key={x} type="button" role="option" aria-selected={m === x} className={cell(m === x)} onClick={() => onChange(`${pad(h ?? 12)}:${pad(x)}`)}>{pad(x)}</button>
            ))}
          </div>
          <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-white/12 pt-3">
            {clearable ? <button type="button" className="btn-ghost !min-h-9 !px-3 text-xs" onClick={() => { onChange(""); setOpen(false); }}>Effacer</button> : <span />}
            <button type="button" className="btn-primary !min-h-9 !px-5 text-sm" onClick={() => { setOpen(false); btn.current?.focus(); }}>OK</button>
          </div>
        </div>,
        document.fullscreenElement ?? document.body,
      )}
    </>
  );
}
