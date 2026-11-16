export const TZ = "Africa/Tunis";

export type Status = "EN_ATTENTE" | "VALIDEE" | "ACCEPTEE" | "EN_LIVRAISON" | "RECUE" | "REFUSEE";

export const STATUS: Record<Status, { label: string; kitchen?: string; chip: string; dot: string; bar: string }> = {
  EN_ATTENTE: { label: "À valider", chip: "bg-amber-400/12 text-amber-300 border-amber-400/30", dot: "bg-amber-400", bar: "#fbbf24" },
  VALIDEE: { label: "Validée", kitchen: "À accepter", chip: "bg-sky-400/12 text-sky-300 border-sky-400/30", dot: "bg-sky-400", bar: "#38bdf8" },
  ACCEPTEE: { label: "En préparation", chip: "bg-violet-400/12 text-violet-300 border-violet-400/30", dot: "bg-violet-400", bar: "#a78bfa" },
  EN_LIVRAISON: { label: "En livraison", chip: "bg-orange-400/12 text-orange-300 border-orange-400/30", dot: "bg-orange-400", bar: "#fb923c" },
  RECUE: { label: "Reçue", chip: "bg-emerald-400/12 text-emerald-300 border-emerald-400/30", dot: "bg-emerald-400", bar: "#34d399" },
  REFUSEE: { label: "Refusée", chip: "bg-rose-500/12 text-rose-300 border-rose-500/30", dot: "bg-rose-500", bar: "#f43f5e" },
};

export const FLOW: Status[] = ["EN_ATTENTE", "VALIDEE", "ACCEPTEE", "EN_LIVRAISON", "RECUE"];

export const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Direction",
  MANAGER: "Manager",
  EMPLOYEE: "Employé",
  KITCHEN: "Cuisine Centrale",
};

export const KIND_LABEL: Record<string, string> = { VETEMENT: "Vêtements", PRODUIT: "Produits" };

export const fmtQty = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 }).format(n);

const d = (v: string | Date) => (v instanceof Date ? v : new Date(v));

export const fmtTime = (v?: string | null) =>
  v ? new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(d(v)) : "—";

export const fmtDate = (v?: string | null) =>
  v ? new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" }).format(d(v)) : "—";

export const fmtDateTime = (v?: string | null) =>
  v
    ? new Intl.DateTimeFormat("fr-FR", { timeZone: TZ, day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(d(v))
    : "—";

export function timeAgo(v: string) {
  const s = Math.max(0, Math.round((Date.now() - d(v).getTime()) / 1000));
  if (s < 45) return "à l'instant";
  if (s < 3600) return `il y a ${Math.round(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.round(s / 3600)} h`;
  return fmtDateTime(v);
}

export function fmtDuration(min: number | null | undefined) {
  if (min == null) return "—";
  if (min < 1) return "< 1 min";
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h < 24 ? `${h} h ${String(m).padStart(2, "0")}` : `${Math.round(min / 1440)} j`;
}

export function fmtCountdown(minutes: number) {
  const a = Math.abs(minutes);
  const txt = a >= 60 ? `${Math.floor(a / 60)} h ${String(a % 60).padStart(2, "0")}` : `${a} min`;
  return minutes < 0 ? `dépassée de ${txt}` : `dans ${txt}`;
}
