import { config } from '../config';
import { hash2, mulberry32, range, type Rng } from '../core/rng';
import { grow, lp, type BranchDesc, type GrowOpts, type Growth, type LeafDesc, type LP } from './tree';
import { beatAt, CHAPTER1, type Beat } from './beats';

export type { BranchDesc, LeafDesc, LP } from './tree';

export interface FallingLeafDesc {
  s: number;
  x0: number;
  y0: number;
  size: number;
  phase: number;
  sway: number;
  fall: number;
}

export interface GrassDesc {
  x: number;
  y: number;
  s: number;
  h: number;
  w: number;
  rot: number;
  lean: number;
}

export interface ConiferDesc {
  x: number;
  s: number;
  height: number;
  radius: number;
}

export interface ChunkDesc {
  index: number;
  s0: number;
  s1: number;
  /** Obstacles: collide with the fly. */
  branches: BranchDesc[];
  leaves: LeafDesc[];
  falling: FallingLeafDesc[];
  motes: LP[];
  /** Decor outside the flight tube: never collides. */
  trunks: BranchDesc[];
  decor: Growth;
  grass: GrassDesc[];
  conifers: ConiferDesc[];
}

export const CHUNK_LENGTH = 25;

/** Integrated wander so the safe line stays continuous when beats change frequency. */
export function wanderPhase(s: number, endless: boolean): number {
  if (endless) return s * 1.3;
  let p = 0;
  for (const beat of CHAPTER1) {
    if (s <= beat.s0) break;
    p += (Math.min(s, beat.s1) - beat.s0) * beat.wander;
  }
  const last = CHAPTER1[CHAPTER1.length - 1];
  if (s > last.s1) p += (s - last.s1) * last.wander;
  return p;
}

/** The guaranteed-free line through the obstacle field. */
export function safePoint(s: number, seed: number, endless = false): { x: number; y: number } {
  const p = wanderPhase(s, endless);
  const r = mulberry32(seed);
  const f = [r(), r(), r(), r()].map((v) => v * Math.PI * 2);
  return {
    x: 2.6 * (0.6 * Math.sin(p * 0.021 + f[0]) + 0.4 * Math.sin(p * 0.047 + f[1])),
    y: 1.5 * (0.6 * Math.sin(p * 0.017 + f[2]) + 0.4 * Math.sin(p * 0.039 + f[3])),
  };
}

/** 2D distance from point to segment. */
export function distToSegment2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + dx * t - px;
  const cy = ay + dy * t - py;
  return Math.sqrt(cx * cx + cy * cy);
}

/** Smallest gap between a branch surface and the safe line (negative = intersecting). */
export function branchClearance(br: BranchDesc, seed: number, endless: boolean): number {
  let min = Infinity;
  for (let i = 0; i < br.points.length - 1; i++) {
    const a = br.points[i];
    const b = br.points[i + 1];
    const sp = safePoint((a.s + b.s) / 2, seed, endless);
    const d = distToSegment2(sp.x, sp.y, a.x, a.y, b.x, b.y) - Math.max(br.radii[i], br.radii[i + 1]);
    if (d < min) min = d;
  }
  return min;
}

const GROUND = -4.4;

type Base = Omit<GrowOpts, 'accept' | 'acceptLeaf' | 'leafy' | 'budget'>;

const LIMB: Base = {
  maxDepth: 3,
  segLen: 0.45,
  tropism: 0.05,
  wiggle: 0.22,
  childRate: 0.75,
  childAngle: [0.5, 1.0],
  lengthRatio: 0.62,
  minRadius: 0.012,
  softRadius: 0.035,
  leafSize: [0.2, 0.36],
  leafKind: 0,
  leafRate: 2.4,
};

const HANGING: Base = { ...LIMB, tropism: -0.06, childAngle: [0.4, 0.9], leafKind: 1, leafSize: [0.3, 0.5], leafRate: 1.6 };
const SHRUB: Base = { ...LIMB, maxDepth: 2, tropism: 0.08, wiggle: 0.15, childRate: 0.9, softRadius: 1, leafSize: [0.18, 0.3], leafRate: 3 };
const CROWN: Base = { ...LIMB, maxDepth: 2, segLen: 0.8, wiggle: 0.25, childRate: 0.9, minRadius: 0.03, leafSize: [0.45, 0.8], leafRate: 1.6 };

export const EDGE: Base = { ...LIMB, maxDepth: 2, segLen: 0.35, wiggle: 0.3, childRate: 1, childAngle: [0.5, 1.1], minRadius: 0.008, softRadius: 1, leafSize: [0.35, 0.7], leafKind: 1, leafRate: 4 };

export function generateChunk(index: number, seed: number, endless = false): ChunkDesc {
  const rng = mulberry32(hash2(seed, index));
  const s0 = index * CHUNK_LENGTH;
  const s1 = s0 + CHUNK_LENGTH;
  const chunk: ChunkDesc = {
    index,
    s0,
    s1,
    branches: [],
    leaves: [],
    falling: [],
    motes: [],
    trunks: [],
    decor: { branches: [], leaves: [] },
    grass: [],
    conifers: [],
  };
  if (index < 0) return chunk;
  const beat: Beat = beatAt(s0 + CHUNK_LENGTH / 2, endless);

  const accept = (a: LP, b: LP, r: number) => {
    const sp = safePoint((a.s + b.s) / 2, seed, endless);
    return distToSegment2(sp.x, sp.y, a.x, a.y, b.x, b.y) - r >= beat.clearance;
  };
  const acceptLeaf = (c: LP, size: number) => {
    const sp = safePoint(c.s, seed, endless);
    return Math.hypot(c.x - sp.x, c.y - sp.y) - size >= beat.clearance;
  };
  const obstacles: Growth = { branches: chunk.branches, leaves: chunk.leaves };

  // Near trunks just outside the tube host the limbs that reach across the flight path.
  const limbs = Math.floor((beat.branchDensity * CHUNK_LENGTH) / 100 + rng());
  const nearTrunks: { x: number; s: number; r: number }[] = [];
  const trunkCount = 1 + Math.floor(limbs / 3);
  for (let n = 0; n < trunkCount; n++) {
    const side = rng() < 0.5 ? -1 : 1;
    nearTrunks.push({ x: side * range(rng, 5.6, 7.5), s: range(rng, s0, s1), r: range(rng, 0.35, 0.7) });
  }

  for (let n = 0; n < limbs; n++) {
    const leafy = rng() < beat.leafiness;
    const kind = rng();
    const budget = 70;
    if (kind < 0.55) {
      const t = nearTrunks[Math.floor(rng() * nearTrunks.length)];
      const side = Math.sign(t.x);
      const start = lp(t.x - side * t.r * 0.6, range(rng, -2.6, 3.5), t.s + range(rng, -0.2, 0.2));
      const dir = lp(-side, range(rng, -0.1, 0.5), range(rng, -0.9, 0.9));
      grow(rng, { ...LIMB, leafy, budget, accept, acceptLeaf }, obstacles, start, dir, range(rng, 6, 10), range(rng, 0.12, 0.2));
    } else if (kind < 0.85) {
      const start = lp(range(rng, -5, 5), range(rng, 5.5, 8), range(rng, s0, s1));
      const dir = lp(range(rng, -0.6, 0.6), -1, range(rng, -0.7, 0.7));
      grow(rng, { ...HANGING, leafy, budget, accept, acceptLeaf }, obstacles, start, dir, range(rng, 6, 9), range(rng, 0.07, 0.12));
    } else {
      const start = lp(range(rng, -4, 4), GROUND, range(rng, s0, s1));
      const dir = lp(range(rng, -0.3, 0.3), 1, range(rng, -0.3, 0.3));
      grow(rng, { ...SHRUB, leafy, budget, accept, acceptLeaf }, obstacles, start, dir, range(rng, 4.5, 7), range(rng, 0.03, 0.05));
    }
  }

  const fallCount = Math.floor((beat.fallingDensity * CHUNK_LENGTH) / 100 + rng());
  for (let n = 0; n < fallCount; n++) {
    chunk.falling.push({
      s: range(rng, s0, s1),
      x0: range(rng, -4, 4),
      y0: range(rng, 4, 8),
      size: range(rng, 0.3, 0.5),
      phase: rng() * Math.PI * 2,
      sway: range(rng, 0.4, 1.2),
      fall: range(rng, 0.5, 0.9),
    });
  }

  for (let s = s0; s < s1; s += 5) {
    if (rng() < beat.motes) {
      const sp = safePoint(s, seed, endless);
      chunk.motes.push({ x: sp.x, y: sp.y, s });
    }
  }

  generateDecor(mulberry32(hash2(seed + 31, index)), chunk, nearTrunks);
  return chunk;
}

/** Everything outside the tube: trunks, foliage crowns, canopy, grass, distant conifers. */
function generateDecor(rng: Rng, chunk: ChunkDesc, nearTrunks: { x: number; s: number; r: number }[]) {
  const { s0, s1 } = chunk;
  const hw = config.tube.halfWidth + 0.8;
  const hh = config.tube.halfHeight + 0.8;
  const outside = (p: LP) => Math.abs(p.x) > hw || Math.abs(p.y) > hh;
  const accept = (a: LP, b: LP) => outside(a) && outside(b);
  const acceptLeaf = (c: LP, size: number) => Math.abs(c.x) - size > hw || Math.abs(c.y) - size > hh;
  const trunkGrowth: Growth = { branches: chunk.trunks, leaves: chunk.decor.leaves };
  const noPrune = { accept: () => true, acceptLeaf };

  const trunks = [...nearTrunks];
  const far = 2 + Math.floor(rng() * 3);
  for (let n = 0; n < far; n++) {
    const side = rng() < 0.5 ? -1 : 1;
    trunks.push({ x: side * range(rng, 9, 22), s: range(rng, s0, s1), r: range(rng, 0.5, 1.2) });
  }
  for (const t of trunks) {
    const trunkOpts: GrowOpts = { ...LIMB, maxDepth: 0, segLen: 2, wiggle: 0.04, tropism: 0, leafy: false, budget: 999, ...noPrune };
    grow(rng, trunkOpts, trunkGrowth, lp(t.x, GROUND - 3, t.s), lp(range(rng, -0.05, 0.05), 1, range(rng, -0.05, 0.05)), range(rng, 16, 22), t.r);
    // Crowns: leafy limbs radiating away from the tube.
    const crowns = 2 + Math.floor(rng() * 3);
    for (let k = 0; k < crowns; k++) {
      const side = Math.sign(t.x);
      const start = lp(t.x, range(rng, 0, 9), t.s);
      const dir = lp(side * range(rng, 0.2, 1), range(rng, -0.2, 0.9), range(rng, -1, 1));
      grow(rng, { ...CROWN, leafy: true, budget: 400, accept, acceptLeaf }, chunk.decor, start, dir, range(rng, 4, 8), t.r * 0.45);
    }
  }

  // Canopy: hanging leafy sprays overhead.
  const sprays = 2 + Math.floor(rng() * 3);
  for (let n = 0; n < sprays; n++) {
    const start = lp(range(rng, -10, 10), range(rng, 7, 10), range(rng, s0, s1));
    const dir = lp(range(rng, -0.8, 0.8), -0.6, range(rng, -0.8, 0.8));
    grow(rng, { ...HANGING, leafy: true, budget: 600, accept, acceptLeaf }, chunk.decor, start, dir, range(rng, 4, 7), 0.08);
  }

  // Grass grows in tufts: blades fan out from a shared root.
  const groundTop = -config.tube.halfHeight - 0.15;
  for (let n = 0; n < 150; n++) {
    const cx = range(rng, -13, 13);
    const cs = range(rng, s0, s1);
    const inTube = Math.abs(cx) < hw - 0.5;
    const blades = 8 + Math.floor(rng() * 12);
    const tall = range(rng, 0.6, 1);
    for (let k = 0; k < blades; k++) {
      const x = cx + range(rng, -0.5, 0.5);
      const y = GROUND + range(rng, -0.2, 0.1);
      const maxH = inTube ? groundTop - y : 4.5;
      const h = Math.min(maxH, range(rng, 1.4, 3.8) * tall);
      if (h < 0.4) continue;
      chunk.grass.push({ x, y, s: cs + range(rng, -0.35, 0.35), h, w: range(rng, 0.2, 0.4), rot: rng() * Math.PI * 2, lean: range(rng, 0.15, 0.55) });
    }
  }

  if (rng() < 0.7) {
    const side = rng() < 0.5 ? -1 : 1;
    chunk.conifers.push({ x: side * range(rng, 16, 34), s: range(rng, s0, s1), height: range(rng, 24, 40), radius: range(rng, 3, 5.5) });
  }
}
