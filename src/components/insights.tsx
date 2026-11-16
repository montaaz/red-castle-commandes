"use client";
import { AlertTriangle, CheckCircle2, ChevronRight, Lightbulb, Siren, Sparkles } from "lucide-react";
import { useQuery } from "@/lib/client";
import type { OrdersView } from "./orders-modal";

type Insight = { key: string; level: "critical" | "warning" | "info" | "good"; title: string; detail: string; filterJson: string | null };

const LEVEL = {
  critical: { icon: Siren, tone: "border-crimson-500/60 bg-crimson-500/10", ink: "text-crimson-400", label: "Urgent" },
  warning: { icon: AlertTriangle, tone: "border-amber-400/40 bg-amber-400/8", ink: "text-amber-300", label: "À surveiller" },
  info: { icon: Lightbulb, tone: "border-white/10 bg-white/3", ink: "text-gold-300", label: "Bon à savoir" },
  good: { icon: CheckCircle2, tone: "border-emerald-400/30 bg-emerald-400/8", ink: "text-emerald-300", label: "Tout va bien" },
} as const;

/** Conseiller : ce que les données disent aujourd'hui, du plus urgent au moins urgent. */
export function Insights({ onOpen, compact = false }: { onOpen: (v: OrdersView) => void; compact?: boolean }) {
  const { data } = useQuery<{ insights: Insight[] }>(`{ insights { key level title detail filterJson } }`, undefined, { pollMs: 120_000 });
  const list = data?.insights ?? [];
  const body = (
    <ul className="space-y-2">
      {!data && <li className="py-6 text-center text-sm text-mute">Analyse en cours…</li>}
      {list.map((i) => {
        const L = LEVEL[i.level] ?? LEVEL.info;
        const content = (
          <>
            <L.icon className={`mt-0.5 size-4 shrink-0 ${L.ink}`} />
            <span className="min-w-0 flex-1">
              <span className={`block text-[10px] font-bold tracking-[0.16em] uppercase ${L.ink}`}>{L.label}</span>
              <span className="block text-sm leading-snug font-semibold text-cream">{i.title}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-cream/90">{i.detail}</span>
            </span>
            {i.filterJson && <ChevronRight className="mt-1 size-4 shrink-0 text-mute" />}
          </>
        );
        const cls = `flex w-full gap-3 rounded-xl border p-3 text-left ${L.tone}`;
        return (
          <li key={i.key}>
            {i.filterJson ? (
              <button type="button" className={`${cls} cursor-pointer transition hover:brightness-125 focus-visible:outline-2 focus-visible:outline-gold-400`}
                onClick={() => onOpen({ title: i.title, subtitle: "Conseiller", filter: JSON.parse(i.filterJson!) })}>
                {content}
              </button>
            ) : (
              <div className={cls}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (compact) return body;
  return (
    <section className="card-gold p-5">
      <div className="mb-3 flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-xl border border-gold-400/40 bg-crimson-600/30"><Sparkles className="size-5 text-gold-200" /></span>
        <div>
          <p className="eyebrow">Conseiller</p>
          <h2 className="font-display text-2xl leading-tight font-semibold">Ce qui mérite votre attention</h2>
        </div>
      </div>
      {body}
      <p className="mt-3 text-[11px] text-mute">Constats calculés à partir des commandes des 30 derniers jours.</p>
    </section>
  );
}
