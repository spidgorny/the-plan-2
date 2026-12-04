import * as THREE from 'three';

/** Shared wind uniforms, injected into every patched world material. */
export const windUniforms = {
  uTime: { value: 0 },
  /** xy = horizontal direction (world x, z), z = gust strength 0..~1.5. */
  uWind: { value: new THREE.Vector3(1, 0, 0.3) },
  /** xyz = fly position, w = wake strength (rises with speed and near misses). */
  uWake: { value: new THREE.Vector4(0, 0, 0, 0) },
};

/**
 * GLSL for world-space vertex displacement. `kWindOffset(world, local, flex)`:
 * - Slow sway of the whole branch, scaled by flexibility (thin twigs move, trunks don't).
 * - Gusts travel along the wind direction, so neighbouring trees move in sequence.
 * - The fly's wake pushes nearby foliage away from it.
 */
export const WIND_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uWind;
uniform vec4 uWake;
vec3 kWindOffset(vec3 wp, float flex) {
  vec2 dir = uWind.xy;
  float along = dot(wp.xz, dir);
  // Long, slow swells rolling through the canopy; frequencies are constant so phase never jumps.
  float wave = sin(uTime * 0.75 - along * 0.22 + wp.y * 0.12) * 0.7 + sin(uTime * 1.35 - along * 0.4 + wp.z * 0.15) * 0.3;
  float gust = uWind.z * (0.75 + 0.25 * sin(uTime * 0.35 - along * 0.1));
  float amp = flex * (0.04 + 0.09 * gust);
  vec3 off = vec3(dir.x, 0.0, dir.y) * (wave + gust * 0.6) * amp;
  off.y += sin(uTime * 0.9 + along * 0.5) * amp * 0.25;
  vec3 d = wp - uWake.xyz;
  float wake = uWake.w * exp(-dot(d, d) * 0.9);
  off += normalize(d + vec3(0.0, 0.001, 0.0)) * wake * 0.25 * (0.3 + flex);
  return off;
}
float kWakeAt(vec3 wp) {
  vec3 d = wp - uWake.xyz;
  return uWake.w * exp(-dot(d, d) * 0.9);
}
`;

/** Smooth 1D value noise for gust envelopes. */
function noise1(t: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const h = (n: number) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

/** Gusting wind: a slowly turning direction and strength that swells in bursts. */
export class Wind {
  time = 0;
  gust = 0;
  /** Unit direction in world (x, z). */
  dir = new THREE.Vector2(1, 0.3).normalize();
  /** Extra wake from near misses; decays quickly. */
  private wakeKick = 0;

  update(dt: number, strength: number) {
    this.time += dt;
    const t = this.time;
    // Soft breeze: gentle swells, no sudden bursts.
    const n = noise1(t * 0.07) * 0.75 + noise1(t * 0.19 + 9) * 0.25;
    const target = strength * (0.3 + n * 0.5);
    this.gust += (target - this.gust) * Math.min(1, dt * 0.8);
    const ang = 0.25 + (noise1(t * 0.015 + 40) - 0.5) * 1.0;
    this.dir.set(Math.cos(ang), Math.sin(ang) * 0.6).normalize();
    this.wakeKick = Math.max(0, this.wakeKick - dt * 2.5);
    windUniforms.uTime.value = t;
    windUniforms.uWind.value.set(this.dir.x, this.dir.y, this.gust);
  }

  kick(amount: number) {
    this.wakeKick = Math.min(1.5, Math.max(this.wakeKick, amount));
  }

  setFly(p: THREE.Vector3, speedFactor: number) {
    windUniforms.uWake.value.set(p.x, p.y, p.z, 0.25 + speedFactor * 0.35 + this.wakeKick);
  }

  /** Wind velocity (world units/s) at a point; used for falling leaves and dust. */
  velocity(x: number, y: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const along = x * this.dir.x + z * this.dir.y;
    const w = 0.75 + 0.25 * Math.sin(this.time * 0.35 - along * 0.1);
    const s = (0.2 + this.gust * 0.9) * w;
    const swirl = Math.sin(this.time * 0.5 + y * 0.4 + along * 0.25) * 0.12 * (0.3 + this.gust);
    return out.set(this.dir.x * s, swirl, this.dir.y * s);
  }
}
