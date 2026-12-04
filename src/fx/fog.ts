import * as THREE from 'three';

/**
 * Shared GLSL: in-scattered fog colour for a view direction. A diffuse light sits ahead and a little
 * above the flight path, so fog toward it glows pale cyan while the floor and periphery sink to near black.
 */
export const FOG_TINT_GLSL = `
  vec3 kFogTint(vec3 dir, vec3 base, float depth01) {
    vec3 L = normalize(vec3(0.0, 0.3, -1.0));
    float l = max(dot(dir, L), 0.0);
    float halo = pow(l, 3.0);
    float core = pow(l, 14.0);
    vec3 glow = vec3(0.62, 0.80, 0.86);
    float down = smoothstep(0.0, 0.45, -dir.y);
    float side = smoothstep(0.35, 0.9, abs(dir.x));
    vec3 c = base * (0.34 + 0.6 * halo) * (1.0 - 0.6 * down) * (1.0 - 0.45 * side);
    c += glow * (0.12 * halo + 0.5 * core) * (0.35 + 0.65 * depth01);
    return c;
  }
`;

/**
 * Makes the built-in exp2 fog patchy: density varies with world position (banks and pockets) and
 * thickens toward the ground. Must run before any material compiles.
 */
export function patchFogChunks() {
  const C = THREE.ShaderChunk as Record<string, string>;
  if (C.fog_fragment.includes('kFogNoise')) return;
  C.fog_pars_vertex = `#ifdef USE_FOG
    varying float vFogDepth;
    varying vec3 vFogWorld;
  #endif`;
  C.fog_vertex = `#ifdef USE_FOG
    vFogDepth = - mvPosition.z;
    vFogWorld = cameraPosition + (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
  #endif`;
  C.fog_pars_fragment = `#ifdef USE_FOG
    uniform vec3 fogColor;
    varying float vFogDepth;
    varying vec3 vFogWorld;
    #ifdef FOG_EXP2
      uniform float fogDensity;
    #else
      uniform float fogNear;
      uniform float fogFar;
    #endif
    float kHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    float kNoise(vec3 x) {
      vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(kHash(i), kHash(i + vec3(1,0,0)), f.x), mix(kHash(i + vec3(0,1,0)), kHash(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(kHash(i + vec3(0,0,1)), kHash(i + vec3(1,0,1)), f.x), mix(kHash(i + vec3(0,1,1)), kHash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    float kFogNoise(vec3 p) { return 0.65 * kNoise(p * vec3(0.07, 0.11, 0.05)) + 0.35 * kNoise(p * 0.19 + 3.1); }
    ${FOG_TINT_GLSL}
  #endif`;
  C.fog_fragment = `#ifdef USE_FOG
    #ifdef FOG_EXP2
      float kDens = fogDensity * (0.45 + 1.25 * kFogNoise(vFogWorld)) * (1.0 + 0.35 * clamp(-vFogWorld.y * 0.15, 0.0, 1.0));
      float fogFactor = 1.0 - exp(- kDens * kDens * vFogDepth * vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    vec3 kDir = normalize(vFogWorld - cameraPosition);
    // Near fog is a dim veil; deeper fog fills with scattered light, so depth reads as a brightness ramp.
    vec3 kFog = kFogTint(kDir, fogColor, fogFactor) * mix(0.7, 1.0, fogFactor);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, kFog, fogFactor);
  #endif`;
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function cloudTexture() {
  return canvasTex(256, 256, (g) => {
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.random() * 70;
      const x = 128 + Math.cos(a) * d;
      const y = 128 + Math.sin(a) * d * 0.7;
      const r = 25 + Math.random() * 45;
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.18)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
    }
  });
}

function shaftTexture() {
  return canvasTex(64, 256, (g) => {
    const h = g.createLinearGradient(0, 0, 64, 0);
    h.addColorStop(0, 'rgba(255,255,255,0)');
    h.addColorStop(0.5, 'rgba(255,255,255,1)');
    h.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = h;
    g.fillRect(0, 0, 64, 256);
    g.globalCompositeOperation = 'destination-in';
    const v = g.createLinearGradient(0, 0, 0, 256);
    v.addColorStop(0, 'rgba(0,0,0,0.9)');
    v.addColorStop(0.7, 'rgba(0,0,0,0.4)');
    v.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = v;
    g.fillRect(0, 0, 64, 256);
  });
}

function pineTexture() {
  return canvasTex(128, 512, (g) => {
    g.fillStyle = '#fff';
    g.fillRect(60, 40, 8, 472);
    // Drooping tiers of ragged boughs, widening toward the base.
    for (let i = 0; i < 22; i++) {
      const t = i / 21;
      const y = 20 + t * 420;
      const w = 6 + t * 56 * (0.8 + Math.random() * 0.4);
      g.beginPath();
      g.moveTo(64, y - 10);
      for (let k = 0; k <= 10; k++) {
        const u = k / 10;
        g.lineTo(64 - w * u, y + u * u * 34 + (Math.random() - 0.5) * 6);
      }
      g.lineTo(64 + w, y + 34);
      for (let k = 10; k >= 0; k--) {
        const u = k / 10;
        g.lineTo(64 + w * u, y + u * u * 34 + (Math.random() - 0.5) * 6);
      }
      g.closePath();
      g.fill();
    }
  });
}

/** Distant conifers: flat dark cut-outs that fade into progressively brighter fog with depth. */
function pineMaterial(map: THREE.Texture) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { map: { value: map }, uFog: { value: new THREE.Color() }, uDensity: { value: 0.034 }, uOpacity: { value: 1 } },
    vertexShader: `
      attribute float aAlpha;
      varying vec2 vUv; varying float vAlpha; varying float vDepth; varying vec3 vWorld;
      void main() {
        vec3 c = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec2 sz = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec3 toCam = cameraPosition - c; toCam.y = 0.0;
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        vec3 wp = c + right * position.x * sz.x + vec3(0.0, position.y * sz.y, 0.0);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        vDepth = -mv.z;
        vWorld = wp;
        vAlpha = aAlpha * smoothstep(7.0, 16.0, vDepth);
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 uFog; uniform float uDensity; uniform float uOpacity;
      varying vec2 vUv; varying float vAlpha; varying float vDepth; varying vec3 vWorld;
      ${FOG_TINT_GLSL}
      void main() {
        float a = texture2D(map, vUv).a * vAlpha * uOpacity;
        if (a < 0.01) discard;
        float k = uDensity * vDepth;
        float f = 1.0 - exp(-k * k);
        vec3 dir = normalize(vWorld - cameraPosition);
        vec3 col = mix(vec3(0.02, 0.035, 0.04), kFogTint(dir, uFog, f), f);
        gl_FragColor = vec4(col, a);
      }`,
  });
}

/** Camera-facing (around world Y) quads that fade in from the distance and out near the lens. */
function volumeMaterial(map: THREE.Texture, additive: boolean) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { map: { value: map }, uColor: { value: new THREE.Color() }, uOpacity: { value: 1 } },
    vertexShader: `
      attribute float aAlpha;
      varying vec2 vUv; varying float vAlpha;
      void main() {
        vec3 c = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec2 sz = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
        vec3 toCam = cameraPosition - c; toCam.y = 0.0;
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        float tilt = instanceMatrix[2].x;
        vec3 up = normalize(vec3(tilt, 1.0, 0.0));
        vec3 wp = c + right * position.x * sz.x + up * position.y * sz.y;
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        float d = -mv.z;
        vAlpha = aAlpha * smoothstep(0.5, 6.0, d) * (1.0 - smoothstep(26.0, 42.0, d));
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 uColor; uniform float uOpacity;
      varying vec2 vUv; varying float vAlpha;
      void main() {
        float a = texture2D(map, vUv).a * vAlpha * uOpacity;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

interface Pool {
  mesh: THREE.InstancedMesh;
  alpha: THREE.InstancedBufferAttribute;
  items: { x: number; y: number; z: number; sx: number; sy: number; tilt: number; drift: number }[];
}

/** Recycled mist banks and soft light shafts drifting through the flight volume. */
export class FogVolumes {
  readonly group = new THREE.Group();
  private clouds: Pool;
  private shafts: Pool;
  private pines: Pool;
  private m = new THREE.Matrix4();

  constructor(private center: (z: number) => { x: number; y: number }) {
    const cloudMat = volumeMaterial(cloudTexture(), false);
    cloudMat.uniforms.uColor.value.setHex(0x7d9aa6);
    const shaftMat = volumeMaterial(shaftTexture(), true);
    shaftMat.uniforms.uColor.value.setHex(0x8fb6c4);
    this.pines = this.pool(pineMaterial(pineTexture()), 60);
    this.pines.mesh.renderOrder = -0.5;
    this.clouds = this.pool(cloudMat, 70);
    this.shafts = this.pool(shaftMat, 26);
  }

  private pool(mat: THREE.ShaderMaterial, count: number): Pool {
    const mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, count);
    mesh.frustumCulled = false;
    const alpha = new THREE.InstancedBufferAttribute(new Float32Array(count), 1);
    mesh.geometry.setAttribute('aAlpha', alpha);
    this.group.add(mesh);
    return { mesh, alpha, items: [] };
  }

  set fogColor(c: THREE.Color) {
    (this.pines.mesh.material as THREE.ShaderMaterial).uniforms.uFog.value.copy(c);
  }

  set fogDensity(v: number) {
    // Backdrop layers use a thinner fog so several ranks of silhouettes stay readable.
    (this.pines.mesh.material as THREE.ShaderMaterial).uniforms.uDensity.value = v * 0.4;
  }

  set opacity(v: number) {
    (this.clouds.mesh.material as THREE.ShaderMaterial).uniforms.uOpacity.value = v;
    (this.shafts.mesh.material as THREE.ShaderMaterial).uniforms.uOpacity.value = v;
  }

  private spawn(p: Pool, i: number, camZ: number, anywhere: boolean) {
    if (p === this.pines) {
      const z = camZ - (anywhere ? 8 + Math.random() * 62 : 62 + Math.random() * 8);
      const c = this.center(z);
      const side = Math.random() < 0.5 ? -1 : 1;
      const h = 16 + Math.random() * 16;
      p.items[i] = { x: c.x + side * (6 + Math.random() * 16), y: c.y - 7 + h * 0.5, z, sx: h * (0.22 + Math.random() * 0.1), sy: h, tilt: 0, drift: 0 };
      p.alpha.setX(i, 0.85 + Math.random() * 0.15);
      return;
    }
    const z = camZ - (anywhere ? 1 + Math.random() * 44 : 40 + Math.random() * 6);
    const c = this.center(z);
    const shaft = p === this.shafts;
    const item = shaft
      ? { x: c.x + (Math.random() - 0.5) * 26, y: c.y + 4, z, sx: 2 + Math.random() * 5, sy: 34, tilt: 0.12 + Math.random() * 0.1, drift: 0 }
      : {
          x: c.x + (Math.random() - 0.5) * 22,
          y: c.y + (Math.random() - 0.6) * 9,
          z,
          sx: 6 + Math.random() * 10,
          sy: 4 + Math.random() * 6,
          tilt: 0,
          drift: (Math.random() - 0.5) * 0.4,
        };
    p.items[i] = item;
    p.alpha.setX(i, shaft ? 0.05 + Math.random() * 0.11 : 0.06 + Math.random() * 0.16);
  }

  update(cam: THREE.Vector3, dt: number) {
    for (const p of [this.pines, this.clouds, this.shafts]) {
      const n = p.mesh.count;
      const far = p === this.pines ? 72 : 48;
      for (let i = 0; i < n; i++) {
        if (!p.items[i]) this.spawn(p, i, cam.z, true);
        let it = p.items[i];
        if (it.z > cam.z + 1 || it.z < cam.z - far) {
          this.spawn(p, i, cam.z, false);
          it = p.items[i];
        }
        it.x += it.drift * dt;
        this.m.set(it.sx, 0, it.tilt, it.x, 0, it.sy, 0, it.y, 0, 0, 1, it.z, 0, 0, 0, 1);
        p.mesh.setMatrixAt(i, this.m);
      }
      p.mesh.instanceMatrix.needsUpdate = true;
      p.alpha.needsUpdate = true;
    }
  }

  reset() {
    this.clouds.items = [];
    this.shafts.items = [];
    this.pines.items = [];
  }
}
