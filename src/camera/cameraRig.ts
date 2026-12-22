// Kamera düzeni: 3. şahıs ve sürücü (iç) kamera, C ile 0,4 sn'lik kesintisiz geçiş.
// Geçiş yolu araç yerel uzayında tanımlanır: kameradan araç üstüne, sürücü camının dışına, açık camdan göz noktasına.
// Böylece kamera gövdenin, tavanın veya direklerin içinden geçmez.
import { Euler, Quaternion, Vector3 } from 'three';
import { CAMERA } from '../config.ts';
import { clamp, damp, smoothstep } from '../core/noise.ts';
import type { Heightmap } from '../world/heightmap.ts';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';
import { EYE } from '../vehicle/interior.ts';
import { ChaseCamera, type CameraPose } from './chaseCamera.ts';
import { PhysicsShake } from './shake.ts';

const COCKPIT_FOV = 70;
/** Varsayılan bakış hafif aşağı: direksiyon ve eller görünsün. */
const REST_PITCH = -0.08;
const YAW_LIMIT = (110 * Math.PI) / 180;
const PITCH_LIMIT = (45 * Math.PI) / 180;
const HEAD_GAIN = new Vector3(0.0045, 0.003, 0.0055);
const HEAD_LIMIT = 0.07;

const euler = new Euler(0, 0, 0, 'YXZ');
const tmp = new Vector3();
const tmpQ = new Quaternion();
const invQ = new Quaternion();
const cockpitPos = new Vector3();
const cockpitQ = new Quaternion();
const pts = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];

export type CameraMode = 'chase' | 'cockpit';

export class CameraRig {
  readonly chase: ChaseCamera;
  readonly shake = new PhysicsShake();
  readonly pose: CameraPose = { position: new Vector3(), quaternion: new Quaternion(), fov: CAMERA.chase.fovMin };
  mode: CameraMode = 'chase';
  /** 0 = tamamen dış kamera, 1 = tamamen iç kamera. */
  blend = 0;
  private yaw = 0;
  private pitch = 0;
  private idle = 99;
  private readonly head = new Vector3();
  private readonly headVel = new Vector3();
  private readonly heightmap: Heightmap;
  /** Geçişte girilecek yan: 1 sürücü camı, -1 yolcu camı (sürücü tarafında engel varsa). */
  private side = 1;
  /** Ağaç/kaya engeli sorgusu (from→to yolunun serbest oranı 0..1). */
  obstacleQuery: ((from: Vector3, to: Vector3) => number) | null = null;
  private readonly qa = new Vector3();
  private readonly qb = new Vector3();

  constructor(heightmap: Heightmap) {
    this.heightmap = heightmap;
    this.chase = new ChaseCamera(heightmap);
  }

  get inTransition(): boolean {
    return this.blend > 0 && this.blend < 1;
  }

  /** Kamera tamamen araç içinde mi (iç mekân ayrıntıları ve dikiz aynası için). */
  get inside(): boolean {
    return this.blend >= 1;
  }

  private chooseSide(carPos: Vector3, carQuat: Quaternion): void {
    this.side = 1;
    if (!this.obstacleQuery) return;
    // Sürücü tarafındaki dış ara noktalara giden yol açık mı?
    this.qa.set(0.5, 1.75, 0.1).applyQuaternion(carQuat).add(carPos);
    this.qb.set(1.85, 1.75, 0.1).applyQuaternion(carQuat).add(carPos);
    let free = this.obstacleQuery(this.qa, this.qb);
    this.qa.set(1.85, 0.45, 0.05).applyQuaternion(carQuat).add(carPos);
    free = Math.min(free, this.obstacleQuery(this.qb, this.qa));
    if (free < 1) this.side = -1;
  }

  toggle(): CameraMode {
    this.mode = this.mode === 'chase' ? 'cockpit' : 'chase';
    if (this.mode === 'cockpit' && this.blend === 0) {
      this.yaw = 0;
      this.pitch = 0;
    }
    return this.mode;
  }

  look(dx: number, dy: number, sensitivity: number): void {
    if (this.mode === 'chase') {
      this.chase.look(dx, dy, sensitivity);
      return;
    }
    if (dx !== 0 || dy !== 0) this.idle = 0;
    const k = CAMERA.chase.mouseSensitivity * sensitivity;
    this.yaw = clamp(this.yaw - dx * k, -YAW_LIMIT, YAW_LIMIT);
    this.pitch = clamp(this.pitch - dy * k, -PITCH_LIMIT, PITCH_LIMIT);
  }

  update(dt: number, carPos: Vector3, carQuat: Quaternion, v: VehiclePhysics): void {
    this.shake.update(dt, v);
    this.chase.update(dt, carPos, carQuat, v.velocity, v.speedKmh);

    const target = this.mode === 'cockpit' ? 1 : 0;
    if (this.blend !== target && (this.blend === 0 || this.blend === 1)) this.chooseSide(carPos, carQuat);
    if (this.blend !== target) {
      const step = dt / CAMERA.transitionTime;
      this.blend = target > this.blend ? Math.min(1, this.blend + step) : Math.max(0, this.blend - step);
    }

    // Baş: ivmeye karşı gecikmeli yay (hızlanınca geri, frenlenince ileri, virajda dışa)
    tmp.copy(v.localAccel).multiply(HEAD_GAIN).multiplyScalar(-1).clampScalar(-HEAD_LIMIT, HEAD_LIMIT);
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.headVel.x += ((tmp.x - this.head.x) * 90 - this.headVel.x * 13) * h;
      this.headVel.y += ((tmp.y - this.head.y) * 120 - this.headVel.y * 15) * h;
      this.headVel.z += ((tmp.z - this.head.z) * 90 - this.headVel.z * 13) * h;
      this.head.addScaledVector(this.headVel, h);
    }

    // Fareyle bakış bir süre sonra öne döner
    this.idle += dt;
    if (this.idle > CAMERA.chase.mouseReturnDelay + 1) {
      const k = damp(1.8, dt);
      this.yaw -= this.yaw * k;
      this.pitch -= this.pitch * k;
    }

    // İç kamera pozu (gövde yereli)
    cockpitPos.copy(EYE).add(this.head).add(this.shake.offset);
    // Omuz üstünden bakarken gövde döner: baş bakılan yana ve biraz öne kayar (koltuk başlığı görüşü kapatmaz)
    cockpitPos.x += Math.sin(this.yaw) * 0.07;
    cockpitPos.z += (1 - Math.cos(this.yaw)) * 0.07;
    euler.set(REST_PITCH + this.pitch + this.shake.pitch, Math.PI + this.yaw, this.shake.roll);
    cockpitQ.setFromEuler(euler);

    if (this.blend <= 0) {
      this.pose.position.copy(this.chase.pose.position);
      // Dış kamerada da süspansiyon kaynaklı hafif dikey sarsıntı
      tmp.copy(this.shake.offset).multiplyScalar(0.6).applyQuaternion(carQuat);
      this.pose.position.y += tmp.y;
      this.pose.quaternion.copy(this.chase.pose.quaternion);
      this.pose.fov = this.chase.pose.fov;
      return;
    }
    const worldCockpit = tmp.copy(cockpitPos).applyQuaternion(carQuat).add(carPos);
    tmpQ.copy(carQuat).multiply(cockpitQ);
    if (this.blend >= 1) {
      this.pose.position.copy(worldCockpit);
      this.pose.quaternion.copy(tmpQ);
      this.pose.fov = COCKPIT_FOV;
      return;
    }

    // Geçiş: araç yerelinde çok parçalı yol, yay uzunluğuna göre ilerle
    const e = smoothstep(0, 1, this.blend);
    invQ.copy(carQuat).invert();
    pts[0].copy(this.chase.pose.position).sub(carPos).applyQuaternion(invQ);
    pts[1].set(1.65 * this.side, Math.max(1.75, Math.min(pts[0].y, 2.6)), 0.1);
    pts[2].set(1.65 * this.side, cockpitPos.y + 0.02, 0.05);
    pts[3].copy(cockpitPos);
    const l0 = pts[0].distanceTo(pts[1]);
    const l1 = pts[1].distanceTo(pts[2]);
    const l2 = pts[2].distanceTo(pts[3]);
    // Uzaklık çok büyükse ilk parça zaman payını yutmasın: ağırlık sınırlanır
    const w0 = Math.min(l0, 3);
    const total = w0 + l1 + l2;
    // Geçiş camdan girerken yavaşlasın diye ters yönde de aynı yol kullanılır
    let s = (1 - e) * total;
    const out = this.pose.position;
    if (s < l2) out.lerpVectors(pts[3], pts[2], s / l2);
    else if ((s -= l2) < l1) out.lerpVectors(pts[2], pts[1], s / l1);
    else out.lerpVectors(pts[1], pts[0], Math.min(1, (s - l1) / w0));
    out.applyQuaternion(carQuat).add(carPos);
    const g = this.heightmap.height(out.x, out.z) + 0.3;
    if (out.y < g) out.y = g;
    this.pose.quaternion.slerpQuaternions(this.chase.pose.quaternion, tmpQ, e);
    this.pose.fov = this.chase.pose.fov + (COCKPIT_FOV - this.chase.pose.fov) * e;
  }
}
