import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import { EDGE } from './spawner';
import { grow, lp, type Growth, type LeafDesc } from './tree';
import { LEAF_GEOS, patch } from './world';

const material = patch(
  new THREE.MeshStandardMaterial({ color: 0x060a09, roughness: 1, side: THREE.DoubleSide }),
  'none',
  'leaf',
  new THREE.Vector2(0.12, 0.45),
  true,
);

interface Cluster {
  leaves: LeafDesc[];
  /** Screen direction of the anchor, radians. */
  theta: number;
  /** Anchor radius in screen half-extents; >1 is outside the frame. */
  r: number;
  depth: number;
  scale: number;
  spin: number;
  phase: number;
  age: number;
}

const TEMPLATES = 10;
const MAX_CLUSTERS = 6;
const PER_KIND = 260;
/** Radius beyond which a cluster has slid out of frame and is recycled. */
const EXIT_R = 1.5;

export interface ForegroundView {
  camera: THREE.PerspectiveCamera;
  speed: number;
  time: number;
  wind: number;
}

export class Foreground {
  readonly group = new THREE.Group();
  private meshes: THREE.InstancedMesh[];
  private fades: THREE.InstancedBufferAttribute[];
  private templates: LeafDesc[][] = [];
  private clusters: Cluster[] = [];
  private rng = mulberry32(9127);
  private m = new THREE.Matrix4();
  private base = new THREE.Matrix4();
  private rot = new THREE.Matrix4();
  private vx = new THREE.Vector3();
  private vy = new THREE.Vector3();
  private vz = new THREE.Vector3();

  constructor() {
    for (let t = 0; t < TEMPLATES; t++) {
      const rng = mulberry32(5000 + t);
      const out: Growth = { branches: [], leaves: [] };
      const opts = { ...EDGE, leafKind: t % 2, leafy: true, budget: 60, accept: () => true, acceptLeaf: () => true };
      grow(rng, opts, out, lp(0, 0, 0), lp(1, (rng() - 0.5) * 0.4, (rng() - 0.5) * 0.6), 2 + rng() * 1.5, 0.04);
      this.templates.push(out.leaves.slice(0, 70));
    }
    this.meshes = LEAF_GEOS.map((g) => {
      const mesh = new THREE.InstancedMesh(g, material, PER_KIND);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.group.add(mesh);
      return mesh;
    });
    this.fades = this.meshes.map((mesh) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(PER_KIND), 1);
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.setAttribute('aFade', a);
      return a;
    });
  }

  reset() {
    this.clusters = [];
  }

  private spawn(): Cluster {
    const r = this.rng;
    // Mostly sides and top; the bottom already has grass.
    const pick = r();
    let theta: number;
    if (pick < 0.7) theta = (r() < 0.5 ? 0 : Math.PI) + (r() - 0.5) * 1.3;
    else theta = Math.PI / 2 + (r() - 0.5) * 1.6;
    return {
      leaves: this.templates[Math.floor(r() * TEMPLATES)],
      theta,
      r: 1.02 + r() * 0.18,
      depth: 0.9 + r() * 0.5,
      scale: 0.08 + r() * 0.06,
      spin: (r() - 0.5) * 0.8,
      phase: r() * 10,
      age: 0,
    };
  }

  update(dt: number, v: ForegroundView, density: number) {
    const cam = v.camera;
    cam.updateMatrixWorld();
    const tanY = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    // Foliage close to the lens slides outward as we pass it, at a fraction of the real parallax.
    const drift = v.speed * 0.012;
    this.clusters = this.clusters.filter((c) => c.r < EXIT_R);
    const want = Math.round(MAX_CLUSTERS * Math.min(1, density));
    if (this.clusters.length < want && this.rng() < dt * 4) this.clusters.push(this.spawn());

    const counts = [0, 0];
    for (const c of this.clusters) {
      c.age += dt;
      c.r += drift * dt * (0.7 + c.r * 0.3);
      const fade = Math.min(1, c.age / 0.8) * (1 - THREE.MathUtils.smoothstep(c.r, EXIT_R - 0.3, EXIT_R));
      const halfH = c.depth * tanY;
      const sway = Math.sin(v.time * 1.7 + c.phase) * 0.06 * v.wind + Math.sin(v.time * 4.3 + c.phase * 2) * 0.02;
      const x = Math.cos(c.theta) * c.r * halfH * cam.aspect;
      const y = Math.sin(c.theta) * c.r * halfH;
      // Grow toward the screen centre.
      this.base
        .makeRotationZ(c.theta + Math.PI + c.spin + sway)
        .scale(this.vx.setScalar(c.scale))
        .setPosition(x, y, -c.depth);
      this.base.premultiply(cam.matrixWorld);
      for (const l of c.leaves) {
        const k = l.kind;
        const i = counts[k];
        if (i >= PER_KIND) continue;
        this.vy.set(l.dir.x, l.dir.y, -l.dir.s);
        this.vz.set(l.nrm.x, l.nrm.y, -l.nrm.s);
        this.vx.crossVectors(this.vy, this.vz);
        const sz = l.size;
        this.rot.makeBasis(this.vx.multiplyScalar(sz), this.vy.multiplyScalar(sz), this.vz.multiplyScalar(sz)).setPosition(l.pos.x, l.pos.y, -l.pos.s);
        this.m.multiplyMatrices(this.base, this.rot);
        this.meshes[k].setMatrixAt(i, this.m);
        this.fades[k].setX(i, fade);
        counts[k]++;
      }
    }
    this.meshes.forEach((mesh, k) => {
      mesh.count = counts[k];
      mesh.instanceMatrix.needsUpdate = true;
      this.fades[k].needsUpdate = true;
    });
  }
}
