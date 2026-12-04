import type { V3 } from './core/math';

export function distPointSegment(p: V3, a: V3, b: V3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz;
  let t = len2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const dx = a.x + abx * t - p.x;
  const dy = a.y + aby * t - p.y;
  const dz = a.z + abz * t - p.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Signed gap between a sphere and a tapered capsule (negative = overlap). */
export function sphereCapsuleGap(p: V3, r: number, a: V3, b: V3, capR: number): number {
  return distPointSegment(p, a, b) - capR - r;
}

/** Sphere vs thin disc (leaf). `n` must be unit length. */
export function sphereDiscHit(p: V3, r: number, center: V3, n: V3, discR: number): boolean {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const dz = p.z - center.z;
  const h = dx * n.x + dy * n.y + dz * n.z;
  if (Math.abs(h) > r + 0.02) return false;
  const px = dx - n.x * h;
  const py = dy - n.y * h;
  const pz = dz - n.z * h;
  return Math.sqrt(px * px + py * py + pz * pz) < discR + r;
}
