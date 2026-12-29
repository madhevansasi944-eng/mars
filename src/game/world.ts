import { rng, fbm, vnoise, clamp, lerp, smooth } from "./noise";

export const HALF = 2000;
export const WORLD = HALF * 2;

export const SITES = {
  base: { x: 0, z: 0 },
  starship: { x: 34, z: -46 },
  starship2: { x: -78, z: -56 },
  starship3: { x: 96, z: 24 },
  samples: [
    { x: 250, z: -190 },
    { x: -360, z: -140 },
    { x: 130, z: 430 },
  ],
  relays: [
    { x: -500, z: -460, name: "Sentinel Relay" },
    { x: 560, z: 160, name: "Ridge Relay" },
    { x: -340, z: 860, name: "Dune Relay" },
  ],
  lostBots: [
    { x: -640, z: -120, name: "Bolt-7" },
    { x: 420, z: 680, name: "Kip-4" },
    { x: 180, z: -690, name: "Milo-9" },
  ],
  crash: { x: 1020, z: -560 },
  chute: { x: -820, z: 260 },
  pip: { x: -720, z: 540 },
  okafor: { x: 900, z: 778 },
  ice: { x: -920, z: -1100 },
  pods: [
    { x: 520, z: -620 },
    { x: -1250, z: 80 },
    { x: 180, z: 1230 },
    { x: 1150, z: -900 },
  ],
};

export const SENTINELS: { cx: number; cz: number; r: number; speed: number; phase: number }[] = [
  { cx: 990, cz: -520, r: 46, speed: 0.42, phase: 0.0 },
  { cx: 1080, cz: -590, r: 58, speed: -0.34, phase: 2.1 },
  { cx: 880, cz: -560, r: 42, speed: 0.38, phase: 4.2 },
];

export const VENTS: { x: number; z: number; period: number; offset: number; power: number }[] = [
  { x: 880, z: -460, period: 7.5, offset: 0.0, power: 1.0 },
  { x: 960, z: -410, period: 6.2, offset: 2.1, power: 0.85 },
  { x: 1090, z: -440, period: 8.4, offset: 4.3, power: 1.1 },
  { x: 940, z: -670, period: 6.9, offset: 1.5, power: 0.9 },
  { x: 1120, z: -650, period: 9.0, offset: 3.4, power: 1.15 },
  { x: 780, z: -580, period: 7.8, offset: 5.0, power: 0.95 },
  { x: 1180, z: -510, period: 6.4, offset: 0.8, power: 1.0 },
  { x: -840, z: -980, period: 10.5, offset: 2.6, power: 0.7 },
  { x: -1020, z: -1040, period: 11.2, offset: 6.1, power: 0.75 },
];

export const ARCHES: { x: number; z: number; yaw: number; span: number; height: number; seed: number }[] = [
  { x: 380, z: 750, yaw: 0.42, span: 44, height: 22, seed: 3 },
  { x: 1120, z: 680, yaw: 1.12, span: 48, height: 24, seed: 7 },
  { x: -640, z: -340, yaw: -0.5, span: 36, height: 18, seed: 11 },
  { x: -920, z: 20, yaw: 0.25, span: 40, height: 19, seed: 17 },
  { x: 660, z: -420, yaw: 0.8, span: 38, height: 20, seed: 23 },
  { x: -600, z: -860, yaw: -0.35, span: 46, height: 23, seed: 29 },
  { x: 120, z: 980, yaw: 0.15, span: 34, height: 17, seed: 31 },
];

export const RAMPS: { x: number; z: number; yaw: number; len: number; width: number; h: number }[] = [
  { x: -120, z: 180, yaw: -0.55, len: 28, width: 12, h: 4.5 },
  { x: 240, z: 260, yaw: 0.9, len: 32, width: 14, h: 5.2 },
  { x: -700, z: -10, yaw: -1.1, len: 36, width: 16, h: 6.4 },
  { x: 420, z: -260, yaw: 0.4, len: 30, width: 13, h: 5.0 },
  { x: -100, z: 720, yaw: 0.1, len: 30, width: 14, h: 4.8 },
  { x: 740, z: 540, yaw: 0.65, len: 28, width: 12, h: 4.5 },
];

export const CANYON: [number, number][] = [
  [200, 640],
  [520, 830],
  [900, 778],
  [1200, 620],
  [1420, 260],
  [1700, 150],
];

interface Crater { x: number; z: number; r: number; d: number }
const craters: Crater[] = [];
const CELL = 250;
const grid = new Map<number, Crater[]>();
const key = (i: number, j: number) => i * 1000 + j;

function addCrater(c: Crater) {
  craters.push(c);
  const R = c.r * 1.7;
  for (let i = Math.floor((c.x - R) / CELL); i <= Math.floor((c.x + R) / CELL); i++)
    for (let j = Math.floor((c.z - R) / CELL); j <= Math.floor((c.z + R) / CELL); j++) {
      const k = key(i, j);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(c);
    }
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax;
  const dz = bz - az;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz), 0, 1);
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

export function canyonDist(x: number, z: number) {
  if (x < 60 || z < 0 || x > 1850 || z > 980) return 1e9;
  let d = 1e9;
  for (let i = 0; i < CANYON.length - 1; i++) {
    const a = CANYON[i];
    const b = CANYON[i + 1];
    d = Math.min(d, segDist(x, z, a[0], a[1], b[0], b[1]));
  }
  return d;
}

export function calderaAmount(x: number, z: number) {
  const d = Math.hypot(x - SITES.crash.x, z - SITES.crash.z);
  if (d > 380) return 0;
  return 1 - smooth(120, 380, d);
}

const MESAS = [
  { x: -520, z: -620, r: 90, h: 46 },
  { x: -380, z: -720, r: 50, h: 30 },
  { x: 700, z: 250, r: 110, h: 55 },
  { x: -1300, z: 900, r: 170, h: 80 },
  { x: 850, z: -350, r: 70, h: 38 },
  { x: -150, z: -950, r: 100, h: 42 },
  { x: 1500, z: 1300, r: 190, h: 95 },
  { x: -1150, z: -380, r: 95, h: 52 },
  { x: 400, z: 1380, r: 120, h: 60 },
];

function rawHeight(x: number, z: number) {
  let h = (fbm(x / 620 + 7.3, z / 620 + 2.1, 4) - 0.47) * 85;
  h += (fbm(x / 130 + 31, z / 130 + 17, 3) - 0.45) * 11;
  h += (vnoise(x / 24, z / 24) - 0.5) * 1.3;
  h += (vnoise(x / 9 + 40, z / 9) - 0.5) * 0.35;

  // dune field (south-west)
  const dm = 1 - smooth(280, 620, Math.hypot(x + 900, z - 100));
  if (dm > 0) {
    const w = fbm(x / 160, z / 160, 3) * 9;
    const s = Math.sin((x * 0.8 + z * 0.35) / 14 + w);
    h += Math.pow(1 - Math.abs(s), 1.8) * 4.2 * dm;
  }

  // volcanic caldera ridges around the north-east crash basin
  const cal = calderaAmount(x, z);
  if (cal > 0) {
    const d = Math.hypot(x - SITES.crash.x, z - SITES.crash.z);
    const rim = Math.exp(-((d - 280) * (d - 280)) / 6500);
    h += rim * 18 - cal * 9 + Math.sin(fbm(x / 48, z / 48, 3) * 8) * cal * 1.6;
  }

  // mesas
  for (const m of MESAS) {
    const dx = x - m.x;
    const dz = z - m.z;
    if (Math.abs(dx) > m.r * 1.8 || Math.abs(dz) > m.r * 1.8) continue;
    const d = Math.hypot(dx, dz) + (fbm(x / 40, z / 40, 3) - 0.45) * m.r * 0.7;
    const t = 1 - smooth(m.r * 0.72, m.r * 1.08, d);
    if (t > 0) {
      const terr = t + Math.sin(t * Math.PI * 6) * 0.035;
      h += terr * m.h + t * (vnoise(x / 17, z / 17) - 0.5) * 4;
    }
  }

  // natural basalt jump ramps for low-gravity airtime
  for (const rp of RAMPS) {
    const dx = x - rp.x;
    const dz = z - rp.z;
    if (Math.abs(dx) > rp.len || Math.abs(dz) > rp.len) continue;
    const cs = Math.cos(rp.yaw);
    const sn = Math.sin(rp.yaw);
    const u = dx * sn + dz * cs; // forward along ramp
    const v = dx * cs - dz * sn; // sideways
    if (Math.abs(v) > rp.width * 0.75 || u < -rp.len * 0.6 || u > rp.len * 0.55) continue;
    const wMask = 1 - smooth(rp.width * 0.38, rp.width * 0.72, Math.abs(v));
    if (u <= rp.len * 0.38) {
      const f = smooth(-rp.len * 0.55, rp.len * 0.38, u);
      h += Math.pow(f, 1.55) * rp.h * wMask;
    } else {
      const drop = 1 - smooth(rp.len * 0.38, rp.len * 0.54, u);
      h += drop * rp.h * wMask;
    }
  }

  // craters
  const list = grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
  if (list)
    for (const c of list) {
      const d = Math.hypot(x - c.x, z - c.z) / c.r;
      if (d > 1.7) continue;
      if (d < 1) h -= c.d * (1 - smooth(0.35, 1, d));
      h += c.d * 0.32 * Math.exp(-((d - 1.04) * (d - 1.04)) / 0.045);
    }

  // great canyon
  const cd = canyonDist(x, z);
  if (cd < 130) {
    const ends = smooth(200, 520, x) * (1 - smooth(1400, 1700, x));
    const wall = 1 - smooth(22, 92, cd + (fbm(x / 35, z / 35, 3) - 0.45) * 26);
    h -= 34 * ends * (wall + Math.sin(wall * Math.PI * 7) * 0.025);
  }

  // border mountain range
  const e = Math.max(Math.abs(x), Math.abs(z)) + (fbm(x / 210, z / 210, 3) - 0.45) * 260;
  if (e > 1700) {
    const t = smooth(1700, 2050, e);
    const ridge = 1 - Math.abs(fbm(x / 260 + 90, z / 260 + 4, 4) * 2 - 0.95);
    h += t * (60 + ridge * ridge * 210);
  }
  return h;
}

const flats: { x: number; z: number; r: number; h: number }[] = [];

function init() {
  const r = rng(1997);
  const keepOut = [
    { ...SITES.base, r: 175 },
    { ...SITES.starship2, r: 45 },
    { ...SITES.starship3, r: 45 },
    ...SITES.samples.map((s) => ({ ...s, r: 40 })),
    ...SITES.relays.map((s) => ({ ...s, r: 45 })),
    ...SITES.lostBots.map((s) => ({ ...s, r: 32 })),
    { ...SITES.crash, r: 90 },
    { ...SITES.chute, r: 45 },
    { ...SITES.pip, r: 50 },
    { ...SITES.okafor, r: 90 },
    { ...SITES.ice, r: 260 },
    ...SITES.pods.map((s) => ({ ...s, r: 40 })),
  ];
  let n = 0;
  while (n < 380) {
    const big = r();
    const rad = big > 0.97 ? 90 + r() * 110 : big > 0.8 ? 30 + r() * 45 : 8 + r() * 18;
    const x = (r() - 0.5) * 3700;
    const z = (r() - 0.5) * 3700;
    if (keepOut.some((k) => Math.hypot(k.x - x, k.z - z) < k.r + rad * 1.3)) continue;
    addCrater({ x, z, r: rad, d: rad * (rad > 80 ? 0.12 : 0.17) });
    n++;
  }
  addCrater({ x: SITES.ice.x, z: SITES.ice.z, r: 210, d: 30 });
  addCrater({ x: SITES.crash.x, z: SITES.crash.z, r: 38, d: 6 });

  const addFlat = (x: number, z: number, rad: number) => flats.push({ x, z, r: rad, h: rawHeight(x, z) });
  addFlat(0, 0, 125);
  addFlat(SITES.starship2.x, SITES.starship2.z, 26);
  addFlat(SITES.starship3.x, SITES.starship3.z, 26);
  for (const s of SITES.samples) addFlat(s.x, s.z, 12);
  for (const s of SITES.relays) addFlat(s.x, s.z, 16);
  for (const s of SITES.lostBots) addFlat(s.x, s.z, 11);
  addFlat(SITES.crash.x, SITES.crash.z, 14);
  addFlat(SITES.chute.x, SITES.chute.z, 14);
  addFlat(SITES.pip.x, SITES.pip.z, 16);
  addFlat(SITES.okafor.x, SITES.okafor.z, 9);
  for (const s of SITES.pods) addFlat(s.x, s.z, 14);
}

export function heightAt(x: number, z: number) {
  let h = rawHeight(x, z);
  for (const f of flats) {
    const dx = x - f.x;
    const dz = z - f.z;
    if (Math.abs(dx) > f.r * 2 || Math.abs(dz) > f.r * 2) continue;
    const t = 1 - smooth(f.r, f.r * 2, Math.hypot(dx, dz));
    if (t > 0) h = lerp(h, f.h, t);
  }
  return h;
}

init();

export function iceAmount(x: number, z: number) {
  const d = Math.hypot(x - SITES.ice.x, z - SITES.ice.z);
  if (d > 130) return 0;
  return (1 - smooth(60, 130, d)) * smooth(0.36, 0.56, fbm(x / 22, z / 22, 4));
}
