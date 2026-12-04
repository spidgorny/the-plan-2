import * as THREE from 'three';
import { toWorld } from '../world/rail';

/** Glowing wisp that trails the fly, fading out along its length. */
export class Trail {
  readonly line: THREE.Line;
  private positions: Float32Array;
  private colors: Float32Array;
  private count: number;
  private initialised = false;
  brightness = 1;

  constructor(count = 140) {
    this.count = count;
    this.positions = new Float32Array(count * 3);
    this.colors = new Float32Array(count * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    const mat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.line = new THREE.Line(geo, mat);
    this.line.frustumCulled = false;
  }

  private hist!: Float32Array;

  /** Pushes the fly's tube-local position; history is drawn trailing just behind the fly. */
  push(lx: number, ly: number, sFly: number, dt: number) {
    if (!this.hist) this.hist = new Float32Array(this.count * 3);
    const h = this.hist;
    if (!this.initialised) {
      for (let i = 0; i < this.count; i++) h.set([lx, ly, 0], i * 3);
      this.initialised = true;
    }
    h.copyWithin(3, 0, (this.count - 1) * 3);
    h[0] = lx;
    h[1] = ly;
    h[2] = 0;
    for (let i = 1; i < this.count; i++) {
      h[i * 3 + 1] += dt * 0.06;
      h[i * 3 + 2] += dt;
    }
    const w = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < this.count; i++) {
      toWorld(h[i * 3], h[i * 3 + 1], sFly - h[i * 3 + 2] * 1.3, w);
      this.positions[i * 3] = w.x;
      this.positions[i * 3 + 1] = w.y;
      this.positions[i * 3 + 2] = w.z;
      const t = 1 - i / this.count;
      const a = t * t * 1.6 * this.brightness;
      this.colors[i * 3] = a * 0.95;
      this.colors[i * 3 + 1] = a;
      this.colors[i * 3 + 2] = a * 1.05;
    }
    this.line.geometry.attributes.position.needsUpdate = true;
    this.line.geometry.attributes.color.needsUpdate = true;
  }

  reset() {
    this.initialised = false;
  }
}
