import type { V3 } from '../core/math';

/** Gently curving centre line of the flight tube. `s` = distance travelled; world forward is -Z. */
export function railCenter(s: number): { x: number; y: number } {
  return {
    x: 3 * Math.sin(s * 0.004) + 1.5 * Math.sin(s * 0.011 + 1),
    y: 1.2 * Math.sin(s * 0.006 + 2),
  };
}

/** Converts tube-local coordinates (x, y offset from rail, distance s) to world space. */
export function toWorld(x: number, y: number, s: number, out?: V3): V3 {
  const c = railCenter(s);
  const o = out ?? { x: 0, y: 0, z: 0 };
  o.x = c.x + x;
  o.y = c.y + y;
  o.z = -s;
  return o;
}
