import * as THREE from 'three';
import { sphereCapsuleGap } from '../collision';
import { config } from '../config';
import { clamp, damp, lerp } from '../core/math';
import { toWorld } from './rail';
import { patch } from './world';

type Phase = 'idle' | 'approach' | 'hover' | 'tell' | 'lunge' | 'pass' | 'leave';

const HOLD_D = 7;
const SCALE = 3.2;
const PITCH = 0.6;
const EYE_GLOW = new THREE.Color(0x5fb39a);

function buildModel() {
  const root = new THREE.Group();
  // Custom fog (set per frame) instead of scene fog, which would bleach the silhouette at hover range.
  const body = patch(new THREE.MeshStandardMaterial({ color: 0x0e1716, roughness: 0.5, metalness: 0.2, fog: false }), 'fresnel');
  const eye = patch(
    new THREE.MeshStandardMaterial({ color: 0x1d3a36, roughness: 0.25, metalness: 0.3, fog: false }),
    'fresnel',
  );
  // Smoky wings: past the focal plane the DOF smears thin shapes away, so they must read as mass.
  const wingMat = new THREE.MeshBasicMaterial({
    color: 0x0d1416,
    transparent: true,
    opacity: 0.5,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
  });
  const sphere = new THREE.SphereGeometry(1, 14, 10);
  const part = (mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
    const m = new THREE.Mesh(sphere, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(x, y, z);
    root.add(m);
    return m;
  };
  part(body, 0.14, 0.15, 0.22, 0, 0, 0);
  part(body, 0.09, 0.08, 0.07, 0, 0.01, 0.24);
  part(eye, 0.075, 0.075, 0.07, 0.065, 0.035, 0.27);
  part(eye, 0.075, 0.075, 0.07, -0.065, 0.035, 0.27);
  // Long segmented abdomen with a slight droop.
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    const r = lerp(0.08, 0.045, t);
    part(body, r, r, 0.065, 0, -0.02 - t * t * 0.08, -0.22 - t * 0.85);
  }

  // Wing outline: long narrow blade, pivot at the root, extending along +x.
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.03);
  shape.bezierCurveTo(0.2, 0.12, 0.55, 0.11, 0.68, 0.03);
  shape.bezierCurveTo(0.73, -0.01, 0.71, -0.08, 0.62, -0.09);
  shape.bezierCurveTo(0.4, -0.12, 0.15, -0.07, 0, -0.04);
  const wingGeo = new THREE.ShapeGeometry(shape, 10);
  wingGeo.rotateX(-Math.PI / 2);
  const wings: THREE.Object3D[] = [];
  for (const [side, z, phase] of [
    [1, 0.06, 0],
    [-1, 0.06, 0],
    [1, -0.07, Math.PI * 0.6],
    [-1, -0.07, Math.PI * 0.6],
  ]) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.05, 0.09, z);
    const w = new THREE.Mesh(wingGeo, wingMat);
    w.scale.x = side;
    w.rotation.y = side * (z > 0 ? 0.12 : -0.1);
    pivot.add(w);
    pivot.userData = { side, phase };
    root.add(pivot);
    wings.push(pivot);
  }
  return { root, wings, wingMat, solids: [body, eye] };
}

export interface DragonflyInput {
  flyS: number;
  flyX: number;
  flyY: number;
  time: number;
  /** Encounters per 100 units of travel; 0 disables spawning. */
  rate: number;
  /** Travel distance this frame (for spawn probability). */
  ds: number;
  spawn: boolean;
  camPos: THREE.Vector3;
  fogColor: number;
}

/**
 * A dragonfly predator: surfaces from the fog ahead, hovers watching the fly, freezes (the tell),
 * then lunges straight through where the fly was. A few passes, then it loses interest.
 */
export class Dragonfly {
  readonly group = new THREE.Group();
  private model = buildModel();
  phase: Phase = 'idle';
  private t = 0;
  private x = 0;
  private y = 0;
  private d = 30;
  private hx = 0;
  private hy = 0;
  private lockX = 0;
  private lockY = 0;
  private fromX = 0;
  private fromY = 0;
  private fromD = 0;
  private passes = 0;
  private maxPasses = 2;
  private dartTimer = 0;
  private hoverDur = 2.5;
  private passDur = 1.2;
  private fade = 0;
  private cooldown = 8;
  private side = 1;
  private hitThisPass = false;
  private q = new THREE.Quaternion();
  private look = new THREE.Object3D();
  private head = new THREE.Vector3();
  private tail = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private fogTint = new THREE.Color();
  /** 0..1 loudness of the dragonfly's wing drone. */
  buzz = 0;
  /** -1..1 stereo position of the drone. */
  pan = 0;
  /** 0..1 danger level for the heartbeat. */
  threat = 0;

  constructor() {
    this.model.root.scale.setScalar(SCALE);
    this.group.add(this.model.root);
    this.group.visible = false;
  }

  get active() {
    return this.phase !== 'idle';
  }

  reset() {
    this.phase = 'idle';
    this.group.visible = false;
    this.cooldown = 8;
    this.buzz = 0;
    this.threat = 0;
  }

  summon() {
    this.cooldown = 0;
    this.start();
  }

  private start() {
    this.phase = 'approach';
    this.t = 0;
    this.passes = 0;
    this.maxPasses = 2 + (Math.random() < 0.5 ? 1 : 0);
    this.enterFromSide(28);
    this.fade = 0;
    this.group.visible = true;
  }

  private enterFromSide(d: number) {
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.x = this.side * (config.tube.halfWidth + 1.5);
    this.y = 0.5 + Math.random() * 2;
    this.d = d;
    this.hitThisPass = false;
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.t = 0;
  }

  update(dt: number, inp: DragonflyInput) {
    const cfg = config.dragonfly;
    this.cooldown -= dt;
    if (this.phase === 'idle') {
      this.buzz = 0;
      this.threat = 0;
      if (inp.spawn && inp.rate > 0 && this.cooldown <= 0 && Math.random() < (inp.rate / 100) * inp.ds) this.start();
      if (this.phase === 'idle') return;
    }
    this.t += dt;
    const { halfWidth, halfHeight } = config.tube;

    switch (this.phase) {
      case 'approach':
      case 'hover': {
        this.dartTimer -= dt;
        if (this.dartTimer <= 0) {
          // Dragonflies hold still, then dart to a new station.
          this.dartTimer = 0.5 + Math.random() * 0.8;
          // Stations off to one side and above the fly, so the lunge comes in at an angle.
          const off = this.side * -(1.4 + Math.random() * 1.4);
          this.hx = clamp(inp.flyX + off, -halfWidth * 0.9, halfWidth * 0.9);
          this.hy = clamp(inp.flyY + 0.5 + Math.random() * 1.1, -halfHeight * 0.6, halfHeight * 0.95);
        }
        const k = damp(this.phase === 'approach' ? 2.2 : 6, dt);
        this.x += (this.hx - this.x) * k;
        this.y += (this.hy - this.y) * k;
        this.d += (HOLD_D + Math.sin(inp.time * 1.3) * 0.6 - this.d) * damp(this.phase === 'approach' ? 1.3 : 4, dt);
        if (this.phase === 'approach' && this.d < HOLD_D + 1.2) {
          this.setPhase('hover');
          this.hoverDur = cfg.hoverTime * (0.7 + Math.random() * 0.6);
        }
        if (this.phase === 'hover' && this.t > this.hoverDur) this.setPhase('tell');
        break;
      }
      case 'tell':
        // Freeze and sight down the fly.
        if (this.t > cfg.tellTime) {
          this.lockX = inp.flyX;
          this.lockY = inp.flyY;
          this.fromX = this.x;
          this.fromY = this.y;
          this.fromD = this.d;
          this.setPhase('lunge');
        }
        break;
      case 'lunge': {
        this.d -= cfg.lungeSpeed * dt;
        // Straight line from the hover point through the locked target (d = 0) and beyond.
        const u = (this.fromD - this.d) / this.fromD;
        this.x = lerp(this.fromX, this.lockX, u);
        this.y = lerp(this.fromY, this.lockY, u);
        // Once past the fly it peels up and away instead of flying through the camera.
        const past = Math.max(0, -this.d);
        this.y += past * past * 0.12;
        this.x += (Math.sign(this.x - inp.flyX) || this.side) * past * past * 0.07;
        if (this.d < -7) {
          this.passes++;
          if (this.passes >= this.maxPasses) {
            this.setPhase('leave');
            this.enterFromSide(22);
            this.hx = this.side * (halfWidth + 3);
            this.hy = halfHeight + 1.5;
          } else {
            this.setPhase('pass');
            this.passDur = 0.8 + Math.random() * 1.2;
          }
        }
        break;
      }
      case 'pass':
        // Out of sight behind the camera: loop around and come back out of the fog ahead.
        if (this.t > this.passDur) {
          this.enterFromSide(20);
          this.setPhase('approach');
        }
        break;
      case 'leave': {
        const k = damp(1.2, dt);
        this.x += (this.hx - this.x) * k;
        this.y += (this.hy - this.y) * k;
        this.d += 6 * dt;
        if (this.t > 4) {
          this.phase = 'idle';
          this.group.visible = false;
          this.cooldown = cfg.cooldown;
        }
        break;
      }
    }

    const visible = this.phase !== 'pass';
    this.group.visible = visible;
    this.fade = Math.min(1, this.fade + dt);

    const s = inp.flyS + this.d;
    toWorld(this.x, this.y, s, this.model.root.position);
    // Face along its motion: toward the fly while hunting, away when leaving.
    // Hunting: faces the fly in a 3/4 view, pitched so the camera sees the wing planform
    // (edge-on wings vanish in the defocus); squares up head-on at the tell and lunge.
    if (this.phase === 'lunge') toWorld(this.lockX, this.lockY, inp.flyS - 1, this.tmp);
    else if (this.phase === 'leave') toWorld(this.hx, this.hy, s + 4, this.tmp);
    else toWorld(inp.flyX, inp.flyY, inp.flyS, this.tmp);
    this.look.position.copy(this.model.root.position);
    this.look.lookAt(this.tmp);
    if (this.phase === 'approach' || this.phase === 'hover') {
      this.look.rotateY(this.side * 0.6);
      this.look.rotateX(PITCH);
      this.look.rotateZ(-clamp((this.hx - this.x) * 0.25, -0.6, 0.6));
    } else if (this.phase === 'tell') this.look.rotateX(PITCH * 0.8 + Math.sin(this.t * 40) * 0.03);
    this.q.copy(this.look.quaternion);
    this.model.root.quaternion.slerp(this.q, damp(this.phase === 'lunge' ? 20 : 7, dt));

    const flapHz = this.phase === 'tell' ? 34 : 27;
    for (const w of this.model.wings) {
      const { side, phase } = w.userData as { side: number; phase: number };
      w.rotation.z = side * (0.35 + Math.sin(inp.time * flapHz + phase) * 0.55);
    }
    const cd = this.model.root.position.distanceTo(inp.camPos);
    const fog = 1 - (1 - 0.85 * (1 - Math.exp(-Math.pow(0.035 * cd, 2)))) * this.fade;
    for (const m of this.model.solids) {
      m.emissive.setHex(inp.fogColor).multiplyScalar(fog);
      m.color.setHex(m === this.model.solids[0] ? 0x0e1716 : 0x1d3a36).multiplyScalar(1 - fog);
    }
    // Eyes catch the light: a faint glint through the defocus that flares at the tell.
    const glint = this.phase === 'tell' ? 0.5 + 1.3 * clamp(this.t / 0.25, 0, 1) : this.phase === 'lunge' ? 1.2 : 0.55;
    this.model.solids[1].emissive.add(this.fogTint.copy(EYE_GLOW).multiplyScalar(glint * this.fade * (1 - fog * 0.6)));
    this.model.wingMat.color.setHex(0x0d1416).lerp(this.fogTint.setHex(inp.fogColor), fog);
    this.model.wingMat.opacity = 0.75 * this.fade;

    this.model.root.localToWorld(this.tail.set(0, -0.06, -1.0));
    this.head.set(0, 0, 0.3);
    this.model.root.localToWorld(this.head);

    const dist = Math.hypot(this.x - inp.flyX, this.y - inp.flyY, this.d);
    this.buzz = visible ? clamp(1.2 - dist / 22, 0, 1) * (this.phase === 'tell' || this.phase === 'lunge' ? 1.3 : 1) : 0;
    this.pan = clamp((this.x - inp.flyX) / 4, -1, 1);
    this.threat =
      this.phase === 'tell' ? 0.6 + 0.4 * (this.t / cfg.tellTime) : this.phase === 'lunge' && this.d > -1 ? 1 : this.phase === 'hover' ? 0.35 : 0;
  }

  /** Gap between the fly sphere and the dragonfly body, plus the push direction (tube-local x/y). */
  collide(flyWorld: THREE.Vector3, r: number, flyX: number, flyY: number) {
    if (!this.active || this.phase === 'pass') return null;
    const gap = sphereCapsuleGap(flyWorld, r, this.head, this.tail, config.dragonfly.hitRadius);
    let px = flyX - this.x;
    let py = flyY - this.y;
    const l = Math.hypot(px, py) || 1;
    px /= l;
    py /= l;
    return { gap, px, py, lunging: this.phase === 'lunge', passed: this.d < -0.5, fresh: !this.hitThisPass };
  }

  /** Called on contact: it veers off and gives up. */
  struck() {
    this.hitThisPass = true;
    this.maxPasses = this.passes + 1;
  }

  markNearMiss() {
    this.hitThisPass = true;
  }
}
