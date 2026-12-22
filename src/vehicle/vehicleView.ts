// Araç görseli: fizik durumunu interpolasyonla çizer.
// Aşama 1: kutu gövde ve silindir tekerlekler.
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Quaternion, Vector3 } from 'three';
import { VEHICLE as V } from '../config.ts';
import type { VehiclePhysics } from './vehiclePhysics.ts';

const axleQ = new Quaternion();
const yAxis = new Vector3(0, 1, 0);
const xAxis = new Vector3(1, 0, 0);

export class VehicleView {
  readonly root = new Group();
  readonly body = new Group();
  readonly wheels: Object3D[] = [];
  private readonly wheelSpin: Object3D[] = [];

  constructor() {
    const paint = new MeshStandardMaterial({ color: 0x8a3b1e, roughness: 0.55, metalness: 0.2 });
    const dark = new MeshStandardMaterial({ color: 0x1d2024, roughness: 0.8 });
    for (const h of V.hull) {
      const m = new Mesh(new BoxGeometry(h.half[0] * 2, h.half[1] * 2, h.half[2] * 2), paint);
      m.position.set(h.center[0], h.center[1], h.center[2]);
      m.castShadow = true;
      this.body.add(m);
    }
    this.root.add(this.body);
    const tireGeo = new CylinderGeometry(V.wheelRadius, V.wheelRadius, V.wheelWidth, 24);
    tireGeo.rotateZ(Math.PI / 2);
    const marker = new BoxGeometry(V.wheelWidth * 1.02, V.wheelRadius * 1.6, 0.08);
    const markerMat = new MeshStandardMaterial({ color: 0xc9c2b0, roughness: 0.6 });
    for (let i = 0; i < 4; i++) {
      const steerNode = new Object3D();
      const spinNode = new Object3D();
      const tire = new Mesh(tireGeo, dark);
      tire.castShadow = true;
      spinNode.add(tire);
      spinNode.add(new Mesh(marker, markerMat));
      steerNode.add(spinNode);
      this.root.add(steerNode);
      this.wheels.push(steerNode);
      this.wheelSpin.push(spinNode);
    }
  }

  /** alpha: iki fizik adımı arasındaki oran. */
  update(p: VehiclePhysics, alpha: number): void {
    this.root.position.lerpVectors(p.prevPos, p.pos, alpha);
    this.root.quaternion.slerpQuaternions(p.prevQuat, p.quat, alpha);
    for (let i = 0; i < 4; i++) {
      const w = p.wheels[i];
      const node = this.wheels[i];
      const susp = w.prevSuspension + (w.suspension - w.prevSuspension) * alpha;
      node.position.set(w.anchor.x, w.anchor.y - susp - w.sinkDepth, w.anchor.z);
      node.quaternion.setFromAxisAngle(yAxis, w.steer);
      const ang = w.prevAngle + (w.angle - w.prevAngle) * alpha;
      // +Z ileri giderken tekerin üstü ileri döner: +X ekseni etrafında pozitif
      axleQ.setFromAxisAngle(xAxis, ang);
      this.wheelSpin[i].quaternion.copy(axleQ);
    }
  }
}
