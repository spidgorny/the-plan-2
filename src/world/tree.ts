import { range, type Rng } from '../core/rng';

/** Tube-local point: x/y offset from the rail, s distance along it. Also used as a direction. */
export interface LP {
  x: number;
  y: number;
  s: number;
}

export interface BranchDesc {
  points: LP[];
  radii: number[];
  /** Thin twigs only brush the fly (wobble) instead of knocking it out of the air. */
  twig: boolean;
}

export interface LeafDesc {
  /** Leaf centre. */
  pos: LP;
  /** Unit vector from stem to tip. */
  dir: LP;
  /** Unit leaf-plane normal. */
  nrm: LP;
  /** Half length of the blade. */
  size: number;
  /** 0 = serrated ovate (birch-like), 1 = lobed (maple-like). */
  kind: number;
}

export interface Growth {
  branches: BranchDesc[];
  leaves: LeafDesc[];
}

export interface GrowOpts {
  maxDepth: number;
  /** Target segment length; branches are polylines of roughly this step. */
  segLen: number;
  /** Bend toward +y (light) per unit length; negative = drooping under weight. */
  tropism: number;
  /** Random curvature per segment. */
  wiggle: number;
  /** Lateral branches per unit length of a parent. */
  childRate: number;
  childAngle: [number, number];
  /** Child length relative to the parent. */
  lengthRatio: number;
  minRadius: number;
  /** Radius at which a branch counts as a soft twig. */
  softRadius: number;
  leafy: boolean;
  leafSize: [number, number];
  leafKind: number;
  /** Leaves per unit length along leaf-bearing twigs. */
  leafRate: number;
  /** Max branches for this growth (keeps chunks bounded). */
  budget: number;
  accept: (a: LP, b: LP, r: number) => boolean;
  acceptLeaf: (c: LP, size: number) => boolean;
}

const GOLDEN = 2.39996323;

export const lp = (x: number, y: number, s: number): LP => ({ x, y, s });
const add = (a: LP, b: LP, k = 1): LP => lp(a.x + b.x * k, a.y + b.y * k, a.s + b.s * k);
const scale = (a: LP, k: number): LP => lp(a.x * k, a.y * k, a.s * k);
const dot = (a: LP, b: LP) => a.x * b.x + a.y * b.y + a.s * b.s;
const cross = (a: LP, b: LP): LP => lp(a.y * b.s - a.s * b.y, a.s * b.x - a.x * b.s, a.x * b.y - a.y * b.x);
export const norm = (a: LP): LP => {
  const l = Math.hypot(a.x, a.y, a.s) || 1;
  return lp(a.x / l, a.y / l, a.s / l);
};

function randDir(rng: Rng): LP {
  return norm(lp(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1));
}

/** Orthonormal pair perpendicular to `d`. */
function basis(d: LP): [LP, LP] {
  const a = Math.abs(d.y) < 0.9 ? lp(0, 1, 0) : lp(1, 0, 0);
  const p = norm(cross(d, a));
  return [p, cross(d, p)];
}

const around = (d: LP, ang: number): LP => {
  const [p, q] = basis(d);
  return add(scale(p, Math.cos(ang)), q, Math.sin(ang));
};

/**
 * Recursive branch growth.
 * - Pipe-model taper: radius falls along the branch, children take a fraction of the parent's
 *   local radius.
 * - Spiral phyllotaxis: successive laterals rotate by the golden angle.
 * - Tropism: each step bends toward or away from the light, so limbs arc and droop naturally.
 * - Pruning: growth stops where `accept` rejects a segment, so paths stay clear.
 */
export function grow(rng: Rng, o: GrowOpts, out: Growth, start: LP, dir: LP, length: number, r0: number, depth = 0) {
  if (out.branches.length >= o.budget || length < o.segLen) return;
  const n = Math.max(2, Math.round(length / o.segLen));
  const step = length / n;
  const rTip = Math.max(o.minRadius * 0.5, r0 * 0.22);
  const pts: LP[] = [start];
  const radii: number[] = [r0];
  const dirs: LP[] = [norm(dir)];
  let d = dirs[0];
  let p = start;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    d = norm(add(add(d, randDir(rng), o.wiggle), lp(0, 1, 0), o.tropism * step));
    const q = add(p, d, step);
    const r = r0 + (rTip - r0) * Math.pow(t, 0.8);
    if (!o.accept(p, q, Math.max(radii[i - 1], r))) break;
    pts.push(q);
    radii.push(r);
    dirs.push(d);
    p = q;
  }
  if (pts.length < 2) return;
  out.branches.push({ points: pts, radii, twig: r0 < o.softRadius });
  const len = (pts.length - 1) * step;
  const last = pts.length - 1;

  let phyl = rng() * Math.PI * 2;
  if (depth < o.maxDepth) {
    const count = Math.floor(len * o.childRate + rng());
    for (let k = 0; k < count; k++) {
      const u = range(rng, 0.2, 0.92);
      const idx = Math.max(0, Math.min(last - 1, Math.floor(u * last)));
      phyl += GOLDEN + range(rng, -0.25, 0.25);
      const ang = range(rng, o.childAngle[0], o.childAngle[1]);
      const pd = dirs[idx];
      const cd = norm(add(scale(pd, Math.cos(ang)), around(pd, phyl), Math.sin(ang)));
      const cl = (len * (1 - u) * 0.6 + len * 0.3) * o.lengthRatio * range(rng, 0.7, 1.15);
      const cr = radii[idx] * range(rng, 0.5, 0.72);
      if (cr < o.minRadius) continue;
      grow(rng, o, out, pts[idx], cd, cl, cr, depth + 1);
    }
  }

  if (o.leafy && (depth >= o.maxDepth - 1 || r0 < o.softRadius)) {
    const from = Math.max(1, Math.floor(last * 0.35));
    for (let i = from; i <= last; i++) {
      const count = Math.floor(o.leafRate * step + rng()) + (i === last ? 2 : 0);
      for (let k = 0; k < count; k++) {
        phyl += i === last ? GOLDEN : Math.PI + range(rng, -0.4, 0.4);
        addLeaf(rng, o, out, pts[i], dirs[i], phyl);
      }
    }
  }
}

function addLeaf(rng: Rng, o: GrowOpts, out: Growth, at: LP, twigDir: LP, phyl: number) {
  const size = range(rng, o.leafSize[0], o.leafSize[1]);
  const side = around(twigDir, phyl);
  // Petiole leans out from the twig; the blade then droops under its own weight.
  const pet = norm(add(add(scale(twigDir, 0.5), side), lp(0, -0.15, 0)));
  const tip = norm(add(pet, lp(0, -range(rng, 0.1, 0.6), 0)));
  const pos = add(add(at, pet, 0.05), tip, size);
  if (!o.acceptLeaf(pos, size)) return;
  // Blades turn their face toward the light, with some disorder.
  const up = norm(add(lp(0, 1, 0), randDir(rng), 0.7));
  let nrm = add(up, tip, -dot(up, tip));
  if (Math.hypot(nrm.x, nrm.y, nrm.s) < 1e-3) nrm = side;
  out.leaves.push({ pos, dir: tip, nrm: norm(nrm), size, kind: o.leafKind });
}
