"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { X, Loader2, ShieldAlert, Moon, Sun, Eye, EyeOff } from "lucide-react";
import { useTheme } from "@/lib/theme";
import { STATUS, type Status } from "@/lib/format";
import { useApp, type Me } from "./app-context";

export function ThemeToggle({ className = "btn-ghost !min-h-10 !px-2.5" }: { className?: string }) {
  const [theme, toggle] = useTheme();
  const dark = theme === "dark";
  return (
    <button onClick={toggle} className={className} aria-label={dark ? "Passer au thème clair" : "Passer au thème sombre"} title={dark ? "Thème clair" : "Thème sombre"}>
      {dark ? <Sun className="size-5 text-gold-300" /> : <Moon className="size-5 text-gold-400" />}
    </button>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <Loader2 className={`size-5 animate-spin text-gold-400 ${className}`} aria-label="Chargement" />;
}

export function Loading({ label = "Chargement…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-sm text-mute">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
      {message}
    </div>
  );
}

export function Empty({ icon, title, hint, children }: { icon?: React.ReactNode; title: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 px-6 py-14 text-center">
      {icon && <div className="mb-1 text-4xl">{icon}</div>}
      <p className="font-display text-2xl font-semibold text-cream">{title}</p>
      {hint && <p className="max-w-md text-sm text-mute">{hint}</p>}
      {children}
    </div>
  );
}

export function StatusBadge({ status, kitchen = false, className = "" }: { status: string; kitchen?: boolean; className?: string }) {
  const s = STATUS[status as Status];
  if (!s) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${s.chip} ${className}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} />
      {kitchen && s.kitchen ? s.kitchen : s.label}
    </span>
  );
}

/** Le titre visible est dans la barre du haut ; ici ne restent que le contexte et les actions de la page. */
/** Champ de mot de passe avec un œil pour afficher ce que l'on tape. */
export function PasswordInput({ className = "", ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input {...props} type={shown ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`input !pr-12 ${className}`} />
      <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown} aria-label={shown ? "Masquer le mot de passe" : "Afficher le mot de passe"} title={shown ? "Masquer" : "Afficher"}
        className="absolute top-1/2 right-1.5 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full text-mute transition hover:bg-white/10 hover:text-cream focus-visible:outline-2 focus-visible:outline-crimson-400">
        {shown ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
      </button>
    </div>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  if (!children) return <h1 className="sr-only">{title}</h1>;
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h1 className="sr-only">{title}</h1>
      <p className="tag-glass min-w-0 truncate">{eyebrow ?? title}</p>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

const noSubscribe = () => () => {};

export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  children,
  footer,
  size = "md",
  side = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  eyebrow?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg";
  /** Panneau latéral (tiroir) plutôt que fenêtre centrée. */
  side?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  if (!open) return null;
  const w = { sm: "sm:max-w-md", md: "sm:max-w-xl", lg: "sm:max-w-3xl" }[size];
  const panel = (
    <div className={`no-print fixed inset-0 z-50 flex ${side ? "justify-end" : "items-end justify-center sm:items-center sm:p-4"}`}>
      <button aria-label="Fermer" className="animate-fade absolute inset-0 cursor-default scrim backdrop-blur-md" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`glass-solid animate-rise relative flex w-full flex-col ${w} ${
          side ? "h-full !rounded-none sm:!rounded-l-[1.75rem]" : "max-h-[92dvh] rounded-t-[1.75rem] sm:rounded-[1.75rem]"
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/8 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
            <h2 className="font-display text-2xl leading-tight font-semibold text-cream">{title}</h2>
          </div>
          <button onClick={onClose} className="btn-ghost !min-h-10 !px-2.5" aria-label="Fermer">
            <X className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-white/8 bg-black/10 px-5 py-4 sm:px-6">{footer}</div>}
      </div>
    </div>
  );
  // Rendue tout en haut de la page (ou dans l'élément en plein écran) : une fenêtre ouverte depuis un bloc
  // qui a son propre empilement — la scène « Live » — passait sinon sous la barre du haut.
  // Pendant le tout premier affichage (rendu serveur), elle reste à sa place pour que les deux rendus coïncident.
  return hydrated ? createPortal(panel, document.fullscreenElement ?? document.body) : panel;
}

/** Garde d'affichage : les données restent protégées côté serveur, ceci évite juste une page vide. */
export function Guard({ roles, children }: { roles: Me["role"][]; children: React.ReactNode }) {
  const { me } = useApp();
  if (roles.includes(me.role)) return <>{children}</>;
  return <Empty icon={<ShieldAlert className="size-10 text-crimson-400" />} title="Accès réservé" hint="Cette page n'est pas disponible pour votre profil." />;
}

/** `blank` : la ligne n'a pas encore été renseignée (ni quantité, ni 0 explicite) — le champ s'affiche vide. */
export function Stepper({ value, onChange, max, unit, compact = false, blank = false }: { value: number; onChange: (v: number) => void; max?: number | null; unit?: string; compact?: boolean; blank?: boolean }) {
  const clamp = (v: number) => Math.max(0, Math.min(max ?? 9999, Math.round(v * 100) / 100));
  // Pendant la saisie on garde le texte tapé : le champ se vide au clic quand il vaut 0,
  // et on peut écrire « 2,5 » sans que la virgule saute.
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (blank ? "" : String(value).replace(".", ","));
  return (
    <div className="inline-flex items-center gap-1.5">
      <button type="button" onClick={() => onChange(clamp(value - 1))} disabled={value <= 0} className="btn-ghost !min-h-10 !w-10 !px-0 text-lg" aria-label="Diminuer">
        −
      </button>
      <input
        inputMode="decimal"
        aria-label={`Quantité${unit ? ` (${unit})` : ""}`}
        value={shown}
        placeholder={blank ? "?" : "0"}
        onFocus={(e) => {
          setText(value === 0 ? "" : String(value).replace(".", ","));
          const el = e.target;
          requestAnimationFrame(() => el.select());
        }}
        onChange={(e) => {
          const raw = e.target.value.replace(/[^0-9.,]/g, "").slice(0, 8);
          setText(raw);
          const n = parseFloat(raw.replace(",", "."));
          onChange(Number.isFinite(n) ? clamp(n) : 0);
        }}
        onBlur={() => setText(null)}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        className={`input !min-h-10 text-center font-semibold tabular-nums ${compact ? "!w-16" : "!w-20"} ${value > 0 ? "!border-gold-400/50 text-gold-100" : blank ? "!border-amber-400/80 placeholder:!text-amber-300" : ""}`}
      />
      <button type="button" onClick={() => onChange(clamp(value + 1))} className="btn-ghost !min-h-10 !w-10 !px-0 text-lg" aria-label="Augmenter">
        +
      </button>
    </div>
  );
}
