// Motor, tork konvertörü, otomatik şanzıman, transfer kutusu (4H/4L).
import { DRIVETRAIN as D } from '../config.ts';
import { clamp, lerp } from '../core/noise.ts';

const RPM_TO_RAD = (2 * Math.PI) / 60;

export class Drivetrain {
  rpm = D.idleRpm;
  /** 1..N ileri, -1 geri. */
  gear = 1;
  lowRange = false;
  diffLock = false;
  /** Vites geçişi sırasında tork kesintisi kalan süre. */
  shiftTimer = 0;
  private shiftCooldown = 0;
  /** Son karedeki motor torku (ses için yük göstergesi). */
  load = 0;
  /** Son karedeki tekerleklere giden toplam tork (Nm). */
  wheelTorque = 0;
  limiterHit = false;

  torqueAt(rpm: number): number {
    const c = D.torqueCurve;
    if (rpm <= c[0][0]) return c[0][1];
    for (let i = 1; i < c.length; i++) {
      if (rpm <= c[i][0]) {
        const t = (rpm - c[i - 1][0]) / (c[i][0] - c[i - 1][0]);
        return lerp(c[i - 1][1], c[i][1], t);
      }
    }
    return c[c.length - 1][1];
  }

  ratio(): number {
    const g = this.gear < 0 ? D.reverseGear : D.gears[this.gear - 1];
    return g * D.finalDrive * (this.lowRange ? D.ratio4L : D.ratio4H);
  }

  /**
   * @param throttle 0..1 (yön seçimi vites üzerinden yapılır)
   * @param wheelOmega tahrikli tekerleklerin ortalama açısal hızı (rad/s, ileri pozitif)
   * @returns tekerleklere giden toplam tork (Nm, ileri pozitif)
   */
  update(dt: number, throttle: number, wheelOmega: number): number {
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;
    const ratio = this.ratio();
    const dir = this.gear < 0 ? -1 : 1;
    // Tekerlekten motora bağlı devir
    const coupled = Math.max(0, wheelOmega * dir) * ratio / RPM_TO_RAD;
    // Tork konvertörü: düşük hızda motor gazla stall devrine kadar serbest döner
    const freeRpm = D.idleRpm + throttle * (D.stallRpm - D.idleRpm);
    const target = Math.max(coupled, freeRpm * (coupled < freeRpm ? 1 : 0), D.idleRpm);
    // Konvertör kayması ve motor eylemsizliği: devir hedefe yumuşak yaklaşır
    const rate = target > this.rpm ? 9 : 6;
    this.rpm += (target - this.rpm) * clamp(rate * dt, 0, 1);
    // Tekerlek bağlıyken motor, tekerin dayattığı devrin altında kalamaz (yokuş aşağı aşırı devir dahil)
    if (coupled > D.stallRpm && this.rpm < coupled) this.rpm = coupled;
    this.rpm = clamp(this.rpm, D.idleRpm * 0.9, D.limiterRpm + 600);

    // Konvertör tork çoğaltması: kayma oranına göre 1,9x'e kadar
    const slip = coupled < this.rpm ? 1 - coupled / this.rpm : 0;
    const multiplier = 1 + 0.9 * clamp(slip, 0, 1);

    // Yumuşak devir kesici
    const limitFactor = clamp((D.limiterRpm - this.rpm) / 180, 0, 1);
    this.limiterHit = limitFactor < 1;
    let engineTorque = this.torqueAt(this.rpm) * throttle * limitFactor;
    // Motor frenlemesi (gaz kapalı, tekerlek bağlıyken)
    const brakeTorque = (1 - throttle) * D.engineBrakeTorque * clamp((coupled - D.idleRpm) / 1500, 0, 1);

    // Vites geçişinde tork kesintisi
    let cut = 1;
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      const t = clamp(this.shiftTimer / D.shiftTime, 0, 1);
      cut = t > 0.5 ? 0.05 : lerp(1, 0.05, t * 2);
    }
    engineTorque *= cut;
    this.load = clamp(throttle * cut * (this.limiterHit ? 0.3 : 1), 0, 1);

    const net = engineTorque * multiplier - brakeTorque;
    this.wheelTorque = net * ratio * D.efficiency * dir;

    this.autoShift(throttle, coupled);
    return this.wheelTorque;
  }

  private autoShift(throttle: number, coupledRpm: number): void {
    if (this.gear < 0 || this.shiftCooldown > 0) return;
    const up = lerp(2100, D.upshiftRpm, clamp(throttle, 0, 1));
    if (coupledRpm > up && this.gear < D.gears.length) {
      this.shift(this.gear + 1);
    } else if (this.gear > 1) {
      const nextRatio = D.gears[this.gear - 2] / D.gears[this.gear - 1];
      const down = lerp(D.downshiftRpm * 0.85, D.downshiftRpm * 1.4, throttle);
      if (coupledRpm < down && coupledRpm * nextRatio < D.upshiftRpm * 0.92) this.shift(this.gear - 1);
    }
  }

  shift(gear: number): void {
    if (gear === this.gear) return;
    this.gear = gear;
    this.shiftTimer = D.shiftTime;
    this.shiftCooldown = D.shiftTime + 0.6;
  }

  setReverse(on: boolean): void {
    if (on && this.gear > 0) this.shift(-1);
    else if (!on && this.gear < 0) this.shift(1);
  }

  maxWheelOmega(): number {
    return (D.limiterRpm * RPM_TO_RAD) / this.ratio();
  }
}
