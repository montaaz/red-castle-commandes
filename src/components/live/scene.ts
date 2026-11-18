// Red Castle Live — scène 3D temps réel (three.js).
// Deux restaurants (stations par département), la Cuisine Centrale au fond, une place centrale et
// les routes de livraison. La page React pousse l'état (setDeptStates / setOrders / pulse) ;
// la scène anime et repositionne les étiquettes HTML à chaque image.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export type LayoutPoint = { id: number; name: string; departments: { id: number; name: string; icon: string }[] };
export type DeptState = { state: "DONE" | "PENDING" | "SOON" | "LATE"; waiting: number };
export type SceneOrder = { id: number; status: string; pointId: number; departmentId: number; shippedAt: string | null };
export type Pick = { type: "dept"; id: number } | { type: "point"; id: number } | { type: "kitchen" } | { type: "van"; id: number };

const C = {
  bg: 0x0b0908, ground: 0x110d0c, road: 0x221d1b, dash: 0xb8944a,
  floor: 0xe7dccb, floorKitchen: 0xdfe2e4, wall: 0xb3121f, wallDark: 0x7d0a1d, gold: 0xd1b06c,
  wood: 0x38261d, steel: 0x9aa3ab, skin: 0xe0b48c, white: 0xf4efe6, black: 0x1c1716,
  done: 0x34d399, pending: 0x6f655d, soon: 0xfbbf24, late: 0xff2d4f,
  created: 0xfbbf24, validated: 0x38bdf8, accepted: 0xa78bfa, shipped: 0xfb923c, received: 0x34d399, rejected: 0xf43f5e,
};
const STATE_COLOR: Record<string, number> = { DONE: C.done, PENDING: C.pending, SOON: C.soon, LATE: C.late };

const POINT_W = 34, POINT_D = 24, POINT_X = 35, POINT_Z = 15;
const KITCHEN = { x: 0, z: -24, w: 42, d: 22 };
const INBOUND = new THREE.Vector3(-14, 1.7, KITCHEN.z + 4);
const DOCK = new THREE.Vector3(0, 0.6, KITCHEN.z + KITCHEN.d / 2 + 2.5);

type Station = { deptId: number; pos: THREE.Vector3; lamp: THREE.Mesh; lampMat: THREE.MeshStandardMaterial; token: THREE.Mesh; state: DeptState };
type Van = { group: THREE.Group; path: THREE.Vector3[]; lengths: number[]; total: number; shippedAt: number; pos: THREE.Vector3 };
type Walker = { group: THREE.Group; bounds: [number, number, number, number]; target: THREE.Vector3; speed: number; phase: number; wait: number };
type Fx = { obj: THREE.Object3D; t: number; dur: number; update: (k: number) => void; done?: () => void };

export class LiveScene {
  /** Étiquettes HTML à suivre : identifiant d'ancre → élément. Rempli par la page. */
  labels = new Map<string, HTMLElement>();
  onPick: (p: Pick) => void = () => {};

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 1, 900);
  private controls: OrbitControls;
  private t0 = performance.now();
  private last = performance.now();
  private raf = 0;
  private ro: ResizeObserver;
  private anchors = new Map<string, THREE.Vector3>();
  private pickables: THREE.Object3D[] = [];
  private stations = new Map<number, Station>();
  private kitchenDepts: { key: string; group: THREE.Group | null } = { key: "", group: null };
  private pointSide = new Map<number, number>(); // pointId → -1 (gauche) | +1 (droite)
  private vans = new Map<number, Van>();
  private walkers: Walker[] = [];
  private fx: Fx[] = [];
  private crates = new THREE.Group();
  private emblem = new THREE.Group();
  private burners: THREE.MeshStandardMaterial[] = [];
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private geo = { box: new THREE.BoxGeometry(1, 1, 1), sphere: new THREE.SphereGeometry(1, 20, 14) };
  private reduced = false;
  private low = false;
  private insets = { top: 0, right: 0, bottom: 0 };
  private touched = false;
  private sun: THREE.DirectionalLight | null = null;
  private slow = 0;
  private frames = 0;
  private down: { x: number; y: number } | null = null;
  private tmp = new THREE.Vector3();

  private theme: "light" | "dark" = "dark";
  private hemi: THREE.HemisphereLight | null = null;
  // matériaux dont la couleur dépend du thème
  private themed = {
    ground: new THREE.MeshStandardMaterial({ roughness: 1 }),
    plaza: new THREE.MeshStandardMaterial({ roughness: 1 }),
    road: new THREE.MeshStandardMaterial({ roughness: 1 }),
    leaf: new THREE.MeshStandardMaterial({ roughness: 1 }),
    leaf2: new THREE.MeshStandardMaterial({ roughness: 1 }),
    floor: new THREE.MeshStandardMaterial({ roughness: 0.95 }),
    floorKitchen: new THREE.MeshStandardMaterial({ roughness: 0.95 }),
  };

  constructor(private container: HTMLElement, theme: "light" | "dark" = "dark") {
    this.reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    // Sans vraie carte graphique (rendu logiciel), on allège : pas d'ombres, moins de lumières, résolution 1×.
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "");
    // ?gfx=low | ?gfx=high force le mode (dépannage)
    const forced = new URLSearchParams(window.location.search).get("gfx");
    this.low = forced ? forced === "low" : /swiftshader|llvmpipe|software|basic render/i.test(gpu);
    this.renderer.setPixelRatio(this.low ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = !this.low;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    const el = this.renderer.domElement;
    el.style.cssText = "display:block;width:100%;height:100%;touch-action:none;outline:none";
    el.setAttribute("aria-label", "Vue 3D en direct des restaurants et de la Cuisine Centrale");
    container.appendChild(el);

    this.scene.background = new THREE.Color(C.bg);
    this.scene.fog = new THREE.Fog(C.bg, 150, 330);

    this.controls = new OrbitControls(this.camera, el);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 0, 0);
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = 1.2;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 230;
    this.controls.autoRotateSpeed = 0.35;
    this.controls.screenSpacePanning = false;

    this.buildWorld();
    this.setTheme(theme);

    // tant que l'utilisateur n'a pas bougé la caméra, on recadre à chaque changement de taille
    this.controls.addEventListener("start", () => (this.touched = true));
    this.ro = new ResizeObserver(() => this.resize(!this.touched));
    this.ro.observe(container);
    this.resize(true);

    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointermove", this.onMove);
    this.loop();
  }

  // ───────────────────────── matériaux & primitives ─────────────────────────
  private mat(color: number, o: { rough?: number; metal?: number; emissive?: number; ei?: number; key?: string } = {}) {
    const key = o.key ?? `${color}:${o.rough ?? 0.85}:${o.metal ?? 0}:${o.emissive ?? 0}:${o.ei ?? 0}`;
    let m = this.mats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: o.rough ?? 0.85, metalness: o.metal ?? 0, emissive: o.emissive ?? 0x000000, emissiveIntensity: o.ei ?? 0 });
      this.mats.set(key, m);
    }
    return m;
  }
  private box(parent: THREE.Object3D, w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, shadow = true) {
    const mesh = new THREE.Mesh(this.geo.box, m);
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  private glow(color: number, intensity = 2.2) {
    return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4 });
  }

  private person(body: number, opts: { hat?: boolean; apron?: number } = {}) {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.75, 4, 10), this.mat(body, { rough: 0.9 }));
    b.position.y = 1.0;
    b.castShadow = true;
    g.add(b);
    if (opts.apron != null) this.box(g, 0.5, 0.7, 0.1, this.mat(opts.apron), 0, 0.95, 0.31, false);
    const head = new THREE.Mesh(this.geo.sphere, this.mat(C.skin, { rough: 0.8 }));
    head.scale.setScalar(0.27);
    head.position.y = 1.98;
    head.castShadow = true;
    g.add(head);
    if (opts.hat) {
      const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.22, 0.42, 12), this.mat(C.white, { rough: 0.7 }));
      hat.position.y = 2.36;
      g.add(hat);
    }
    return g;
  }

  /** Enceinte ouverte : sol clair, murs bas cramoisi, liserés or, tours d'angle crénelées. */
  private building(cx: number, cz: number, w: number, d: number, floor: number, gate: "front" | "left" | "right" | "front-wide") {
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    const wall = this.mat(C.wall, { rough: 0.7 });
    const gold = this.mat(C.gold, { rough: 0.3, metal: 0.75 });
    this.box(g, w, 0.5, d, floor === C.floorKitchen ? this.themed.floorKitchen : this.themed.floor, 0, 0.25, 0, false);
    // liseré or autour du sol
    this.box(g, w + 0.5, 0.14, d + 0.5, gold, 0, 0.08, 0, false);
    const H = 2.3, T = 0.55;
    const seg = (sw: number, sd: number, x: number, z: number, h = H) => {
      this.box(g, sw, h, sd, wall, x, 0.5 + h / 2, z);
      this.box(g, sw + 0.16, 0.16, sd + 0.16, gold, x, 0.5 + h + 0.08, z, false);
    };
    seg(w, T, 0, -d / 2); // fond
    const side = (sx: number, open: boolean) => {
      if (!open) return seg(T, d, (sx * w) / 2, 0);
      const part = (d - 7) / 2; // portail de 7 m au milieu
      seg(T, part, (sx * w) / 2, -d / 2 + part / 2);
      seg(T, part, (sx * w) / 2, d / 2 - part / 2);
    };
    side(-1, gate === "left");
    side(1, gate === "right");
    const gap = gate === "front-wide" ? 14 : gate === "front" ? 7 : 0;
    if (gap) {
      const part = (w - gap) / 2;
      seg(part, T, -w / 2 + part / 2, d / 2, 0.9);
      seg(part, T, w / 2 - part / 2, d / 2, 0.9);
    } else seg(w, T, 0, d / 2, 0.9); // devant bas : l'intérieur reste visible
    // tours
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const back = sz < 0;
      const h = back ? 6.4 : 3.4;
      const t = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.7, h, 14), this.mat(back ? C.wall : C.wallDark, { rough: 0.7 }));
      t.position.set((sx * w) / 2, 0.5 + h / 2, (sz * d) / 2);
      t.castShadow = true;
      g.add(t);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        this.box(g, 0.55, 0.5, 0.55, wall, (sx * w) / 2 + Math.cos(a) * 1.35, 0.5 + h + 0.25, (sz * d) / 2 + Math.sin(a) * 1.35, false);
      }
      if (back) {
        const roof = new THREE.Mesh(new THREE.ConeGeometry(1.25, 2.4, 14), gold);
        roof.position.set((sx * w) / 2, 0.5 + h + 1.5, (sz * d) / 2);
        roof.castShadow = true;
        g.add(roof);
      } else {
        const cap = new THREE.Mesh(this.geo.sphere, this.glow(0xffd9a0, 1.6));
        cap.scale.setScalar(0.42);
        cap.position.set((sx * w) / 2, 0.5 + h + 0.9, (sz * d) / 2);
        g.add(cap);
      }
    }
    this.scene.add(g);
    return g;
  }

  // ───────────────────────── monde ─────────────────────────
  private buildWorld() {
    const s = this.scene;
    this.hemi = new THREE.HemisphereLight(0xfff0dc, 0x1a1110, 1);
    s.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xffe3c0, 2.6);
    sun.position.set(48, 78, 56);
    sun.castShadow = !this.low;
    this.sun = sun;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -78, right: 78, top: 62, bottom: -62, near: 10, far: 220 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    s.add(sun);
    const rim = new THREE.DirectionalLight(0xff4a5f, 0.9);
    rim.position.set(-60, 34, -70);
    s.add(rim);
    for (const [x, z, c] of this.low ? [] : ([[-POINT_X, POINT_Z, 0xffc98a], [POINT_X, POINT_Z, 0xffc98a], [KITCHEN.x, KITCHEN.z, 0xfff1e0]] as const)) {
      const p = new THREE.PointLight(c, 380, 60, 1.9);
      p.position.set(x, 13, z);
      s.add(p);
    }

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1400, 1400), this.themed.ground);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    s.add(ground);
    // parvis légèrement plus clair sous l'ensemble
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(74, 64), this.themed.plaza);
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.y = 0.02;
    plaza.receiveShadow = true;
    s.add(plaza);

    this.buildKitchen();
    this.buildRoads();
    this.buildEmblem();
    this.buildTrees();
    s.add(this.crates);
  }

  private buildKitchen() {
    const { x, z, w, d } = KITCHEN;
    const g = this.building(x, z, w, d, C.floorKitchen, "front-wide");
    const steel = this.mat(C.steel, { rough: 0.35, metal: 0.7 });
    const wood = this.mat(C.wood, { rough: 0.8 });
    // rayonnages du dépôt, le long du mur du fond
    const palette = [0xd9c9a8, 0xc46a4a, 0x8d9a5b, 0xd9a441, 0xb9b3a8, 0x9c3b3b];
    let k = 7;
    const rnd = () => ((k = (k * 16807) % 2147483647) / 2147483647);
    for (const rx of [-15, -5, 5, 15]) {
      for (const px of [-3.4, 3.4]) this.box(g, 0.22, 5, 0.22, this.mat(C.wallDark), rx + px, 3, -d / 2 + 1.6);
      for (let lvl = 0; lvl < 3; lvl++) {
        this.box(g, 7.2, 0.16, 1.7, wood, rx, 1.5 + lvl * 1.5, -d / 2 + 1.6);
        for (let i = 0; i < 5; i++) {
          if (rnd() < 0.18) continue;
          const bw = 0.9 + rnd() * 0.4, bh = 0.6 + rnd() * 0.5;
          this.box(g, bw, bh, 1.1, this.mat(palette[Math.floor(rnd() * palette.length)], { rough: 0.9 }), rx - 2.9 + i * 1.45, 1.58 + lvl * 1.5 + bh / 2, -d / 2 + 1.6);
        }
      }
    }
    // table d'arrivée des commandes (gauche) et quai d'expédition (devant)
    this.box(g, 8, 1.1, 3.2, wood, INBOUND.x - x, 1.05, INBOUND.z - z);
    this.box(g, 8.2, 0.12, 3.4, this.mat(C.gold, { rough: 0.3, metal: 0.75 }), INBOUND.x - x, 1.66, INBOUND.z - z, false);
    // îlots de préparation + pianos de cuisson
    for (const ix of [-3, 5, 13]) {
      this.box(g, 5.4, 1.2, 2.3, steel, ix, 1.1, 2.5);
      this.box(g, 5.4, 1.2, 1.6, this.mat(0x2a2624, { rough: 0.5, metal: 0.4 }), ix, 1.1, -3.2);
      for (const bx of [-1.6, 0, 1.6]) {
        const m = this.glow(0xff7a1a, 1.5);
        this.burners.push(m);
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 16), m);
        b.position.set(ix + bx, 1.76, -3.2);
        g.add(b);
      }
      const chef = this.person(C.white, { hat: true });
      chef.position.set(ix + 0.6, 0.5, -0.4);
      chef.rotation.y = Math.PI;
      g.add(chef);
    }
    for (let i = 0; i < 3; i++) this.addWalker(this.person(C.white, { hat: true, apron: C.wall }), [x - w / 2 + 3, x + w / 2 - 3, z + 5.2, z + d / 2 - 2]);

    this.anchors.set("kitchen", new THREE.Vector3(x, 10.5, z - d / 2));
    const hit = this.box(this.scene, w, 6, d, new THREE.MeshBasicMaterial({ visible: false }), x, 3, z, false);
    hit.userData.pick = { type: "kitchen" } satisfies Pick;
    this.pickables.push(hit);
  }

  private pathFor(side: number, slot: number) {
    const zEnd = 7 + slot * 3.6;
    return [new THREE.Vector3(side * 5.6, 0, DOCK.z), new THREE.Vector3(side * 5.6, 0, zEnd), new THREE.Vector3(side * (POINT_X - POINT_W / 2 - 4.2), 0, zEnd)];
  }

  private buildRoads() {
    const road = this.themed.road;
    const dash = this.mat(C.dash, { rough: 0.6, emissive: C.dash, ei: 0.25 });
    const z0 = DOCK.z - 2, z1 = POINT_Z + POINT_D / 2 + 2;
    this.box(this.scene, 16, 0.06, z1 - z0, road, 0, 0.05, (z0 + z1) / 2, false);
    for (let zz = z0 + 2; zz < z1 - 1; zz += 4) this.box(this.scene, 0.22, 0.02, 1.8, dash, 0, 0.1, zz, false);
    // esplanades devant les portails des deux points
    for (const side of [-1, 1]) this.box(this.scene, POINT_X - POINT_W / 2 - 7.5, 0.06, 22, road, side * (7.5 + (POINT_X - POINT_W / 2 - 7.5) / 2), 0.05, 14, false);
    // lampadaires
    for (const zz of [-8, 2, 12, 22]) {
      for (const side of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 4.4, 8), this.mat(C.black, { rough: 0.5, metal: 0.6 }));
        pole.position.set(side * 8.4, 2.2, zz);
        pole.castShadow = true;
        this.scene.add(pole);
        const bulb = new THREE.Mesh(this.geo.sphere, this.glow(0xffd58a, 2.4));
        bulb.scale.setScalar(0.3);
        bulb.position.set(side * 8.4, 4.55, zz);
        this.scene.add(bulb);
      }
    }
  }

  private buildEmblem() {
    const g = this.emblem;
    const gold = this.mat(C.gold, { rough: 0.25, metal: 0.85 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.5, 0.9, 40), this.mat(0x241b17, { rough: 0.6 }));
    base.position.y = 0.45;
    base.receiveShadow = true;
    this.scene.add(base);
    const ringBase = new THREE.Mesh(new THREE.TorusGeometry(3.12, 0.1, 10, 60), gold);
    ringBase.rotation.x = Math.PI / 2;
    ringBase.position.y = 0.92;
    this.scene.add(ringBase);
    // petit château
    const wall = this.mat(C.wall, { rough: 0.6 });
    this.box(g, 3, 2.2, 1.6, wall, 0, 1.1, 0);
    this.box(g, 0.9, 1.3, 0.2, this.mat(0x1a0d0d), 0, 0.65, 0.82, false);
    for (const tx of [-1.9, 1.9]) {
      const t = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.82, 3.6, 12), wall);
      t.position.set(tx, 1.8, 0);
      t.castShadow = true;
      g.add(t);
      const r = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.5, 12), gold);
      r.position.set(tx, 4.35, 0);
      g.add(r);
    }
    for (let i = -1; i <= 1; i++) this.box(g, 0.55, 0.5, 0.55, wall, i * 1.0, 2.45, 0, false);
    const halo = new THREE.Mesh(new THREE.TorusGeometry(2.9, 0.06, 8, 70), this.glow(C.gold, 1.4));
    halo.rotation.x = Math.PI / 2.4;
    halo.position.y = 2.4;
    halo.name = "halo";
    g.add(halo);
    g.position.set(0, 0.9, POINT_Z + 3);
    this.scene.add(g);
    base.position.z = ringBase.position.z = POINT_Z + 3;
  }

  private buildTrees() {
    const trunk = this.mat(0x3a2a1f), leaf = this.themed.leaf, leaf2 = this.themed.leaf2;
    const spots: [number, number, number][] = [
      [-62, -22, 1.2], [-58, 34, 1], [-44, -30, 0.9], [-26, -40, 1.1], [26, -41, 1], [45, -31, 1.2], [61, -20, 0.9], [59, 35, 1.1],
      [-22, 34, 0.8], [22, 35, 0.9], [-66, 6, 1], [66, 8, 1.1], [-30, -8, 0.85], [30, -9, 0.85],
    ];
    for (const [x, z, sc] of spots) {
      const t = new THREE.Group();
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 1.8, 7), trunk);
      tr.position.y = 0.9;
      t.add(tr);
      for (const [y, r, m] of [[2.6, 1.9, leaf], [3.9, 1.45, leaf2], [5.0, 0.95, leaf]] as const) {
        const c = new THREE.Mesh(new THREE.ConeGeometry(r, 2.2, 8), m);
        c.position.y = y;
        c.castShadow = true;
        t.add(c);
      }
      t.position.set(x, 0, z);
      t.scale.setScalar(sc);
      this.scene.add(t);
    }
  }

  private addWalker(group: THREE.Group, bounds: [number, number, number, number]) {
    const pick = () => new THREE.Vector3(bounds[0] + Math.random() * (bounds[1] - bounds[0]), 0.5, bounds[2] + Math.random() * (bounds[3] - bounds[2]));
    group.position.copy(pick());
    this.scene.add(group);
    this.walkers.push({ group, bounds, target: pick(), speed: 1.3 + Math.random() * 0.9, phase: Math.random() * 6, wait: Math.random() * 3 });
  }

  /** Construit les deux restaurants et leurs stations (appelé une fois, quand la structure est connue). */
  setLayout(points: LayoutPoint[]) {
    if (this.stations.size) return;
    points.slice(0, 2).forEach((p, idx) => {
      const side = idx === 0 ? -1 : 1;
      const cx = side * POINT_X;
      this.pointSide.set(p.id, side);
      const g = this.building(cx, POINT_Z, POINT_W, POINT_D, C.floor, side < 0 ? "right" : "left");
      const wood = this.mat(C.wood, { rough: 0.75 });
      const gold = this.mat(C.gold, { rough: 0.3, metal: 0.75 });
      const cols = Math.ceil(p.departments.length / 2);
      p.departments.forEach((d, i) => {
        const row = Math.floor(i / cols), col = i % cols;
        const lx = (col - (cols - 1) / 2) * (POINT_W - 8) / Math.max(cols - 1, 1);
        const lz = row === 0 ? -5.6 : 4.2;
        this.box(g, 3.6, 1.15, 1.5, wood, lx, 1.08, lz);
        this.box(g, 3.8, 0.12, 1.7, gold, lx, 1.71, lz, false);
        const staff = this.person(C.black, { apron: C.wall });
        staff.position.set(lx - 0.5, 0.5, lz - 1.5);
        g.add(staff);
        // balise d'état
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.5, 8), this.mat(C.black, { metal: 0.6, rough: 0.4 }));
        pole.position.set(lx + 1.35, 2.5, lz);
        g.add(pole);
        const lampMat = this.glow(C.pending, 0.6);
        const lamp = new THREE.Mesh(this.geo.sphere, lampMat);
        lamp.scale.setScalar(0.42);
        lamp.position.set(lx + 1.35, 3.4, lz);
        g.add(lamp);
        // jeton « commande en attente de validation »
        const token = new THREE.Mesh(new THREE.OctahedronGeometry(0.62), this.glow(C.created, 2.4));
        token.position.set(lx - 0.2, 3.6, lz);
        token.visible = false;
        g.add(token);
        const pos = new THREE.Vector3(cx + lx, 0.5, POINT_Z + lz);
        this.stations.set(d.id, { deptId: d.id, pos, lamp, lampMat, token, state: { state: "PENDING", waiting: 0 } });
        this.anchors.set(`dept:${d.id}`, new THREE.Vector3(pos.x, 4.9, pos.z));
        const hit = this.box(this.scene, 4.6, 4, 4, new THREE.MeshBasicMaterial({ visible: false }), pos.x, 2.4, pos.z - 0.4, false);
        hit.userData.pick = { type: "dept", id: d.id } satisfies Pick;
        this.pickables.push(hit);
      });
      for (let i = 0; i < 3; i++) this.addWalker(this.person([0x4b5563, 0x7c5c3a, 0x334155][i], {}), [cx - POINT_W / 2 + 3, cx + POINT_W / 2 - 3, POINT_Z - 1.5, POINT_Z + 1.8]);
      // étiquette du restaurant posée devant lui, sous l'enceinte (ne masque ni la cuisine ni les stations)
      this.anchors.set(`point:${p.id}`, new THREE.Vector3(cx, 0, POINT_Z + POINT_D / 2 + 3.5));
      const hit = this.box(this.scene, POINT_W, 1, POINT_D, new THREE.MeshBasicMaterial({ visible: false }), cx, 0.5, POINT_Z, false);
      hit.userData.pick = { type: "point", id: p.id } satisfies Pick;
      this.pickables.push(hit);
    });
  }

  /**
   * Départements de la Cuisine Centrale : un comptoir avec sa balise dorée par département, alignés devant
   * les îlots de préparation. L'étiquette HTML « kdept:<id> » de la page vient se poser au-dessus.
   */
  setKitchenDepartments(ids: number[]) {
    const key = ids.join(",");
    if (key === this.kitchenDepts.key) return;
    for (const id of this.kitchenDepts.key.split(",").filter(Boolean)) this.anchors.delete(`kdept:${id}`);
    if (this.kitchenDepts.group) this.scene.remove(this.kitchenDepts.group);
    const g = new THREE.Group();
    g.position.set(KITCHEN.x, 0, KITCHEN.z);
    this.scene.add(g);
    this.kitchenDepts = { key, group: g };
    const steel = this.mat(C.steel, { rough: 0.35, metal: 0.7 });
    const gold = this.mat(C.gold, { rough: 0.3, metal: 0.75 });
    const span = KITCHEN.w - 12; // d'un bout à l'autre de la cuisine, pour que les étiquettes ne se touchent pas
    ids.forEach((id, i) => {
      const lx = ids.length === 1 ? 0 : -span / 2 + (i * span) / (ids.length - 1);
      const lz = 7.4;
      this.box(g, 4.2, 1.15, 1.5, steel, lx, 1.08, lz);
      this.box(g, 4.4, 0.12, 1.7, gold, lx, 1.71, lz, false);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.7, 8), this.mat(C.black, { metal: 0.6, rough: 0.4 }));
      pole.position.set(lx, 2.6, lz);
      g.add(pole);
      const lamp = new THREE.Mesh(this.geo.sphere, this.glow(C.gold, 1.8));
      lamp.scale.setScalar(0.46);
      lamp.position.set(lx, 3.6, lz);
      g.add(lamp);
      const cook = this.person(C.white, { hat: true });
      cook.position.set(lx + 1.1, 0.5, lz - 1.5);
      g.add(cook);
      this.anchors.set(`kdept:${id}`, new THREE.Vector3(KITCHEN.x + lx, 4.6, KITCHEN.z + lz));
    });
  }

  setDeptStates(states: Map<number, DeptState>) {
    for (const [id, st] of this.stations) {
      const s = states.get(id) ?? { state: "PENDING", waiting: 0 };
      st.state = s;
      const color = STATE_COLOR[s.state];
      st.lampMat.color.setHex(color);
      st.lampMat.emissive.setHex(color);
      st.token.visible = s.waiting > 0;
    }
  }

  /** Commandes actives : caisses dans la cuisine (validées / en préparation) et camionnettes (en livraison). */
  setOrders(orders: SceneOrder[]) {
    // caisses
    this.crates.clear();
    const stack = (list: SceneOrder[], color: number, at: (i: number) => [number, number, number]) =>
      list.slice(0, 18).forEach((_, i) => {
        const [x, y, z] = at(i);
        const m = this.box(this.crates, 0.95, 0.72, 0.95, this.mat(color, { rough: 0.6, emissive: color, ei: 0.35 }), x, y, z);
        m.rotation.y = (i % 3) * 0.12 - 0.1;
      });
    stack(orders.filter((o) => o.status === "VALIDEE"), C.validated, (i) => [INBOUND.x - 3 + (i % 6) * 1.2, 2.1 + Math.floor(i / 6) * 0.76, INBOUND.z + (Math.floor(i / 6) % 2) * 0.2]);
    stack(orders.filter((o) => o.status === "ACCEPTEE"), C.accepted, (i) => [KITCHEN.x - 3 + (i % 3) * 8 - 1.6 + Math.floor(i / 3) * 1.1, 2.08, KITCHEN.z + 2.5 + (Math.floor(i / 9) % 2) * 0.4]);

    // camionnettes
    const live = new Set<number>();
    const slots = new Map<number, number>();
    for (const o of orders.filter((x) => x.status === "EN_LIVRAISON").sort((a, b) => a.id - b.id)) {
      const side = this.pointSide.get(o.pointId);
      if (!side) continue;
      live.add(o.id);
      const slot = slots.get(o.pointId) ?? 0;
      slots.set(o.pointId, slot + 1);
      if (this.vans.has(o.id) || slot > 4) continue;
      const path = this.pathFor(side, slot);
      const lengths = path.slice(1).map((p, i) => p.distanceTo(path[i]));
      const group = this.makeVan();
      this.scene.add(group);
      const van: Van = { group, path, lengths, total: lengths.reduce((a, b) => a + b, 0), shippedAt: o.shippedAt ? new Date(o.shippedAt).getTime() : Date.now(), pos: new THREE.Vector3() };
      this.vans.set(o.id, van);
      this.anchors.set(`van:${o.id}`, van.pos);
      group.traverse((m) => {
        if ((m as THREE.Mesh).isMesh) {
          m.userData.pick = { type: "van", id: o.id } satisfies Pick;
          this.pickables.push(m);
        }
      });
    }
    for (const [id, van] of this.vans) {
      if (live.has(id)) continue;
      this.scene.remove(van.group);
      this.pickables = this.pickables.filter((p) => (p.userData.pick as Pick | undefined)?.type !== "van" || (p.userData.pick as { id: number }).id !== id);
      this.vans.delete(id);
      this.anchors.delete(`van:${id}`);
    }
  }

  private makeVan() {
    const g = new THREE.Group();
    const white = this.mat(C.white, { rough: 0.45 });
    this.box(g, 1.9, 1.7, 3.3, white, 0, 1.35, -0.5);
    this.box(g, 1.92, 0.34, 3.32, this.mat(C.wall, { rough: 0.5 }), 0, 1.0, -0.5, false);
    this.box(g, 1.94, 0.08, 3.34, this.mat(C.gold, { rough: 0.3, metal: 0.7 }), 0, 1.22, -0.5, false);
    this.box(g, 1.8, 1.15, 1.3, white, 0, 1.08, 1.75);
    this.box(g, 1.6, 0.5, 0.08, this.mat(0x1d2a35, { rough: 0.2, metal: 0.5 }), 0, 1.3, 2.41, false);
    for (const [wx, wz] of [[-0.95, 1.5], [0.95, 1.5], [-0.95, -1.4], [0.95, -1.4]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.3, 14), this.mat(C.black, { rough: 0.9 }));
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, 0.42, wz);
      g.add(w);
    }
    for (const hx of [-0.6, 0.6]) {
      const l = new THREE.Mesh(this.geo.sphere, this.glow(0xfff3c4, 3));
      l.scale.setScalar(0.16);
      l.position.set(hx, 0.85, 2.42);
      g.add(l);
    }
    g.scale.setScalar(1.15);
    return g;
  }

  // ───────────────────────── effets d'événements ─────────────────────────
  private ring(at: THREE.Vector3, color: number, delay = 0, size = 7) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false });
    const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(at.x, 0.7, at.z);
    this.scene.add(m);
    this.fx.push({ obj: m, t: -delay, dur: 1.5, update: (k) => { m.scale.setScalar(0.6 + k * size); mat.opacity = k <= 0 ? 0 : (1 - k) * 0.95; } });
  }
  private beam(at: THREE.Vector3, color: number) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false });
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 1.4, 16, 20, 1, true), mat);
    m.position.set(at.x, 8.5, at.z);
    this.scene.add(m);
    this.fx.push({ obj: m, t: 0, dur: 1.6, update: (k) => { mat.opacity = Math.sin(k * Math.PI) * 0.45; m.scale.set(1 + k * 0.6, 1, 1 + k * 0.6); } });
  }
  private arc(from: THREE.Vector3, to: THREE.Vector3, color: number, done?: () => void) {
    const mid = from.clone().lerp(to, 0.5);
    mid.y = 16 + from.distanceTo(to) * 0.12;
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(from.x, 3.6, from.z), mid, new THREE.Vector3(to.x, to.y, to.z));
    const g = new THREE.Group();
    const dots: THREE.Mesh[] = [];
    for (let i = 0; i < 9; i++) {
      const d = new THREE.Mesh(this.geo.sphere, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1 - i * 0.1 }));
      d.scale.setScalar(0.5 - i * 0.045);
      g.add(d);
      dots.push(d);
    }
    this.scene.add(g);
    this.fx.push({
      obj: g, t: 0, dur: 2.1, done,
      update: (k) => { const e = k * k * (3 - 2 * k); dots.forEach((d, i) => d.position.copy(curve.getPoint(Math.max(0, e - i * 0.022)))); },
    });
  }

  /** Réagit à un événement temps réel par une animation au bon endroit. */
  pulse(action: string, pointId: number | null, departmentId: number | null) {
    const st = departmentId != null ? this.stations.get(departmentId) : undefined;
    const side = pointId != null ? this.pointSide.get(pointId) : undefined;
    const here = st?.pos ?? (side ? new THREE.Vector3(side * POINT_X, 0, POINT_Z) : null);
    const kitchen = new THREE.Vector3(KITCHEN.x, 0, KITCHEN.z);
    if (action === "CREATED" && here) {
      this.beam(here, C.created);
      this.ring(here, C.created);
    } else if (action === "VALIDATED" && here) {
      this.ring(here, C.validated, 0, 5);
      this.arc(here, INBOUND, C.validated, () => this.ring(INBOUND, C.validated, 0, 6));
    } else if (action === "ACCEPTED") {
      this.ring(kitchen, C.accepted, 0, 12);
      this.ring(kitchen, C.accepted, 0.35, 12);
    } else if (action === "SHIPPED") {
      this.ring(DOCK, C.shipped, 0, 8);
      this.beam(DOCK, C.shipped);
    } else if (action === "RECEIVED" && here) {
      this.beam(here, C.received);
      this.ring(here, C.received, 0, 8);
      this.ring(here, C.received, 0.3, 8);
    } else if (action === "REJECTED" && here) {
      this.ring(here, C.rejected, 0, 6);
    }
  }

  /** Thème clair (pierre claire, ciel perle) ou sombre (nuit). */
  setTheme(theme: "light" | "dark") {
    this.theme = theme;
    const P = theme === "light"
      ? { bg: 0xeee8df, ground: 0xe6dfd4, plaza: 0xdcd3c6, road: 0xbdb3a6, leaf: 0x3f7d55, leaf2: 0x58a06f, floor: 0xfdfaf5, floorKitchen: 0xf2f5f7, sky: 0xffffff, earth: 0xcfc4b6, hemi: this.low ? 2.1 : 1.5, exposure: 1.0 }
      : { bg: C.bg, ground: C.ground, plaza: 0x17120f, road: C.road, leaf: 0x21402e, leaf2: 0x2c5239, floor: C.floor, floorKitchen: C.floorKitchen, sky: 0xfff0dc, earth: 0x1a1110, hemi: this.low ? 1.7 : 1.05, exposure: 1.15 };
    (this.scene.background as THREE.Color).setHex(P.bg);
    (this.scene.fog as THREE.Fog).color.setHex(P.bg);
    this.themed.ground.color.setHex(P.ground);
    this.themed.plaza.color.setHex(P.plaza);
    this.themed.road.color.setHex(P.road);
    this.themed.leaf.color.setHex(P.leaf);
    this.themed.leaf2.color.setHex(P.leaf2);
    this.themed.floor.color.setHex(P.floor);
    this.themed.floorKitchen.color.setHex(P.floorKitchen);
    if (this.hemi) {
      this.hemi.color.setHex(P.sky);
      this.hemi.groundColor.setHex(P.earth);
      this.hemi.intensity = P.hemi;
    }
    this.renderer.toneMappingExposure = P.exposure;
  }

  setAutoRotate(on: boolean) {
    this.controls.autoRotate = on && !this.reduced;
  }

  resetView() {
    this.touched = false;
    this.resize(true);
  }

  /**
   * Bandes (px) masquées par l'interface : en-tête en haut, parcours en bas, panneau à droite.
   * La scène se cadre et se centre dans le rectangle resté libre, quelle que soit la taille de l'écran.
   */
  setInsets(top: number, right: number, bottom: number) {
    const i = this.insets;
    if (Math.abs(top - i.top) < 2 && Math.abs(right - i.right) < 2 && Math.abs(bottom - i.bottom) < 2) return;
    const side = right !== i.right || Math.abs(bottom - i.bottom) > 40;
    this.insets = { top, right, bottom };
    // un panneau ouvert ou fermé recadre toujours ; sinon on respecte la vue choisie à la main
    this.resize(side || !this.touched);
  }

  // ───────────────────────── boucle ─────────────────────────
  private resize(reframe: boolean) {
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    const right = Math.min(this.insets.right, w * 0.5);
    // il reste toujours au moins un cinquième de la hauteur pour la scène
    const fit = Math.min(1, (h * 0.8) / Math.max(1, this.insets.top + this.insets.bottom));
    const top = this.insets.top * fit, bottom = this.insets.bottom * fit;
    // le « cadre complet » est plus grand que l'écran : son centre tombe au milieu de la zone libre
    const W = w + right, H = h + Math.abs(bottom - top);
    this.camera.aspect = W / H;
    if (W !== w || H !== h) this.camera.setViewOffset(W, H, right, Math.max(bottom - top, 0), w, h);
    else this.camera.clearViewOffset();
    if (reframe) {
      // recule assez pour que toute la scène tienne dans la zone libre, en largeur (≈ 124 m + perspective)
      // comme en hauteur (bâtiments + étiquettes) — c'est la plus contraignante des deux qui décide
      const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
      const tanH = (t * (w - right)) / H, tanV = (t * (h - top - bottom)) / H;
      // + 22 m : les bâtiments du premier plan sont plus proches de la caméra que le centre visé
      const dist = THREE.MathUtils.clamp(Math.max(62 / tanH, 47 / tanV) + 22, 110, 640);
      this.controls.maxDistance = Math.max(280, dist * 1.25);
      const dir = new THREE.Vector3(0, 0.64, 0.77).normalize();
      this.controls.target.set(0, 0, 0);
      this.camera.position.copy(dir.multiplyScalar(dist)).add(this.controls.target);
    }
    this.camera.updateProjectionMatrix();
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop);
    const pn = performance.now();
    const dt = Math.min((pn - this.last) / 1000, 0.1);
    this.last = pn;
    const t = (pn - this.t0) / 1000;
    const now = Date.now();
    if (this.frames < 90 && ++this.frames > 20) {
      if (dt > 0.045) this.slow++;
      if (this.frames === 90 && this.slow > 35 && this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.enabled = false;
        if (this.sun) this.sun.castShadow = false;
        this.renderer.setPixelRatio(1);
        this.resize(false);
        this.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.needsUpdate = true; });
      }
    }

    // balises et jetons
    for (const st of this.stations.values()) {
      const s = st.state.state;
      st.lampMat.emissiveIntensity = s === "LATE" ? 1.6 + Math.sin(t * 6) * 1.4 : s === "SOON" ? 1.6 + Math.sin(t * 3) * 0.7 : s === "DONE" ? 1.5 : 0.35;
      st.lamp.scale.setScalar(s === "LATE" ? 0.46 + Math.sin(t * 6) * 0.07 : 0.42);
      if (st.token.visible) {
        st.token.rotation.y = t * 1.6;
        st.token.position.y = 3.7 + Math.sin(t * 2.4 + st.deptId) * 0.28;
      }
    }
    this.burners.forEach((m, i) => (m.emissiveIntensity = 1.3 + Math.sin(t * 9 + i * 1.7) * 0.5));
    this.emblem.rotation.y = t * 0.25;
    const halo = this.emblem.getObjectByName("halo");
    if (halo) halo.rotation.z = t * 0.6;

    // personnages
    for (const w of this.walkers) {
      if (w.wait > 0) {
        w.wait -= dt;
        continue;
      }
      const to = this.tmp.copy(w.target).sub(w.group.position);
      const dist = Math.hypot(to.x, to.z);
      if (dist < 0.3) {
        w.target.set(w.bounds[0] + Math.random() * (w.bounds[1] - w.bounds[0]), 0.5, w.bounds[2] + Math.random() * (w.bounds[3] - w.bounds[2]));
        w.wait = 0.6 + Math.random() * 2.8;
        continue;
      }
      w.group.position.x += (to.x / dist) * w.speed * dt;
      w.group.position.z += (to.z / dist) * w.speed * dt;
      w.group.position.y = 0.5 + Math.abs(Math.sin(t * 7 + w.phase)) * 0.06;
      w.group.rotation.y = Math.atan2(to.x, to.z);
    }

    // camionnettes : 26 s de trajet depuis l'expédition, puis stationnées devant le restaurant
    for (const v of this.vans.values()) {
      const p = THREE.MathUtils.clamp((now - v.shippedAt) / 26_000, 0, 1);
      let d = (p * p * (3 - 2 * p)) * v.total, i = 0;
      while (i < v.lengths.length - 1 && d > v.lengths[i]) d -= v.lengths[i++];
      const a = v.path[i], b = v.path[i + 1];
      v.group.position.lerpVectors(a, b, v.lengths[i] ? d / v.lengths[i] : 1);
      v.group.position.y = p < 1 ? Math.abs(Math.sin(t * 16)) * 0.04 : 0;
      v.group.rotation.y = Math.atan2(b.x - a.x, b.z - a.z);
      v.pos.set(v.group.position.x, 4.4, v.group.position.z);
    }

    // effets
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      f.update(THREE.MathUtils.clamp(f.t / f.dur, 0, 1));
      if (f.t >= f.dur) {
        this.scene.remove(f.obj);
        f.obj.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh && m.geometry !== this.geo.sphere) m.geometry.dispose();
          if (m.isMesh) (m.material as THREE.Material).dispose();
        });
        this.fx.splice(i, 1);
        f.done?.();
      }
    }

    this.controls.update();
    // le brouillard suit le zoom : la scène reste nette, seul l'horizon s'estompe
    const fog = this.scene.fog as THREE.Fog;
    const cd = this.camera.position.distanceTo(this.controls.target);
    fog.near = cd + 70;
    fog.far = cd + 330;
    this.renderer.render(this.scene, this.camera);

    // étiquettes HTML
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const k = THREE.MathUtils.clamp(190 / cd, 0.5, 1.25).toFixed(3);
    for (const [id, el] of this.labels) {
      const a = this.anchors.get(id);
      if (!a) {
        el.style.visibility = "hidden";
        continue;
      }
      const v = this.tmp.copy(a).project(this.camera);
      const out = v.z > 1 || v.x < -1.15 || v.x > 1.15 || v.y < -1.15 || v.y > 1.15;
      el.style.visibility = out ? "hidden" : "visible";
      // les étiquettes rétrécissent un peu quand on dézoome, pour ne pas recouvrir la scène
      if (!out) el.style.transform = `translate3d(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px, 0) translate(-50%, ${el.dataset.below ? "0" : "-100%"}) scale(${k})`;
    }
  };

  // ───────────────────────── sélection au clic ─────────────────────────
  private hit(e: PointerEvent): Pick | null {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const hits = ray.intersectObjects(this.pickables, false);
    // une station ou une camionnette l'emporte sur l'enceinte qui la contient
    const order = { van: 0, dept: 1, kitchen: 2, point: 3 };
    const best = hits.map((x) => x.object.userData.pick as Pick).sort((a, b) => order[a.type] - order[b.type])[0];
    return best ?? null;
  }
  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
  };
  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; // c'était un glissement de caméra
    const p = this.hit(e);
    if (p) this.onPick(p);
  };
  private lastMove = 0;
  private onMove = (e: PointerEvent) => {
    if (this.down || e.pointerType !== "mouse") return;
    const n = performance.now();
    if (n - this.lastMove < 80) return;
    this.lastMove = n;
    this.renderer.domElement.style.cursor = this.hit(e) ? "pointer" : "grab";
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onDown);
    el.removeEventListener("pointerup", this.onUp);
    el.removeEventListener("pointermove", this.onMove);
    this.controls.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
    });
    this.renderer.dispose();
    el.remove();
  }
}
