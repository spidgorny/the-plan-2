import * as THREE from 'three';
import type { Wind } from './wind';
import {
  BloomEffect,
  BlendFunction,
  DepthOfFieldEffect,
  EffectComposer,
  EffectPass,
  NoiseEffect,
  RenderPass,
  VignetteEffect,
} from 'postprocessing';
import { config } from '../config';
import { FOG_TINT_GLSL } from './fog';

export class Post {
  readonly composer: EffectComposer;
  readonly dof: DepthOfFieldEffect;
  readonly bloom: BloomEffect;
  readonly vignette: VignetteEffect;
  private dofPass: EffectPass;
  private high = true;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
    this.composer.addPass(new RenderPass(scene, camera));
    this.dof = new DepthOfFieldEffect(camera, {
      focusDistance: config.camera.distance,
      focusRange: config.atmosphere.dofRange,
      bokehScale: config.atmosphere.bokehScale,
      resolutionScale: 0.5,
    });
    this.dof.target = new THREE.Vector3();
    this.dofPass = new EffectPass(camera, this.dof);
    this.composer.addPass(this.dofPass);
    this.bloom = new BloomEffect({ intensity: config.atmosphere.bloomIntensity, luminanceThreshold: 0.35, luminanceSmoothing: 0.4, mipmapBlur: true });
    this.vignette = new VignetteEffect({ offset: 0.12, darkness: config.atmosphere.vignetteDarkness });
    const noise = new NoiseEffect({ blendFunction: BlendFunction.OVERLAY });
    noise.blendMode.opacity.value = 0.18;
    this.composer.addPass(new EffectPass(camera, this.bloom, this.vignette, noise));
  }

  setQuality(high: boolean) {
    this.high = high;
    this.dofPass.enabled = high;
    this.bloom.intensity = high ? config.atmosphere.bloomIntensity : config.atmosphere.bloomIntensity * 0.6;
  }

  get isHigh() {
    return this.high;
  }

  update(focus: THREE.Vector3) {
    this.dof.target!.copy(focus);
    this.dof.cocMaterial.focusRange = config.atmosphere.dofRange;
    this.dof.bokehScale = config.atmosphere.bokehScale;
    if (this.high) this.bloom.intensity = config.atmosphere.bloomIntensity;
    this.vignette.darkness = config.atmosphere.vignetteDarkness;
  }

  setSize(w: number, h: number) {
    this.composer.setSize(w, h);
  }

  render(dt: number) {
    this.composer.render(dt);
  }
}

/** Large gradient dome so the fog has a soft glow in the distance. */
export function createSky(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x6a8a97) },
      uHorizon: { value: new THREE.Color(0x3a5562) },
      uBottom: { value: new THREE.Color(0x0e171b) },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec3 vDir; uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom;
      ${FOG_TINT_GLSL}
      void main(){
        vec3 d = normalize(vDir);
        vec3 c = kFogTint(d, uHorizon, 1.0);
        c = mix(c, uBottom, smoothstep(0.05, 0.6, -d.y) * 0.8);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), mat);
  sky.renderOrder = -1;
  return sky;
}

/** Dust motes drifting around the camera; recycled when they leave the volume. */
export class Dust {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private count = 500;

  constructor(tex: THREE.Texture | null) {
    this.pos = new Float32Array(this.count * 3);
    for (let i = 0; i < this.count; i++) this.respawn(i, new THREE.Vector3(), true);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    const mat = new THREE.PointsMaterial({
      size: 0.06,
      map: tex,
      color: 0xbfd6e2,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  private respawn(i: number, center: THREE.Vector3, anywhere: boolean) {
    this.pos[i * 3] = center.x + (Math.random() - 0.5) * 24;
    this.pos[i * 3 + 1] = center.y + (Math.random() - 0.5) * 14;
    this.pos[i * 3 + 2] = center.z - (anywhere ? Math.random() * 40 : 30 + Math.random() * 10);
  }

  private wv = new THREE.Vector3();
  private vel = new Float32Array(500 * 3);

  /** Specks ride the wind, and the fly's passage shoves and swirls them aside. */
  update(cam: THREE.Vector3, dt: number, time: number, wind?: Wind, fly?: THREE.Vector3) {
    const v = this.vel;
    const k = 1 - Math.min(1, dt * 2.5);
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      let ax = Math.sin(time * 0.3 + i) * 0.05;
      let ay = Math.cos(time * 0.2 + i * 1.7) * 0.05 - 0.03;
      let az = 0;
      if (wind) {
        wind.velocity(this.pos[j], this.pos[j + 1], this.pos[j + 2], this.wv);
        ax += this.wv.x;
        ay += this.wv.y;
        az += this.wv.z;
      }
      if (fly) {
        const dx = this.pos[j] - fly.x;
        const dy = this.pos[j + 1] - fly.y;
        const dz = this.pos[j + 2] - fly.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < 2.5) {
          const f = (2.5 - d2) * 1.4;
          v[j] += (dx * f - dy * f * 0.6) * dt;
          v[j + 1] += (dy * f + dx * f * 0.6) * dt;
        }
      }
      v[j] *= k;
      v[j + 1] *= k;
      v[j + 2] *= k;
      this.pos[j] += (ax + v[j]) * dt;
      this.pos[j + 1] += (ay + v[j + 1]) * dt;
      this.pos[j + 2] += (az + v[j + 2]) * dt;
      const dz = this.pos[j + 2] - cam.z;
      const dx = this.pos[j] - cam.x;
      if (dz > 2 || dz < -45 || Math.abs(dx) > 14) this.respawn(i, cam, false);
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}
