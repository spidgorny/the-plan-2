import * as THREE from 'three';

/**
 * Sounds for ambient creatures and drifting leaves. Each one is only heard while it's on screen:
 * level follows fog depth and frustum position, pan follows its screen x.
 */

const v = new THREE.Vector3();

export interface Ear {
  level: number;
  pan: number;
}

/** How audible a world point is from the camera (0 when off-screen or lost in fog). */
export function ear(camera: THREE.PerspectiveCamera, p: THREE.Vector3, out: Ear, fog = 0.06): Ear {
  v.copy(p).applyMatrix4(camera.matrixWorldInverse);
  out.level = 0;
  out.pan = 0;
  if (v.z > -0.3) return out;
  const tanY = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const nx = v.x / (-v.z * tanY * camera.aspect);
  const ny = v.y / (-v.z * tanY);
  const edge = Math.max(Math.abs(nx), Math.abs(ny));
  const onScreen = 1 - THREE.MathUtils.smoothstep(edge, 0.95, 1.25);
  const d = v.length();
  const k = d * fog;
  out.level = onScreen * Math.exp(-k * k) * (1.6 / (1 + d * 0.18));
  out.pan = THREE.MathUtils.clamp(nx, -1, 1) * 0.85;
  return out;
}

/** A looping bed whose gain/pan is the energy-sum of everything that fed it this frame. */
class Bed {
  private gain: GainNode;
  private panner: StereoPannerNode;
  private sum = 0;
  private panSum = 0;

  constructor(
    private ctx: AudioContext,
    src: AudioNode,
    out: AudioNode,
    private scale: number,
  ) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.panner = ctx.createStereoPanner();
    src.connect(this.gain).connect(this.panner).connect(out);
  }

  add(e: Ear) {
    const l2 = e.level * e.level;
    this.sum += l2;
    this.panSum += e.pan * l2;
  }

  flush(on: boolean) {
    const t = this.ctx.currentTime;
    const level = on ? Math.min(1.2, Math.sqrt(this.sum)) : 0;
    const pan = this.sum > 1e-6 ? this.panSum / this.sum : 0;
    this.gain.gain.setTargetAtTime(level * this.scale, t, 0.15);
    this.panner.pan.setTargetAtTime(pan, t, 0.12);
    this.sum = 0;
    this.panSum = 0;
  }
}

export class CreatureSounds {
  private moths: Bed;
  private gnats: Bed;
  private leaves: Bed;
  private lastHuff = 0;

  constructor(
    private ctx: AudioContext,
    private out: AudioNode,
    private noise: AudioBuffer,
  ) {
    this.moths = new Bed(ctx, this.flutter(1100, 1.2, 13, 0.85), out, 0.05);
    this.gnats = new Bed(ctx, this.whine(), out, 0.016);
    this.leaves = new Bed(ctx, this.flutter(2600, 0.7, 2.6, 0.7), out, 0.035);
  }

  private loopNoise() {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = true;
    s.start(0, Math.random() * 1.5);
    return s;
  }

  /** Papery wing flutter: band-passed noise chopped by a wingbeat LFO. */
  private flutter(freq: number, q: number, rate: number, depth: number): AudioNode {
    const ctx = this.ctx;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = q;
    const am = ctx.createGain();
    am.gain.value = 1 - depth;
    const lfo = ctx.createOscillator();
    lfo.type = 'triangle';
    lfo.frequency.value = rate;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = depth;
    // A second, slower wobble so the beat drifts instead of droning.
    const wob = ctx.createOscillator();
    wob.frequency.value = rate * 0.13;
    const wobGain = ctx.createGain();
    wobGain.gain.value = rate * 0.25;
    wob.connect(wobGain).connect(lfo.frequency);
    lfo.connect(lfoGain).connect(am.gain);
    this.loopNoise().connect(bp).connect(am);
    lfo.start();
    wob.start();
    return am;
  }

  /** Thin, beating whine of a gnat cloud: a cluster of detuned sines with fast vibrato. */
  private whine(): AudioNode {
    const ctx = this.ctx;
    const mix = ctx.createGain();
    for (const f of [612, 655, 701, 748, 790]) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      const vib = ctx.createOscillator();
      vib.frequency.value = 5 + Math.random() * 6;
      const vibGain = ctx.createGain();
      vibGain.gain.value = 8 + Math.random() * 10;
      vib.connect(vibGain).connect(o.frequency);
      const g = ctx.createGain();
      g.gain.value = 0.2;
      o.connect(g).connect(mix);
      o.start();
      vib.start();
    }
    return mix;
  }

  private burst(e: Ear, when: number, dur: number, f0: number, f1: number, vel: number, q: number, type: BiquadFilterType = 'bandpass') {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, when);
    f.frequency.exponentialRampToValueAtTime(f1, when + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(vel * e.level, when + Math.min(0.02, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = e.pan;
    src.connect(f).connect(g).connect(p).connect(this.out);
    src.start(when, Math.random() * 1.5);
    src.stop(when + dur + 0.05);
  }

  feedMoth(e: Ear) {
    this.moths.add(e);
  }

  feedGnats(e: Ear) {
    this.gnats.add(e);
  }

  feedLeaf(e: Ear) {
    this.leaves.add(e);
  }

  /** A soft paw press into grass: muffled thud plus a short blade swish. */
  paw(e: Ear, heavy = 1) {
    if (e.level < 0.02) return;
    const t = this.ctx.currentTime + Math.random() * 0.02;
    this.burst(e, t, 0.16, 420, 140, 0.32 * heavy, 0.9, 'lowpass');
    this.burst(e, t + 0.01, 0.12 + Math.random() * 0.06, 3200, 1800, 0.07 * heavy, 0.8);
  }

  /** The fox snuffs at the air when it stops to watch. */
  huff(e: Ear) {
    const t = this.ctx.currentTime;
    if (e.level < 0.02 || t - this.lastHuff < 1.5) return;
    this.lastHuff = t;
    this.burst(e, t, 0.22, 900, 500, 0.12, 1.4);
    this.burst(e, t + 0.3, 0.18, 1000, 600, 0.09, 1.4);
  }

  /** Faint glassy tick as a firefly lights. */
  glint(e: Ear) {
    if (e.level < 0.15) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = 2600 + Math.random() * 1600;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.012 * e.level, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    const p = ctx.createStereoPanner();
    p.pan.value = e.pan;
    o.connect(g).connect(p).connect(this.out);
    o.start(t);
    o.stop(t + 0.55);
  }

  /** A tumbling leaf flips over: dry papery tick. */
  flip(e: Ear) {
    if (e.level < 0.04) return;
    const f = 3500 + Math.random() * 2000;
    this.burst(e, this.ctx.currentTime, 0.07, f, f * 0.7, 0.06, 2.5);
  }

  /** Apply this frame's accumulated beds. */
  flush(on: boolean) {
    this.moths.flush(on);
    this.gnats.flush(on);
    this.leaves.flush(on);
  }
}
