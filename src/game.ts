import * as THREE from 'three';
import { AudioEngine } from './audio/audio';
import { config } from './config';
import { Input } from './core/input';
import { clamp, damp } from './core/math';
import { createFlight, HitTracker, startTumble, stepFlight, type FlightState } from './fly/flight';
import { FlyModel } from './fly/flyModel';
import { Trail } from './fly/trail';
import { FogVolumes, patchFogChunks } from './fx/fog';
import { ear, type Ear } from './audio/creatures';
import { createSky, Dust, Post } from './fx/post';
import { Rain } from './fx/rain';
import { Wind } from './fx/wind';
import { Ui } from './ui/ui';
import { beatAt, CHAPTER1_CHECKPOINTS, CHAPTER1_END } from './world/beats';
import { Dragonfly } from './world/dragonfly';
import { Foreground } from './world/foreground';
import { Life } from './world/life';
import { toWorld } from './world/rail';
import { MOTE_TEX, rimUniforms, World } from './world/world';

patchFogChunks();

export interface GameOptions {
  seed: number;
  endless: boolean;
  start: number;
  god: boolean;
}

type State = 'title' | 'playing' | 'paused' | 'fainting' | 'ending' | 'ended';

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly post: Post;
  readonly audio = new AudioEngine();
  readonly world: World;
  readonly input: Input;
  readonly ui: Ui;
  private fly = new FlyModel();
  private trail = new Trail();
  private dust = new Dust(MOTE_TEX);
  private sky = createSky();
  private volumes = new FogVolumes((z) => {
    const c = toWorld(0, 0, -z);
    return { x: c.x, y: c.y };
  });
  readonly wind = new Wind();
  private foreground = new Foreground();
  readonly life = new Life(MOTE_TEX);
  readonly dragonfly = new Dragonfly();
  readonly rain = new Rain();
  private fogColor = new THREE.Color(config.atmosphere.fogColor);
  private leafEar: Ear = { level: 0, pan: 0 };
  private fogDry = new THREE.Color();
  private fogWet = new THREE.Color();
  private buffet = 0;
  private buffetDir = new THREE.Vector2();
  private whooshCooldown = 0;
  private dfMinGap = Infinity;
  private flyLight = new THREE.PointLight(0xd6ecf7, 2.2, 6, 1.6);

  state: State = 'title';
  private resumeState: State = 'playing';
  s = 0;
  pos = new THREE.Vector2();
  vel = new THREE.Vector2();
  flight: FlightState = createFlight();
  hits = new HitTracker();
  private checkpoint = 0;
  private time = 0;
  private stateTime = 0;
  private hitCooldown = 0;
  private spin = new THREE.Vector3();
  private spinAngle = new THREE.Vector3();
  private shake = 0;
  private trailBoost = 0;
  private camS = 0;
  private camPos = new THREE.Vector3();
  private flyWorld = new THREE.Vector3();
  private lastBeat = '';
  private faintReset = false;
  reduceMotion = false;
  threat = 0;
  lastGap = Infinity;

  constructor(
    canvas: HTMLCanvasElement,
    overlay: HTMLElement,
    private opts: GameOptions,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false, stencil: false, depth: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.camera = new THREE.PerspectiveCamera(config.camera.fov, 1, 0.05, 500);

    const fogColor = new THREE.Color(config.atmosphere.fogColor);
    this.scene.background = fogColor;
    this.scene.fog = new THREE.FogExp2(fogColor, config.atmosphere.fogDensity);
    this.scene.add(new THREE.HemisphereLight(0x9ab8c6, 0x0a1013, 0.9));
    const sun = new THREE.DirectionalLight(0xc6dbe5, 0.9);
    sun.position.set(-2, 10, -12);
    this.scene.add(sun, sun.target);
    this.scene.add(this.sky, this.life.group, this.dragonfly.group, this.rain.group, this.foreground.group, this.volumes.group, this.dust.points, this.trail.line, this.fly.root, this.flyLight);

    this.world = new World(opts.seed, opts.endless, CHAPTER1_END);
    this.scene.add(this.world.group);
    this.post = new Post(this.renderer, this.scene, this.camera);
    this.input = new Input(canvas);

    this.ui = new Ui(overlay, {
      onStart: () => this.begin(),
      onResume: () => this.setPaused(false),
      onRestart: () => this.restart(),
      onQuality: (high) => {
        this.post.setQuality(high);
        this.renderer.setPixelRatio(high ? Math.min(window.devicePixelRatio, 1.5) : 0.75);
        this.resize();
        return high;
      },
      onReduceMotion: (on) => (this.reduceMotion = on),
      onMute: (on) => {
        this.audio.setMuted(on);
        return on;
      },
    });

    this.resetTo(opts.start);
    this.ui.setFade(0.35);
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  private resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private begin() {
    this.audio.start();
    this.state = 'playing';
    this.stateTime = 0;
    this.ui.setFade(0);
    this.ui.showCaption(this.opts.endless ? 'endless' : 'i · the canopy');
  }

  private restart() {
    this.ui.hideEnd();
    this.ui.showPause(false);
    this.audio.setPaused(false);
    this.audio.recover();
    this.checkpoint = this.opts.start;
    this.resetTo(this.opts.start);
    this.world.motesTaken = 0;
    this.state = 'playing';
    this.stateTime = 0;
    this.ui.setFade(0);
  }

  private resetTo(s: number) {
    this.s = s;
    this.checkpoint = Math.max(this.checkpoint, 0);
    this.pos.set(0, 0);
    this.vel.set(0, 0);
    this.flight = createFlight();
    this.hits.reset();
    this.spinAngle.set(0, 0, 0);
    this.spin.set(0, 0, 0);
    this.world.clear();
    this.volumes.reset();
    this.foreground.reset();
    this.trail.reset();
    this.camS = s - config.camera.distance;
    this.life.reset(this.camS);
    this.dragonfly.reset();
    this.rain.reset();
    this.hitCooldown = 1.5;
    this.buffet = 0;
  }

  setPaused(p: boolean) {
    if (p && (this.state === 'playing' || this.state === 'fainting' || this.state === 'ending')) {
      this.resumeState = this.state;
      this.state = 'paused';
    } else if (!p && this.state === 'paused') {
      this.state = this.resumeState;
    } else return;
    this.ui.showPause(p);
    this.audio.setPaused(p);
  }

  update(rawDt: number) {
    const dt = Math.min(rawDt, 1 / 20);
    this.input.update(dt, config.handling.keyboardRate);
    if (this.input.pauseRequested) {
      this.input.pauseRequested = false;
      this.setPaused(this.state !== 'paused');
    }
    if (this.state === 'paused') {
      this.input.consume();
      this.render(0);
      return;
    }
    this.time += dt;
    this.stateTime += dt;

    const live = this.state === 'playing' || this.state === 'title';
    const acts = this.state === 'playing' ? this.input.consume() : (this.input.consume(), { jolt: false, reverse: false });
    if (this.state === 'title') {
      this.flight.speed = config.flight.baseSpeed * 0.25;
    }
    const started = stepFlight(this.flight, acts, dt);
    if (started === 'jolt') this.audio.jolt();
    if (started === 'reverse') this.audio.reverse();
    if (this.state === 'title') this.flight.speed = config.flight.baseSpeed * 0.25;

    const prevS = this.s;
    this.s = Math.max(0, this.s + this.flight.speed * dt);
    this.wind.update(dt, config.wind.strength);
    this.applyAir(dt);
    this.updateLateral(dt);
    this.updateFlyTransform(dt);

    this.dragonfly.update(dt, {
      flyS: this.s,
      flyX: this.pos.x,
      flyY: this.pos.y,
      time: this.time,
      rate: beatAt(this.s, this.opts.endless).dragonflies ?? 0,
      ds: Math.max(0, this.s - prevS),
      spawn: this.state === 'playing',
      camPos: this.camera.position,
      fogColor: this.fogColor.getHex(),
    });
    this.audio.dragon(this.dragonfly.buzz, this.dragonfly.pan, this.dragonfly.threat);
    const rainTarget = Math.max(config.atmosphere.rain, beatAt(this.s, this.opts.endless).rain ?? 0);
    this.rain.update(dt, rainTarget, this.camera.position, this.wind, this.s, this.pos.x, this.state === 'playing');
    this.audio.rain(this.state === 'ended' ? 0 : this.rain.level, dt);
    this.fogColor.copy(this.fogDry.setHex(config.atmosphere.fogColor)).lerp(this.fogWet.setHex(config.rain.fogColor), this.rain.level * 0.6);
    this.hitCooldown -= dt;
    this.whooshCooldown -= dt;
    this.threat = this.state === 'playing' ? this.dragonfly.threat : 0;
    if (this.state === 'playing') {
      this.checkCollisions();
      for (const cp of CHAPTER1_CHECKPOINTS) if (this.s >= cp && cp > this.checkpoint) this.checkpoint = cp;
      const beat = beatAt(this.s, this.opts.endless);
      if (beat.name !== this.lastBeat) this.lastBeat = beat.name;
      if (!this.opts.endless && this.s >= CHAPTER1_END - 45) {
        this.state = 'ending';
        this.stateTime = 0;
        this.audio.fadeOutMusic(6);
      }
    }
    if (this.state === 'fainting') this.updateFaint();
    if (this.state === 'ending') {
      this.ui.setFade(clamp(this.stateTime / 6, 0, 1), '#05080a');
      if (this.stateTime > 6.5) {
        this.state = 'ended';
        this.ui.showEnd(this.world.motesTaken);
      }
    }

    this.world.update(this.s, dt, this.time, this.wind);
    this.wind.setFly(this.flyWorld, Math.abs(this.flight.speed) / config.flight.baseSpeed);
    const taken = live ? this.world.collectMotes(this.flyWorld) : 0;
    if (taken) {
      this.audio.chime();
      this.trailBoost = Math.min(2, this.trailBoost + 0.8 * taken);
    }
    this.trailBoost = Math.max(0, this.trailBoost - dt * 0.4);
    this.trail.brightness = (0.45 + this.flight.energy * 0.55) * (1 + this.trailBoost);
    this.trail.push(this.pos.x, this.pos.y, this.s, dt);
    this.fly.setWingGlow(this.flight.energy + this.trailBoost * 0.5);

    this.audio.update(dt, this.flight.speed, this.flight.energy, Math.max(this.threat, this.hits.stress(this.time) * 0.35), this.state !== 'ended');
    this.updateCamera(dt);
    this.render(dt);
  }

  private updateLateral(dt: number) {
    const h = config.handling;
    const { halfWidth, halfHeight } = config.tube;
    const tumbling = this.flight.mode === 'tumble';
    const control = tumbling ? 0.25 : 1;
    const tx = this.input.target.x * halfWidth;
    const ty = this.input.target.y * halfHeight;
    const ax = ((tx - this.pos.x) * h.stiffness * control - this.vel.x * h.damping) * dt;
    const ay = ((ty - this.pos.y) * h.stiffness * control - this.vel.y * h.damping) * dt;
    this.vel.x += ax;
    this.vel.y += ay;
    // Soft walls.
    const over = (v: number, lim: number) => (Math.abs(v) > lim ? (Math.abs(v) - lim) * Math.sign(v) : 0);
    this.vel.x -= over(this.pos.x, halfWidth) * 30 * dt;
    this.vel.y -= over(this.pos.y, halfHeight) * 30 * dt;
    this.pos.addScaledVector(this.vel, dt);
  }

  private updateFlyTransform(dt: number) {
    const h = config.handling;
    const wob = h.wobble * (this.reduceMotion ? 0.4 : 1);
    const wx = Math.sin(this.time * 2.3) * wob + Math.sin(this.time * 5.1) * wob * 0.4;
    const wy = Math.sin(this.time * 1.7 + 1) * wob + Math.sin(this.time * 6.3) * wob * 0.3;
    toWorld(this.pos.x + wx, this.pos.y + wy, this.s, this.flyWorld);
    this.fly.root.position.copy(this.flyWorld);

    this.spinAngle.addScaledVector(this.spin, dt);
    this.spin.multiplyScalar(1 - damp(1.6, dt));
    this.spinAngle.multiplyScalar(1 - damp(this.flight.mode === 'tumble' ? 0.6 : 3, dt));
    const bank = -this.vel.x * h.bank * (this.reduceMotion ? 0.5 : 1);
    const pitch = this.vel.y * 0.06 - (this.flight.speed - config.flight.baseSpeed) * 0.02;
    this.fly.root.rotation.set(pitch + this.spinAngle.x, -this.vel.x * 0.04 + this.spinAngle.y, bank + this.spinAngle.z);
    const effort = clamp(Math.abs(this.flight.speed) / config.flight.joltSpeed, 0.3, 1);
    this.fly.update(dt, effort);
    this.flyLight.position.copy(this.flyWorld);
    this.flyLight.intensity = 1.6 + this.flight.energy * 0.8 + this.trailBoost * 0.8;
    rimUniforms.uFlyPos.value.copy(this.flyWorld);
  }

  /** Gust drift plus turbulence from air squeezing past nearby branches. */
  private applyAir(dt: number) {
    if (this.state !== 'playing') {
      this.buffet = 0;
      return;
    }
    this.vel.x += this.wind.dir.x * this.wind.gust * config.wind.flyPush * dt;
    const b = this.buffet * (this.reduceMotion ? 0.4 : 1);
    if (b <= 0) return;
    const t = this.time;
    this.vel.x += (this.buffetDir.x * 2.6 + (Math.sin(t * 19.7) + Math.sin(t * 31.3) * 0.5) * 2) * b * dt;
    this.vel.y += (this.buffetDir.y * 2.6 + (Math.sin(t * 23.3 + 1) + Math.sin(t * 37.1) * 0.5) * 2) * b * dt;
    this.spin.z += (Math.sin(t * 29.1) * 16 + this.buffetDir.x * 6) * b * dt;
    this.spin.x += Math.sin(t * 25.7 + 2) * 9 * b * dt;
    this.shake = Math.max(this.shake, b * 0.22);
    this.buffet = Math.max(0, this.buffet - dt * 1.8);
  }

  private checkCollisions() {
    const r = config.hits.flyRadius;
    if (this.opts.god) return;
    const res = this.world.collide(this.flyWorld, r);
    this.lastGap = res.branchGap;
    const margin = config.hits.nearMissMargin;
    if (res.branchGap < margin) this.threat = Math.max(this.threat, (1 - Math.max(0, res.branchGap) / margin) * 0.8);
    if (res.nearGap < margin) {
      const speed = clamp(Math.abs(this.flight.speed) / config.flight.baseSpeed, 0.3, 2);
      const k = Math.pow(1 - Math.max(0, res.nearGap) / margin, 2) * speed * config.hits.buffet;
      if (k > 0.25 && k > this.buffet + 0.1 && this.whooshCooldown <= 0) {
        this.audio.whoosh(k);
        this.whooshCooldown = 0.4;
      }
      this.wind.kick(k);
      this.buffet = Math.max(this.buffet, k);
      this.buffetDir.set(res.push.x, res.push.y);
    }
    this.checkDragonfly(r);
    this.checkRain(r);
    if (this.hitCooldown > 0) return;
    const shove = (amount: number) => this.vel.add(new THREE.Vector2(res.push.x, res.push.y).multiplyScalar(amount));
    if (res.branchGap < 0) {
      this.hitCooldown = config.hits.hitCooldown;
      startTumble(this.flight);
      this.audio.hit();
      this.shake = 1;
      this.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 18);
      this.vel.multiplyScalar(-0.3);
      shove(5);
      this.wind.kick(1.5);
      if (this.hits.hit(this.time)) this.startFaint();
    } else if (res.twigHit) {
      this.hitCooldown = 0.6;
      this.flight.speed *= 0.55;
      this.audio.snap();
      this.audio.brush();
      this.shake = Math.max(this.shake, 0.5);
      this.spin.z += (Math.random() - 0.5) * 12;
      this.spin.x += (Math.random() - 0.5) * 6;
      shove(3.2);
      this.buffet = Math.max(this.buffet, 1);
      this.wind.kick(1.2);
    } else if (res.leafHit) {
      this.hitCooldown = 0.45;
      this.flight.speed *= 0.7;
      this.audio.brush();
      this.shake = Math.max(this.shake, 0.3);
      this.spin.z += (Math.random() - 0.5) * 8;
      this.spin.x += (Math.random() - 0.5) * 4;
      shove(1.8);
      this.buffet = Math.max(this.buffet, 0.6);
      this.wind.kick(1);
    }
  }

  /** Not counted toward fainting: a drop is a heavy, wet shove, not an injury. */
  private checkRain(r: number) {
    const at = this.rain.hit(this.flyWorld, r);
    if (!at) return;
    this.audio.splat();
    this.vel.y -= config.rain.knock;
    this.vel.x += Math.sign(this.flyWorld.x - at.x || Math.random() - 0.5) * config.rain.knock * 0.3;
    this.flight.speed *= 0.6;
    this.spin.x += 6 + Math.random() * 4;
    this.spin.z += (Math.random() - 0.5) * 10;
    this.shake = Math.max(this.shake, 0.6);
    this.buffet = Math.max(this.buffet, 0.7);
    this.buffetDir.set(0, -1);
    this.wind.kick(0.8);
  }

  private checkDragonfly(r: number) {
    const c = this.dragonfly.collide(this.flyWorld, r, this.pos.x, this.pos.y);
    if (!c || !c.lunging || !c.fresh) {
      this.dfMinGap = Infinity;
      return;
    }
    const margin = config.hits.nearMissMargin * 1.6;
    this.dfMinGap = Math.min(this.dfMinGap, c.gap);
    if (c.gap < 0 && this.hitCooldown <= 0) {
      this.dragonfly.struck();
      this.hitCooldown = config.hits.hitCooldown;
      startTumble(this.flight);
      this.audio.hit();
      this.shake = 1;
      this.spin.set((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 22);
      this.vel.set(c.px * 6, c.py * 6);
      this.wind.kick(1.8);
      if (this.hits.hit(this.time)) this.startFaint();
    } else if (c.passed && this.dfMinGap < margin) {
      // Its passing wingbeat slams the air around the fly.
      this.dragonfly.markNearMiss();
      const k = (1 - Math.max(0, this.dfMinGap) / margin) * 1.6 * config.hits.buffet;
      this.audio.whoosh(Math.min(1.5, k + 0.4));
      this.whooshCooldown = 0.4;
      this.wind.kick(k + 0.5);
      this.buffet = Math.max(this.buffet, k);
      this.buffetDir.set(c.px, c.py);
      this.vel.x += c.px * 2.5 * k;
      this.vel.y += c.py * 2.5 * k;
    }
  }

  private startFaint() {
    this.state = 'fainting';
    this.stateTime = 0;
    this.faintReset = false;
    this.audio.faint();
  }

  private updateFaint() {
    const t = this.stateTime;
    if (t < 1.2) this.ui.setFade(t / 1.2);
    else if (t < 3) {
      this.ui.setFade(1);
      if (!this.faintReset) {
        this.faintReset = true;
        this.resetTo(this.checkpoint);
      }
    } else if (t < 4.5) {
      this.ui.setFade(1 - (t - 3) / 1.5);
      if (this.faintReset) {
        this.faintReset = false;
        this.audio.recover();
      }
    } else {
      this.ui.setFade(0);
      this.state = 'playing';
      this.stateTime = 0;
    }
  }

  private updateCamera(dt: number) {
    const c = config.camera;
    const target = this.s - c.distance;
    this.camS += (target - this.camS) * damp(c.lag, dt);
    this.camS = clamp(this.camS, this.s - c.distance - 3.5, this.s - c.distance * 0.55);
    const follow = 0.6;
    toWorld(this.pos.x * follow, this.pos.y * follow + c.height, this.camS, this.camPos);
    const motion = this.reduceMotion ? 0 : 1;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    const sh = this.shake * this.shake * 0.12 * motion;
    this.camera.position.set(this.camPos.x + (Math.random() - 0.5) * sh, this.camPos.y + (Math.random() - 0.5) * sh, this.camPos.z);
    const look = toWorld(this.pos.x * 0.75, this.pos.y * 0.75 + 0.2, this.s + 4);
    this.camera.lookAt(look.x, look.y, look.z);
    this.camera.rotateZ(-this.vel.x * 0.012 * motion);

    let fov = c.fov;
    if (this.flight.mode === 'jolt') fov = c.joltFov;
    if (this.flight.mode === 'reverse') fov = c.reverseFov;
    fov = c.fov + (fov - c.fov) * (this.reduceMotion ? 0.3 : 1);
    this.camera.fov += (fov - this.camera.fov) * damp(4, dt);
    this.camera.updateProjectionMatrix();

    this.sky.position.copy(this.camera.position);
    this.dust.update(this.camera.position, dt, this.time, this.wind, this.flyWorld);
    this.volumes.update(this.camera.position, dt);
    this.foreground.update(
      dt,
      { camera: this.camera, speed: Math.abs(this.flight.speed), time: this.time, wind: config.wind.strength },
      config.atmosphere.foreground,
    );
    const sound = this.audio.creatures;
    this.life.update(dt, { camS: this.camS, camera: this.camera, time: this.time, wind: this.wind, fogColor: this.fogColor.getHex(), density: config.atmosphere.life, sound });
    if (sound) {
      this.world.forEachFallingLeaf((p, flipped) => {
        const e = ear(this.camera, p, this.leafEar);
        sound.feedLeaf(e);
        if (flipped) sound.flip(e);
      });
      sound.flush(this.state !== 'ended' && this.state !== 'title');
    }
  }

  private render(dt: number) {
    const fog = this.scene.fog as THREE.FogExp2;
    fog.density = config.atmosphere.fogDensity + config.rain.fogDensity * this.rain.level;
    fog.color.copy(this.fogColor);
    (this.scene.background as THREE.Color).copy(this.fogColor);
    (this.sky.material as THREE.ShaderMaterial).uniforms.uHorizon.value.copy(this.fogColor);
    this.volumes.opacity = config.atmosphere.mist;
    this.volumes.fogColor = this.fogColor;
    this.volumes.fogDensity = fog.density;
    this.post.update(this.flyWorld);
    this.post.render(dt);
  }

  get beatName() {
    return beatAt(this.s, this.opts.endless).name;
  }
}
