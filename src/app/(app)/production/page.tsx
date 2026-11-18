"use client";
import { useState } from "react";
import { Printer } from "lucide-react";
import { useQuery } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { shortPoint } from "@/components/orders";
import { Empty, ErrorBox, Guard, Loading, PageHeader } from "@/components/ui";
import { KIND_LABEL, fmtDateTime, fmtQty } from "@/lib/format";

type Line = { key: string; kind: string; category: string; name: string; icon: string; unit: string; size: string | null; total: number; orders: number; byPoint: { pointName: string; qty: number }[]; kitchenDepartmentId: number | null; kitchenDepartmentName: string | null; kitchenDepartmentIcon: string | null };

export default function ProductionPage() {
  return (
    <Guard roles={["KITCHEN", "ADMIN"]}>
      <Production />
    </Guard>
  );
}

/** Liste consolidée : tout ce que la cuisine doit préparer, additionné sur les commandes validées et acceptées. */
function Production() {
  const { data, error, loading } = useQuery<{ production: Line[] }>(
    `{ production { key kind category name icon unit size total orders kitchenDepartmentId kitchenDepartmentName kitchenDepartmentIcon byPoint { pointName qty } } }`,
  );
  const { me } = useApp();
  const all = data?.production ?? [];
  // départements de la Cuisine Centrale présents dans la liste (0 = articles pas encore répartis)
  const depts = [...new Map(all.map((l) => [l.kitchenDepartmentId ?? 0, { id: l.kitchenDepartmentId ?? 0, name: l.kitchenDepartmentName ?? "Non réparti", icon: l.kitchenDepartmentIcon ?? "📋" }])).values()];
  const split = depts.some((d) => d.id !== 0);
  const [dept, setDept] = useState<number | null>(null); // null = toute la cuisine
  const lines = dept == null ? all : all.filter((l) => (l.kitchenDepartmentId ?? 0) === dept);
  const points = [...new Set(lines.flatMap((l) => l.byPoint.map((p) => p.pointName)))].sort();
  // une section par département de cuisine, puis par catégorie
  const groups = [...new Set(lines.map((l) => `${l.kitchenDepartmentId ?? 0}|${l.kind}|${l.category}`))];
  const mine = me.role === "KITCHEN" && me.departmentId != null;

  return (
    <>
      <PageHeader eyebrow="Cuisine Centrale" title="Liste de production">
        <button className="btn-ghost no-print" onClick={() => window.print()} disabled={!lines.length}>
          <Printer className="size-4" /> Imprimer la liste
        </button>
      </PageHeader>
      <p className="on-photo mb-4 max-w-2xl text-sm print:text-black">
        Total à préparer pour toutes les commandes validées et acceptées, réparti par point de vente. Se met à jour en direct.
        <span className="hidden print:inline"> Imprimé le {fmtDateTime(new Date().toISOString())}.</span>
      </p>
      {split && !mine && (
        <div className="no-print mb-4 flex flex-wrap gap-2" role="radiogroup" aria-label="Département de la Cuisine Centrale">
          {[{ id: null as number | null, name: "Toute la cuisine", icon: "👨‍🍳" }, ...depts].map((d) => {
            const n = d.id == null ? all.length : all.filter((l) => (l.kitchenDepartmentId ?? 0) === d.id).length;
            const on = dept === d.id;
            return (
              <button key={d.id ?? "all"} role="radio" aria-checked={on} onClick={() => setDept(d.id)}
                className={`btn ${on ? "border border-gold-400/70 bg-gold-400/15 text-gold-200" : "btn-ghost"}`}>
                {d.icon} {d.name} <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums ${on ? "bg-gold-400/25" : "bg-white/10"}`}>{n}</span>
              </button>
            );
          })}
        </div>
      )}
      {mine && all[0]?.kitchenDepartmentName && <p className="tag-glass mb-4 inline-block">{all[0].kitchenDepartmentIcon} {all[0].kitchenDepartmentName}</p>}
      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : lines.length === 0 ? (
        <Empty icon="👨‍🍳" title="Rien à préparer" hint={mine ? "Aucune ligne pour votre département dans les commandes validées ou en préparation." : "Aucune commande validée ou en préparation pour le moment."} />
      ) : (
        <div className="card overflow-x-auto print:border-0 print:bg-white print:text-black">
          <table className="w-full text-sm sm:min-w-[560px]">
            <thead>
              <tr className="border-b border-white/10 text-left text-[10px] text-mute uppercase sm:text-[11px] sm:tracking-wider print:border-black print:text-black">
                <th className="px-3 py-3 font-semibold sm:px-4">Article</th>
                {points.map((p) => (
                  <th key={p} className="px-1 py-3 text-right font-semibold sm:px-3">{shortPoint(p)}</th>
                ))}
                <th className="px-3 py-3 text-right font-semibold sm:px-4">Total</th>
                <th className="hidden px-4 py-3 text-right font-semibold sm:table-cell print:table-cell">Commandes</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => {
                const [kd, kind, category] = g.split("|");
                const d = depts.find((x) => x.id === Number(kd));
                const first = split && groups.find((x) => x.startsWith(`${kd}|`)) === g;
                return [
                  first && (
                    <tr key={`d${kd}`} className="border-t-2 border-gold-500/40 bg-gold-400/10 print:border-black print:bg-neutral-200">
                      <td colSpan={points.length + 3} className="px-3 py-2.5 font-display text-base font-bold text-gold-100 sm:px-4 print:text-black">
                        {d?.icon} {d?.name}
                      </td>
                    </tr>
                  ),
                  <tr key={g} className="bg-white/3 print:bg-neutral-100">
                    <td colSpan={points.length + 3} className="px-3 py-2 sm:px-4 text-[11px] font-semibold tracking-[0.18em] text-gold-400 uppercase print:text-black">
                      {KIND_LABEL[kind]} · {category}
                    </td>
                  </tr>,
                  ...lines
                    .filter((l) => String(l.kitchenDepartmentId ?? 0) === kd && l.kind === kind && l.category === category)
                    .map((l) => (
                      <tr key={l.key} className="border-t border-white/12 print:border-neutral-300">
                        <td className="px-3 py-3 font-medium break-words text-cream sm:px-4 print:text-black">
                          <span className="mr-1.5 sm:mr-2">{l.icon}</span>
                          {l.name}
                          {l.size && <span className="ml-2 rounded bg-white/8 px-1.5 py-0.5 text-[11px] font-semibold text-gold-300 print:text-black">Taille {l.size}</span>}
                        </td>
                        {points.map((p) => (
                          <td key={p} className="px-1.5 py-3 text-right text-cream/80 tabular-nums sm:px-3 print:text-black">
                            {fmtQty(l.byPoint.find((b) => b.pointName === p)?.qty ?? null)}
                          </td>
                        ))}
                        <td className="px-3 py-3 text-right text-base font-bold whitespace-nowrap text-cream tabular-nums sm:px-4 print:text-black">
                          {fmtQty(l.total)} <span className="text-xs font-normal text-mute print:text-black">{l.unit}</span>
                        </td>
                        <td className="hidden px-4 py-3 text-right text-mute tabular-nums sm:table-cell print:table-cell print:text-black">{l.orders}</td>
                      </tr>
                    )),
                ];
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
