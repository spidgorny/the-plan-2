import * as THREE from 'three';
import { config } from '../config';
import { toWorld } from '../world/rail';
import type { Wind } from './wind';

const STREAKS = 1200;
const DROPS = 14;
const DROP_R = 0.09;

interface Drop {
  x: number;
  y: number;
  s: number;
  vy: number;
  live: boolean;
  mesh: THREE.Mesh;
}

/**
 * Rain: thin streaks falling around the camera (slanted by the wind), plus a few fat drops
 * at the fly's scale that fall through the flight path. A drop is a boulder to a fly.
 */
export class Rain {
  readonly group = new THREE.Group();
  /** Smoothed 0..1 intensity. */
  level = 0;
  private streaks: THREE.InstancedMesh;
  private pos = new Float32Array(STREAKS * 3);
  private m4 = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler(0, 0, 0, 'YXZ');
  private sc = new THREE.Vector3();
  private p3 = new THREE.Vector3();
  private speed = new Float32Array(STREAKS);
  private drops: Drop[] = [];
  private spawnAcc = 0;
  private wv = new THREE.Vector3();

  constructor() {
    // Thin camera-facing quads: 1px lines would vanish under the shallow depth of field.
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xd2e6ec,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.streaks = new THREE.InstancedMesh(geo, mat, STREAKS);
    this.streaks.frustumCulled = false;
    for (let i = 0; i < STREAKS; i++) {
      this.speed[i] = 13 + Math.random() * 6;
      this.respawn(i, new THREE.Vector3(), true);
    }
    const dropGeo = new THREE.SphereGeometry(1, 12, 10);
    const dropMat = new THREE.MeshStandardMaterial({
      color: 0xc8e0e7,
      roughness: 0.02,
      metalness: 0.2,
      emissive: 0x7d9ea8,
      transparent: true,
      opacity: 0.85,
    });
    for (let i = 0; i < DROPS; i++) {
      const mesh = new THREE.Mesh(dropGeo, dropMat);
      mesh.visible = false;
      this.group.add(mesh);
      this.drops.push({ x: 0, y: 0, s: 0, vy: 0, live: false, mesh });
    }
    this.group.add(this.streaks);
  }

  private respawn(i: number, c: THREE.Vector3, anywhere: boolean) {
    const j = i * 3;
    // Bias depth toward the focal band (the fly sits ~5 units ahead) so many streaks stay crisp.
    const u = Math.random();
    const depth = u < 0.5 ? 4 + Math.random() * 4 : 3.5 + Math.random() * 26;
    const spread = 4 + depth * 0.7;
    this.pos[j] = c.x + (Math.random() - 0.5) * spread * 2;
    this.pos[j + 1] = c.y + (anywhere ? Math.random() * 14 - 6 : 6 + Math.random() * 2);
    this.pos[j + 2] = c.z - depth;
  }

  reset() {
    for (const d of this.drops) {
      d.live = false;
      d.mesh.visible = false;
    }
    this.spawnAcc = 0;
  }

  update(dt: number, target: number, cam: THREE.Vector3, wind: Wind, flyS: number, flyX: number, spawnDrops: boolean) {
    this.level += (target - this.level) * Math.min(1, dt * 0.25);
    if (this.level < 0.002) this.level = 0;
    const lv = this.level;
    this.group.visible = lv > 0;
    if (!lv) return;

    // Streaks.
    const n = Math.floor(STREAKS * Math.min(1, lv * 1.2));
    this.streaks.count = n;
    (this.streaks.material as THREE.MeshBasicMaterial).opacity = 0.32 * Math.min(1, lv * 1.5);
    const slant = wind.dir.x * (0.6 + wind.gust * 2.4);
    const p = this.pos;
    for (let i = 0; i < n; i++) {
      const j = i * 3;
      const v = this.speed[i];
      p[j] += slant * dt;
      p[j + 1] -= v * dt;
      if (p[j + 1] < cam.y - 7 || p[j + 2] > cam.z - 3 || p[j + 2] < cam.z - 32 || Math.abs(p[j] - cam.x) > 4 + (cam.z - p[j + 2]) * 0.7)
        this.respawn(i, cam, false);
      // Face the camera around the vertical, tilt with the slant; length is ~40 ms of motion blur.
      const dx = cam.x - p[j];
      const dz = cam.z - p[j + 2];
      this.e.set(0, Math.atan2(dx, dz), Math.atan2(slant, v) * Math.sign(dz || 1));
      this.q.setFromEuler(this.e);
      this.m4.compose(this.p3.set(p[j], p[j + 1], p[j + 2]), this.q, this.sc.set(0.01, v * 0.04, 1));
      this.streaks.setMatrixAt(i, this.m4);
    }
    this.streaks.instanceMatrix.needsUpdate = true;

    // Fat drops falling through the path ahead, biased toward where the fly is.
    if (spawnDrops) {
      this.spawnAcc += dt * lv * config.rain.dropsPerSec;
      while (this.spawnAcc >= 1) {
        this.spawnAcc -= 1;
        const d = this.drops.find((q) => !q.live);
        if (!d) break;
        const { halfWidth, halfHeight } = config.tube;
        d.live = true;
        d.mesh.visible = true;
        d.x = Math.max(-halfWidth, Math.min(halfWidth, flyX + (Math.random() - 0.5) * 4));
        d.s = flyS + 6 + Math.random() * 16;
        d.y = halfHeight + 2 + Math.random() * 3;
        d.vy = -(5 + Math.random() * 2);
      }
    }
    for (const d of this.drops) {
      if (!d.live) continue;
      d.vy = Math.max(-11, d.vy - 9 * dt);
      d.y += d.vy * dt;
      wind.velocity(d.mesh.position.x, d.mesh.position.y, d.mesh.position.z, this.wv);
      d.x += this.wv.x * dt * 0.5;
      toWorld(d.x, d.y, d.s, d.mesh.position);
      // Oblate wobble, stretched slightly along the fall.
      const w = Math.sin(d.y * 7 + d.s) * 0.12;
      d.mesh.scale.set(DROP_R * (1.05 + w), DROP_R * (1.25 - w), DROP_R * (1.05 + w));
      if (d.y < -config.tube.halfHeight - 2.5 || d.s < flyS - 8) {
        d.live = false;
        d.mesh.visible = false;
      }
    }
  }

  /** Returns the push direction if a drop strikes the fly sphere (and consumes the drop). */
  hit(fly: THREE.Vector3, r: number): THREE.Vector3 | null {
    for (const d of this.drops) {
      if (!d.live) continue;
      const rr = r + DROP_R * 1.1;
      if (d.mesh.position.distanceToSquared(fly) < rr * rr) {
        d.live = false;
        d.mesh.visible = false;
        return d.mesh.position.clone();
      }
    }
    return null;
  }
}
