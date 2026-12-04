export interface Beat {
  name: string;
  s0: number;
  s1: number;
  /** Branches per 100 units of travel. */
  branchDensity: number;
  /** Probability a branch carries leaf clusters. */
  leafiness: number;
  /** Falling leaves per 100 units. */
  fallingDensity: number;
  /** Probability per mote slot of a light mote on the safe line. */
  motes: number;
  /** Safe-line wander frequency multiplier. */
  wander: number;
  /** Minimum free radius around the safe line. */
  clearance: number;
  /** Dragonfly encounters per 100 units (0 in Chapter 1; they belong to later chapters). */
  dragonflies?: number;
  /** Rain intensity 0..1 (0 in Chapter 1). */
  rain?: number;
}

const b = (name: string, s0: number, s1: number, p: Omit<Beat, 'name' | 's0' | 's1'>): Beat => ({ name, s0, s1, ...p });

export const CHAPTER1: Beat[] = [
  b('drift', 0, 150, { branchDensity: 4, leafiness: 0, fallingDensity: 0, motes: 0.25, wander: 0.6, clearance: 1.8 }),
  b('branches', 150, 600, { branchDensity: 14, leafiness: 0, fallingDensity: 0, motes: 0.05, wander: 1, clearance: 1.5 }),
  b('leaves', 600, 1100, { branchDensity: 16, leafiness: 0.6, fallingDensity: 0, motes: 0.05, wander: 1.1, clearance: 1.4 }),
  b('falling', 1100, 1600, { branchDensity: 16, leafiness: 0.6, fallingDensity: 9, motes: 0.05, wander: 1.2, clearance: 1.35 }),
  b('tangle', 1600, 1760, { branchDensity: 42, leafiness: 0.5, fallingDensity: 2, motes: 0.9, wander: 2.2, clearance: 1.05 }),
  b('clearing', 1760, 1900, { branchDensity: 0, leafiness: 0, fallingDensity: 1, motes: 0.6, wander: 0.5, clearance: 2 }),
];

export const CHAPTER1_END = 1900;
export const CHAPTER1_CHECKPOINTS = [0, 150, 500, 850, 1200, 1600];

const ENDLESS: Beat = { name: 'endless', s0: 0, s1: Infinity, branchDensity: 18, leafiness: 0.6, fallingDensity: 8, motes: 0.1, wander: 1.3, clearance: 1.3 };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Weather fronts in endless mode: dry until ~1200, then showers come and go every ~3000 units. */
export function endlessRain(s: number): number {
  if (s < 1200) return 0;
  return clamp01((Math.sin((s - 1200) / 480 - 0.6) - 0.15) * 1.6);
}

export function beatAt(s: number, endless = false): Beat {
  if (endless) {
    const ramp = Math.min(1, s / 3000);
    const df = clamp01((s - 600) / 2400) * 0.5;
    return { ...ENDLESS, branchDensity: 12 + ramp * 20, clearance: 1.5 - ramp * 0.4, dragonflies: s > 600 ? 0.15 + df : 0, rain: endlessRain(s) };
  }
  for (const beat of CHAPTER1) if (s >= beat.s0 && s < beat.s1) return beat;
  return CHAPTER1[CHAPTER1.length - 1];
}
