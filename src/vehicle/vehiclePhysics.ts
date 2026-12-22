// Araç fiziği: Rapier DynamicRayCastVehicleController + kendi tekerlek dönüş/patinaj modeli.
// DOM'a bağlı değildir; Node'da başsız test edilebilir.
import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { PHYSICS, SURFACE, VEHICLE as V } from '../config.ts';
import { approach, clamp, lerp } from '../core/noise.ts';
import { Drivetrain } from './drivetrain.ts';
import type { Heightmap } from '../world/heightmap.ts';

export interface DriveInput {
  /** 0..1 gaz (W) */
  throttle: number;
  /** 0..1 fren / geri (S) */
  brake: number;
  /** -1 sol .. 1 sağ */
  steer: number;
  handbrake: boolean;
}

/** Tekerlek altındaki zeminin fiziksel özellikleri. */
export interface SurfaceProps {
  grip: number;
  /** Yuvarlanma direnci katsayısı (× tekerlek yükü) */
  rolling: number;
  /** Taban batma derinliği (m) */
  sink: number;
  /** Patinajla kazma çarpanı */
  dig: number;
  /** Sıçrama miktarı 0..1 */
  splash: number;
  /** Yüzey kanal ağırlıkları (6) */
  weights: Float32Array;
}

export function makeSurfaceProps(): SurfaceProps {
  return { grip: 0.85, rolling: 0.02, sink: 0, dig: 0, splash: 0, weights: new Float32Array(6) };
}

export type SurfaceQuery = (x: number, z: number, out: SurfaceProps) => void;

const DEFAULT_SURFACE: SurfaceQuery = (_x, _z, out) => {
  out.grip = SURFACE.rock.grip;
  out.rolling = SURFACE.rock.rolling;
  out.sink = 0;
  out.dig = 0;
  out.splash = 0;
  out.weights.fill(0);
  out.weights[4] = 1;
};

export const WHEEL_COUNT = 4;
const FRONT = [true, true, false, false];

export class WheelState {
  contact = false;
  /** Süspansiyon uzunluğu (m) */
  suspension = V.suspensionRest;
  prevSuspension = V.suspensionRest;
  /** Süspansiyon sıkışma hızı (m/s, sıkışma pozitif) */
  suspensionVelocity = 0;
  steer = 0;
  /** Tekerlek açısal hızı (rad/s, ileri pozitif) — araç hızından bağımsız. */
  omega = 0;
  /** Görsel dönüş açısı */
  angle = 0;
  prevAngle = 0;
  /** Zemindeki ileri hız (m/s) */
  groundSpeed = 0;
  /** Yanal kayma hızı (m/s) */
  lateralSlip = 0;
  /** Boylamsal kayma hızı (çevre hızı - zemin hızı) m/s */
  longSlip = 0;
  suspensionForce = 0;
  /** Yumuşatılmış yüzey değerleri */
  surface: SurfaceProps = makeSurfaceProps();
  /** Anlık örneklenen yüzey */
  readonly surfaceSample: SurfaceProps = makeSurfaceProps();
  /** Patinajla oluşan ek gömülme (m) */
  dig = 0;
  /** Toplam batma (taban + kazma), görsel teker bu kadar zemine girer */
  sinkDepth = 0;
  contactPoint = new Vector3();
  contactNormal = new Vector3(0, 1, 0);
  /** Gövde yerel bağlantı noktası */
  readonly anchor = new Vector3();
  /** Patinajda ek dönüş (rad/s) */
  spin = 0;
  /** Bu adımda iletilen tahrik kuvveti (N) */
  driveForce = 0;
  /** Darbe: son adımda süspansiyon sıkışma hızının ani artışı */
  impact = 0;
}

const tmpV = new Vector3();
const tmpQ = new Quaternion();
const fwd = new Vector3();
const right = new Vector3();
const up = new Vector3();
const rel = new Vector3();
const com = new Vector3();
const linv = new Vector3();
const angv = new Vector3();
const pointVel = new Vector3();
const wheelFwd = new Vector3();

export class VehiclePhysics {
  readonly body: RAPIER.RigidBody;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly drivetrain = new Drivetrain();
  readonly wheels: WheelState[] = [];

  /** İnterpolasyon için önceki/şimdiki gövde dönüşümü */
  readonly prevPos = new Vector3();
  readonly prevQuat = new Quaternion();
  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly velocity = new Vector3();
  readonly angularVelocity = new Vector3();
  /** Gövde yerel ivme (m/s², kamera kafa hareketi için) */
  readonly localAccel = new Vector3();
  private readonly lastVel = new Vector3();

  /** Yumuşatılmış girdiler */
  throttle = 0;
  brake = 0;
  steer = 0;
  handbrake = false;
  /** İleri hız (m/s, gövde ekseninde) */
  forwardSpeed = 0;
  speedKmh = 0;
  private reverseTimer = 0;
  surfaceQuery: SurfaceQuery = DEFAULT_SURFACE;

  private readonly heightmap: Heightmap;

  constructor(world: RAPIER.World, heightmap: Heightmap, spawn: { x: number; z: number; heading: number }) {
    this.heightmap = heightmap;
    const y = heightmap.height(spawn.x, spawn.z) + 1.6;
    tmpQ.setFromAxisAngle(tmpV.set(0, 1, 0), spawn.heading);
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.x, y, spawn.z)
      .setRotation({ x: tmpQ.x, y: tmpQ.y, z: tmpQ.z, w: tmpQ.w })
      .setAdditionalMassProperties(
        V.mass,
        { x: 0, y: V.centerOfMassOffsetY, z: 0 },
        V.inertia,
        { x: 0, y: 0, z: 0, w: 1 },
      )
      .setLinearDamping(V.linearDamping)
      .setAngularDamping(V.angularDamping)
      .setCanSleep(false)
      .setCcdEnabled(true);
    this.body = world.createRigidBody(desc);
    for (const h of V.hull) {
      const cd = RAPIER.ColliderDesc.cuboid(h.half[0], h.half[1], h.half[2])
        .setTranslation(h.center[0], h.center[1], h.center[2])
        .setDensity(0)
        .setFriction(0.5)
        .setRestitution(0.05);
      world.createCollider(cd, this.body);
    }

    this.controller = world.createVehicleController(this.body);
    this.controller.indexUpAxis = 1;
    this.controller.setIndexForwardAxis = 2;
    for (let i = 0; i < WHEEL_COUNT; i++) {
      const w = new WheelState();
      const side = i % 2 === 0 ? 1 : -1; // sol tekerlek +X (araç +Z'ye bakarken sol +X)
      w.anchor.set(side * V.wheelTrackHalf, V.wheelConnectionY, FRONT[i] ? V.wheelBaseFront : V.wheelBaseRear);
      this.controller.addWheel(
        { x: w.anchor.x, y: w.anchor.y, z: w.anchor.z },
        { x: 0, y: -1, z: 0 },
        { x: -1, y: 0, z: 0 },
        V.suspensionRest,
        V.wheelRadius,
      );
      this.controller.setWheelMaxSuspensionTravel(i, V.suspensionTravel);
      this.controller.setWheelSuspensionStiffness(i, V.suspensionStiffness);
      this.controller.setWheelSuspensionCompression(i, V.suspensionCompression);
      this.controller.setWheelSuspensionRelaxation(i, V.suspensionRelaxation);
      this.controller.setWheelMaxSuspensionForce(i, V.maxSuspensionForce);
      this.controller.setWheelSideFrictionStiffness(i, V.sideFrictionStiffness);
      this.controller.setWheelFrictionSlip(i, 0.85);
      this.wheels.push(w);
    }
    this.readTransform();
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
  }

  private readTransform(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.pos.set(t.x, t.y, t.z);
    this.quat.set(r.x, r.y, r.z, r.w);
  }

  /** Bir sabit fizik adımından ÖNCE çağrılır. */
  preStep(input: DriveInput): void {
    const dt = PHYSICS.step;
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    for (const w of this.wheels) {
      w.prevSuspension = w.suspension;
      w.prevAngle = w.angle;
    }

    const lv = this.body.linvel();
    const av = this.body.angvel();
    linv.set(lv.x, lv.y, lv.z);
    angv.set(av.x, av.y, av.z);
    fwd.set(0, 0, 1).applyQuaternion(this.quat);
    right.set(-1, 0, 0).applyQuaternion(this.quat);
    up.set(0, 1, 0).applyQuaternion(this.quat);
    this.forwardSpeed = linv.dot(fwd);
    this.speedKmh = Math.abs(this.forwardSpeed) * 3.6;

    // --- Girdi yumuşatma ve yön seçimi ---
    const dtr = this.drivetrain;
    const reversing = dtr.gear < 0;
    let wantGas = reversing ? input.brake : input.throttle;
    let wantBrake = reversing ? input.throttle : input.brake;
    // Durmak üzereyken S basılı tutulursa geri vitese geç; W ile ileri dön
    if (!reversing && input.brake > 0.1 && input.throttle < 0.05 && this.forwardSpeed < V_REV) {
      this.reverseTimer += dt;
      if (this.reverseTimer > 0.25) {
        dtr.setReverse(true);
        this.reverseTimer = 0;
      }
    } else if (reversing && input.throttle > 0.1 && input.brake < 0.05 && this.forwardSpeed > -V_REV) {
      this.reverseTimer += dt;
      if (this.reverseTimer > 0.25) {
        dtr.setReverse(false);
        this.reverseTimer = 0;
      }
    } else this.reverseTimer = 0;
    if (dtr.gear < 0 !== reversing) {
      wantGas = 0;
      wantBrake = 0;
    }

    this.throttle = approach(this.throttle, wantGas, (wantGas > this.throttle ? V.throttleRise : V.throttleFall) * dt);
    this.brake = approach(this.brake, wantBrake, (wantBrake > this.brake ? V.brakeRise : V.brakeFall) * dt);
    const steerRate = Math.abs(input.steer) > Math.abs(this.steer) && Math.sign(input.steer) === Math.sign(this.steer) ? V.steerRate : V.steerReturnRate;
    this.steer = approach(this.steer, input.steer, steerRate * dt);
    this.handbrake = input.handbrake;

    const speedT = clamp(this.speedKmh / V.steerHighSpeedKmh, 0, 1);
    const maxSteer = lerp(V.steerMaxLow, V.steerMaxHigh, speedT * speedT * (3 - 2 * speedT));
    const steerAngle = -this.steer * maxSteer; // Rapier: pozitif açı sola döner

    // --- Tekerlek yüzeyi, yük ve zemin hızları (önceki adımın temasından) ---
    const bc = this.body.worldCom();
    com.set(bc.x, bc.y, bc.z);
    let drivenOmega = 0;
    for (let i = 0; i < WHEEL_COUNT; i++) {
      const w = this.wheels[i];
      w.steer = FRONT[i] ? steerAngle : 0;
      this.controller.setWheelSteering(i, w.steer);
      // Tekerlek ileri yönü (direksiyon dahil)
      wheelFwd.copy(fwd).applyAxisAngle(up, w.steer);
      if (w.contact) {
        rel.copy(w.contactPoint).sub(com);
        pointVel.copy(angv).cross(rel).add(linv);
        w.groundSpeed = pointVel.dot(wheelFwd);
        tmpV.copy(wheelFwd).cross(up);
        w.lateralSlip = pointVel.dot(tmpV);
      }
      this.surfaceQuery(w.contactPoint.x, w.contactPoint.z, w.surfaceSample);
      blendSurface(w.surface, w.surfaceSample, clamp(dt / SURFACE.blendTime, 0, 1));
      drivenOmega += w.omega;
    }
    drivenOmega /= WHEEL_COUNT;

    // --- Aktarma organları ---
    const totalTorque = dtr.update(dt, this.throttle, drivenOmega);
    // El freni çekiliyken aktarma ayrılır (debriyaj/N): rölanti sürünmesi arka kilitli tekerleri yenmesin.
    // Sabit 4x4 aktarmada kilitli arka aks önü de tutar; tork aktarılmaz.
    this.distributeTorque(this.handbrake ? 0 : totalTorque, dt);
  }

  /** 4x4 tork dağılımı: kilitli orta, açık veya kilitli akslar. */
  private distributeTorque(total: number, dt: number): void {
    const r = V.wheelRadius;
    const dtr = this.drivetrain;
    const caps = CAPS;
    for (let i = 0; i < WHEEL_COUNT; i++) {
      const w = this.wheels[i];
      const spinLoss = 1 - V.spinGripLoss * clamp(Math.abs(w.longSlip) / 4, 0, 1);
      const grip = w.surface.grip * spinLoss;
      this.controller.setWheelFrictionSlip(i, grip * 1.15);
      caps[i] = w.contact ? grip * w.suspensionForce * r : 0; // tork kapasitesi (Nm)
    }
    const req = REQ;
    // Kilitli orta diferansiyel: ön/arka %50. Bir aksın kullanamadığı tork diğerine geçer.
    const lock = dtr.diffLock;
    const half = total * 0.5;
    splitAxle(half, 0, 1, lock, caps);
    splitAxle(half, 2, 3, lock, caps);
    const ef = Math.abs(EXC[0]) + Math.abs(EXC[1]);
    const er = Math.abs(EXC[2]) + Math.abs(EXC[3]);
    const sgn = Math.sign(total);
    if (ef > 0 && er === 0) {
      splitAxle(half + sgn * ef, 2, 3, lock, caps);
      const left = Math.abs(EXC[2]) + Math.abs(EXC[3]);
      // Arka aksın da kullanamadığı kısım ön tekerleri döndürmeye devam eder
      const k = Math.min(1, left / ef);
      EXC[0] *= k;
      EXC[1] *= k;
      EXC[2] = 0;
      EXC[3] = 0;
    } else if (er > 0 && ef === 0) {
      splitAxle(half + sgn * er, 0, 1, lock, caps);
      const left = Math.abs(EXC[0]) + Math.abs(EXC[1]);
      const k = Math.min(1, left / er);
      EXC[2] *= k;
      EXC[3] *= k;
      EXC[0] = 0;
      EXC[1] = 0;
    }

    const brakeInput = this.brake;
    const maxOmega = dtr.maxWheelOmega();
    for (let i = 0; i < WHEEL_COUNT; i++) {
      const w = this.wheels[i];
      const driveForce = req[i] / r;
      w.driveForce = driveForce;
      // Fren kuvveti + yuvarlanma direnci (Rapier fren itkisi olarak)
      let brakeF = brakeInput * V.brakeForce * (FRONT[i] ? 0.58 : 0.42) * 2;
      const handbrake = this.handbrake && !FRONT[i];
      if (handbrake) brakeF += V.handbrakeForce;
      const crr = w.surface.rolling + SURFACE.bulldoze * (w.dig / r);
      const rollF = crr * w.suspensionForce * (w.contact ? 1 : 0);
      // Fren tutunmayı aşamaz; kilitlenen teker kinetik sürtünmeyle (%85) frenler
      const brakeLimit = caps[i] / r;
      const applied = brakeF > brakeLimit ? brakeLimit * 0.85 : brakeF;
      // Rapier, motor kuvveti varken fren itkisini yok sayar: direnci kuvvete kendimiz katarız.
      // Hızlıyken net kuvvet, dururken kısıt tabanlı fren (yokuşta tutma, salınımsız).
      const resist = applied + rollF;
      const gv = w.groundSpeed;
      if (Math.abs(gv) > 0.8) {
        this.controller.setWheelEngineForce(i, driveForce - Math.sign(gv) * resist);
        this.controller.setWheelBrake(i, 0);
      } else if (Math.abs(driveForce) > resist) {
        this.controller.setWheelEngineForce(i, driveForce - Math.sign(driveForce) * resist);
        this.controller.setWheelBrake(i, 0);
      } else {
        this.controller.setWheelEngineForce(i, 0);
        this.controller.setWheelBrake(i, Math.max(resist - Math.abs(driveForce), 1) * dt);
      }

      // --- Tekerlek dönüşü: araç hızından bağımsız ---
      const rolling = w.groundSpeed / r;
      if (w.contact) {
        const exc = EXC[i];
        if (Math.abs(exc) > 1) {
          w.spin += (exc / V.wheelInertia) * dt;
        } else {
          w.spin *= Math.exp(-V.spinRecovery * w.surface.grip * dt);
        }
        // Fren tutunmayı aşarsa teker kilitlenir
        const brakeCap = caps[i] / r;
        if ((brakeF > brakeCap * 1.05 && brakeF > 100) || handbrake) {
          const lockRate = clamp((brakeF - brakeCap) / Math.max(brakeCap, 200), 0, 1) * 30 * dt;
          w.spin = lerp(w.spin, -rolling, handbrake ? 1 : clamp(lockRate, 0, 1));
        }
        w.omega = rolling + w.spin;
      } else {
        // Havada: tork tekeri hızlandırır, fren durdurur
        w.omega += (req[i] + EXC[i]) / V.wheelInertia * dt * 0.5;
        w.omega *= Math.exp(-(0.4 + brakeInput * 8 + (handbrake ? 20 : 0)) * dt);
        w.spin = w.omega - rolling;
      }
      // Patinaj devri motor sınırını aşamaz; zemin hızından gelen dönüş serbest
      const lim = Math.max(maxOmega, Math.abs(rolling));
      w.omega = clamp(w.omega, -lim, lim);
      w.spin = w.omega - rolling;
      w.longSlip = w.contact ? w.spin * r : 0;
      w.angle += w.omega * dt;

      // --- Batma: patinaj tekeri gömer, kaymadan dönen teker kendini çıkarır ---
      const slipAbs = Math.abs(w.longSlip);
      if (w.contact && w.surface.dig > 0) {
        if (slipAbs > 0.8) {
          // Hareket eden teker taze zemine basar: yerinde patinaj en çok gömer
          const fresh = 1 / (1 + Math.abs(w.groundSpeed) / 0.6);
          w.dig += SURFACE.digRate * w.surface.dig * clamp(slipAbs / 3, 0, 1.6) * fresh * dt;
        } else if (Math.abs(w.omega) > 0.6) {
          w.dig -= SURFACE.digRecover * (1 - slipAbs / 0.8) * dt;
        }
        w.dig = clamp(w.dig, 0, SURFACE.maxDig * w.surface.dig);
      } else {
        w.dig = Math.max(0, w.dig - 0.5 * dt);
      }
      const targetSink = w.contact ? w.surface.sink + w.dig : 0;
      w.sinkDepth += (targetSink - w.sinkDepth) * clamp(dt * 6, 0, 1);
      this.controller.setWheelSuspensionRestLength(i, V.suspensionRest - w.sinkDepth);
    }
  }

  /** Bir sabit fizik adımında world.step'ten hemen önce. */
  updateController(): void {
    this.controller.updateVehicle(PHYSICS.step);
    this.applyAero();
  }

  private applyAero(): void {
    const dt = PHYSICS.step;
    const lv = this.body.linvel();
    const sp = Math.hypot(lv.x, lv.y, lv.z);
    if (sp < 0.01) return;
    const k = -V.dragCoefficient * sp * dt;
    this.body.applyImpulse({ x: lv.x * k, y: lv.y * k, z: lv.z * k }, true);
  }

  /** world.step sonrası: temas bilgilerini oku. */
  postStep(): void {
    const dt = PHYSICS.step;
    this.readTransform();
    const lv = this.body.linvel();
    this.velocity.set(lv.x, lv.y, lv.z);
    const av = this.body.angvel();
    this.angularVelocity.set(av.x, av.y, av.z);
    // Gövde yerel ivme
    tmpV.copy(this.velocity).sub(this.lastVel).divideScalar(dt);
    this.lastVel.copy(this.velocity);
    tmpQ.copy(this.quat).invert();
    tmpV.applyQuaternion(tmpQ);
    this.localAccel.lerp(tmpV, 0.25);

    for (let i = 0; i < WHEEL_COUNT; i++) {
      const w = this.wheels[i];
      w.contact = this.controller.wheelIsInContact(i);
      const len = this.controller.wheelSuspensionLength(i) ?? V.suspensionRest;
      const vel = (w.prevSuspension - len) / dt;
      w.impact = Math.max(0, vel - w.suspensionVelocity);
      w.suspensionVelocity = vel;
      w.suspension = len;
      w.suspensionForce = w.contact ? this.controller.wheelSuspensionForce(i) ?? 0 : 0;
      if (w.contact) {
        const p = this.controller.wheelContactPoint(i);
        const nrm = this.controller.wheelContactNormal(i);
        if (p) w.contactPoint.set(p.x, p.y, p.z);
        if (nrm) w.contactNormal.set(nrm.x, nrm.y, nrm.z);
      } else {
        // Temas yokken tekerin altındaki noktayı tahmin et (yüzey sorgusu için)
        tmpV.copy(w.anchor).applyQuaternion(this.quat).add(this.pos);
        w.contactPoint.set(tmpV.x, this.heightmap.height(tmpV.x, tmpV.z), tmpV.z);
      }
    }
  }

  /** Q: 4H / 4L. Yalnızca düşük hızda geçer; sonuç mesajı döner. */
  toggleRange(): string {
    const d = this.drivetrain;
    if (this.speedKmh > V.rangeShiftMaxKmh) return `4L için ${V.rangeShiftMaxKmh} km/s altına yavaşla`;
    d.lowRange = !d.lowRange;
    d.shiftTimer = 0.5;
    return d.lowRange ? '4L: düşük oran, güçlü çekiş' : '4H: yüksek oran';
  }

  /** X: diferansiyel kilidi. */
  toggleDiffLock(): string {
    const d = this.drivetrain;
    d.diffLock = !d.diffLock;
    return d.diffLock ? 'Diferansiyel kilitli' : 'Diferansiyel açık';
  }

  /** R: aracı bulunduğu yere düz bırak. */
  reset(): void {
    const p = this.body.translation();
    fwd.set(0, 0, 1).applyQuaternion(this.quat);
    this.placeAt(p.x, p.z, Math.atan2(fwd.x, fwd.z));
  }

  /** Aracı verilen noktaya ve yöne düz olarak bırakır (kontrol noktası, test). */
  placeAt(x: number, z: number, heading: number): void {
    const p = { x, z };
    tmpQ.setFromAxisAngle(tmpV.set(0, 1, 0), heading);
    let ground = this.heightmap.height(p.x, p.z);
    // Tekerlek köşelerindeki en yüksek zemini al
    for (const w of this.wheels) {
      tmpV.copy(w.anchor).applyQuaternion(tmpQ);
      ground = Math.max(ground, this.heightmap.height(p.x + tmpV.x, p.z + tmpV.z));
    }
    this.body.setTranslation({ x: p.x, y: ground + 1.2 + V.resetLift, z: p.z }, true);
    this.body.setRotation({ x: tmpQ.x, y: tmpQ.y, z: tmpQ.z, w: tmpQ.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of this.wheels) {
      w.omega = 0;
      w.spin = 0;
      w.dig = 0;
    }
    this.readTransform();
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
  }

  /** Gövdenin dünyaya göre yukarı vektörünün y bileşeni (1 = düz, <0 = ters). */
  uprightness(): number {
    return up.set(0, 1, 0).applyQuaternion(this.quat).y;
  }
}

const V_REV = 1.0;
const CAPS = new Float64Array(4);
const REQ = new Float64Array(4);
const EXC = new Float64Array(4);

/**
 * Bir aksa gelen torku iki tekere böler. REQ'e iletilen, EXC'e tutunamayıp tekeri döndüren torku yazar.
 * Açık diferansiyel: iki tekere eşit tork, zayıf teker sınır koyar, fazlası zayıf tekeri döndürür.
 * Kilitli: her teker kendi tutunmasına kadar alır, kalan diğerine geçer.
 */
function splitAxle(t: number, a: number, b: number, locked: boolean, caps: Float64Array): void {
  const sgn = t < 0 ? -1 : 1;
  const mag = Math.abs(t);
  let da: number;
  let db: number;
  let ea = 0;
  let eb = 0;
  if (locked) {
    const h = mag / 2;
    da = Math.min(h, caps[a]);
    db = Math.min(h, caps[b]);
    const restA = h - da;
    const restB = h - db;
    const toA = Math.min(restB, caps[a] - da);
    const toB = Math.min(restA, caps[b] - db);
    da += toA;
    db += toB;
    ea = Math.max(0, restA - toB);
    eb = Math.max(0, restB - toA);
  } else {
    const each = Math.min(mag / 2, Math.min(caps[a], caps[b]));
    da = each;
    db = each;
    const excess = mag - 2 * each;
    if (caps[a] <= caps[b]) ea = excess;
    else eb = excess;
  }
  REQ[a] = sgn * da;
  REQ[b] = sgn * db;
  EXC[a] = sgn * ea;
  EXC[b] = sgn * eb;
}

function blendSurface(cur: SurfaceProps, target: SurfaceProps, k: number): void {
  cur.grip += (target.grip - cur.grip) * k;
  cur.rolling += (target.rolling - cur.rolling) * k;
  cur.sink += (target.sink - cur.sink) * k;
  cur.dig += (target.dig - cur.dig) * k;
  cur.splash += (target.splash - cur.splash) * k;
  for (let i = 0; i < cur.weights.length; i++) cur.weights[i] += (target.weights[i] - cur.weights[i]) * k;
}
