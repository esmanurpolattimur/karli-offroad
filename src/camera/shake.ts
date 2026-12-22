// Kamera sarsıntısı: rastgele gürültü yok; süspansiyon hızı, darbeler ve gövde ivmesinden türetilir.
import { Vector3 } from 'three';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';

export class PhysicsShake {
  /** Gövde yerel konum kayması (m). */
  readonly offset = new Vector3();
  /** Yunuslama ve yatış sarsıntısı (rad). */
  pitch = 0;
  roll = 0;
  /** Ayarlardan gelen çarpan (0..1). */
  amount = 1;
  private readonly vel = new Vector3();
  private pitchVel = 0;
  private rollVel = 0;

  /** Ani irkilme (yüze çamur, cama sert çarpma): aynı karede. */
  kick(strength: number): void {
    this.vel.y -= 0.35 * strength * this.amount;
    this.pitchVel -= 0.5 * strength * this.amount;
    this.vel.z -= 0.25 * strength * this.amount;
  }

  update(dt: number, v: VehiclePhysics): void {
    // Yay sert: kararlılık için küçük alt adımlar
    const n = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0; i < n; i++) this.integrate(dt / n, v);
  }

  private integrate(dt: number, v: VehiclePhysics): void {
    const w = v.wheels;
    // Süspansiyon sıkışma hızı: ön/arka, sol/sağ farkı dönme, ortalaması dikey sarsıntı üretir
    let sum = 0;
    let impact = 0;
    for (let i = 0; i < 4; i++) {
      sum += w[i].suspensionVelocity;
      impact += w[i].impact;
    }
    const front = w[0].suspensionVelocity + w[1].suspensionVelocity;
    const rear = w[2].suspensionVelocity + w[3].suspensionVelocity;
    const left = w[0].suspensionVelocity + w[2].suspensionVelocity;
    const right = w[1].suspensionVelocity + w[3].suspensionVelocity;
    const a = this.amount;
    // Yay-sönüm (yaklaşık 7 Hz, kritik altı) ile dış kuvvet
    const k = 1800;
    const c = 48;
    const fy = -sum * 0.9 - Math.min(impact, 6) * 2.2;
    this.vel.y += (fy * a - k * this.offset.y - c * this.vel.y) * dt;
    this.vel.x += (-k * this.offset.x - c * this.vel.x) * dt;
    this.vel.z += (-k * this.offset.z - c * this.vel.z) * dt;
    this.offset.addScaledVector(this.vel, dt);
    this.offset.clampScalar(-0.06, 0.06);

    const kr = 1400;
    const cr = 40;
    this.pitchVel += ((front - rear) * 0.12 * a - kr * this.pitch - cr * this.pitchVel) * dt;
    this.rollVel += ((left - right) * 0.1 * a - kr * this.roll - cr * this.rollVel) * dt;
    this.pitch = Math.max(-0.04, Math.min(0.04, this.pitch + this.pitchVel * dt));
    this.roll = Math.max(-0.04, Math.min(0.04, this.roll + this.rollVel * dt));
  }
}
