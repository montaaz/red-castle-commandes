"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Copy, FileDown, Lock, MessageCircle, Share2 } from "lucide-react";
import { buildOrdersPdf, canSharePdf, downloadPdf, pdfName, sharePdfFile, type PdfOrder } from "@/lib/pdf";
import { STATUS, fmtDateTime, fmtQty, type Status } from "@/lib/format";
import { useApp } from "./app-context";
import { Spinner } from "./ui";

/** Résumé texte des commandes (pour WhatsApp ou le presse-papiers). */
function ordersText(title: string, orders: PdfOrder[]) {
  const blocks = orders.map((o) => {
    const lines = o.items
      .filter((i) => (i.qtyReceived ?? i.qtyValidated ?? i.qtyRequested) > 0)
      .map((i) => `• ${i.name}${i.size ? ` (${i.size})` : ""} — ${fmtQty(i.qtyReceived ?? i.qtyValidated ?? i.qtyRequested)} ${i.unit}`);
    return [
      `*${o.code}* — ${o.departmentName} · ${o.pointName}`,
      `${STATUS[o.status as Status]?.label ?? o.status} · ${fmtDateTime(o.createdAt)}${o.isLate ? " · hors délai" : ""}`,
      `Passée par ${o.createdByName}${o.validatedByName ? ` · ${o.status === "REFUSEE" ? "refusée" : "validée"} par ${o.validatedByName}` : ""}`,
      ...lines,
      ...(o.note ? [`Note : ${o.note}`] : []),
    ].join("\n");
  });
  let text = `*Red Castle — ${title}*\n\n${blocks.join("\n\n")}`;
  // les liens WhatsApp ont une longueur limitée : on coupe proprement les très longues listes
  if (text.length > 3500) text = `${text.slice(0, 3400)}\n…\n(liste complète dans le PDF)`;
  return text;
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // presse-papiers moderne indisponible en HTTP : méthode de secours
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;top:0;left:0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

const HTTPS_PORT = 3443; // voir scripts/https-proxy.mjs

/**
 * Bouton « Partager ».
 *  • Adresse sécurisée (HTTPS) : un seul toucher ouvre la feuille de partage du téléphone avec le FICHIER PDF
 *    (WhatsApp, e-mail, AirDrop…). Le PDF est préparé à l'avance pour que l'envoi parte immédiatement.
 *  • Adresse http:// : le navigateur interdit l'envoi de fichiers ; le menu propose le téléchargement,
 *    WhatsApp en texte, et le lien vers l'adresse sécurisée.
 */
export function PdfButton({ title, subtitle, orders, label = "Partager", className = "btn-gold", up = false }: { title: string; subtitle?: string; orders: PdfOrder[]; label?: string; className?: string; up?: boolean }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [direct, setDirect] = useState(false);
  const [secureUrl, setSecureUrl] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const ready = useRef<{ key: string; blob: Blob } | null>(null);
  const name = pdfName(title);
  const key = `${title}|${orders.map((o) => `${o.code}:${o.status}:${o.items.map((i) => `${i.qtyRequested}/${i.qtyValidated}/${i.qtyReceived}`).join(",")}`).join(";")}`;

  useEffect(() => {
    setDirect(canSharePdf());
    if (!window.isSecureContext) setSecureUrl(`https://${window.location.hostname}:${HTTPS_PORT}${window.location.pathname}${window.location.search}`);
  }, []);

  const build = async () => {
    if (ready.current?.key === key) return ready.current.blob;
    const blob = await buildOrdersPdf({ title, subtitle, orders });
    ready.current = { key, blob };
    return blob;
  };
  // Préparation à l'avance : iOS n'ouvre le partage que juste après le toucher, sans attente.
  useEffect(() => {
    if (!direct || !orders.length || orders.length > 40) return;
    const id = setTimeout(() => void build().catch(() => {}), 400);
    return () => clearTimeout(id);
  }, [direct, key]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const send = async () => {
    setBusy(true);
    try {
      const blob = await build();
      const r = await sharePdfFile(blob, name, `Red Castle — ${title}`);
      if (r === "needs-tap") toast({ tone: "alert", title: "PDF prêt", body: "Touchez encore « Partager » pour l'envoyer." });
      else if (r === "unsupported") {
        downloadPdf(blob, name);
        toast({ tone: "success", title: "PDF téléchargé", body: name });
      }
    } catch (e) {
      toast({ tone: "error", title: "PDF impossible à générer", body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const download = async () => {
    setOpen(false);
    setBusy(true);
    try {
      downloadPdf(await build(), name);
      toast({ tone: "success", title: "PDF téléchargé", body: name });
    } catch (e) {
      toast({ tone: "error", title: "PDF impossible à générer", body: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    setOpen(false);
    const ok = await copyText(ordersText(title, orders));
    toast(ok ? { tone: "success", title: "Texte copié", body: "Collez-le dans un message." } : { tone: "error", title: "Copie impossible sur ce navigateur" });
  };

  const item = "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-left text-sm font-medium text-cream hover:bg-white/8";
  return (
    <div ref={box} className="relative inline-flex">
      <button className={`${className} ${direct ? "!rounded-r-none !pr-3.5" : ""}`} onClick={() => (direct ? void send() : setOpen(!open))} disabled={busy || !orders.length} aria-haspopup={direct ? undefined : "menu"} aria-expanded={direct ? undefined : open}
        title={direct ? "Envoyer le fichier PDF (WhatsApp, e-mail…)" : undefined}>
        {busy ? <Spinner className={className.includes("gold") ? "!text-ink-950" : ""} /> : <Share2 className="size-4" />}
        {direct ? "Envoyer le PDF" : label}
      </button>
      {direct && (
        <button className={`${className} !rounded-l-none !border-l-0 !px-2.5`} onClick={() => setOpen(!open)} disabled={!orders.length} aria-haspopup="menu" aria-expanded={open} aria-label="Autres façons de partager">
          <ChevronDown className="size-4" />
        </button>
      )}
      {open && (
        <div role="menu" className={`glass-solid animate-rise absolute right-0 z-20 w-72 rounded-2xl p-1.5 ${up ? "bottom-full mb-2" : "top-full mt-2"}`}>
          {secureUrl && (
            <a role="menuitem" href={secureUrl} className="mb-1 block rounded-xl border border-crimson-400/60 bg-crimson-500/15 p-3 text-sm text-cream hover:bg-crimson-500/25">
              <span className="flex items-center gap-2 font-bold"><Lock className="size-4 text-crimson-400" /> Envoyer le fichier PDF</span>
              <span className="mt-1 block text-xs leading-snug text-cream/90">Le navigateur ne l&apos;autorise que sur l&apos;adresse sécurisée. Touchez ici pour l&apos;ouvrir, puis « Envoyer le PDF ».</span>
            </a>
          )}
          <button role="menuitem" className={item} onClick={download}>
            <FileDown className="size-4 shrink-0 text-gold-300" />
            <span>
              Télécharger le PDF
              <span className="block text-xs font-normal text-mute">Enregistré sur l&apos;appareil</span>
            </span>
          </button>
          <a role="menuitem" className={item} href={`https://wa.me/?text=${encodeURIComponent(ordersText(title, orders))}`} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
            <MessageCircle className="size-4 shrink-0 text-emerald-300" />
            <span>
              WhatsApp (texte)
              <span className="block text-xs font-normal text-mute">Le détail écrit, sans fichier</span>
            </span>
          </a>
          <button role="menuitem" className={item} onClick={copy}>
            <Copy className="size-4 shrink-0 text-gold-300" />
            <span>
              Copier le texte
              <span className="block text-xs font-normal text-mute">Pour SMS, e-mail, Messenger…</span>
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
