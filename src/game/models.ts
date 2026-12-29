import * as THREE from "three";
import { rng, clamp } from "./noise";

const std = (color: number, rough = 0.6, metal = 0.2, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: THREE.DoubleSide, ...extra });

export function mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D) {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  o.frustumCulled = false;
  parent?.add(o);
  return o;
}
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
const cyl = (a: number, b: number, h: number, s = 16) => new THREE.CylinderGeometry(a, b, h, s);
const sph = (r: number, w = 24, h = 16) => new THREE.SphereGeometry(r, w, h);

export function strut(m: THREE.Material, r: number, parent: THREE.Object3D) {
  return mesh(cyl(r, r, 1, 8), m, 0, 0, 0, parent);
}
const UP = new THREE.Vector3(0, 1, 0);
const tmp = new THREE.Vector3();
export function setStrut(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  tmp.subVectors(b, a);
  const len = tmp.length();
  o.position.copy(a).addScaledVector(tmp, 0.5);
  o.scale.y = len;
  o.quaternion.setFromUnitVectors(UP, tmp.normalize());
}

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const solarTex = () =>
  canvasTex(512, 256, (c) => {
    c.fillStyle = "#a9adb5";
    c.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 6; j++) {
        const g = c.createLinearGradient(i * 42.6, j * 42.6, i * 42.6 + 40, j * 42.6 + 40);
        g.addColorStop(0, "#101c48");
        g.addColorStop(1, "#1d3478");
        c.fillStyle = g;
        c.fillRect(i * 42.6 + 2, j * 42.6 + 2, 39, 39);
        c.strokeStyle = "#6272a8";
        c.lineWidth = 0.7;
        c.strokeRect(i * 42.6 + 14, j * 42.6 + 2, 14, 39);
      }
  });

function label(text: string, w: number, h: number, color = "#222", bg = "transparent") {
  const t = canvasTex(512, Math.round((512 * h) / w), (c) => {
    c.fillStyle = bg;
    if (bg !== "transparent") c.fillRect(0, 0, c.canvas.width, c.canvas.height);
    c.fillStyle = color;
    c.font = `bold ${c.canvas.height * 0.7}px sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, c.canvas.width / 2, c.canvas.height / 2, c.canvas.width);
  });
  return new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    std(0xffffff, 0.6, 0.1, { map: t, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
}

/* ---------------- ROVER ---------------- */
export interface RoverModel {
  root: THREE.Group;
  body: THREE.Group;
  wheels: { pivot: THREE.Group; spin: THREE.Group; x: number; z: number }[];
  struts: THREE.Mesh[];
  mast: THREE.Group;
  head: THREE.Group;
  panels: THREE.MeshStandardMaterial;
  lamps: THREE.SpotLight[];
  eye: THREE.MeshStandardMaterial;
  beacon: THREE.MeshStandardMaterial;
  seat: THREE.Group;
  dish: THREE.Group;
}

export const WHEEL_R = 0.48;

export function makeRover(derelict = false): RoverModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const white = std(derelict ? 0x9a7058 : 0xe6e2da, derelict ? 0.9 : 0.45, 0.25);
  const dark = std(0x25262a, 0.55, 0.6);
  const alu = std(derelict ? 0x80604c : 0xa4a8b0, 0.48, 0.8);
  const gold = std(derelict ? 0x8a6434 : 0xd6a03c, 0.32, 0.95);
  const rubber = std(0x45474c, 0.68, 0.6);

  mesh(box(1.7, 0.55, 2.5), white, 0, 1.15, 0, body);
  mesh(box(1.75, 0.16, 2.3), gold, 0, 0.84, 0, body);
  mesh(box(1.5, 0.1, 2.56), dark, 0, 1.02, 0, body);
  for (const s of [-1, 1]) {
    mesh(box(0.06, 0.34, 1.6), gold, s * 0.87, 1.16, 0, body);
    const t = label(derelict ? "OPPY·PIP" : "ARES · SPARK", 1.3, 0.2, "#1c1c22");
    t.position.set(s * 0.92, 1.2, 0);
    t.rotation.y = (s * Math.PI) / 2;
    body.add(t);
  }

  // solar deck
  const panels = std(0xffffff, 0.28, 0.55, { map: solarTex() });
  const deck = (w: number, d: number, x: number, z: number, ry = 0, tilt = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 1.47, z);
    g.rotation.z = tilt;
    mesh(box(w, 0.05, d), alu, 0, 0, 0, g);
    const p = mesh(new THREE.PlaneGeometry(w - 0.06, d - 0.06), panels, 0, 0.042, 0, g);
    p.rotation.set(-Math.PI / 2, 0, ry);
    body.add(g);
  };
  deck(1.7, 1.5, 0, -0.45);
  deck(0.85, 1.3, -1.3, -0.45, 0, derelict ? -0.5 : 0.07);
  deck(0.85, 1.3, 1.3, -0.45, 0, derelict ? 0.15 : -0.07);

  // mast with camera head
  const mast = new THREE.Group();
  mast.position.set(0.48, 1.42, 0.95);
  body.add(mast);
  mesh(cyl(0.055, 0.075, 1.15, 12), alu, 0, 0.55, 0, mast);
  mesh(cyl(0.1, 0.1, 0.12), dark, 0, 0.05, 0, mast);
  const head = new THREE.Group();
  head.position.set(0, 1.2, 0);
  mast.add(head);
  mesh(box(0.62, 0.27, 0.3), white, 0, 0, 0, head);
  const eye = std(0x0a1622, 0.05, 0.9, { emissive: 0x2aa8ff, emissiveIntensity: derelict ? 0.0 : 0.7 });
  for (const x of [-0.17, 0.17]) {
    const l = mesh(cyl(0.085, 0.095, 0.09, 20), dark, x, 0, 0.17, head);
    l.rotation.x = Math.PI / 2;
    const e = mesh(sph(0.058, 16, 10), eye, x, 0, 0.19, head);
    e.scale.z = 0.5;
  }
  mesh(box(0.1, 0.08, 0.1), gold, 0, 0.18, 0, head);
  if (derelict) head.rotation.set(0.55, -0.5, 0.2);

  // high gain antenna
  const dish = new THREE.Group();
  dish.position.set(-0.55, 1.75, -0.95);
  const d = mesh(new THREE.SphereGeometry(0.42, 28, 10, 0, Math.PI * 2, 0, 0.85), std(0xd8d8d8, 0.3, 0.7, { side: THREE.DoubleSide }), 0, 0.38, 0, dish);
  d.rotation.x = Math.PI;
  mesh(cyl(0.012, 0.012, 0.35, 6), dark, 0, 0.12, 0, dish);
  dish.rotation.x = -0.5;
  body.add(dish);
  mesh(cyl(0.03, 0.04, 0.4), alu, -0.55, 1.55, -0.95, body);
  mesh(cyl(0.012, 0.012, 1.3, 6), dark, -0.7, 2.05, 0.75, body);
  const beacon = std(0x330000, 0.3, 0.2, { emissive: 0xff3b20, emissiveIntensity: 2 });
  mesh(sph(0.04, 8, 8), beacon, -0.7, 2.72, 0.75, body);

  // RTG with fins at the back
  const rtg = new THREE.Group();
  rtg.position.set(0, 1.2, -1.5);
  rtg.rotation.x = -0.45;
  body.add(rtg);
  mesh(cyl(0.2, 0.2, 0.62, 16), dark, 0, 0, 0, rtg);
  for (let i = 0; i < 8; i++) {
    const f = mesh(box(0.02, 0.55, 0.62), alu, 0, 0, 0, rtg);
    f.rotation.y = (i / 8) * Math.PI;
  }

  // robotic arm
  const pts = [
    new THREE.Vector3(-0.5, 1.0, 1.3),
    new THREE.Vector3(-0.72, 1.28, 1.82),
    new THREE.Vector3(-0.3, 0.82, 2.0),
  ];
  for (let i = 0; i < 2; i++) setStrut(strut(alu, 0.055, body), pts[i], pts[i + 1]);
  for (const p of pts) mesh(sph(0.09, 12, 8), dark, p.x, p.y, p.z, body);
  mesh(cyl(0.13, 0.13, 0.14), gold, pts[2].x, pts[2].y - 0.1, pts[2].z, body);

  // headlights
  const lampMat = std(0xffffff, 0.2, 0.1, { emissive: 0xfff2d8, emissiveIntensity: 0 });
  const lamps: THREE.SpotLight[] = [];
  for (const x of [-0.55, 0.55]) {
    mesh(box(0.2, 0.12, 0.08), dark, x, 1.12, 1.28, body);
    const l = mesh(box(0.15, 0.07, 0.02), lampMat, x, 1.12, 1.33, body);
    l.userData.lamp = true;
    if (!derelict) {
      const s = new THREE.SpotLight(0xfff0d8, 0, 70, 0.55, 0.6, 1.2);
      s.position.set(x, 1.15, 1.35);
      s.target.position.set(x * 2, 0, 14);
      body.add(s, s.target);
      lamps.push(s);
    }
  }
  body.userData.lampMat = lampMat;

  const seat = new THREE.Group();
  seat.position.set(0, 1.52, 0.55);
  body.add(seat);

  // wheels
  const wheels: RoverModel["wheels"] = [];
  const tyre = cyl(WHEEL_R, WHEEL_R, 0.44, 32);
  tyre.rotateZ(Math.PI / 2);
  const hub = cyl(0.18, 0.18, 0.48, 16);
  hub.rotateZ(Math.PI / 2);
  const rim = new THREE.TorusGeometry(WHEEL_R - 0.03, 0.025, 6, 32);
  rim.rotateY(Math.PI / 2);
  for (const x of [-1.22, 1.22])
    for (const z of [-1.3, 0.05, 1.4]) {
      const pivot = new THREE.Group();
      const spin = new THREE.Group();
      pivot.add(spin);
      mesh(tyre, rubber, 0, 0, 0, spin);
      mesh(hub, gold, 0, 0, 0, spin);
      for (const s of [-0.22, 0.22]) mesh(rim, alu, s, 0, 0, spin);
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        const g = mesh(box(0.46, 0.035, 0.07), alu, 0, Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, spin);
        g.rotation.x = a;
      }
      for (let i = 0; i < 6; i++) {
        const sp = mesh(box(0.47, 0.035, 0.3), dark, 0, 0, 0, spin);
        sp.rotation.x = (i / 6) * Math.PI * 2;
        sp.translateZ(0.28);
      }
      pivot.position.set(x, WHEEL_R, z);
      root.add(pivot);
      wheels.push({ pivot, spin, x, z });
    }
  const struts: THREE.Mesh[] = [];
  for (let i = 0; i < 10; i++) struts.push(strut(i % 5 === 0 ? dark : alu, 0.065, root));

  return { root, body, wheels, struts, mast, head, panels, lamps, eye, beacon, seat, dish };
}

const V = () => new THREE.Vector3();
const A = V(), B = V(), P = V(), J = V();
/** rocker-bogie linkage follows wheel positions */
export function updateSuspension(r: RoverModel) {
  let k = 0;
  for (let side = 0; side < 2; side++) {
    const w = r.wheels.slice(side * 3, side * 3 + 3);
    const sx = side === 0 ? -1 : 1;
    const inner = sx * 0.95;
    const hubAt = (i: number, out: THREE.Vector3) => out.set(inner, w[i].pivot.position.y, w[i].z);
    hubAt(0, A);
    hubAt(1, B);
    J.addVectors(A, B).multiplyScalar(0.5);
    J.y += 0.42;
    P.set(inner, (J.y + w[2].pivot.position.y) / 2 + 0.55, 0.1);
    setStrut(r.struts[k++], J, A);
    setStrut(r.struts[k++], J, B);
    setStrut(r.struts[k++], P, J);
    hubAt(2, B);
    setStrut(r.struts[k++], P, B);
    A.set(sx * 0.82, P.y, 0.1);
    setStrut(r.struts[k++], A, P);
  }
}

/* ---------------- ASTRONAUT ---------------- */
export interface Astronaut {
  root: THREE.Group;
  arms: THREE.Group[];
  legs: THREE.Group[];
}

export function makeAstronaut(accent: number): Astronaut {
  const root = new THREE.Group();
  const suit = std(0xe9e6e0, 0.75, 0.05);
  const acc = std(accent, 0.5, 0.2);
  const dark = std(0x33363c, 0.6, 0.4);
  const visor = std(0xffb640, 0.06, 1, { envMapIntensity: 1.8 });
  const torso = mesh(new THREE.CapsuleGeometry(0.27, 0.36, 6, 16), suit, 0, 1.22, 0, root);
  torso.scale.z = 0.8;
  mesh(box(0.28, 0.2, 0.1), dark, 0, 1.28, 0.22, root);
  mesh(box(0.06, 0.04, 0.02), std(0x003300, 0.5, 0, { emissive: 0x33ff66, emissiveIntensity: 3 }), 0.07, 1.33, 0.28, root);
  mesh(box(0.46, 0.66, 0.24), suit, 0, 1.3, -0.3, root);
  mesh(box(0.48, 0.08, 0.26), acc, 0, 1.5, -0.3, root);
  mesh(cyl(0.29, 0.29, 0.09), acc, 0, 0.93, 0, root).scale.z = 0.8;
  mesh(sph(0.25), suit, 0, 1.73, 0, root);
  const v = mesh(sph(0.2), visor, 0, 1.73, 0.085, root);
  v.scale.set(1, 0.85, 0.95);
  mesh(new THREE.TorusGeometry(0.2, 0.035, 8, 24), dark, 0, 1.53, 0, root).rotation.x = Math.PI / 2;
  const limb = (x: number, y: number, len: number, r: number, foot: boolean) => {
    const g = new THREE.Group();
    g.position.set(x, y, 0);
    mesh(new THREE.CapsuleGeometry(r, len, 4, 10), suit, 0, -len / 2 - r * 0.5, 0, g);
    mesh(cyl(r * 1.08, r * 1.08, 0.07), acc, 0, -len * 0.55, 0, g);
    if (foot) mesh(box(0.2, 0.15, 0.32), dark, 0, -len - r * 1.6, 0.05, g);
    else mesh(sph(r * 1.05, 10, 8), dark, 0, -len - r * 1.1, 0, g);
    root.add(g);
    return g;
  };
  const arms = [limb(-0.37, 1.45, 0.5, 0.095, false), limb(0.37, 1.45, 0.5, 0.095, false)];
  const legs = [limb(-0.15, 0.88, 0.62, 0.12, true), limb(0.15, 0.88, 0.62, 0.12, true)];
  arms[0].rotation.z = -0.12;
  arms[1].rotation.z = 0.12;
  return { root, arms, legs };
}

/* ---------------- STARSHIP ---------------- */
export function makeStarship(shipName = "ARES HOPE") {
  const root = new THREE.Group();
  const steelTex = canvasTex(512, 1024, (c) => {
    const r = rng(12);
    c.fillStyle = "#c9ccd1";
    c.fillRect(0, 0, 512, 1024);
    for (let y = 0; y < 1024; y += 38) {
      c.fillStyle = `rgba(${r() > 0.5 ? "255,255,255" : "60,60,75"},${0.04 + r() * 0.12})`;
      c.fillRect(0, y, 512, 38);
      c.fillStyle = "rgba(50,50,55,.55)";
      c.fillRect(0, y, 512, 2);
    }
    const g = c.createLinearGradient(0, 780, 0, 1024);
    g.addColorStop(0, "rgba(150,70,30,0)");
    g.addColorStop(1, "rgba(150,70,30,.6)");
    c.fillStyle = g;
    c.fillRect(0, 780, 512, 244);
  });
  const tiles = canvasTex(256, 1024, (c) => {
    c.fillStyle = "#141519";
    c.fillRect(0, 0, 256, 1024);
    const r = rng(4);
    for (let y = 0; y < 1024; y += 12)
      for (let x = (y / 12) % 2 ? -7 : 0; x < 256; x += 14) {
        const v = 18 + r() * 22;
        c.fillStyle = `rgb(${v},${v},${v + 4})`;
        c.fillRect(x + 1, y + 1, 12, 10);
      }
  });
  const steel = std(0xffffff, 0.4, 0.88, { map: steelTex, side: THREE.DoubleSide });
  const heat = std(0xffffff, 0.75, 0.25, { map: tiles, side: THREE.DoubleSide });
  const dark = std(0x222228, 0.5, 0.7);

  const R = 4.5;
  const pts: THREE.Vector2[] = [new THREE.Vector2(R * 0.96, 0), new THREE.Vector2(R, 1)];
  for (let i = 0; i <= 10; i++) pts.push(new THREE.Vector2(R, 1 + i * 3.2));
  for (let i = 1; i <= 24; i++) {
    const t = i / 24;
    pts.push(new THREE.Vector2(Math.max(0.01, R * Math.pow(1 - t * t, 0.62)), 33 + t * 16));
  }
  const hull = new THREE.Group();
  hull.position.y = 5;
  root.add(hull);
  mesh(new THREE.LatheGeometry(pts, 40, Math.PI / 2, Math.PI), heat, 0, 0, 0, hull);
  mesh(new THREE.LatheGeometry(pts, 40, -Math.PI / 2, Math.PI), steel, 0, 0, 0, hull);

  const flap = (shape: [number, number][], y: number, side: number) => {
    const s = new THREE.Shape(shape.map(([a, b]) => new THREE.Vector2(a, b)));
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.45, bevelEnabled: true, bevelSize: 0.12, bevelThickness: 0.1, bevelSegments: 2 });
    g.translate(0, 0, -0.22);
    const m = mesh(g, heat, side * (y > 20 ? 3.3 : R - 0.15), y, 0, hull);
    if (side < 0) m.rotation.y = Math.PI;
  };
  for (const s of [-1, 1]) {
    flap([[0, 0], [4.2, -0.8], [4.2, 5], [0, 10]], 2, s);
    flap([[0, 0], [3.2, 0], [2.6, 3.2], [-1.4, 7]], 34, s);
  }
  // engines
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const inner = i % 2 === 0;
    const rr = inner ? 1.5 : 3.0;
    mesh(new THREE.CylinderGeometry(0.55, inner ? 0.9 : 1.15, 1.8, 20, 1, true), std(0x3a3436, 0.4, 0.9, { side: THREE.DoubleSide }), Math.cos(a) * rr, -0.6, Math.sin(a) * rr, hull);
  }
  mesh(cyl(4.3, 4.3, 0.3, 40), dark, 0, 0.1, 0, hull);
  // landing legs
  const legs = new THREE.Group();
  root.add(legs);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.52;
    const c = Math.cos(a), s = Math.sin(a);
    setStrut(strut(steel, 0.32, legs), new THREE.Vector3(c * 4.4, 9, s * 4.4), new THREE.Vector3(c * 7.4, 0.3, s * 7.4));
    setStrut(strut(dark, 0.18, legs), new THREE.Vector3(c * 4.4, 5.4, s * 4.4), new THREE.Vector3(c * 6.6, 2.6, s * 6.6));
    mesh(cyl(0.9, 1.1, 0.35), dark, c * 7.4, 0.15, s * 7.4, legs);
  }
  // windows
  const win = std(0x102030, 0.1, 0.8, { emissive: 0xffd48a, emissiveIntensity: 0.9 });
  for (let i = -3; i <= 3; i++) {
    const a = i * 0.17;
    const w = mesh(sph(0.34, 12, 10), win, Math.sin(a) * 4.32, 35.5, Math.cos(a) * 4.32, hull);
    w.scale.z = 0.45;
    w.lookAt(0, 35.5, 0);
  }
  const shipTex = canvasTex(512, 96, (c) => {
    c.fillStyle = "#14161c";
    c.font = "bold 66px sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(shipName, 256, 48, 480);
  });
  const txt = new THREE.Mesh(
    new THREE.CylinderGeometry(R + 0.07, R + 0.07, 1.45, 32, 1, true, -0.82, 1.64),
    std(0xffffff, 0.55, 0.1, { map: shipTex, transparent: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  txt.position.set(0, 20, 0);
  hull.add(txt);
  // cargo hatch + ramp
  mesh(box(2.4, 3.2, 0.2), dark, 0, 9, 4.45, hull);
  const ramp = mesh(box(2.4, 0.18, 16.9), std(0x8d9098, 0.5, 0.8), 0, 6.2, 10.25, legs);
  ramp.rotation.x = Math.atan2(12.4, 11.5);
  return { root, hull, legs };
}

/* ---------------- BASE ---------------- */
export function makeHabitat() {
  const root = new THREE.Group();
  const white = std(0xddd6cc, 0.7, 0.1);
  const dark = std(0x34363c, 0.6, 0.5);
  const glow = std(0x223322, 0.3, 0.2, { emissive: 0xffc678, emissiveIntensity: 1.4 });
  const glass = std(0xbfe8ff, 0.05, 0.4, { transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
  const dome = (x: number, z: number, r: number, m: THREE.Material) => {
    mesh(new THREE.SphereGeometry(r, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), m, x, 0, z, root);
    mesh(cyl(r + 0.2, r + 0.5, 0.8, 40), dark, x, 0.2, z, root);
  };
  dome(0, 0, 6, white);
  dome(-13, 3, 4.4, white);
  dome(-4, -13, 5, glass);
  const green = std(0x3f9a3a, 0.8, 0, { emissive: 0x1d5a16, emissiveIntensity: 0.6 });
  const r = rng(8);
  for (let i = 0; i < 70; i++) {
    const a = r() * 6.28, d = Math.sqrt(r()) * 4;
    mesh(new THREE.IcosahedronGeometry(0.25 + r() * 0.45, 0), green, -4 + Math.cos(a) * d, 0.8 + r() * 0.3, -13 + Math.sin(a) * d, root);
  }
  const tube = (ax: number, az: number, bx: number, bz: number) =>
    setStrut(strut(white, 1.3, root), new THREE.Vector3(ax, 1.3, az), new THREE.Vector3(bx, 1.3, bz));
  tube(-5, 1.2, -10, 2.3);
  tube(-1.5, -5, -3.2, -9);
  for (let i = 0; i < 7; i++) {
    const a = -0.9 + i * 0.3;
    const w = mesh(box(0.8, 0.5, 0.15), glow, Math.sin(a) * 5.72, 1.8, Math.cos(a) * 5.72, root);
    w.lookAt(0, 1.8, 0);
  }
  mesh(box(2, 2.6, 1.6), dark, 6.2, 1.3, 0, root);
  mesh(box(0.1, 1.9, 1), glow, 7.22, 1.1, 0, root);
  // comms tower
  const top = new THREE.Vector3(-20, 14, -9);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 6.28;
    setStrut(strut(dark, 0.1, root), new THREE.Vector3(-20 + Math.cos(a) * 2, 0, -9 + Math.sin(a) * 2), top);
  }
  const d = mesh(new THREE.SphereGeometry(2.4, 32, 12, 0, 6.28, 0, 0.8), std(0xe4e4e4, 0.35, 0.6, { side: THREE.DoubleSide }), -20, 16, -8, root);
  d.rotation.x = -2.1;
  const blink = std(0x300, 0.4, 0, { emissive: 0xff2211, emissiveIntensity: 4 });
  mesh(sph(0.2), blink, -20, 17.2, -9, root);
  // solar farm
  const sm = std(0xffffff, 0.25, 0.6, { map: solarTex() });
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      const x = -30 - j * 6.5, z = 4 + i * 4.2;
      mesh(cyl(0.12, 0.12, 1.4), dark, x, 0.7, z, root);
      const p = mesh(box(5.5, 0.1, 2.8), sm, x, 1.6, z, root);
      p.rotation.x = -0.45;
    }
  // crates and tanks
  for (let i = 0; i < 14; i++) {
    const m = [white, dark, std(0xc4602c, 0.6, 0.3)][i % 3];
    const s = 0.8 + r() * 0.8;
    const c = mesh(box(s * 1.3, s, s), m, 7 + r() * 9, s / 2, 6 + r() * 8, root);
    c.rotation.y = r() * 3;
  }
  for (let i = 0; i < 3; i++) {
    mesh(new THREE.CapsuleGeometry(1.2, 3, 8, 20), white, 10, 2.7, -8 - i * 3, root);
  }
  // flag
  mesh(cyl(0.06, 0.06, 6, 8), dark, 9, 3, 1, root);
  const flag = label("MARS", 2.6, 1.5, "#ffffff", "#b33a1e");
  flag.position.set(10.35, 5.2, 1);
  (flag.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  root.add(flag);
  return root;
}

export function makePod() {
  const root = new THREE.Group();
  const white = std(0xd8d2c8, 0.55, 0.3);
  const orange = std(0xd8661f, 0.5, 0.3);
  mesh(cyl(1.3, 1.6, 1.8, 8), white, 0, 1.2, 0, root);
  mesh(cyl(1.35, 1.35, 0.3, 8), orange, 0, 1.6, 0, root);
  mesh(cyl(0.5, 1.3, 0.8, 8), orange, 0, 2.5, 0, root);
  mesh(cyl(0.05, 0.05, 3, 6), std(0x333333, 0.5, 0.6), 0, 4.3, 0, root);
  const lamp = std(0x022, 0.3, 0, { emissive: 0x32e6c0, emissiveIntensity: 4 });
  mesh(sph(0.22), lamp, 0, 5.9, 0, root);
  for (const s of [-1, 1]) {
    const p = mesh(box(2.4, 0.06, 1.4), std(0xffffff, 0.3, 0.6, { map: solarTex() }), s * 2.6, 1.9, 0, root);
    p.rotation.z = -s * 0.25;
  }
  return root;
}

/* ---------------- RELAY TOWER ---------------- */
export interface RelayModel {
  root: THREE.Group;
  dish: THREE.Group;
  lamp: THREE.MeshStandardMaterial;
  ring: THREE.MeshStandardMaterial;
}

export function makeRelayTower(): RelayModel {
  const root = new THREE.Group();
  const dark = std(0x2d3036, 0.55, 0.7);
  const white = std(0xe0dad0, 0.6, 0.15);
  const orange = std(0xd46224, 0.5, 0.25);
  const alu = std(0xb4b8c2, 0.35, 0.85);

  // concrete pad & plinth
  mesh(cyl(3.2, 3.6, 0.5, 8), std(0x6e5f56, 0.92, 0.05), 0, 0.15, 0, root);
  mesh(box(1.8, 2.0, 1.6), white, 0, 1.4, 0, root);
  mesh(box(1.88, 0.25, 1.68), orange, 0, 2.1, 0, root);

  // status ring
  const ring = std(0x221000, 0.3, 0.2, { emissive: 0xff6a1a, emissiveIntensity: 1.8 });
  mesh(new THREE.TorusGeometry(2.5, 0.1, 8, 32), ring, 0, 0.48, 0, root).rotation.x = Math.PI / 2;

  // tripod truss legs up to deck
  const top = new THREE.Vector3(0, 11.2, 0);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const base = new THREE.Vector3(Math.cos(a) * 2.4, 0.35, Math.sin(a) * 2.4);
    const mid = new THREE.Vector3(Math.cos(a) * 1.15, 6.2, Math.sin(a) * 1.15);
    const tip = new THREE.Vector3(Math.cos(a) * 0.45, 11.0, Math.sin(a) * 0.45);
    setStrut(strut(dark, 0.14, root), base, mid);
    setStrut(strut(alu, 0.11, root), mid, tip);
    const b = (a + (Math.PI * 2) / 3);
    setStrut(strut(dark, 0.06, root), mid, new THREE.Vector3(Math.cos(b) * 1.15, 6.2, Math.sin(b) * 1.15));
    mesh(box(0.55, 0.25, 0.55), orange, base.x, 0.42, base.z, root);
  }
  mesh(cyl(0.95, 1.1, 0.35, 12), dark, 0, 11.1, 0, root);

  // solar wings flanking the mast
  const sm = std(0xffffff, 0.25, 0.6, { map: solarTex() });
  for (const s of [-1, 1]) {
    const p = mesh(box(3.4, 0.07, 1.4), sm, s * 2.4, 4.4, 0, root);
    p.rotation.x = -0.35;
    setStrut(strut(alu, 0.06, root), new THREE.Vector3(s * 0.8, 4.2, 0), new THREE.Vector3(s * 2.1, 4.35, 0));
  }

  // rotating parabolic dish
  const dish = new THREE.Group();
  dish.position.copy(top).add(new THREE.Vector3(0, 0.85, 0));
  const bowl = mesh(new THREE.SphereGeometry(2.1, 28, 12, 0, Math.PI * 2, 0, 0.92), std(0xdedede, 0.32, 0.72, { side: THREE.DoubleSide }), 0, 0.6, 0, dish);
  bowl.rotation.x = -Math.PI * 0.68;
  setStrut(strut(dark, 0.06, dish), new THREE.Vector3(0, 0.6, 0), new THREE.Vector3(0, 1.85, 1.65));
  mesh(cyl(0.14, 0.22, 0.4, 8), orange, 0, 1.9, 1.72, dish).rotation.x = Math.PI * 0.35;
  root.add(dish);

  // spire & beacon
  mesh(cyl(0.05, 0.08, 4.2, 8), alu, 0, 13.4, 0, root);
  const lamp = std(0x220800, 0.25, 0.1, { emissive: 0xff5a1a, emissiveIntensity: 3.5 });
  mesh(sph(0.32, 16, 12), lamp, 0, 15.6, 0, root);

  return { root, dish, lamp, ring };
}

/* ---------------- WRECKED SATELLITE ---------------- */
export function makeWreckedSatellite() {
  const root = new THREE.Group();
  const gold = std(0xd8a23c, 0.32, 0.92);
  const char = std(0x252022, 0.88, 0.35);
  const alu = std(0x9ca2ac, 0.48, 0.82);

  // tilted octagonal gold-foil bus
  const bus = new THREE.Group();
  bus.position.set(0, 1.45, 0);
  bus.rotation.set(0.38, 0.6, -0.45);
  mesh(cyl(1.9, 2.0, 2.8, 8), gold, 0, 0, 0, bus);
  mesh(cyl(1.95, 1.95, 0.35, 8), char, 0, 1.0, 0, bus);
  mesh(cyl(0.7, 1.35, 1.1, 12), char, 0, -1.7, 0, bus);
  // buckled solar wings
  const sm = std(0x7c7470, 0.38, 0.55, { map: solarTex() });
  const w1 = mesh(box(6.4, 0.08, 2.1), sm, 4.6, 0.2, 0.1, bus);
  w1.rotation.set(0.18, 0.1, -0.32);
  const w2 = mesh(box(4.2, 0.08, 1.9), sm, -3.5, -0.5, 0.3, bus);
  w2.rotation.set(-0.2, -0.25, 0.58);
  // high-gain dish bent sideways
  const d = mesh(new THREE.SphereGeometry(1.6, 24, 10, 0, Math.PI * 2, 0, 0.85), std(0xc8c0b8, 0.45, 0.65, { side: THREE.DoubleSide }), 0, 2.4, 0.6, bus);
  d.rotation.set(2.3, 0.4, 0.2);
  // pulsing black-box beacon
  const boxM = std(0x2a1408, 0.3, 0.2, { emissive: 0xff8818, emissiveIntensity: 4 });
  mesh(sph(0.24, 12, 10), boxM, 0.8, 1.65, 1.4, bus);
  root.add(bus);

  // scattered debris plates
  const r = rng(42);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + r() * 0.4;
    const dist = 4.2 + r() * 5.8;
    const p = mesh(box(1.1 + r() * 1.4, 0.09, 0.9 + r() * 1.1), [gold, char, alu][i % 3], Math.cos(a) * dist, 0.12, Math.sin(a) * dist, root);
    p.rotation.set((r() - 0.5) * 0.35, r() * Math.PI, (r() - 0.5) * 0.35);
  }
  return root;
}

/* ---------------- NATURAL ROCK ARCH ---------------- */
export function makeRockArch(span: number, height: number, seed: number) {
  const root = new THREE.Group();
  const r = rng(seed);
  const half = span * 0.5;
  const pts: THREE.Vector3[] = [];
  const segs = 10;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = Math.PI * t;
    const jitter = i > 0 && i < segs ? (r() - 0.5) * 2.4 : 0;
    pts.push(new THREE.Vector3(Math.cos(ang) * half, Math.sin(ang) * height - 4, jitter));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = new THREE.TubeGeometry(curve, 36, span * 0.115, 12, false);
  const pos = tube.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const center = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const t = clamp(Math.floor(i / 13) / 36, 0, 1);
    curve.getPointAt(t, center);
    const dir = v.clone().sub(center);
    // flatten underside/top slightly and taper near crown
    const thick = 0.72 + Math.pow(Math.abs(t - 0.5) * 2, 1.4) * 0.85;
    const crag = 0.82 + Math.sin(v.x * 0.35 + seed) * 0.12 + Math.cos(v.y * 0.55 - v.z * 0.4) * 0.14;
    dir.x *= thick * crag;
    dir.y *= thick * 0.78 * crag;
    dir.z *= thick * 1.15 * crag;
    v.copy(center).add(dir);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  tube.computeVertexNormals();
  tube.computeBoundingBox();
  tube.computeBoundingSphere();
  const mat = std(0x884832, 0.94, 0.0, { flatShading: true, side: THREE.DoubleSide });
  const m = mesh(tube, mat, 0, 0, 0, root);
  m.castShadow = true;
  m.receiveShadow = true;
  m.frustumCulled = false;
  return root;
}

/* ---------------- COLLAPSED PARACHUTE & HEAT SHIELD ---------------- */
export function makeParachuteWreck() {
  const root = new THREE.Group();
  const r = rng(108);
  // scorched heat shield shell
  const shield = mesh(new THREE.SphereGeometry(3.2, 24, 10, 0, Math.PI * 2, 0, 0.65), std(0x4a352e, 0.86, 0.2, { side: THREE.DoubleSide }), -5.5, 0.1, 2.2, root);
  shield.rotation.set(Math.PI + 0.18, 0.4, 0.12);
  shield.frustumCulled = false;

  // billowing red-and-white striped entry parachute fabric
  const canopyTex = canvasTex(512, 256, (c) => {
    for (let i = 0; i < 16; i++) {
      c.fillStyle = i % 2 === 0 ? "#d9cfc2" : "#b84326";
      c.fillRect(i * 32, 0, 32, 256);
    }
    c.fillStyle = "rgba(120,60,30,0.35)";
    c.fillRect(0, 180, 512, 76);
  });
  const canopyG = new THREE.SphereGeometry(7.2, 24, 12, 0, Math.PI * 1.35, 0, Math.PI * 0.52);
  const cp = canopyG.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < cp.count; i++) {
    const x = cp.getX(i), y = cp.getY(i), z = cp.getZ(i);
    const wave = Math.sin(x * 0.7) * Math.cos(z * 0.65) * 0.55;
    cp.setXYZ(i, x * 1.15, Math.max(0.08, y * 0.28 + wave * 0.45), z * 1.0);
  }
  canopyG.computeVertexNormals();
  canopyG.computeBoundingBox();
  canopyG.computeBoundingSphere();
  const canopy = mesh(canopyG, std(0xffffff, 0.9, 0.0, { map: canopyTex, side: THREE.DoubleSide }), 5.5, 0.12, -2.5, root);
  canopy.rotation.y = 0.75;
  canopy.frustumCulled = false;

  // suspension cords
  const cordMat = std(0xc8bfb2, 0.85, 0.05);
  for (let i = 0; i < 5; i++) {
    const a = new THREE.Vector3(-4.2, 0.6, 1.5);
    const b = new THREE.Vector3(2.2 + r() * 4.5, 0.35 + r() * 0.6, -0.5 - r() * 3.5);
    setStrut(strut(cordMat, 0.03, root), a, b);
  }
  return root;
}

/* ---------------- CRYSTAL SPIRE ---------------- */
export function makeCrystalSpire(color: number, emissive: number, scale: number, seed: number) {
  const root = new THREE.Group();
  const r = rng(seed);
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    emissive,
    emissiveIntensity: 0.78,
    roughness: 0.14,
    metalness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    side: THREE.DoubleSide,
  });
  const baseMat = std(0x52464b, 0.92, 0.05, { flatShading: true });
  const rock = mesh(new THREE.DodecahedronGeometry(1.1 * scale, 0), baseMat, 0, 0.25 * scale, 0, root);
  rock.scale.set(1.25, 0.55, 1.15);
  const count = 4 + Math.floor(r() * 4);
  for (let i = 0; i < count; i++) {
    const h = (2.6 + r() * 4.2) * scale;
    const rad = (0.32 + r() * 0.38) * scale;
    const g = new THREE.ConeGeometry(rad, h, 6);
    g.translate(0, h * 0.45, 0);
    const m = mesh(g, mat, (r() - 0.5) * 1.4 * scale, 0.1 * scale, (r() - 0.5) * 1.4 * scale, root);
    m.rotation.set((r() - 0.5) * 0.55, r() * Math.PI, (r() - 0.5) * 0.55);
  }
  return root;
}

/* ---------------- GEYSER VENT MOUND ---------------- */
export function makeGeyserVent(seed: number) {
  const root = new THREE.Group();
  const r = rng(seed);
  const mineral = std(0x6c5952, 0.88, 0.08, { flatShading: true });
  const crust = std(0xb8c4cc, 0.65, 0.05, { flatShading: true });
  const cone = mesh(cyl(1.4, 3.8, 1.9, 10), mineral, 0, 0.5, 0, root);
  cone.rotation.y = r() * Math.PI;
  mesh(cyl(0.95, 1.75, 1.15, 9), crust, 0, 1.15, 0, root);
  const core = std(0x182834, 0.3, 0.2, { emissive: 0x4ad8ff, emissiveIntensity: 1.5 });
  mesh(cyl(0.75, 0.75, 0.3, 12), core, 0, 1.65, 0, root);
  return root;
}

/* ---------------- TRAIL MARKER PYLON ---------------- */
export function makeTrailMarker() {
  const root = new THREE.Group();
  mesh(cyl(0.18, 0.26, 0.35, 6), std(0x463a35, 0.9, 0.1), 0, 0.15, 0, root);
  mesh(cyl(0.05, 0.07, 1.75, 6), std(0xb8bcc4, 0.45, 0.75), 0, 1.0, 0, root);
  mesh(box(0.28, 0.16, 0.06), std(0xd8621e, 0.45, 0.2), 0, 1.45, 0, root);
  const cap = std(0x221508, 0.3, 0.1, { emissive: 0xffaa44, emissiveIntensity: 2.2 });
  mesh(sph(0.1, 8, 8), cap, 0, 1.95, 0, root);
  return root;
}

/* ---------------- STARSHIP LANDING PAD ---------------- */
export function makeLandingPad() {
  const root = new THREE.Group();
  const base = mesh(cyl(13.5, 15.6, 1.2, 32), std(0x4a423d, 0.92, 0.08), 0, -0.25, 0, root);
  base.receiveShadow = true;
  const ringMat = std(0xd88824, 0.55, 0.25, { emissive: 0xff8a20, emissiveIntensity: 0.75 });
  const r1 = mesh(new THREE.TorusGeometry(11.6, 0.18, 8, 48), ringMat, 0, 0.36, 0, root);
  r1.rotation.x = Math.PI / 2;
  const lightMat = std(0x221100, 0.25, 0.1, { emissive: 0xff9a33, emissiveIntensity: 3.0 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    mesh(cyl(0.22, 0.28, 0.45, 8), std(0x2c2e34, 0.6, 0.6), Math.cos(a) * 13.0, 0.3, Math.sin(a) * 13.0, root);
    mesh(sph(0.16, 8, 8), lightMat, Math.cos(a) * 13.0, 0.6, Math.sin(a) * 13.0, root);
  }
  return root;
}

/* ---------------- SCOUT HELICOPTER DRONE (LUMA) ---------------- */
export interface DroneModel {
  root: THREE.Group;
  rotorA: THREE.Group;
  rotorB: THREE.Group;
  eye: THREE.MeshStandardMaterial;
}

export function makeDrone(): DroneModel {
  const root = new THREE.Group();
  const gold = std(0xd8a23c, 0.28, 0.92);
  const dark = std(0x22252a, 0.48, 0.7);
  const alu = std(0xbcc0c8, 0.35, 0.85);

  mesh(box(0.52, 0.36, 0.52), gold, 0, 0, 0, root);
  mesh(box(0.46, 0.08, 0.46), dark, 0, 0.2, 0, root);
  mesh(cyl(0.04, 0.04, 0.58, 8), alu, 0, 0.44, 0, root);
  // tiny solar panel wing atop mast
  mesh(box(0.85, 0.03, 0.32), std(0xffffff, 0.28, 0.55, { map: solarTex() }), 0, 0.74, 0, root);

  const rotorA = new THREE.Group();
  rotorA.position.y = 0.54;
  mesh(box(2.1, 0.025, 0.14), dark, 0, 0, 0, rotorA);
  root.add(rotorA);

  const rotorB = new THREE.Group();
  rotorB.position.y = 0.62;
  mesh(box(2.1, 0.025, 0.14), dark, 0, 0, 0, rotorB);
  rotorB.rotation.y = Math.PI / 2;
  root.add(rotorB);

  // 4 carbon landing legs
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    setStrut(strut(dark, 0.022, root), new THREE.Vector3(Math.cos(a) * 0.22, -0.1, Math.sin(a) * 0.22), new THREE.Vector3(Math.cos(a) * 0.6, -0.58, Math.sin(a) * 0.6));
  }

  // glowing sensor eye
  const eye = std(0x062028, 0.15, 0.5, { emissive: 0x35ffcf, emissiveIntensity: 3.2 });
  mesh(sph(0.11, 12, 10), eye, 0, -0.05, 0.27, root);
  return { root, rotorA, rotorB, eye };
}

/* ---------------- AUTONOMOUS CARGO / FIELD BOT ---------------- */
export interface CargoBotModel {
  root: THREE.Group;
  wheels: THREE.Mesh[];
  lamp: THREE.MeshStandardMaterial;
  eye: THREE.MeshStandardMaterial;
  arms: THREE.Group;
}

export function makeCargoBot(accent = 0xd88824, online = true): CargoBotModel {
  const root = new THREE.Group();
  const white = std(0xe0dbd2, 0.52, 0.22);
  const acc = std(accent, 0.48, 0.28);
  const dark = std(0x282b30, 0.6, 0.65);

  mesh(box(1.15, 0.68, 1.35), white, 0, 0.68, 0, root);
  mesh(box(1.22, 0.18, 1.4), acc, 0, 0.88, 0, root);
  mesh(box(0.88, 0.34, 0.65), dark, 0, 1.15, -0.15, root);

  const eye = std(0x0a1420, 0.1, 0.8, {
    emissive: online ? 0x38ffcf : 0xff3b22,
    emissiveIntensity: online ? 2.4 : 1.6,
  });
  mesh(box(0.66, 0.14, 0.08), eye, 0, 0.72, 0.7, root);

  // articulated lifting arms
  const arms = new THREE.Group();
  arms.position.set(0, 0.65, 0.45);
  for (const s of [-1, 1]) {
    mesh(box(0.1, 0.12, 0.78), acc, s * 0.64, 0, 0.28, arms);
    mesh(box(0.12, 0.16, 0.2), dark, s * 0.64, 0, 0.7, arms);
  }
  root.add(arms);

  // beacon mast
  mesh(cyl(0.03, 0.035, 0.65, 8), dark, -0.35, 1.5, -0.35, root);
  const lamp = std(0x111111, 0.25, 0.2, {
    emissive: online ? 0x35e8c0 : 0xff4520,
    emissiveIntensity: online ? 2.6 : 4.0,
  });
  mesh(sph(0.11, 10, 8), lamp, -0.35, 1.88, -0.35, root);

  // 4 rugged wheels
  const wheelG = cyl(0.3, 0.3, 0.22, 16);
  wheelG.rotateZ(Math.PI / 2);
  const wheels: THREE.Mesh[] = [];
  for (const x of [-0.68, 0.68])
    for (const z of [-0.46, 0.46]) {
      const w = mesh(wheelG, dark, x, 0.3, z, root);
      wheels.push(w);
    }

  return { root, wheels, lamp, eye, arms };
}

/* ---------------- PATROL SENTINEL DRONE ---------------- */
export interface SentinelModel {
  root: THREE.Group;
  ring: THREE.Group;
  eye: THREE.MeshStandardMaterial;
  cone: THREE.MeshBasicMaterial;
}

export function makeSentinelBot(): SentinelModel {
  const root = new THREE.Group();
  const shell = std(0x3a3d45, 0.38, 0.82);
  const white = std(0xd8d5cf, 0.5, 0.28);
  const dark = std(0x181a1f, 0.55, 0.7);

  mesh(sph(1.15, 20, 14), shell, 0, 0, 0, root).scale.set(1.2, 0.68, 1.2);
  mesh(new THREE.TorusGeometry(1.55, 0.14, 10, 28), white, 0, 0, 0, root).rotation.x = Math.PI / 2;

  const ring = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    mesh(cyl(0.28, 0.34, 0.35, 12), dark, Math.cos(a) * 1.65, -0.15, Math.sin(a) * 1.65, ring);
    mesh(cyl(0.18, 0.18, 0.08, 12), std(0x201010, 0.2, 0.1, { emissive: 0xff6a28, emissiveIntensity: 3 }), Math.cos(a) * 1.65, -0.34, Math.sin(a) * 1.65, ring);
  }
  root.add(ring);

  const eye = std(0x200000, 0.1, 0.6, { emissive: 0xff2b2b, emissiveIntensity: 4.5 });
  mesh(sph(0.42, 16, 12), eye, 0, -0.1, 1.15, root);

  const cone = new THREE.MeshBasicMaterial({
    color: 0xff2a2a,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const coneMesh = new THREE.Mesh(new THREE.ConeGeometry(4.5, 10.5, 20, 1, true), cone);
  coneMesh.position.set(0, -5.2, 0);
  root.add(coneMesh);

  return { root, ring, eye, cone };
}

/* ---------------- STARSHIP INTERIOR CABIN ---------------- */
export type ShipId = "hope" | "ares2" | "ares3";

export interface InteriorStation {
  id: "exit" | "console" | "holo" | "charge";
  x: number;
  z: number;
  r: number;
  label: string;
}

export interface StarshipInterior {
  scene: THREE.Scene;
  globe: THREE.Group;
  ringGlow: THREE.MeshStandardMaterial;
  stations: InteriorStation[];
  shipName: string;
  role: string;
  chargeSpot: THREE.MeshStandardMaterial;
}

function marsViewportTex(accentHex: string) {
  return canvasTex(1024, 512, (c) => {
    const sky = c.createLinearGradient(0, 0, 0, 320);
    sky.addColorStop(0, "#10080a");
    sky.addColorStop(0.45, "#421e17");
    sky.addColorStop(0.85, "#b65a34");
    sky.addColorStop(1, "#e69a63");
    c.fillStyle = sky;
    c.fillRect(0, 0, 1024, 512);

    // faint stars high above horizon
    const r = rng(91);
    for (let i = 0; i < 160; i++) {
      const a = 0.25 + r() * 0.65;
      c.fillStyle = `rgba(255,244,230,${a})`;
      c.fillRect(r() * 1024, r() * 155, r() > 0.88 ? 2 : 1, r() > 0.88 ? 2 : 1);
    }

    // small Martian sun + haze halo
    const sun = c.createRadialGradient(690, 215, 6, 690, 215, 130);
    sun.addColorStop(0, "rgba(255,245,220,0.95)");
    sun.addColorStop(0.2, "rgba(255,190,120,0.45)");
    sun.addColorStop(1, "rgba(255,120,60,0)");
    c.fillStyle = sun;
    c.fillRect(540, 80, 300, 270);

    // distant layered ridges
    const ridge = (yBase: number, amp: number, col: string, seed: number) => {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(0, 512);
      for (let x = 0; x <= 1024; x += 16) {
        const y = yBase + Math.sin(x * 0.011 + seed) * amp + Math.cos(x * 0.029 - seed * 2) * (amp * 0.45);
        c.lineTo(x, y);
      }
      c.lineTo(1024, 512);
      c.closePath();
      c.fill();
    };
    ridge(285, 22, "#7f3822", 1.1);
    ridge(328, 18, "#5d2718", 2.7);
    ridge(378, 14, "#3b170f", 4.3);

    // subtle cockpit HUD grid ticks on viewport glass
    c.strokeStyle = accentHex;
    c.globalAlpha = 0.22;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(80, 290);
    c.lineTo(944, 290);
    c.stroke();
    c.globalAlpha = 1;
  });
}

function screenTex(title: string, lines: string[], accent: string) {
  return canvasTex(512, 256, (c) => {
    c.fillStyle = "#08131d";
    c.fillRect(0, 0, 512, 256);
    c.strokeStyle = accent;
    c.lineWidth = 5;
    c.strokeRect(10, 10, 492, 236);
    c.fillStyle = accent;
    c.font = "bold 28px monospace";
    c.fillText(title, 28, 52);
    c.fillRect(28, 66, 456, 3);
    c.fillStyle = "#d8f0ff";
    c.font = "20px monospace";
    lines.forEach((ln, i) => c.fillText(ln, 28, 108 + i * 32));
    // decorative mini bar chart
    for (let i = 0; i < 8; i++) {
      const h = 18 + ((i * 23) % 44);
      c.fillStyle = i % 3 === 0 ? accent : "#307090";
      c.fillRect(310 + i * 22, 220 - h, 14, h);
    }
  });
}

export function makeStarshipInterior(shipId: ShipId): StarshipInterior {
  const cfg = {
    hope: {
      name: "ARES HOPE",
      role: "Command & Ascent Vessel",
      accent: 0xff8a30,
      accentHex: "#ff8a30",
      screenTitle: "ARES HOPE · BRIDGE",
      lines: ["PROP: METHALOX", "HAB: 101.3 kPa OK", "CREW: READY", "ROUTE: EARTH RETURN"],
    },
    ares2: {
      name: "ARES II",
      role: "Cargo & Robotics Transport",
      accent: 0x30e8a8,
      accentHex: "#30e8a8",
      screenTitle: "ARES II · CARGO",
      lines: ["BOTS: 3 FIELD UNITS", "SOLAR: +25% GRID", "CARGO: NOMINAL", "PAD: WEST SECTOR"],
    },
    ares3: {
      name: "ARES III",
      role: "Rescue & Thruster Vessel",
      accent: 0x40c8ff,
      accentHex: "#40c8ff",
      screenTitle: "ARES III · RESCUE",
      lines: ["MEDBAY: STANDBY", "CELLS: +28% BOOST", "ORBIT: LOCKED", "PAD: EAST SECTOR"],
    },
  }[shipId];

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x10141c);
  scene.fog = new THREE.FogExp2(0x10141c, 0.035);

  const hullMat = std(0x303642, 0.62, 0.52, { side: THREE.DoubleSide });
  const ribMat = std(0x7c8492, 0.36, 0.78);
  const deckMat = std(0x232832, 0.72, 0.35);
  const panelWhite = std(0xd8d6d0, 0.55, 0.18);
  const darkMat = std(0x181c24, 0.5, 0.65);
  const ringGlow = std(0x0b1620, 0.2, 0.2, { emissive: cfg.accent, emissiveIntensity: 2.2 });
  const warmLight = std(0x201810, 0.25, 0.1, { emissive: 0xffe4c4, emissiveIntensity: 2.4 });

  // studio-style interior lighting
  scene.add(new THREE.HemisphereLight(0xa8c8ff, 0x403028, 1.05));
  const topLight = new THREE.PointLight(0xfff0dd, 36, 20, 1.2);
  topLight.position.set(0, 5.4, 0);
  scene.add(topLight);
  const frontLight = new THREE.PointLight(cfg.accent, 22, 16, 1.3);
  frontLight.position.set(0, 2.8, -3.5);
  scene.add(frontLight);
  const exitLight = new THREE.PointLight(0x38ff9a, 16, 12, 1.4);
  exitLight.position.set(0, 2.7, 4.4);
  scene.add(exitLight);

  const R = 5.6;
  const H = 6.6;

  // circular deck floor with metallic radial markings
  const floorTex = canvasTex(512, 512, (c) => {
    c.fillStyle = "#262c36";
    c.fillRect(0, 0, 512, 512);
    c.strokeStyle = "#3a4352";
    c.lineWidth = 3;
    for (let i = 0; i < 512; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i, 512);
      c.stroke();
      c.beginPath();
      c.moveTo(0, i);
      c.lineTo(512, i);
      c.stroke();
    }
    c.strokeStyle = cfg.accentHex;
    c.globalAlpha = 0.35;
    c.lineWidth = 5;
    c.beginPath();
    c.arc(256, 256, 180, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 1;
  });
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(R + 0.15, 48),
    std(0xffffff, 0.72, 0.28, { map: floorTex }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.frustumCulled = false;
  scene.add(floor);

  // glowing deck walkway strip leading from airlock to bridge
  mesh(box(0.14, 0.02, 7.6), ringGlow, -0.58, 0.015, 0.6, scene);
  mesh(box(0.14, 0.02, 7.6), ringGlow, 0.58, 0.015, 0.6, scene);

  // outer cylindrical cabin wall (DoubleSide so nothing ever vanishes)
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(R, R, H, 40, 1, true), hullMat);
  wall.position.y = H / 2;
  wall.frustumCulled = false;
  scene.add(wall);

  // domed pressure ceiling
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(R, 36, 16, 0, Math.PI * 2, 0, Math.PI / 2),
    panelWhite,
  );
  dome.material.side = THREE.DoubleSide;
  dome.scale.y = 0.42;
  dome.position.y = H;
  dome.frustumCulled = false;
  scene.add(dome);

  // structural aluminum ribs & illuminated ring lights
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const rib = mesh(box(0.24, H, 0.28), ribMat, Math.sin(a) * (R - 0.12), H / 2, Math.cos(a) * (R - 0.12), scene);
    rib.rotation.y = a;
  }
  const ring1 = mesh(new THREE.TorusGeometry(R - 0.18, 0.08, 10, 48), ringGlow, 0, 4.9, 0, scene);
  ring1.rotation.x = Math.PI / 2;
  const ring2 = mesh(new THREE.TorusGeometry(3.2, 0.07, 8, 40), warmLight, 0, 7.55, 0, scene);
  ring2.rotation.x = Math.PI / 2;

  // curved observation viewport overlooking Mars landscape
  const vpTex = marsViewportTex(cfg.accentHex);
  const vp = new THREE.Mesh(
    new THREE.CylinderGeometry(R - 0.22, R - 0.22, 2.35, 36, 1, true, Math.PI - 0.92, 1.84),
    new THREE.MeshBasicMaterial({ map: vpTex, side: THREE.DoubleSide }),
  );
  vp.position.y = 3.05;
  vp.frustumCulled = false;
  scene.add(vp);
  // window frame mullions
  for (const ang of [-0.92, -0.31, 0.31, 0.92]) {
    const a = Math.PI + ang;
    const m = mesh(box(0.18, 2.55, 0.22), darkMat, Math.sin(a) * (R - 0.28), 3.05, Math.cos(a) * (R - 0.28), scene);
    m.rotation.y = a;
  }
  // overhead ship nameplate
  const sign = label(cfg.name, 3.6, 0.62, cfg.accentHex, "#0c1118");
  sign.position.set(0, 4.7, -(R - 0.42));
  scene.add(sign);

  // command console desk + 3 angled displays + pilot seats
  const desk = new THREE.Group();
  desk.position.set(0, 0, -4.1);
  mesh(box(4.8, 0.95, 1.15), darkMat, 0, 0.48, 0, desk);
  mesh(box(5.0, 0.12, 1.28), ribMat, 0, 0.98, 0, desk);
  const scrTex = screenTex(cfg.screenTitle, cfg.lines, cfg.accentHex);
  const scrMat = std(0xffffff, 0.2, 0.1, {
    map: scrTex,
    emissive: 0xffffff,
    emissiveMap: scrTex,
    emissiveIntensity: 0.95,
    side: THREE.DoubleSide,
  });
  for (const s of [-1, 0, 1]) {
    const m = mesh(new THREE.PlaneGeometry(1.38, 0.7), scrMat, s * 1.52, 1.42, -0.18, desk);
    m.rotation.set(-0.22, -s * 0.22, 0);
  }
  // control levers / joysticks
  for (const s of [-0.6, 0.6]) {
    mesh(cyl(0.03, 0.04, 0.34, 8), ribMat, s, 1.18, 0.24, desk);
    mesh(sph(0.06, 10, 8), ringGlow, s, 1.36, 0.24, desk);
  }
  scene.add(desk);

  // 3 pilot seats flanking walkway
  for (const sx of [-1.75, 1.75]) {
    const chair = new THREE.Group();
    chair.position.set(sx, 0, -2.75);
    mesh(cyl(0.28, 0.36, 0.46, 12), darkMat, 0, 0.23, 0, chair);
    mesh(box(0.68, 0.14, 0.62), deckMat, 0, 0.5, 0, chair);
    const back = mesh(box(0.68, 0.95, 0.14), panelWhite, 0, 0.98, 0.28, chair);
    back.rotation.x = -0.12;
    mesh(box(0.62, 0.12, 0.16), ringGlow, 0, 1.46, 0.32, chair);
    scene.add(chair);
  }

  // central holographic Mars table + rotating globe
  const holo = new THREE.Group();
  holo.position.set(0, 0, 0.15);
  mesh(cyl(0.88, 1.05, 0.92, 24), darkMat, 0, 0.46, 0, holo);
  const hRing = mesh(new THREE.TorusGeometry(0.9, 0.045, 8, 36), ringGlow, 0, 0.94, 0, holo);
  hRing.rotation.x = Math.PI / 2;
  const globe = new THREE.Group();
  globe.position.set(0, 1.62, 0);
  const marsTex = canvasTex(512, 256, (c) => {
    c.fillStyle = "#c05b2e";
    c.fillRect(0, 0, 512, 256);
    const r = rng(7);
    for (let i = 0; i < 90; i++) {
      c.fillStyle = r() > 0.45 ? "rgba(90,32,16,0.45)" : "rgba(235,165,110,0.35)";
      c.beginPath();
      c.arc(r() * 512, r() * 256, 8 + r() * 26, 0, Math.PI * 2);
      c.fill();
    }
    // polar ice caps
    c.fillStyle = "rgba(225,240,255,0.72)";
    c.fillRect(0, 0, 512, 18);
    c.fillRect(0, 238, 512, 18);
  });
  mesh(
    sph(0.46, 28, 18),
    new THREE.MeshBasicMaterial({ map: marsTex, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false }),
    0, 0, 0, globe,
  );
  const orbitRing = mesh(new THREE.TorusGeometry(0.68, 0.015, 6, 48), ringGlow, 0, 0, 0, globe);
  orbitRing.rotation.set(1.15, 0.3, 0);
  holo.add(globe);
  scene.add(holo);

  // left bay: Recharge & Maintenance Dock
  const chargeSpot = std(0x051f18, 0.2, 0.2, { emissive: 0x30ffaa, emissiveIntensity: 2.5 });
  const dock = new THREE.Group();
  dock.position.set(-4.35, 0, 0.6);
  dock.rotation.y = Math.PI / 2;
  mesh(box(2.8, 2.7, 0.85), darkMat, 0, 1.35, 0, dock);
  for (let i = -1; i <= 1; i++) {
    mesh(box(0.55, 1.5, 0.22), chargeSpot, i * 0.78, 1.35, 0.42, dock);
  }
  const cLabel = label("RECHARGE & REPAIR", 2.3, 0.38, "#30ffaa", "#091814");
  cLabel.position.set(0, 2.42, 0.46);
  dock.add(cLabel);
  scene.add(dock);

  // right bay: Ship-Specific Equipment Rack (Hydroponics / Bot Rack / Medbay)
  const bay = new THREE.Group();
  bay.position.set(4.35, 0, 0.6);
  bay.rotation.y = -Math.PI / 2;
  mesh(box(2.8, 2.7, 0.85), panelWhite, 0, 1.35, 0, bay);
  const bayGlow = std(0x091820, 0.25, 0.15, {
    emissive: shipId === "hope" ? 0x45d860 : shipId === "ares2" ? 0xffb830 : 0x45c8ff,
    emissiveIntensity: 1.9,
  });
  for (let i = -1; i <= 1; i++) {
    mesh(box(0.62, 0.55, 0.24), bayGlow, i * 0.8, 1.05, 0.42, bay);
    mesh(box(0.62, 0.55, 0.24), bayGlow, i * 0.8, 1.78, 0.42, bay);
  }
  const bayTitle = shipId === "hope" ? "HYDROPONICS" : shipId === "ares2" ? "BOT BAY STORAGE" : "MED & THRUSTER BAY";
  const bLabel = label(bayTitle, 2.35, 0.38, cfg.accentHex, "#0c1118");
  bLabel.position.set(0, 2.42, 0.46);
  bay.add(bLabel);
  scene.add(bay);

  // cargo crates tucked along rear flanks
  for (const [cx, cz, col] of [[-2.9, 3.3, 0xd87a24], [-3.5, 2.4, 0x3b4554], [2.95, 3.1, 0x3b4554], [3.55, 2.2, cfg.accent]]) {
    mesh(box(0.85, 0.68, 0.78), std(col, 0.58, 0.3), cx, 0.34, cz, scene).rotation.y = cx * 0.2;
  }

  // rear Airlock Hatch (Exit to Mars!)
  const airlock = new THREE.Group();
  airlock.position.set(0, 0, R - 0.35);
  airlock.rotation.y = Math.PI;
  mesh(box(2.8, 3.4, 0.42), ribMat, 0, 1.7, 0, airlock);
  mesh(box(2.1, 2.85, 0.25), darkMat, 0, 1.48, 0.16, airlock);
  mesh(box(0.12, 2.6, 0.08), std(0x052010, 0.2, 0.1, { emissive: 0x35ff8a, emissiveIntensity: 2.6 }), -0.95, 1.48, 0.28, airlock);
  mesh(box(0.12, 2.6, 0.08), std(0x052010, 0.2, 0.1, { emissive: 0x35ff8a, emissiveIntensity: 2.6 }), 0.95, 1.48, 0.28, airlock);
  const exitSign = label("EXIT TO MARS", 2.2, 0.44, "#40ff98", "#071a10");
  exitSign.position.set(0, 3.18, 0.28);
  airlock.add(exitSign);
  scene.add(airlock);

  const stations: InteriorStation[] = [
    { id: "exit", x: 0, z: 3.8, r: 1.9, label: "Exit to Mars" },
    { id: "console", x: 0, z: -2.8, r: 2.0, label: `Inspect ${cfg.name} bridge console` },
    { id: "holo", x: 0, z: 0.15, r: 2.2, label: "Scan Mars mission holo-globe" },
    { id: "charge", x: -3.2, z: 0.6, r: 1.9, label: "Recharge & repair Spark (100%)" },
  ];

  return { scene, globe, ringGlow, stations, shipName: cfg.name, role: cfg.role, chargeSpot };
}
