import * as THREE from 'three';

/** Procedural placeholder fly: dark body, amber eyes, translucent flapping wings, thin legs. */
export class FlyModel {
  readonly root = new THREE.Group();
  private body = new THREE.Group();
  private wingL: THREE.Mesh;
  private wingR: THREE.Mesh;
  private time = 0;

  constructor() {
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.55, metalness: 0.2 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x9a3c14, emissive: 0x3a1004, roughness: 0.3 });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0xe8eef2,
      emissive: 0x6c7c86,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const sphere = new THREE.SphereGeometry(1, 16, 12);
    const thorax = new THREE.Mesh(sphere, dark);
    thorax.scale.set(0.11, 0.1, 0.13);
    const abdomen = new THREE.Mesh(sphere, dark);
    abdomen.scale.set(0.1, 0.085, 0.17);
    abdomen.position.set(0, -0.02, 0.2);
    const head = new THREE.Mesh(sphere, dark);
    head.scale.set(0.08, 0.075, 0.07);
    head.position.set(0, 0.01, -0.16);
    const eyeL = new THREE.Mesh(sphere, eyeMat);
    eyeL.scale.setScalar(0.045);
    eyeL.position.set(-0.05, 0.025, -0.19);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.05;
    this.body.add(thorax, abdomen, head, eyeL, eyeR);

    const legGeo = new THREE.CylinderGeometry(0.006, 0.004, 0.22, 4);
    for (let i = 0; i < 3; i++) {
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(legGeo, dark);
        leg.position.set(side * 0.07, -0.12, -0.06 + i * 0.08);
        leg.rotation.set(0.5 - i * 0.35, 0, side * 0.5);
        this.body.add(leg);
      }
    }

    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 0);
    wingShape.bezierCurveTo(0.08, 0.04, 0.32, 0.06, 0.38, 0.0);
    wingShape.bezierCurveTo(0.34, -0.06, 0.12, -0.06, 0, 0);
    const wingGeo = new THREE.ShapeGeometry(wingShape, 12);
    wingGeo.rotateX(-Math.PI / 2);
    wingGeo.rotateY(-0.35);
    this.wingR = new THREE.Mesh(wingGeo, wingMat);
    this.wingR.position.set(0.04, 0.08, -0.02);
    this.wingL = new THREE.Mesh(wingGeo, wingMat);
    this.wingL.scale.x = -1;
    this.wingL.position.set(-0.04, 0.08, -0.02);
    this.body.add(this.wingL, this.wingR);

    this.body.scale.setScalar(1.3);
    this.root.add(this.body);
  }

  /** `effort` 0..1 controls flap amplitude; `spin` adds tumble rotation. */
  update(dt: number, effort: number) {
    this.time += dt;
    const flap = Math.sin(this.time * 70) * (0.5 + effort * 0.5);
    this.wingR.rotation.z = flap * 0.9 + 0.2;
    this.wingL.rotation.z = -flap * 0.9 - 0.2;
  }

  setWingGlow(v: number) {
    const m = this.wingR.material as THREE.MeshStandardMaterial;
    m.emissiveIntensity = 0.5 + v * 0.9;
  }
}
