"use client";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";

/**
 * Menus déroulants au style Red Castle — remplacent les <select> natifs du navigateur.
 *   <Select>  : choix dans une liste (clavier complet, recherche intégrée dès 8 options)
 *   <Combo>   : champ de saisie libre avec suggestions
 * Le panneau est rendu hors du flux (portal, position fixe) : jamais coupé par une fenêtre modale ou un tableau.
 */

type Pos = { left: number; width: number; top?: number; bottom?: number; maxHeight: number };

function Popover({ anchor, open, onClose, children, minWidth = 0 }: { anchor: React.RefObject<HTMLElement | null>; open: boolean; onClose: () => void; children: React.ReactNode; minWidth?: number }) {
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);

  const place = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight, gap = 6, margin = 8;
    const width = Math.min(Math.max(r.width, minWidth), vw - margin * 2);
    const left = Math.max(margin, Math.min(r.left, vw - margin - width));
    const below = vh - r.bottom - gap - margin, above = r.top - gap - margin;
    // s'ouvre vers le haut seulement s'il manque vraiment de place en dessous
    if (below < 220 && above > below) setPos({ left, width, bottom: vh - r.top + gap, maxHeight: Math.min(360, above) });
    else setPos({ left, width, top: r.bottom + gap, maxHeight: Math.min(360, Math.max(140, below)) });
  }, [anchor, minWidth]);

  useLayoutEffect(() => {
    if (!open) return setPos(null);
    place();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !anchor.current?.contains(t)) onClose();
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open, place, onClose, anchor]);

  if (!open || !pos || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={panel}
      style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight }}
      className={`no-print fixed z-[80] flex flex-col overflow-hidden glass-solid rounded-2xl ${
        pos.bottom != null ? "origin-bottom" : "origin-top"
      } animate-[pop_0.14s_ease-out]`}
    >
      <div className="gold-rule shrink-0 opacity-70" />
      {children}
      <style>{`@keyframes pop { from { opacity: 0; transform: scale(0.97) translateY(-4px); } to { opacity: 1; transform: none; } }`}</style>
    </div>,
    document.fullscreenElement ?? document.body,
  );
}

export type Option<V extends string | number> = { value: V; label: string; icon?: React.ReactNode; hint?: string };

export function Select<V extends string | number>({
  value,
  onChange,
  options,
  placeholder = "Choisir…",
  ariaLabel,
  id,
  disabled = false,
  fit = false,
  className = "",
}: {
  value: V | null | undefined;
  onChange: (v: V) => void;
  options: Option<V>[];
  placeholder?: string;
  ariaLabel?: string;
  id?: string;
  disabled?: boolean;
  /** Largeur adaptée au contenu (filtres) au lieu de toute la largeur (formulaires). */
  fit?: boolean;
  className?: string;
}) {
  const uid = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const searchable = options.length >= 8;

  const shown = useMemo(() => {
    const s = query.trim().toLowerCase();
    return s ? options.filter((o) => o.label.toLowerCase().includes(s)) : options;
  }, [options, query]);
  const selected = options.find((o) => o.value === value);

  const close = useCallback((focus = false) => {
    setOpen(false);
    setQuery("");
    if (focus) button.current?.focus();
  }, []);
  const onClose = useCallback(() => close(), [close]);

  const openMenu = () => {
    if (disabled) return;
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const choose = (o: Option<V> | undefined) => {
    if (!o) return;
    if (o.value !== value) onChange(o.value);
    close(true);
  };

  useEffect(() => {
    if (open && searchable) searchRef.current?.focus();
  }, [open, searchable]);
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, shown.length]);

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    const n = shown.length;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation(); // ne ferme pas la fenêtre modale derrière
      close(true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => (n ? (a + 1) % n : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => (n ? (a - 1 + n) % n : 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, n - 1));
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault();
      choose(shown[active]);
    } else if (e.key === "Tab") {
      close();
    } else if (!searchable && e.key.length === 1) {
      // saisie d'une lettre : saute à la première option qui commence par elle
      const i = shown.findIndex((o) => o.label.toLowerCase().startsWith(e.key.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  };

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${uid}-list`}
        aria-label={ariaLabel}
        aria-activedescendant={open && shown[active] ? `${uid}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKey}
        style={{ backgroundColor: "var(--field-bg)" }}
        className={`group flex min-h-11 cursor-pointer items-center gap-2.5 rounded-2xl border px-4 py-2 text-left text-sm transition focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
          open ? "border-crimson-400/80 ring-2 ring-crimson-400/25" : "border-white/20 hover:border-white/40 focus-visible:border-crimson-400/80 focus-visible:ring-2 focus-visible:ring-crimson-400/25"
        } ${fit ? "w-auto" : "w-full"} ${className}`}
      >
        {selected?.icon && <span className="shrink-0 text-base leading-none">{selected.icon}</span>}
        <span className={`min-w-0 flex-1 truncate ${selected ? "font-medium text-cream" : "text-mute"}`}>{selected?.label ?? placeholder}</span>
        <ChevronDown className={`size-4 shrink-0 transition-transform duration-200 ${open ? "rotate-180 text-gold-300" : "text-mute group-hover:text-cream"}`} />
      </button>

      <Popover anchor={button} open={open} onClose={onClose} minWidth={fit ? 256 : 0}>
        {searchable && (
          <div className="relative shrink-0 border-b border-white/8 p-2">
            <Search className="pointer-events-none absolute top-1/2 left-5 size-4 -translate-y-1/2 text-mute" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKey}
              placeholder="Rechercher…"
              aria-label="Rechercher dans la liste"
              className="min-h-10 w-full rounded-lg border border-white/10 bg-ink-900 pr-3 pl-9 text-sm text-cream placeholder:text-mute focus:border-gold-400/60 focus:outline-none"
            />
          </div>
        )}
        <ul ref={list} id={`${uid}-list`} role="listbox" aria-label={ariaLabel} className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
          {shown.length === 0 && <li className="px-3 py-4 text-center text-sm text-mute">Aucun résultat</li>}
          {shown.map((o, i) => {
            const isSel = o.value === value;
            return (
              <li
                key={String(o.value)}
                id={`${uid}-${i}`}
                data-i={i}
                role="option"
                aria-selected={isSel}
                onPointerMove={() => active !== i && setActive(i)}
                onClick={() => choose(o)}
                className={`relative flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors ${
                  isSel ? "option-active" : i === active ? "bg-white/8 text-cream" : "text-cream/80"
                } ${i === active && isSel ? "ring-1 ring-gold-400/40" : ""}`}
              >
                {isSel && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-gold-400" />}
                {o.icon && <span className="shrink-0 text-base leading-none">{o.icon}</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate" dir="auto">{o.label}</span>
                  {o.hint && <span className="block truncate text-xs font-normal text-mute">{o.hint}</span>}
                </span>
                {isSel && <Check className="size-4 shrink-0 text-gold-300" />}
              </li>
            );
          })}
        </ul>
      </Popover>
    </>
  );
}

/** Champ texte libre avec suggestions (catégorie, unité…) dans le même style que <Select>. */
export function Combo({
  value,
  onChange,
  options,
  id,
  required,
  maxLength,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  id?: string;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
}) {
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [typed, setTyped] = useState(false);

  // tant que l'utilisateur n'a rien tapé, on montre toutes les suggestions
  const shown = useMemo(() => {
    const s = value.trim().toLowerCase();
    return typed && s ? options.filter((o) => o.toLowerCase().includes(s) && o.toLowerCase() !== s) : options;
  }, [options, value, typed]);
  const onClose = useCallback(() => setOpen(false), []);
  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setTyped(false);
  };

  return (
    <>
      <div className="relative">
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={open && shown.length > 0}
          aria-controls={`${uid}-list`}
          aria-autocomplete="list"
          autoComplete="off"
          required={required}
          maxLength={maxLength}
          placeholder={placeholder}
          value={value}
          className="input !pr-9"
          onFocus={() => {
            setTyped(false);
            setActive(-1);
            setOpen(true);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setTyped(true);
            setActive(-1);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (!open) return setOpen(true);
              const n = shown.length;
              if (n) setActive((a) => (e.key === "ArrowDown" ? (a + 1) % n : (a - 1 + n) % n));
            } else if (e.key === "Enter" && open && active >= 0 && shown[active]) {
              e.preventDefault();
              choose(shown[active]);
            } else if (e.key === "Escape" && open && shown.length) {
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            } else if (e.key === "Tab") setOpen(false);
          }}
        />
        <ChevronDown className={`pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 transition-transform duration-200 ${open && shown.length ? "rotate-180 text-gold-300" : "text-mute"}`} />
      </div>
      <Popover anchor={input} open={open && shown.length > 0} onClose={onClose}>
        <ul id={`${uid}-list`} role="listbox" className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
          {shown.map((o, i) => (
            <li
              key={o}
              role="option"
              aria-selected={o === value}
              onPointerMove={() => active !== i && setActive(i)}
              // pointerdown : agit avant que le champ ne perde le focus
              onPointerDown={(e) => {
                e.preventDefault();
                choose(o);
              }}
              className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ${i === active ? "bg-white/8 text-cream" : "text-cream/80"}`}
            >
              <span className="min-w-0 flex-1 truncate" dir="auto">{o}</span>
              {o === value && <Check className="size-4 shrink-0 text-gold-300" />}
            </li>
          ))}
        </ul>
      </Popover>
    </>
  );
}
