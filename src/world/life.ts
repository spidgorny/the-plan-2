import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import type { Wind } from '../fx/wind';
import { ear, type CreatureSounds, type Ear } from '../audio/creatures';
import { toWorld } from './rail';

/**
 * Ambient forest life, purely for mood: blinking fireflies, gnat swarms, moths and the occasional
 * fox padding through the fog beside the flight path. Nothing here collides with the fly.
 */

const GROUND = -4.4;
const AHEAD = 34;
const FIREFLIES = 80;
const SWARMS = 3;
const GNATS = 36;
const MOTHS = 6;

export interface LifeView {
  camS: number;
  camera: THREE.PerspectiveCamera;
  time: number;
  wind: Wind;
  fogColor: number;
  /** 0 = lifeless, 1 = default, 2 = teeming. */
  density: number;
  /** Optional spatial audio for creatures in view. */
  sound?: CreatureSounds | null;
}

const w = { x: 0, y: 0, z: 0 };
const v3 = new THREE.Vector3();
const wp = new THREE.Vector3();
const hear: Ear = { level: 0, pan: 0 };

function glowTexture(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.15, 'rgba(255,255,255,0.8)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.15)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Fireflies {
  readonly points: THREE.Points;
  private local = new Float32Array(FIREFLIES * 3);
  private vel = new Float32Array(FIREFLIES * 3);
  private period = new Float32Array(FIREFLIES);
  private phase = new Float32Array(FIREFLIES);
  private prevF = new Float32Array(FIREFLIES);
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;
  private tint = new THREE.Color(0xd9ff6e);

  constructor(private rng: () => number, tex: THREE.Texture | null) {
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(FIREFLIES * 3), 3);
    this.col = new THREE.BufferAttribute(new Float32Array(FIREFLIES * 3), 3);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('color', this.col);
    const mat = new THREE.PointsMaterial({
      size: 0.32,
      map: tex,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      // Glow carries through fog; attenuated by hand instead.
      fog: false,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    for (let i = 0; i < FIREFLIES; i++) {
      this.period[i] = 2.5 + rng() * 4;
      this.phase[i] = rng();
    }
  }

  respawn(i: number, camS: number, anywhere: boolean) {
    const r = this.rng;
    const j = i * 3;
    this.local[j] = (r() * 2 - 1) * 10;
    // Mostly low, drifting over the grass, a few up in the canopy.
    this.local[j + 1] = r() < 0.75 ? GROUND + 0.4 + r() * 3 : -1.5 + r() * 5;
    this.local[j + 2] = camS + (anywhere ? 2 + r() * (AHEAD - 2) : AHEAD - r() * 6);
    this.vel[j] = this.vel[j + 1] = this.vel[j + 2] = 0;
  }

  reset(camS: number) {
    for (let i = 0; i < FIREFLIES; i++) this.respawn(i, camS, true);
  }

  update(dt: number, v: LifeView) {
    const r = this.rng;
    const n = Math.round(FIREFLIES * Math.min(2, v.density) * 0.5);
    this.points.geometry.setDrawRange(0, n);
    const cam = v.camera.position;
    const pa = this.pos.array as Float32Array;
    const ca = this.col.array as Float32Array;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      if (this.local[j + 2] < v.camS + 0.3 || this.local[j + 2] > v.camS + AHEAD + 4) this.respawn(i, v.camS, false);
      // Lazy wandering.
      this.vel[j] += (r() - 0.5) * 1.2 * dt;
      this.vel[j + 1] += (r() - 0.5) * 0.8 * dt;
      this.vel[j + 2] += (r() - 0.5) * 1.2 * dt;
      const damp = 1 - Math.min(1, dt * 0.6);
      for (let k = 0; k < 3; k++) {
        this.vel[j + k] *= damp;
        this.local[j + k] += this.vel[j + k] * dt;
      }
      this.local[j + 1] = Math.min(3.5, Math.max(GROUND + 0.3, this.local[j + 1]));
      toWorld(this.local[j], this.local[j + 1], this.local[j + 2], w);
      v.wind.velocity(w.x, w.y, w.z, v3);
      this.local[j] += v3.x * 0.15 * dt;
      pa[j] = w.x;
      pa[j + 1] = w.y;
      pa[j + 2] = w.z;

      // A slow glow-up, a bright pulse, then dark for most of the cycle.
      const f = (v.time / this.period[i] + this.phase[i]) % 1;
      // A tiny glassy tick as each nearby one lights up.
      if (v.sound && f < this.prevF[i]) v.sound.glint(ear(v.camera, wp.set(w.x, w.y, w.z), hear, 0.09));
      this.prevF[i] = f;
      const pulse = THREE.MathUtils.smoothstep(f, 0, 0.12) * (1 - THREE.MathUtils.smoothstep(f, 0.12, 0.38));
      const dx = w.x - cam.x;
      const dy = w.y - cam.y;
      const dz = w.z - cam.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const fog = Math.exp(-(d * 0.05) * (d * 0.05)) * THREE.MathUtils.smoothstep(d, 0.8, 2.5);
      const b = (pulse * 1.6 + 0.04) * fog;
      ca[j] = this.tint.r * b;
      ca[j + 1] = this.tint.g * b;
      ca[j + 2] = this.tint.b * b;
    }
    this.pos.needsUpdate = true;
    this.col.needsUpdate = true;
  }
}

class Gnats {
  readonly points: THREE.Points;
  private centers: { x: number; y: number; s: number }[] = [];
  private seeds = new Float32Array(SWARMS * GNATS * 4);
  private pos: THREE.BufferAttribute;

  constructor(private rng: () => number, tex: THREE.Texture | null) {
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(SWARMS * GNATS * 3), 3);
    geo.setAttribute('position', this.pos);
    this.points = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 0.07, map: tex, color: 0x101617, transparent: true, depthWrite: false, opacity: 0.9 }),
    );
    this.points.frustumCulled = false;
    for (let i = 0; i < this.seeds.length; i++) this.seeds[i] = rng();
    for (let k = 0; k < SWARMS; k++) this.centers.push({ x: 0, y: 0, s: -1e9 });
  }

  private place(k: number, camS: number, anywhere: boolean) {
    const r = this.rng;
    const side = r() < 0.5 ? -1 : 1;
    this.centers[k] = { x: side * (1.5 + r() * 6), y: -2.8 + r() * 4.5, s: camS + (anywhere ? 6 + r() * 20 : 22 + r() * 10) };
  }

  reset(camS: number) {
    for (let k = 0; k < SWARMS; k++) this.place(k, camS, true);
  }

  update(v: LifeView) {
    const swarms = Math.min(SWARMS, Math.round(SWARMS * v.density * 0.7));
    this.points.geometry.setDrawRange(0, swarms * GNATS);
    const pa = this.pos.array as Float32Array;
    const t = v.time;
    for (let k = 0; k < swarms; k++) {
      const c = this.centers[k];
      if (c.s < v.camS + 0.5) this.place(k, v.camS, false);
      if (v.sound) {
        toWorld(c.x, c.y, c.s, w);
        v.sound.feedGnats(ear(v.camera, wp.set(w.x, w.y, w.z), hear));
      }
      for (let g = 0; g < GNATS; g++) {
        const i = k * GNATS + g;
        const q = i * 4;
        const a = this.seeds[q] * 6.28;
        const fx = 1.5 + this.seeds[q + 1] * 2.5;
        const fy = 1.8 + this.seeds[q + 2] * 2.5;
        const rad = 0.15 + this.seeds[q + 3] * 0.45;
        // Lissajous loops plus a slow bob of the whole cloud.
        const x = c.x + Math.sin(t * fx + a) * rad;
        const y = c.y + Math.sin(t * fy + a * 1.7) * rad * 0.8 + Math.sin(t * 0.4 + k) * 0.25;
        const s = c.s + Math.cos(t * (fx * 0.9) + a * 0.6) * rad;
        toWorld(x, y, s, w);
        pa[i * 3] = w.x;
        pa[i * 3 + 1] = w.y;
        pa[i * 3 + 2] = w.z;
      }
    }
    this.pos.needsUpdate = true;
  }
}

interface Moth {
  root: THREE.Group;
  left: THREE.Mesh;
  right: THREE.Mesh;
  x: number;
  y: number;
  s: number;
  vx: number;
  vy: number;
  vs: number;
  flap: number;
  heading: number;
}

class Moths {
  readonly group = new THREE.Group();
  private moths: Moth[] = [];

  constructor(private rng: () => number) {
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.02);
    shape.bezierCurveTo(0.12, -0.12, 0.2, -0.04, 0.17, 0.05);
    shape.bezierCurveTo(0.14, 0.12, 0.05, 0.1, 0, 0.03);
    const wing = new THREE.ShapeGeometry(shape, 6);
    wing.rotateX(-Math.PI / 2);
    const wingMat = new THREE.MeshStandardMaterial({ color: 0xb8c2b8, roughness: 0.9, side: THREE.DoubleSide, emissive: 0x1a1f1c });
    const bodyGeo = new THREE.CapsuleGeometry(0.012, 0.07, 2, 6).rotateX(Math.PI / 2);
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x3a3a32, roughness: 1 });
    for (let i = 0; i < MOTHS; i++) {
      const root = new THREE.Group();
      const left = new THREE.Mesh(wing, wingMat);
      const right = new THREE.Mesh(wing, wingMat);
      right.scale.x = -1;
      root.add(left, right, new THREE.Mesh(bodyGeo, bodyMat));
      root.scale.setScalar(0.8 + rng() * 0.6);
      this.group.add(root);
      this.moths.push({ root, left, right, x: 0, y: 0, s: -1e9, vx: 0, vy: 0, vs: 0, flap: rng() * 10, heading: 0 });
    }
  }

  private place(m: Moth, camS: number, anywhere: boolean) {
    const r = this.rng;
    m.x = (r() * 2 - 1) * 8;
    m.y = -3 + r() * 5.5;
    m.s = camS + (anywhere ? 3 + r() * 20 : 18 + r() * 10);
    m.vx = (r() - 0.5) * 2;
    m.vy = 0;
    m.vs = (r() - 0.5) * 2;
  }

  reset(camS: number) {
    for (const m of this.moths) this.place(m, camS, true);
  }

  update(dt: number, v: LifeView) {
    const r = this.rng;
    const n = Math.min(MOTHS, Math.round(MOTHS * v.density * 0.6));
    this.moths.forEach((m, i) => {
      m.root.visible = i < n;
      if (i >= n) return;
      if (m.s < v.camS + 0.4 || m.s > v.camS + AHEAD + 6) this.place(m, v.camS, false);
      // Erratic, jinking flight that keeps drifting rather than hovering.
      m.vx += (r() - 0.5) * 9 * dt;
      m.vy += (r() - 0.5) * 7 * dt + Math.sin(v.time * 2.3 + i) * 0.8 * dt;
      m.vs += (r() - 0.5) * 9 * dt;
      const sp = Math.hypot(m.vx, m.vy, m.vs);
      if (sp > 2.2) {
        m.vx *= 2.2 / sp;
        m.vy *= 2.2 / sp;
        m.vs *= 2.2 / sp;
      }
      m.vx -= m.x * 0.03 * dt;
      m.vy -= (m.y + 0.5) * 0.15 * dt;
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      m.s += m.vs * dt;
      toWorld(m.x, m.y, m.s, w);
      m.root.position.set(w.x, w.y, w.z);
      v.sound?.feedMoth(ear(v.camera, m.root.position, hear));
      const target = Math.atan2(-m.vx, m.vs);
      m.heading += (target - m.heading) * Math.min(1, dt * 6);
      m.root.rotation.set(m.vy * 0.25, m.heading, 0);
      m.flap += dt * 26;
      const a = Math.sin(m.flap) * 0.9 + 0.2;
      m.left.rotation.z = a;
      m.right.rotation.z = -a;
    });
  }
}

class Fox {
  readonly root = new THREE.Group();
  private head = new THREE.Group();
  private legs: THREE.Object3D[] = [];
  private tail = new THREE.Group();
  private active = false;
  private x = 0;
  private s = 0;
  private side = 1;
  private gait = 0;
  private pause = 0;
  private paused = false;
  private look = 0;
  private timer = 18;
  private step = 0;
  private wasStopped = false;
  private mats: { m: THREE.MeshStandardMaterial; base: THREE.Color }[] = [];
  private fogColor = new THREE.Color();

  constructor(private rng: () => number) {
    // Scene fog is thickest at ground level and would erase the fox; it fades with its own lighter fog.
    const mat = (c: number) => {
      const m = new THREE.MeshStandardMaterial({ color: c, roughness: 1, fog: false });
      this.mats.push({ m, base: new THREE.Color(c) });
      return m;
    };
    const fur = mat(0x2e2119);
    const dark = mat(0x15110e);
    const pale = mat(0x5a524b);
    // Built in "fox units" (shoulder height ~1), facing -z.
    const body = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), fur);
    body.scale.set(0.24, 0.27, 0.7);
    body.position.set(0, 1.0, 0);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), pale);
    chest.scale.set(0.17, 0.22, 0.2);
    chest.position.set(0, 0.95, -0.52);
    this.head.position.set(0, 1.18, -0.68);
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), fur);
    skull.scale.set(1, 0.9, 1.1);
    skull.position.set(0, 0.08, -0.12);
    const snout = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.3, 8).rotateX(-Math.PI / 2), fur);
    snout.position.set(0, 0.02, -0.38);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 5), dark);
    nose.position.set(0, 0.02, -0.53);
    const ear = new THREE.ConeGeometry(0.065, 0.2, 6);
    const earL = new THREE.Mesh(ear, dark);
    earL.position.set(-0.09, 0.27, -0.08);
    earL.rotation.z = 0.2;
    const earR = earL.clone();
    earR.position.x = 0.09;
    earR.rotation.z = -0.2;
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.35, 8), fur);
    neck.position.set(0, -0.08, 0.08);
    neck.rotation.x = 0.7;
    this.head.add(skull, snout, nose, earL, earR, neck);
    const brush = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), fur);
    brush.scale.set(0.13, 0.13, 0.48);
    brush.position.set(0, 0, 0.42);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), pale);
    tip.position.set(0, -0.02, 0.86);
    this.tail.add(brush, tip);
    this.tail.position.set(0, 1.02, 0.6);
    this.tail.rotation.x = 0.55;
    const legGeo = new THREE.CylinderGeometry(0.045, 0.03, 0.9, 6).translate(0, -0.45, 0);
    for (const [lx, lz] of [
      [-0.12, -0.45],
      [0.12, -0.45],
      [-0.12, 0.45],
      [0.12, 0.45],
    ]) {
      const leg = new THREE.Mesh(legGeo, dark);
      leg.position.set(lx, 0.92, lz);
      this.legs.push(leg);
    }
    this.root.add(body, chest, this.head, this.tail, ...this.legs);
    this.root.scale.setScalar(3.4);
    this.root.visible = false;
  }

  reset() {
    this.active = false;
    this.root.visible = false;
    this.timer = 15 + this.rng() * 15;
  }

  update(dt: number, v: LifeView) {
    const r = this.rng;
    if (!this.active) {
      this.timer -= dt * Math.max(0, v.density);
      if (this.timer > 0) return;
      this.active = true;
      this.side = r() < 0.5 ? -1 : 1;
      this.x = this.side * (3.4 + r() * 0.8);
      this.s = v.camS + 24;
      this.paused = false;
      this.pause = 0;
      this.look = 0;
    }
    const d = this.s - v.camS;
    // Stops once, as the fly draws near, to watch it pass.
    if (!this.paused && d < 13 && r() < dt * 1.2) {
      this.paused = true;
      this.pause = 2.5 + r() * 2;
    }
    const stopped = this.pause > 0;
    if (stopped) this.pause -= dt;
    // Ambles almost as fast as the fly, so it lingers in view for several seconds.
    const speed = stopped ? 0 : 5.6;
    // Wander slowly outward so it eventually melts into the fog.
    if (this.paused && !stopped) this.x += this.side * 0.6 * dt;
    this.s += speed * dt;
    this.gait += dt * speed * 1.5;
    const swing = stopped ? 0 : 0.45;
    this.legs.forEach((leg, i) => {
      const diag = i === 0 || i === 3 ? 0 : Math.PI;
      leg.rotation.x += (Math.sin(this.gait + diag) * swing - leg.rotation.x) * Math.min(1, dt * 10);
    });
    const lookTarget = stopped ? this.side * 1.5 : 0;
    this.look += (lookTarget - this.look) * Math.min(1, dt * 2.5);
    this.head.rotation.set(stopped ? 0.15 : Math.sin(this.gait * 2) * 0.04, this.look, 0);
    this.tail.rotation.set(0.55 + Math.sin(this.gait) * 0.06, Math.sin(v.time * 1.3) * 0.15, 0);
    toWorld(this.x, GROUND - 0.1 + (stopped ? 0 : Math.abs(Math.sin(this.gait)) * 0.04), this.s, w);
    this.root.position.set(w.x, w.y, w.z);
    this.root.rotation.y = -this.side * 0.08;
    const dist = this.root.position.distanceTo(v.camera.position);
    const f = 0.85 * (1 - Math.exp(-(dist * 0.035) * (dist * 0.035)));
    this.fogColor.setHex(v.fogColor);
    for (const { m, base } of this.mats) {
      m.color.copy(base).multiplyScalar(1 - f);
      m.emissive.copy(this.fogColor).multiplyScalar(f);
    }
    this.root.visible = true;
    if (v.sound) {
      // Its own fog is lighter than the scene's, so it stays audible as long as it stays visible.
      const e = ear(v.camera, wp.copy(this.root.position).setY(this.root.position.y + 2), hear, 0.035);
      // Diagonal pairs land together: one soft footfall every half stride.
      const step = Math.floor(this.gait / Math.PI);
      if (step !== this.step && !stopped) v.sound.paw(e, 0.8 + r() * 0.4);
      this.step = step;
      if (stopped && !this.wasStopped) v.sound.huff(e);
    }
    this.wasStopped = stopped;
    if (d < -3 || d > AHEAD + 20) this.reset();
  }
}

export class Life {
  readonly group = new THREE.Group();
  private rng = mulberry32(4242);
  private fireflies: Fireflies;
  private gnats: Gnats;
  private moths: Moths;
  private fox: Fox;

  constructor(dot: THREE.Texture | null) {
    const glow = glowTexture();
    this.fireflies = new Fireflies(this.rng, glow);
    this.gnats = new Gnats(this.rng, dot);
    this.moths = new Moths(this.rng);
    this.fox = new Fox(this.rng);
    this.group.add(this.fireflies.points, this.gnats.points, this.moths.group, this.fox.root);
  }

  reset(camS: number) {
    this.fireflies.reset(camS);
    this.gnats.reset(camS);
    this.moths.reset(camS);
    this.fox.reset();
  }

  update(dt: number, v: LifeView) {
    this.group.visible = v.density > 0;
    if (!this.group.visible) return;
    this.fireflies.update(dt, v);
    this.gnats.update(v);
    this.moths.update(dt, v);
    this.fox.update(dt, v);
  }

  /** Debug: bring the fox in now. */
  summonFox() {
    (this.fox as unknown as { timer: number }).timer = 0;
  }
}
