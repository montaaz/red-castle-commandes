"use client";
// Effet « verre brisé » : la carte se fissure depuis un point d'impact puis éclate en fragments triangulaires
// qui s'écartent, tournent et tombent. Chaque fragment est une copie de la carte, découpée par clip-path.

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function shatter(el: HTMLElement, impact?: { x: number; y: number }) {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: "forwards" });
    return;
  }
  const W = r.width, H = r.height;
  const ix = impact ? impact.x - r.left : W * rnd(0.35, 0.65);
  const iy = impact ? impact.y - r.top : H * rnd(0.35, 0.65);

  // grille de points décalés au hasard (bords fixes) → deux triangles par case
  const COLS = 5, ROWS = Math.max(4, Math.min(7, Math.round((H / W) * COLS)));
  const pts: [number, number][][] = [];
  for (let j = 0; j <= ROWS; j++) {
    pts.push([]);
    for (let i = 0; i <= COLS; i++) {
      const edgeX = i === 0 || i === COLS, edgeY = j === 0 || j === ROWS;
      pts[j].push([(i / COLS) * W + (edgeX ? 0 : rnd(-0.32, 0.32) * (W / COLS)), (j / ROWS) * H + (edgeY ? 0 : rnd(-0.32, 0.32) * (H / ROWS))]);
    }
  }
  const tris: [number, number][][] = [];
  for (let j = 0; j < ROWS; j++)
    for (let i = 0; i < COLS; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      if (Math.random() < 0.5) tris.push([a, b, c], [a, c, d]);
      else tris.push([a, b, d], [b, c, d]);
    }

  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  layer.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${W}px;height:${H}px;z-index:60;pointer-events:none;`;

  const base = el.cloneNode(true) as HTMLElement;
  base.removeAttribute("id");
  base.style.cssText += `;position:absolute;inset:0;width:${W}px;height:${H}px;margin:0;animation:none;transform:none;visibility:visible;opacity:1;`;
  base.classList.remove("animate-rise", "invisible");

  const maxD = Math.hypot(Math.max(ix, W - ix), Math.max(iy, H - iy));
  const CRACK = 190; // ms : les fissures apparaissent, puis tout éclate
  for (const t of tris) {
    const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
    const d = Math.hypot(cx - ix, cy - iy);
    const nx = d ? (cx - ix) / d : 0, ny = d ? (cy - iy) / d : -1;
    const shard = document.createElement("div");
    shard.style.cssText = `position:absolute;inset:0;clip-path:polygon(${t.map((p) => `${p[0].toFixed(1)}px ${p[1].toFixed(1)}px`).join(",")});transform-origin:${cx.toFixed(1)}px ${cy.toFixed(1)}px;will-change:transform,opacity;`;
    shard.appendChild(base.cloneNode(true));
    // reflet du verre sur chaque éclat
    const glint = document.createElement("div");
    glint.style.cssText = `position:absolute;inset:0;background:linear-gradient(${rnd(100, 160)}deg, rgba(255,255,255,${rnd(0.05, 0.28).toFixed(2)}), rgba(255,255,255,0) 60%);`;
    shard.appendChild(glint);
    layer.appendChild(shard);
    const push = rnd(40, 130) * (1 - (d / maxD) * 0.5);
    const rot = rnd(-150, 150);
    shard.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: `translate(${(nx * 5).toFixed(1)}px, ${(ny * 5).toFixed(1)}px) rotate(${(rot * 0.03).toFixed(1)}deg)`, opacity: 1, offset: 0.14 },
        { transform: `translate(${(nx * push).toFixed(1)}px, ${(ny * push * 0.6 + rnd(40, 110)).toFixed(1)}px) rotate(${(rot * 0.45).toFixed(1)}deg) scale(0.96)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${(nx * push * 1.5 + rnd(-30, 30)).toFixed(1)}px, ${(window.innerHeight - r.top + rnd(60, 260)).toFixed(1)}px) rotate(${rot.toFixed(1)}deg) scale(0.8)`, opacity: 0 },
      ],
      { duration: rnd(900, 1250), delay: CRACK + (d / maxD) * 130, easing: "cubic-bezier(0.35, 0, 0.75, 0.35)", fill: "forwards" },
    );
  }

  // fissures : arêtes de la triangulation, tracées en blanc depuis le point d'impact, puis éclat de lumière
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:visible;";
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", tris.map((t) => `M${t[0][0].toFixed(1)},${t[0][1].toFixed(1)}L${t[1][0].toFixed(1)},${t[1][1].toFixed(1)}L${t[2][0].toFixed(1)},${t[2][1].toFixed(1)}Z`).join(""));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "rgba(255,255,255,0.95)");
  path.setAttribute("stroke-width", "1.2");
  path.style.filter = "drop-shadow(0 0 3px rgba(255,255,255,0.9))";
  svg.appendChild(path);
  const flash = document.createElementNS(NS, "circle");
  flash.setAttribute("cx", String(ix));
  flash.setAttribute("cy", String(iy));
  flash.setAttribute("r", "10");
  flash.setAttribute("fill", "rgba(255,255,255,0.9)");
  flash.style.transformOrigin = `${ix}px ${iy}px`;
  svg.appendChild(flash);
  layer.appendChild(svg);
  // les fissures s'étendent depuis l'impact (masque circulaire qui grandit), puis disparaissent à l'éclatement
  svg.animate(
    [
      { clipPath: `circle(0px at ${ix}px ${iy}px)`, opacity: 1 },
      { clipPath: `circle(${(maxD * 1.1).toFixed(0)}px at ${ix}px ${iy}px)`, opacity: 1, offset: 0.7 },
      { clipPath: `circle(${(maxD * 1.1).toFixed(0)}px at ${ix}px ${iy}px)`, opacity: 0 },
    ],
    { duration: CRACK + 140, easing: "ease-out", fill: "forwards" },
  );
  flash.animate([{ transform: "scale(0.2)", opacity: 1 }, { transform: "scale(6)", opacity: 0 }], { duration: 260, easing: "ease-out", fill: "forwards" });

  document.body.appendChild(layer);
  el.style.visibility = "hidden"; // la carte d'origine laisse la place aux éclats
  setTimeout(() => layer.remove(), 1700);
}
