// 3. şahıs kamera: yay-sönümlü takip, hıza bağlı uzaklık ve FOV, fareyle bakış, arazi engelinden kaçınma.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { CAMERA } from '../config.ts';
import { clamp, damp } from '../core/noise.ts';
import type { Heightmap } from '../world/heightmap.ts';

export interface CameraPose {
  position: Vector3;
  quaternion: Quaternion;
  fov: number;
}

const C = CAMERA.chase;
const tmp = new Vector3();
const desired = new Vector3();
const target = new Vector3();
const fwd = new Vector3();
const offset = new Vector3();
const mat = new Matrix4();
const UP = new Vector3(0, 1, 0);

/** Kameranın içine girmemesi gereken engeller (ağaç vb.) için isteğe bağlı sorgu. */
export type ObstacleQuery = (from: Vector3, to: Vector3) => number;

export class ChaseCamera {
  readonly pose: CameraPose = { position: new Vector3(), quaternion: new Quaternion(), fov: C.fovMin };
  private readonly vel = new Vector3();
  private yaw = 0;
  private pitch = 0.12;
  private lookYaw = 0;
  private lookPitch = 0;
  private idleTime = 99;
  private heading = 0;
  private initialized = false;
  obstacleQuery: ObstacleQuery | null = null;
  private readonly heightmap: Heightmap;

  constructor(heightmap: Heightmap) {
    this.heightmap = heightmap;
  }

  look(dx: number, dy: number, sensitivity: number): void {
    if (dx !== 0 || dy !== 0) this.idleTime = 0;
    this.lookYaw -= dx * C.mouseSensitivity * sensitivity;
    this.lookPitch = clamp(this.lookPitch + dy * C.mouseSensitivity * sensitivity, -0.35, 0.9);
  }

  update(dt: number, carPos: Vector3, carQuat: Quaternion, velocity: Vector3, speedKmh: number): void {
    // Araç yönü (yalnızca yatay); geri giderken kamera dönmesin diye hız yönü kullanılmaz
    fwd.set(0, 0, 1).applyQuaternion(carQuat);
    const carHeading = Math.atan2(fwd.x, fwd.z);
    if (!this.initialized) this.heading = carHeading;
    let dh = carHeading - this.heading;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    this.heading += dh * damp(4.5, dt);

    this.idleTime += dt;
    if (this.idleTime > C.mouseReturnDelay) {
      const k = damp(C.mouseReturnRate, dt);
      this.lookYaw += (0 - this.lookYaw) * k;
      this.lookPitch += (0 - this.lookPitch) * k;
    }
    this.yaw = this.heading + this.lookYaw;
    const pitch = this.pitch + this.lookPitch;

    const speedT = clamp(speedKmh / 100, 0, 1);
    const dist = C.distance + (C.distanceAtSpeed - C.distance) * speedT;
    target.copy(carPos).addScaledVector(UP, C.lookHeight);
    offset.set(-Math.sin(this.yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(this.yaw) * Math.cos(pitch)).multiplyScalar(dist);
    desired.copy(target).add(offset);
    desired.y += C.height - C.lookHeight - 0.6;
    // Hızla biraz geride kal (gecikme hissi)
    desired.addScaledVector(velocity, -0.04);

    if (!this.initialized) {
      this.pose.position.copy(desired);
      this.vel.set(0, 0, 0);
      this.initialized = true;
    }
    // Yay-sönüm: araç hızıyla birlikte taşınan çerçevede (sabit hızda geride kalmaz, ivmede gecikir)
    this.pose.position.addScaledVector(velocity, dt);
    tmp.copy(desired).sub(this.pose.position).multiplyScalar(C.stiffness);
    tmp.addScaledVector(this.vel, -C.damping);
    this.vel.addScaledVector(tmp, dt);
    this.pose.position.addScaledVector(this.vel, dt);

    // Engel: ağaç vb. kameranın önüne girerse yaklaş
    if (this.obstacleQuery) {
      const t = this.obstacleQuery(target, this.pose.position);
      if (t < 1) this.pose.position.lerpVectors(target, this.pose.position, Math.max(0.15, t - 0.05));
    }
    // Arazinin içine girmesin: kamera ile hedef arasındaki birkaç noktayı da yokla
    for (let i = 0; i <= 4; i++) {
      const s = 0.4 + 0.15 * i;
      tmp.lerpVectors(target, this.pose.position, s);
      const g = this.heightmap.height(tmp.x, tmp.z) + C.minGroundClearance;
      if (tmp.y < g) this.pose.position.y += (g - tmp.y) / s;
    }
    const ground = this.heightmap.height(this.pose.position.x, this.pose.position.z) + C.minGroundClearance;
    if (this.pose.position.y < ground) {
      this.pose.position.y = ground;
      if (this.vel.y < 0) this.vel.y = 0;
    }

    mat.lookAt(this.pose.position, target, UP);
    this.pose.quaternion.setFromRotationMatrix(mat);
    this.pose.fov = C.fovMin + (C.fovMax - C.fovMin) * speedT;
  }

  snap(): void {
    this.initialized = false;
  }
}
