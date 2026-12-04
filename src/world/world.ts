import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { sphereDiscHit } from '../collision';
import { WIND_GLSL, windUniforms, type Wind } from '../fx/wind';
import { hash2, mulberry32 } from '../core/rng';
import { toWorld } from './rail';
import { CHUNK_LENGTH, generateChunk, type BranchDesc, type ChunkDesc, type ConiferDesc, type FallingLeafDesc, type LeafDesc } from './spawner';

/** Shared uniforms: obstacles glow at the rim as they reach the fly's depth plane. */
export const rimUniforms = {
  uFlyPos: { value: new THREE.Vector3() },
  uRimColor: { value: new THREE.Color(0x9fc4d6) },
  uRimStrength: { value: 1 },
  /** Camera distance range over which geometry dissolves, so nothing hard blocks the view. */
  uNearFade: { value: new THREE.Vector2(1.2, 3.6) },
};

type Sway = 'none' | 'tube' | 'leaf' | 'grass';

export function patch(
  mat: THREE.MeshStandardMaterial,
  rim: 'none' | 'fresnel' | 'flat',
  sway: Sway = 'none',
  nearFade?: THREE.Vector2,
  /** Per-instance `aFade` attribute (0..1) dissolves instances in and out. */
  instanceFade = false,
) {
  mat.customProgramCacheKey = () => `k-${rim}-${sway}-${instanceFade}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, rimUniforms, windUniforms, nearFade ? { uNearFade: { value: nearFade } } : {});
    const flex =
      sway === 'tube' ? 'aFlex' : sway === 'leaf' ? '1.0' : sway === 'grass' ? '2.2 * position.y * position.y' : '0.0';
    const flutter =
      sway === 'leaf'
        ? `{
            vec3 ic = (modelMatrix * instanceMatrix[3]).xyz;
            float ph = dot(ic, vec3(1.7, 3.1, 2.3));
            float tip = (position.y + 1.0) * 0.5;
            float w = kWakeAt(ic);
            transformed.z += tip * (sin(uTime * 2.2 + ph) * (0.04 + 0.08 * uWind.z) + sin(uTime * 9.0 + ph * 3.0) * 0.18 * w);
            transformed.x += tip * sin(uTime * 1.6 + ph * 1.3) * 0.03 * (0.4 + uWind.z);
          }`
        : '';
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vKWorld;
        varying float vKFade;
        ${sway === 'tube' ? 'attribute float aFlex;' : ''}
        ${instanceFade ? 'attribute float aFade;' : ''}
        ${WIND_GLSL}`,
      )
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${flutter}`)
      .replace(
        '#include <project_vertex>',
        `vec4 kw = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          kw = instanceMatrix * kw;
        #endif
        kw = modelMatrix * kw;
        ${sway === 'none' ? '' : `kw.xyz += kWindOffset(kw.xyz, ${flex});`}
        vKWorld = kw.xyz;
        vKFade = ${instanceFade ? 'aFade' : '1.0'};
        vec4 mvPosition = viewMatrix * kw;
        gl_Position = projectionMatrix * mvPosition;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vKWorld;
        varying float vKFade;
        uniform vec3 uFlyPos;
        uniform vec3 uRimColor;
        uniform float uRimStrength;
        uniform vec2 uNearFade;`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        {
          float fade = smoothstep(uNearFade.x, uNearFade.y, length(vViewPosition));
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (fade * vKFade < ign) discard;
        }`,
      );
    if (rim !== 'none')
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          float dz = abs(vKWorld.z - uFlyPos.z);
          float band = 1.0 - smoothstep(0.0, 2.2, dz);
          float near = 1.0 - smoothstep(1.0, 7.0, length(vKWorld.xy - uFlyPos.xy));
          float fres = pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.5);
          float rim = band * (${rim === 'flat' ? '0.35 + 0.65 * fres' : 'fres'}) * (0.35 + 0.65 * near);
          totalEmissiveRadiance += uRimColor * rim * uRimStrength;
        }`,
      );
  };
  return mat;
}

export const materials = {
  bark: patch(new THREE.MeshStandardMaterial({ color: 0x0d1113, roughness: 0.95 }), 'fresnel', 'tube'),
  leaf: patch(new THREE.MeshStandardMaterial({ color: 0x0b1210, roughness: 0.8, side: THREE.DoubleSide }), 'flat', 'leaf'),
  trunk: patch(new THREE.MeshStandardMaterial({ color: 0x0b0f11, roughness: 1 }), 'none', 'tube'),
  conifer: patch(new THREE.MeshStandardMaterial({ color: 0x0b0f11, roughness: 1 }), 'none'),
  // Decor never enters the tube, so it may pass right by the lens and frame the view.
  decorLeaf: patch(new THREE.MeshStandardMaterial({ color: 0x0a100f, roughness: 1, side: THREE.DoubleSide }), 'none', 'leaf', new THREE.Vector2(0.25, 0.9)),
  fallingLeaf: patch(new THREE.MeshStandardMaterial({ color: 0x0b1210, roughness: 0.8, side: THREE.DoubleSide }), 'flat'),
  grass: patch(
    new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.75, side: THREE.DoubleSide, emissive: 0x0b1a06 }),
    'none',
    'grass',
  ),
};

/** Builds a blade from an outline in [-1,1] (length along +Y), then folds and droops it in Z. */
function bladeGeometry(outline: THREE.Vector2[], fold: number, droop: number, cup: number): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(new THREE.Shape(outline));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    p.setZ(i, -fold * Math.abs(x) - droop * (y + 1) * (y + 1) * 0.25 - cup * (x * x + y * y));
  }
  g.computeVertexNormals();
  return g;
}

/** Serrated ovate leaf with a drip tip (birch/beech-like). */
function ovateLeaf() {
  const N = 48;
  const right: THREE.Vector2[] = [];
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    let w = 0.48 * Math.pow(Math.sin(Math.PI * Math.pow(u, 0.72)), 1.1);
    if (u > 0.12 && u < 0.96) w *= 1 + 0.08 * ((u * 18) % 1);
    right.push(new THREE.Vector2(w, -1 + 2 * u));
  }
  const left = right.slice(1, -1).reverse().map((v) => new THREE.Vector2(-v.x, v.y));
  return bladeGeometry([...right, ...left], 0.22, 0.25, 0);
}

/** Five-lobed palmate leaf with toothed margins (maple-like). */
function lobedLeaf() {
  const pts: THREE.Vector2[] = [];
  const N = 160;
  for (let i = 0; i < N; i++) {
    const th = -Math.PI + (i / N) * Math.PI * 2;
    const q = (1 + Math.cos(5 * th)) / 2;
    let r = 0.52 + 0.48 * Math.pow(q, 0.9);
    r *= 1 + 0.035 * Math.sin(th * 30) * q;
    pts.push(new THREE.Vector2(Math.sin(th) * r, Math.cos(th) * r));
  }
  return bladeGeometry(pts, 0.12, 0.1, 0.05);
}

export const LEAF_GEOS = [ovateLeaf(), lobedLeaf()];
const LEAF_HIT = [0.55, 0.8];

/** Folded, arching grass blade (length along +Y in [0,1]) shading from dark base to green tip. */
function grassGeometry() {
  const seg = 7;
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const base = new THREE.Color(0x0c1608);
  const tip = new THREE.Color(0x6a9c3c);
  const c = new THREE.Color();
  for (let i = 0; i <= seg; i++) {
    const v = i / seg;
    const w = 0.5 * Math.pow(1 - v, 0.65) + 0.02;
    const z = v * v * 0.9;
    // Three verts per ring: left, folded midrib, right.
    pos.push(-w, v, z, 0, v, z - w * 0.35, w, v, z);
    c.copy(base).lerp(tip, Math.pow(v, 0.8));
    for (let k = 0; k < 3; k++) col.push(c.r * (k === 1 ? 1.15 : 1), c.g * (k === 1 ? 1.15 : 1), c.b);
    if (i < seg) {
      const a = i * 3;
      idx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3, a + 1, a + 2, a + 4, a + 2, a + 5, a + 4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const GRASS_GEO = grassGeometry();

const _t = new THREE.Vector3();
const _n = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Vector3();

/** One indexed mesh for many tapered branches, using parallel-transport frames (no twisting). */
function buildTubes(branches: BranchDesc[]): THREE.BufferGeometry | null {
  if (!branches.length) return null;
  const pos: number[] = [];
  const nor: number[] = [];
  const flex: number[] = [];
  const idx: number[] = [];
  for (const br of branches) {
    const P = br.points.map((p) => W(p.x, p.y, p.s));
    const radial = br.radii[0] > 0.3 ? 9 : br.radii[0] > 0.1 ? 7 : br.radii[0] > 0.04 ? 5 : 4;
    const base = pos.length / 3;
    _n.set(0, 0, 0);
    for (let i = 0; i < P.length; i++) {
      _t.subVectors(P[Math.min(P.length - 1, i + 1)], P[Math.max(0, i - 1)]).normalize();
      if (i === 0) {
        _q.set(0, 1, 0);
        if (Math.abs(_t.y) > 0.9) _q.set(1, 0, 0);
        _n.crossVectors(_t, _q).normalize();
      } else {
        _n.addScaledVector(_t, -_n.dot(_t)).normalize();
      }
      _b.crossVectors(_t, _n);
      const r = br.radii[i];
      for (let j = 0; j < radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const cx = Math.cos(a);
        const sx = Math.sin(a);
        const nx = _n.x * cx + _b.x * sx;
        const ny = _n.y * cx + _b.y * sx;
        const nz = _n.z * cx + _b.z * sx;
        pos.push(P[i].x + nx * r, P[i].y + ny * r, P[i].z + nz * r);
        nor.push(nx, ny, nz);
        flex.push(Math.pow(Math.max(0, 1 - r / 0.14), 2));
      }
      if (i > 0) {
        const r0 = base + (i - 1) * radial;
        const r1 = base + i * radial;
        for (let j = 0; j < radial; j++) {
          const j1 = (j + 1) % radial;
          idx.push(r0 + j, r1 + j, r0 + j1, r0 + j1, r1 + j, r1 + j1);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aFlex', new THREE.Float32BufferAttribute(flex, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Spruce silhouette: stacked, jagged, drooping skirts around a thin trunk. */
function buildConifers(list: ConiferDesc[], rng: () => number): THREE.BufferGeometry | null {
  if (!list.length) return null;
  const parts: THREE.BufferGeometry[] = [];
  for (const c of list) {
    const base = W(c.x, -9, c.s);
    const trunk = new THREE.CylinderGeometry(0.15, 0.45, c.height, 6, 1, true);
    trunk.translate(base.x, base.y + c.height / 2, base.z);
    parts.push(trunk.toNonIndexed());
    const layers = 11;
    for (let k = 0; k < layers; k++) {
      const t = k / layers;
      const r = c.radius * Math.pow(1 - t, 0.9) * (0.8 + rng() * 0.4);
      const h = (c.height / layers) * 1.9;
      const cone = new THREE.ConeGeometry(r, h, 16, 1, true);
      const p = cone.attributes.position;
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) < 0) {
          const j = 0.7 + rng() * 0.6;
          p.setXYZ(i, p.getX(i) * j, p.getY(i) - rng() * h * 0.35, p.getZ(i) * j);
        }
      }
      cone.translate(base.x, base.y + c.height * (0.22 + 0.78 * t), base.z);
      parts.push(cone.toNonIndexed());
    }
  }
  const merged = mergeGeometries(parts);
  parts.forEach((g) => g.dispose());
  merged?.computeVertexNormals();
  return merged;
}

function moteTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(220,240,255,0.6)');
  grad.addColorStop(1, 'rgba(200,230,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
export const MOTE_TEX = typeof document !== 'undefined' ? moteTexture() : null;
const moteMaterial = new THREE.SpriteMaterial({
  map: MOTE_TEX,
  color: 0xe6f4ff,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  transparent: true,
});

interface Capsule {
  a: THREE.Vector3;
  b: THREE.Vector3;
  r: number;
  zMin: number;
  zMax: number;
  soft: boolean;
}

interface LeafCollider {
  c: THREE.Vector3;
  n: THREE.Vector3;
  r: number;
}

interface FallingLeaf {
  desc: FallingLeafDesc;
  mesh: THREE.Mesh;
  time: number;
  active: boolean;
  n: THREE.Vector3;
  drift: THREE.Vector2;
  flip: number;
}

interface Mote {
  sprite: THREE.Sprite;
  taken: boolean;
}

interface Chunk {
  desc: ChunkDesc;
  group: THREE.Group;
  capsules: Capsule[];
  leaves: LeafCollider[];
  falling: FallingLeaf[];
  motes: Mote[];
  geometries: THREE.BufferGeometry[];
}

const tmp = { x: 0, y: 0, z: 0 };
const W = (x: number, y: number, s: number) => {
  toWorld(x, y, s, tmp);
  return new THREE.Vector3(tmp.x, tmp.y, tmp.z);
};

export interface CollisionResult {
  /** Gap to the nearest woody branch surface (negative = hit). */
  branchGap: number;
  /** Gap to the nearest anything (branch, twig, leaf centre); drives near-miss turbulence. */
  nearGap: number;
  twigHit: boolean;
  leafHit: boolean;
  /** Unit vector from the nearest obstacle toward the fly. */
  push: THREE.Vector3;
}

export class World {
  readonly group = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  motesTaken = 0;

  constructor(
    private seed: number,
    private endless: boolean,
    private end: number,
  ) {}

  clear() {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
  }

  private disposeChunk(c: Chunk) {
    this.group.remove(c.group);
    for (const g of c.geometries) g.dispose();
  }

  private build(index: number): Chunk {
    const desc = generateChunk(index, this.seed, this.endless);
    if (!this.endless && desc.s0 >= this.end) {
      desc.branches = [];
      desc.leaves = [];
      desc.falling = [];
      desc.motes = [];
    }
    const group = new THREE.Group();
    const geometries: THREE.BufferGeometry[] = [];
    const capsules: Capsule[] = [];
    const addMesh = (g: THREE.BufferGeometry | null, mat: THREE.Material) => {
      if (!g) return;
      geometries.push(g);
      group.add(new THREE.Mesh(g, mat));
    };

    for (const br of desc.branches) {
      const pts = br.points.map((p) => W(p.x, p.y, p.s));
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const r = Math.max(br.radii[i], br.radii[i + 1]);
        capsules.push({ a, b, r, zMin: Math.min(a.z, b.z) - r, zMax: Math.max(a.z, b.z) + r, soft: br.twig });
      }
    }
    addMesh(buildTubes(desc.branches), materials.bark);
    addMesh(buildTubes([...desc.trunks, ...desc.decor.branches]), materials.trunk);
    addMesh(buildConifers(desc.conifers, mulberry32(hash2(this.seed + 77, index))), materials.conifer);

    const leaves: LeafCollider[] = [];
    this.addLeaves(group, desc.leaves, materials.leaf, leaves);
    this.addLeaves(group, desc.decor.leaves, materials.decorLeaf, null);

    if (desc.grass.length) {
      const dummy = new THREE.Object3D();
      const inst = new THREE.InstancedMesh(GRASS_GEO, materials.grass, desc.grass.length);
      desc.grass.forEach((g, i) => {
        dummy.position.copy(W(g.x, g.y, g.s));
        dummy.rotation.set(0, g.rot, 0);
        dummy.scale.set(g.w, g.h, g.h * g.lean);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      });
      inst.computeBoundingSphere();
      group.add(inst);
    }

    const falling: FallingLeaf[] = desc.falling.map((d) => {
      const mesh = new THREE.Mesh(LEAF_GEOS[1], materials.fallingLeaf);
      mesh.scale.setScalar(d.size);
      mesh.visible = false;
      group.add(mesh);
      return { desc: d, mesh, time: 0, active: false, n: new THREE.Vector3(), drift: new THREE.Vector2(), flip: 1 };
    });

    const motes: Mote[] = desc.motes.map((m) => {
      const sprite = new THREE.Sprite(moteMaterial);
      sprite.position.copy(W(m.x, m.y, m.s));
      sprite.scale.setScalar(0.35);
      group.add(sprite);
      return { sprite, taken: false };
    });

    this.group.add(group);
    return { desc, group, capsules, leaves, falling, motes, geometries };
  }

  private addLeaves(group: THREE.Group, list: LeafDesc[], mat: THREE.Material, colliders: LeafCollider[] | null) {
    const m = new THREE.Matrix4();
    const x = new THREE.Vector3();
    const y = new THREE.Vector3();
    const z = new THREE.Vector3();
    for (const kind of [0, 1]) {
      const subset = list.filter((l) => l.kind === kind);
      if (!subset.length) continue;
      const inst = new THREE.InstancedMesh(LEAF_GEOS[kind], mat, subset.length);
      subset.forEach((l, i) => {
        y.set(l.dir.x, l.dir.y, -l.dir.s);
        z.set(l.nrm.x, l.nrm.y, -l.nrm.s);
        x.crossVectors(y, z);
        const c = W(l.pos.x, l.pos.y, l.pos.s);
        m.makeBasis(x.multiplyScalar(l.size), y.clone().multiplyScalar(l.size), z.clone().multiplyScalar(l.size)).setPosition(c);
        inst.setMatrixAt(i, m);
        colliders?.push({ c, n: z.clone(), r: l.size * LEAF_HIT[kind] });
      });
      inst.computeBoundingSphere();
      group.add(inst);
    }
  }

  /** Streams chunks around the fly and animates falling leaves / motes. */
  update(sFly: number, dt: number, time: number, wind?: Wind) {
    const wv = new THREE.Vector3();
    const first = Math.floor((sFly - 15) / CHUNK_LENGTH);
    const last = Math.floor((sFly + 65) / CHUNK_LENGTH);
    for (const [i, c] of this.chunks) {
      if (i < first || i > last) {
        this.disposeChunk(c);
        this.chunks.delete(i);
      }
    }
    for (let i = first; i <= last; i++) if (!this.chunks.has(i)) this.chunks.set(i, this.build(i));

    for (const c of this.chunks.values()) {
      for (const f of c.falling) {
        if (!f.active && sFly > f.desc.s - 75) {
          f.active = true;
          f.mesh.visible = true;
        }
        if (!f.active) continue;
        f.time += dt;
        const d = f.desc;
        const t = f.time;
        if (wind) {
          wind.velocity(f.mesh.position.x, f.mesh.position.y, f.mesh.position.z, wv);
          f.drift.x += wv.x * 0.6 * dt;
          f.drift.y += wv.y * 0.5 * dt;
        }
        const g = wind ? wind.gust : 0;
        const x = d.x0 + Math.sin(t * 1.3 + d.phase) * d.sway + f.drift.x;
        const y = d.y0 - t * d.fall + f.drift.y;
        f.mesh.position.copy(W(x, y, d.s));
        f.mesh.rotation.set(Math.sin(t * 1.2 + d.phase) * (0.6 + g * 0.3) + 0.6, t * 0.8 + d.phase, Math.cos(t * 0.9) * 0.6);
        f.n.set(0, 0, 1).applyEuler(f.mesh.rotation);
        if (y < -12) f.mesh.visible = false;
      }
      for (const m of c.motes) {
        if (m.taken) {
          m.sprite.scale.multiplyScalar(1 + dt * 4);
          if (m.sprite.scale.x > 2) m.sprite.visible = false;
        } else {
          m.sprite.scale.setScalar(0.32 + Math.sin(time * 3 + m.sprite.position.z) * 0.06);
        }
      }
    }
  }

  private res: CollisionResult = { branchGap: Infinity, nearGap: Infinity, twigHit: false, leafHit: false, push: new THREE.Vector3() };

  /** Tests the fly against everything near its depth. */
  collide(p: THREE.Vector3, r: number): CollisionResult {
    const res = this.res;
    res.branchGap = Infinity;
    res.nearGap = Infinity;
    res.twigHit = false;
    res.leafHit = false;
    res.push.set(0, 0, 0);
    const v = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const near = (gap: number, from: THREE.Vector3) => {
      if (gap < res.nearGap) {
        res.nearGap = gap;
        res.push.subVectors(p, from);
        res.push.z = 0;
        if (res.push.lengthSq() < 1e-8) res.push.set(0, 1, 0);
        res.push.normalize();
      }
    };
    for (const c of this.chunks.values()) {
      if (p.z < -c.desc.s1 - 10 || p.z > -c.desc.s0 + 10) continue;
      for (const cap of c.capsules) {
        if (p.z < cap.zMin - 1.5 || p.z > cap.zMax + 1.5) continue;
        ab.subVectors(cap.b, cap.a);
        const t = Math.max(0, Math.min(1, v.subVectors(p, cap.a).dot(ab) / ab.lengthSq()));
        v.copy(cap.a).addScaledVector(ab, t);
        const gap = v.distanceTo(p) - cap.r - r;
        near(gap, v);
        if (cap.soft) {
          if (gap < 0) res.twigHit = true;
        } else if (gap < res.branchGap) res.branchGap = gap;
      }
      for (const l of c.leaves) {
        if (Math.abs(l.c.z - p.z) > l.r + 1) continue;
        near(l.c.distanceTo(p) - l.r - r, l.c);
        if (sphereDiscHit(p, r, l.c, l.n, l.r)) res.leafHit = true;
      }
      for (const f of c.falling)
        if (f.active && f.mesh.visible && sphereDiscHit(p, r, f.mesh.position, f.n, f.desc.size * LEAF_HIT[1])) {
          res.leafHit = true;
          near(0, f.mesh.position);
        }
    }
    return res;
  }

  /** Visits each airborne falling leaf; `flipped` is true on the frame its tumble turns it over. */
  forEachFallingLeaf(cb: (pos: THREE.Vector3, flipped: boolean) => void) {
    for (const c of this.chunks.values())
      for (const f of c.falling) {
        if (!f.active || !f.mesh.visible) continue;
        const sign = Math.sin(f.time * 1.2 + f.desc.phase) >= 0 ? 1 : -1;
        const flipped = sign !== f.flip;
        f.flip = sign;
        cb(f.mesh.position, flipped);
      }
  }

  /** Collects motes within reach; returns how many were taken this frame. */
  collectMotes(p: THREE.Vector3): number {
    let n = 0;
    for (const c of this.chunks.values()) {
      for (const m of c.motes) {
        if (!m.taken && m.sprite.position.distanceToSquared(p) < 0.8 * 0.8) {
          m.taken = true;
          n++;
        }
      }
    }
    this.motesTaken += n;
    return n;
  }
}
