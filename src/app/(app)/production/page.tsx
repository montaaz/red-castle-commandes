"use client";
import { Printer } from "lucide-react";
import { useQuery } from "@/lib/client";
import { shortPoint } from "@/components/orders";
import { Empty, ErrorBox, Guard, Loading, PageHeader } from "@/components/ui";
import { KIND_LABEL, fmtDateTime, fmtQty } from "@/lib/format";

type Line = { key: string; kind: string; category: string; name: string; icon: string; unit: string; size: string | null; total: number; orders: number; byPoint: { pointName: string; qty: number }[] };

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
    `{ production { key kind category name icon unit size total orders byPoint { pointName qty } } }`,
  );
  const lines = data?.production ?? [];
  const points = [...new Set(lines.flatMap((l) => l.byPoint.map((p) => p.pointName)))].sort();
  const groups = [...new Set(lines.map((l) => `${l.kind}|${l.category}`))];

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
      {error && <ErrorBox message={error} />}
      {loading && !data ? (
        <Loading />
      ) : lines.length === 0 ? (
        <Empty icon="👨‍🍳" title="Rien à préparer" hint="Aucune commande validée ou en préparation pour le moment." />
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
                const [kind, category] = g.split("|");
                return [
                  <tr key={g} className="bg-white/3 print:bg-neutral-100">
                    <td colSpan={points.length + 3} className="px-3 py-2 sm:px-4 text-[11px] font-semibold tracking-[0.18em] text-gold-400 uppercase print:text-black">
                      {KIND_LABEL[kind]} · {category}
                    </td>
                  </tr>,
                  ...lines
                    .filter((l) => l.kind === kind && l.category === category)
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
