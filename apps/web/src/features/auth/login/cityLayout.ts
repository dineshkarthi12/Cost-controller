/**
 * Procedural layout of the login page's 3D city: street grid, blocks, lots and buildings.
 * Deterministic (seeded), so the city looks the same on every visit.
 * World units are metres / 2.5 (the hero tower is 162.5 m = 65 units).
 */

export type Tone = 'navy' | 'glass' | 'teal' | 'orange' | 'concrete';

export interface Building {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  tone: Tone;
  seed: number;
  /** Seconds before it starts to rise, and how long the rise takes. */
  delay: number;
  duration: number;
}

export interface CityLayout {
  buildings: Building[];
  /** Road centre lines as [x1, z1, x2, z2]. */
  roads: Array<[number, number, number, number]>;
  trees: Array<[number, number, number]>;
  lamps: Array<[number, number]>;
}

export const BLOCK = 22; // block pitch (block + road)
export const ROAD = 5;

/** Landmarks placed by hand to match the reference composition. */
export const HERO = {
  tower: { x: -3, z: -262, w: 16, d: 16, h: 113 }, // "+162.50 m", teal glass
  second: { x: -39, z: -292, w: 13, d: 13, h: 66 }, // "+118.00 m"
  third: { x: 73, z: -330, w: 13, d: 13, h: 58 }, // "+94.50 m"
  orange: { x: 43, z: -202, w: 18, d: 16, h: 38 }, // variation, orange highlight
  midTeal: { x: 34, z: -160, w: 20, d: 17, h: 18 }, // "+36.00 m"
  site: { x: -52, z: -131, w: 30, d: 24, levels: 7 }, // under construction (BOQ)
};

/** Ground area kept free for the blueprint (floor plan drawn on the ground, front right). */
export const BLUEPRINT = { x0: 60, x1: 104, z0: -134, z1: -106 };

/** Camera: high above the near streets, looking down the city towards the horizon. */
export const CAMERA = { position: [0, 80, 0] as const, target: [0, 0, -279] as const, fov: 55 };

function rng(seed: number) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function overlapsHero(x: number, z: number, w: number, d: number) {
  const items = [HERO.tower, HERO.second, HERO.orange, HERO.midTeal, HERO.third, { ...HERO.site, h: 0 }];
  if (x + w / 2 > BLUEPRINT.x0 - 6 && x - w / 2 < BLUEPRINT.x1 + 10 && z + d / 2 > BLUEPRINT.z0 - 8 && z - d / 2 < BLUEPRINT.z1 + 30) return true;
  return items.some((b) => Math.abs(x - b.x) < (w + b.w) / 2 + 4 && Math.abs(z - b.z) < (d + b.d) / 2 + 4);
}

export function buildCity(): CityLayout {
  const r = rng(20261118);
  const buildings: Building[] = [];
  const roads: CityLayout['roads'] = [];
  const trees: CityLayout['trees'] = [];
  const lamps: CityLayout['lamps'] = [];
  const X0 = -20, X1 = 20, Z0 = -34, Z1 = -3;

  for (let i = X0; i <= X1 + 1; i++) roads.push([i * BLOCK - BLOCK / 2, Z0 * BLOCK - BLOCK / 2, i * BLOCK - BLOCK / 2, (Z1 + 1) * BLOCK - BLOCK / 2]);
  for (let j = Z0; j <= Z1 + 1; j++) roads.push([X0 * BLOCK - BLOCK / 2, j * BLOCK - BLOCK / 2, (X1 + 1) * BLOCK - BLOCK / 2, j * BLOCK - BLOCK / 2]);

  for (let i = X0; i <= X1; i++) {
    for (let j = Z0; j <= Z1; j++) {
      const cx = i * BLOCK;
      const cz = j * BLOCK;
      const inner = BLOCK - ROAD;
      // Downtown is around the hero tower; the far rows form the skyline.
      const dist = Math.hypot(cx - HERO.tower.x, (cz - HERO.tower.z) * 0.8);
      const far = cz < -460;
      // Split the block into 1–4 lots.
      const split = r() < 0.35 ? 1 : r() < 0.5 ? 2 : 4;
      const lots: Array<[number, number, number, number]> = [];
      if (split === 1) lots.push([cx, cz, inner, inner]);
      else if (split === 2) {
        const a = inner * (0.4 + r() * 0.2);
        lots.push([cx - inner / 2 + a / 2, cz, a - 1, inner], [cx + a / 2, cz, inner - a - 1, inner]);
      } else {
        const h = inner / 2;
        for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) lots.push([cx + (dx * h) / 2, cz + (dz * h) / 2, h - 1, h - 1]);
      }
      for (const [lx, lz, lw, ld] of lots) {
        if (r() < 0.06) continue; // a few empty plots / parks
        const w = Math.max(3, lw * (0.7 + r() * 0.25));
        const d = Math.max(3, ld * (0.7 + r() * 0.25));
        if (overlapsHero(lx, lz, w, d)) continue;
        let h: number;
        if (far) h = 18 + r() * 46 * (r() < 0.3 ? 1.4 : 0.8);
        else if (cz > -175) h = 4 + r() * 12;
        else if (dist < 70) h = 18 + r() * 40;
        else if (dist < 150) h = 10 + r() * 28;
        else h = 5 + r() * 15;
        if (r() < 0.08) h *= 1.6; // the odd tall tower
        const p = r();
        const tone: Tone = p < 0.05 ? 'teal' : p < 0.07 ? 'orange' : p < 0.42 ? 'glass' : p < 0.6 ? 'concrete' : 'navy';
        buildings.push({ x: lx, z: lz, w, d, h, tone, seed: r() * 1000, delay: 0, duration: 0 });
      }
      // Trees along the near streets, lamps at junctions.
      if (cz > -260 && Math.abs(cx) < 240) {
        for (let k = 0; k < 4; k++) {
          const t = -inner / 2 + (k + 0.5) * (inner / 4);
          trees.push([cx + t, 0, cz + BLOCK / 2 - ROAD / 2 - 0.2], [cx + BLOCK / 2 - ROAD / 2 - 0.2, 0, cz + t]);
        }
      }
      if (cz > -420) lamps.push([cx + BLOCK / 2, cz + BLOCK / 2]);
    }
  }

  // Hand-placed landmarks.
  const add = (b: { x: number; z: number; w: number; d: number; h: number }, tone: Tone) => buildings.push({ ...b, tone, seed: r() * 1000, delay: 0, duration: 0 });
  add(HERO.tower, 'teal');
  add(HERO.second, 'teal');
  add(HERO.orange, 'orange');
  add(HERO.midTeal, 'teal');
  add(HERO.third, 'glass');

  // Rise timing: small buildings rise quickly, tall ones slowly; waves spread out from downtown.
  const maxH = Math.max(...buildings.map((b) => b.h));
  for (const b of buildings) {
    const k = b.h / maxH;
    const dist = Math.hypot(b.x - HERO.tower.x, b.z - HERO.tower.z);
    b.duration = 0.9 + k * 2.8 + r() * 0.4;
    b.delay = 0.2 + Math.min(dist, 400) * 0.004 + r() * 1.2;
  }
  return { buildings, roads, trees, lamps };
}
