// Parkur modu: kontrol noktaları sırayla geçilir, süre tutulur, en iyi derece localStorage'da saklanır.
import { pointAt, type Polyline } from '../world/layout.ts';
import { loadBestTime, saveBestTime } from '../ui/settings.ts';

export const CHECKPOINT_COUNT = 8;
/** Kapıdan geçiş sayılması için parkur ekseninden en fazla yanal uzaklık (m). */
const GATE_HALF = 7.5;
const COUNTDOWN = 3;

export type ParkurState = 'off' | 'countdown' | 'running' | 'finished';

export interface Gate {
  s: number;
  x: number;
  z: number;
  /** Parkur yönü (birim) */
  dx: number;
  dz: number;
}

export class Parkur {
  state: ParkurState = 'off';
  readonly gates: Gate[] = [];
  /** Sıradaki kapı (0 = ilk kontrol noktası; gates.length = bitiş çizgisi = başlangıç kapısı) */
  next = 0;
  time = 0;
  countdown = 0;
  best: number | null = loadBestTime();
  lastTime = 0;
  newRecord = false;
  /** Başlangıç kapısı (bitiş de burası). */
  readonly start: Gate;
  readonly spawn: { x: number; z: number; heading: number };
  private prevSide: number[] = [];
  private readonly track: Polyline;

  /** soft(x, z): çamur/su gibi yumuşak zemin mi; kapılar ve yaklaşımları bunlara denk gelmesin diye kaydırılır. */
  constructor(track: Polyline, startS: number, soft: (x: number, z: number) => boolean = () => false) {
    this.track = track;
    const p = { x: 0, z: 0, dx: 0, dz: 0 };
    const mk = (s: number): Gate => {
      pointAt(track, s, p);
      const l = Math.hypot(p.dx, p.dz) || 1;
      return { s, x: p.x, z: p.z, dx: p.dx / l, dz: p.dz / l };
    };
    this.start = mk(startS);
    const L = track.length;
    const inMud = (s: number) => {
      for (let d = -30; d <= 6; d += 3) {
        pointAt(track, s + d, p);
        if (soft(p.x, p.z)) return true;
      }
      return false;
    };
    for (let i = 1; i <= CHECKPOINT_COUNT; i++) {
      let s = startS + (L * i) / (CHECKPOINT_COUNT + 1);
      for (let k = 0; k < 60 && inMud(s); k++) s += 3;
      this.gates.push(mk(s));
    }
    const sp = mk(startS - 14);
    this.spawn = { x: sp.x, z: sp.z, heading: Math.atan2(sp.dx, sp.dz) };
  }

  /** Sıradaki kapı (bitişte başlangıç kapısı). */
  get target(): Gate {
    return this.next < this.gates.length ? this.gates[this.next] : this.start;
  }

  begin(): void {
    this.state = 'countdown';
    this.countdown = COUNTDOWN;
    this.next = 0;
    this.time = 0;
    this.newRecord = false;
    this.prevSide.length = 0;
  }

  stop(): void {
    this.state = 'off';
  }

  /** Geri sayım sürüyorsa araç tutulur. */
  get holding(): boolean {
    return this.state === 'countdown';
  }

  /** Kapı düzlemine göre işaretli uzaklık; yanal uzaklık sınır dışıysa NaN. */
  private side(g: Gate, x: number, z: number): number {
    const rx = x - g.x;
    const rz = z - g.z;
    const along = rx * g.dx + rz * g.dz;
    const lateral = Math.abs(rx * g.dz - rz * g.dx);
    if (lateral > GATE_HALF || Math.abs(along) > 12) return NaN;
    return along;
  }

  /** Olay döner: 'go' | 'checkpoint' | 'finish' | null */
  update(dt: number, x: number, z: number): 'go' | 'checkpoint' | 'finish' | null {
    if (this.state === 'countdown') {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.state = 'running';
        this.time = 0;
        return 'go';
      }
      return null;
    }
    if (this.state !== 'running') return null;
    this.time += dt;
    const g = this.target;
    const s = this.side(g, x, z);
    const prev = this.prevSide[0];
    this.prevSide[0] = s;
    if (Number.isFinite(s) && Number.isFinite(prev) && prev < 0 && s >= 0) {
      this.prevSide[0] = NaN;
      if (this.next < this.gates.length) {
        this.next++;
        return 'checkpoint';
      }
      this.state = 'finished';
      this.lastTime = this.time;
      if (this.best === null || this.time < this.best) {
        this.best = this.time;
        this.newRecord = true;
        saveBestTime(this.time);
      }
      return 'finish';
    }
    return null;
  }

  /** Parkur boyunca toplam uzunluk (bilgi). */
  get length(): number {
    return this.track.length;
  }
}
