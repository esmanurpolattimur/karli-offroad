// Araç görseli: fizik durumunu interpolasyonla çizer (dış gövde, tekerlekler, iç mekân).
import { Quaternion, Vector3 } from 'three';
import type { VehiclePhysics } from './vehiclePhysics.ts';
import { visualRutExtra } from '../effects/tireTracks.ts';
import { VehicleModel } from './vehicleModel.ts';
import { Interior } from './interior.ts';

const axleQ = new Quaternion();
const yAxis = new Vector3(0, 1, 0);
const xAxis = new Vector3(1, 0, 0);

export class VehicleView {
  readonly model = new VehicleModel();
  readonly interior = new Interior();
  readonly root = this.model.root;
  readonly body = this.model.body;

  constructor() {
    this.body.add(this.interior.root);
  }

  /** alpha: iki fizik adımı arasındaki oran. */
  update(p: VehiclePhysics, alpha: number): void {
    this.root.position.lerpVectors(p.prevPos, p.pos, alpha);
    this.root.quaternion.slerpQuaternions(p.prevQuat, p.quat, alpha);
    for (let i = 0; i < 4; i++) {
      const w = p.wheels[i];
      const node = this.model.wheels[i];
      const susp = w.prevSuspension + (w.suspension - w.prevSuspension) * alpha;
      node.steer.position.set(w.anchor.x, w.anchor.y - susp - w.sinkDepth - (w.contact ? visualRutExtra(w.surface.weights) : 0), w.anchor.z);
      node.steer.quaternion.setFromAxisAngle(yAxis, w.steer);
      const ang = w.prevAngle + (w.angle - w.prevAngle) * alpha;
      // +Z ileri giderken tekerin üstü ileri döner: +X ekseni etrafında pozitif
      axleQ.setFromAxisAngle(xAxis, ang);
      node.spin.quaternion.copy(axleQ);
    }
    this.interior.update(p, p.wheels[0].steer);
  }
}
