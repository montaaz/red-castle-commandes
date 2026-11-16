"use client";
// Export PDF des commandes, entièrement dans le navigateur et sans dépendance.
// Chaque page est dessinée sur un <canvas> (le navigateur gère l'arabe et le sens d'écriture),
// puis les pages sont assemblées dans un fichier PDF minimal (une image JPEG par page A4).
import { STATUS, fmtDateTime, fmtQty, type Status } from "./format";

export type PdfOrder = {
  code: string; kind: string; status: string; note: string | null; isLate: boolean; rejectReason: string | null;
  pointName: string; departmentName: string; createdByName: string; validatedByName?: string | null; createdAt: string;
  items: { name: string; unit: string; size: string | null; qtyRequested: number; qtyValidated: number | null; qtyReceived: number | null }[];
};

const W = 1240, H = 1754, M = 84; // A4 à 150 dpi
const INK = "#16110f", MUTE = "#7a6f66", LINE = "#ddd3c6", CRIMSON = "#a50d26", GOLD = "#a8853f";

function fonts() {
  const body = getComputedStyle(document.body).fontFamily || "sans-serif";
  const display = getComputedStyle(document.documentElement).getPropertyValue("--ff-display").trim();
  return { body, display: display ? `${display}, Georgia, serif` : "Georgia, serif" };
}

export async function buildOrdersPdf(opts: { title: string; subtitle?: string; orders: PdfOrder[] }): Promise<Blob> {
  const F = fonts();
  await Promise.all([document.fonts.load(`600 20px ${F.body}`), document.fonts.load(`700 40px ${F.display}`)]).catch(() => {});
  const pages: HTMLCanvasElement[] = [];
  let c!: CanvasRenderingContext2D;
  let y = 0;
  const bottom = H - 110;

  const text = (s: string, x: number, yy: number, font: string, color = INK, align: CanvasTextAlign = "left", maxWidth?: number) => {
    c.font = font;
    c.fillStyle = color;
    c.textAlign = align;
    let out = s;
    if (maxWidth && c.measureText(out).width > maxWidth) {
      while (out.length > 1 && c.measureText(out + "…").width > maxWidth) out = out.slice(0, -1);
      out += "…";
    }
    c.fillText(out, x, yy);
    return c.measureText(out).width;
  };
  const rule = (yy: number, color = LINE, width = 1) => {
    c.fillStyle = color;
    c.fillRect(M, yy, W - 2 * M, width);
  };

  const newPage = () => {
    const cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    c = cv.getContext("2d")!;
    c.fillStyle = "#ffffff";
    c.fillRect(0, 0, W, H);
    c.textBaseline = "alphabetic";
    pages.push(cv);
    // en-tête
    c.fillStyle = CRIMSON;
    c.fillRect(0, 0, W, 14);
    text("RED CASTLE", M, 96, `700 46px ${F.display}`);
    text("COMMANDES · CUISINE CENTRALE", M, 124, `600 13px ${F.body}`, GOLD);
    text(opts.title, W - M, 86, `700 26px ${F.body}`, INK, "right", 640);
    text(opts.subtitle ?? "", W - M, 116, `500 16px ${F.body}`, MUTE, "right", 640);
    rule(146, INK, 2);
    y = 190;
  };
  newPage();

  // résumé
  const lines = opts.orders.reduce((s, o) => s + o.items.length, 0);
  const late = opts.orders.filter((o) => o.isLate).length;
  text(
    `${opts.orders.length} commande${opts.orders.length > 1 ? "s" : ""} · ${lines} ligne${lines > 1 ? "s" : ""}${late ? ` · ${late} hors délai` : ""} · édité le ${fmtDateTime(new Date().toISOString())}`,
    M, y, `500 17px ${F.body}`, MUTE,
  );
  y += 40;

  const COL = { name: M + 14, size: W - M - 470, req: W - M - 300, val: W - M - 160, rec: W - M - 14 };
  const tableHead = () => {
    const f = `700 12px ${F.body}`;
    text("DÉSIGNATION", COL.name, y, f, MUTE);
    text("TAILLE", COL.size, y, f, MUTE, "right");
    text("DEMANDÉ", COL.req, y, f, MUTE, "right");
    text("VALIDÉ", COL.val, y, f, MUTE, "right");
    text("REÇU", COL.rec, y, f, MUTE, "right");
    y += 12;
    rule(y);
    y += 30;
  };

  for (const o of opts.orders) {
    const noteH = (o.note ? 34 : 0) + (o.rejectReason ? 34 : 0);
    if (y + 120 + Math.min(o.items.length, 3) * 34 + noteH > bottom) newPage();

    // bandeau de la commande
    c.fillStyle = "#f6f1e9";
    c.fillRect(M, y - 30, W - 2 * M, 78);
    c.fillStyle = CRIMSON;
    c.fillRect(M, y - 30, 6, 78);
    const st = STATUS[o.status as Status];
    const stW = text((st?.label ?? o.status).toUpperCase(), W - M - 18, y, `700 14px ${F.body}`, o.status === "REFUSEE" ? CRIMSON : INK, "right");
    text(`${o.departmentName}  ·  ${o.pointName}`, M + 24, y, `700 22px ${F.body}`, INK, "left", W - 2 * M - stW - 70);
    c.font = `600 15px ui-monospace, Menlo, monospace`;
    const codeW = text(o.code, M + 24, y + 30, `600 15px ui-monospace, Menlo, monospace`, GOLD);
    text(
      `${fmtDateTime(o.createdAt)}  ·  Passée par ${o.createdByName}${o.validatedByName ? `  ·  ${o.status === "REFUSEE" ? "Refusée" : "Validée"} par ${o.validatedByName}` : ""}${o.isLate ? "  ·  HORS DÉLAI" : ""}`,
      M + 24 + codeW + 18, y + 30, `500 15px ${F.body}`, MUTE, "left", W - 2 * M - codeW - 80,
    );
    y += 86;
    tableHead();

    for (const [i, it] of o.items.entries()) {
      if (y > bottom) {
        newPage();
        text(`${o.code} — suite`, M, y, `600 15px ${F.body}`, MUTE);
        y += 34;
        tableHead();
      }
      if (i % 2 === 1) {
        c.fillStyle = "#faf7f2";
        c.fillRect(M, y - 23, W - 2 * M, 34);
      }
      text(it.name, COL.name, y, `600 17px ${F.body}`, INK, "left", COL.size - COL.name - 110);
      text(it.size ?? "—", COL.size, y, `500 16px ${F.body}`, MUTE, "right");
      text(`${fmtQty(it.qtyRequested)} ${it.unit}`, COL.req, y, `500 16px ${F.body}`, INK, "right");
      const cut = it.qtyValidated != null && it.qtyValidated !== it.qtyRequested;
      text(it.qtyValidated == null ? "—" : fmtQty(it.qtyValidated), COL.val, y, `${cut ? 700 : 500} 16px ${F.body}`, cut ? GOLD : INK, "right");
      const gap = it.qtyReceived != null && it.qtyReceived !== it.qtyValidated;
      text(it.qtyReceived == null ? "—" : fmtQty(it.qtyReceived), COL.rec, y, `${gap ? 700 : 500} 16px ${F.body}`, gap ? CRIMSON : INK, "right");
      y += 34;
    }
    if (o.note) {
      text(`Note : ${o.note}`, COL.name, y + 4, `italic 500 16px ${F.body}`, MUTE, "left", W - 2 * M - 28);
      y += 34;
    }
    if (o.rejectReason) {
      text(`Motif du refus : ${o.rejectReason}`, COL.name, y + 4, `600 16px ${F.body}`, CRIMSON, "left", W - 2 * M - 28);
      y += 34;
    }
    y += 44;
  }
  if (!opts.orders.length) text("Aucune commande à afficher.", M, y + 20, `500 20px ${F.body}`, MUTE);

  // pieds de page (le nombre total de pages n'est connu qu'à la fin)
  pages.forEach((cv, i) => {
    c = cv.getContext("2d")!;
    rule(H - 78);
    text("Red Castle — document interne", M, H - 48, `500 14px ${F.body}`, MUTE);
    text(`Page ${i + 1} / ${pages.length}`, W - M, H - 48, `500 14px ${F.body}`, MUTE, "right");
  });

  const jpegs = await Promise.all(
    pages.map((cv) => new Promise<Uint8Array>((res, rej) => cv.toBlob(async (b) => (b ? res(new Uint8Array(await b.arrayBuffer())) : rej(new Error("Export impossible"))), "image/jpeg", 0.9))),
  );
  return assemblePdf(jpegs);
}

/** PDF minimal : un objet image JPEG (DCTDecode) plein format par page A4. */
function assemblePdf(jpegs: Uint8Array[]): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let size = 0;
  const put = (d: string | Uint8Array) => {
    const b = typeof d === "string" ? enc.encode(d) : d;
    parts.push(b);
    size += b.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = size;
    put(`${n} 0 obj\n${body}\nendobj\n`);
  };
  const PW = 595.28, PH = 841.89;
  put("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${jpegs.length} /Kids [${jpegs.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  jpegs.forEach((jpg, i) => {
    const page = 3 + i * 3, content = page + 1, image = page + 2;
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${image} 0 R >> >> /Contents ${content} 0 R >>`);
    const stream = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(content, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    offsets[image] = size;
    put(`${image} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`);
    put(jpg);
    put("\nendstream\nendobj\n");
  });
  const count = 3 + jpegs.length * 3;
  const xref = size;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) put(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

export const pdfName = (label: string) =>
  `commandes-${label.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "red-castle"}-${new Date().toLocaleDateString("fr-CA", { timeZone: "Africa/Tunis" })}.pdf`;

/** Vrai si cet appareil peut envoyer un fichier PDF par sa feuille de partage (adresse HTTPS requise). */
export function canSharePdf() {
  try {
    if (typeof navigator === "undefined" || typeof navigator.share !== "function" || !window.isSecureContext) return false;
    return !!navigator.canShare?.({ files: [new File([""], "x.pdf", { type: "application/pdf" })] });
  } catch {
    return false;
  }
}

/**
 * Envoie le fichier PDF par la feuille de partage (WhatsApp, e-mail, AirDrop…).
 * "needs-tap" : le navigateur exige un nouveau toucher (le fichier a mis trop de temps à se préparer).
 */
export async function sharePdfFile(blob: Blob, filename: string, title: string): Promise<"shared" | "cancelled" | "needs-tap" | "unsupported"> {
  const file = new File([blob], filename, { type: "application/pdf" });
  if (typeof navigator.share !== "function" || !navigator.canShare?.({ files: [file] })) return "unsupported";
  try {
    await navigator.share({ files: [file], title });
    return "shared";
  } catch (e) {
    const name = (e as Error).name;
    if (name === "AbortError") return "cancelled";
    if (name === "NotAllowedError") return "needs-tap";
    return "unsupported";
  }
}

export function downloadPdf(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
