import { describe, expect, it } from 'vitest';
import { sphereCapsuleGap, sphereDiscHit } from '../src/collision';
import { v3 } from '../src/core/math';
import { beatAt } from '../src/world/beats';
import { branchClearance, generateChunk, safePoint } from '../src/world/spawner';

describe('spawner', () => {
  it('is deterministic per seed', () => {
    expect(generateChunk(12, 42)).toEqual(generateChunk(12, 42));
    expect(generateChunk(12, 42)).not.toEqual(generateChunk(12, 43));
  });

  it('always leaves the safe line clear of branches', () => {
    for (const seed of [1, 7, 99]) {
      for (let i = 0; i < 76; i++) {
        const chunk = generateChunk(i, seed);
        const beat = beatAt(chunk.s0 + 12.5);
        for (const br of chunk.branches) expect(branchClearance(br, seed, false)).toBeGreaterThanOrEqual(beat.clearance - 1e-9);
      }
    }
  });

  it('keeps leaves off the safe line', () => {
    for (let i = 24; i < 70; i++) {
      const chunk = generateChunk(i, 5);
      const beat = beatAt(chunk.s0 + 12.5);
      for (const leaf of chunk.leaves) {
        const sp = safePoint(leaf.pos.s, 5);
        expect(Math.hypot(leaf.pos.x - sp.x, leaf.pos.y - sp.y) - leaf.size).toBeGreaterThanOrEqual(beat.clearance);
      }
    }
  });

  it('safe line is continuous across beat changes', () => {
    for (let s = 0; s < 1900; s += 0.5) {
      const a = safePoint(s, 3);
      const b = safePoint(s + 0.5, 3);
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.2);
    }
  });

  it('introduces leaves and falling leaves only in later beats', () => {
    const early = Array.from({ length: 20 }, (_, i) => generateChunk(i, 1));
    expect(early.every((c) => c.leaves.length === 0 && c.falling.length === 0)).toBe(true);
    const late = Array.from({ length: 16 }, (_, i) => generateChunk(46 + i, 1));
    expect(late.some((c) => c.leaves.length > 0)).toBe(true);
    expect(late.some((c) => c.falling.length > 0)).toBe(true);
  });
});

describe('collision', () => {
  it('sphere vs capsule', () => {
    expect(sphereCapsuleGap(v3(0, 0.3, 0), 0.1, v3(-1, 0, 0), v3(1, 0, 0), 0.1)).toBeCloseTo(0.1);
    expect(sphereCapsuleGap(v3(0, 0.15, 0), 0.1, v3(-1, 0, 0), v3(1, 0, 0), 0.1)).toBeLessThan(0);
    expect(sphereCapsuleGap(v3(3, 0, 0), 0.1, v3(-1, 0, 0), v3(1, 0, 0), 0.1)).toBeCloseTo(1.8);
  });

  it('sphere vs disc', () => {
    const n = v3(0, 0, 1);
    expect(sphereDiscHit(v3(0.2, 0, 0.05), 0.1, v3(0, 0, 0), n, 0.4)).toBe(true);
    expect(sphereDiscHit(v3(0.2, 0, 0.5), 0.1, v3(0, 0, 0), n, 0.4)).toBe(false);
    expect(sphereDiscHit(v3(0.8, 0, 0), 0.1, v3(0, 0, 0), n, 0.4)).toBe(false);
  });
});
