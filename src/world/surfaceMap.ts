// Yüzey ağırlık haritası: her 1 m hücrede 6 yüzeyin ağırlığı (0..255).
// Kanal sırası: 0 sıkışmış kar, 1 derin kar, 2 çamur, 3 buz, 4 kaya, 5 sığ su.
// Fizik ağırlıklı karışım okur; arazi shader'ı aynı veriyi doku olarak kullanır.
import { SURFACE } from '../config.ts';
import type { SurfaceProps } from '../vehicle/vehiclePhysics.ts';

export const CH = { packed: 0, deep: 1, mud: 2, ice: 3, rock: 4, water: 5 } as const;
export const CHANNELS = 6;
const TABLE = [SURFACE.packedSnow, SURFACE.deepSnow, SURFACE.mud, SURFACE.ice, SURFACE.rock, SURFACE.water];

export class SurfaceMap {
  readonly res: number;
  readonly size: number;
  readonly half: number;
  readonly cell: number;
  /** res*res*6 ağırlık, index = (iz * res + ix) * 6 + kanal (doku satır düzeni). */
  readonly weights: Uint8Array;

  constructor(size: number, res: number) {
    this.size = size;
    this.res = res;
    this.half = size / 2;
    this.cell = size / res;
    this.weights = new Uint8Array(res * res * CHANNELS);
  }

  /** Tüm haritayı tek yüzeyle doldurur. */
  fillChannel(ch: number): void {
    this.weights.fill(0);
    for (let i = ch; i < this.weights.length; i += CHANNELS) this.weights[i] = 255;
  }

  /** Bir hücreye normalize ağırlık yazar. w dizisi 6 elemanlı. */
  set(ix: number, iz: number, w: ArrayLike<number>): void {
    let sum = 0;
    for (let c = 0; c < CHANNELS; c++) sum += Math.max(0, w[c]);
    const o = (iz * this.res + ix) * CHANNELS;
    if (sum <= 0) {
      this.weights.fill(0, o, o + CHANNELS);
      this.weights[o] = 255;
      return;
    }
    for (let c = 0; c < CHANNELS; c++) this.weights[o + c] = Math.round((Math.max(0, w[c]) / sum) * 255);
  }

  /** Dünya konumundaki çift doğrusal ağırlıkları out'a yazar (toplam 1). */
  sample(x: number, z: number, out: Float32Array): void {
    const fx = (x + this.half) / this.cell - 0.5;
    const fz = (z + this.half) / this.cell - 0.5;
    let ix = Math.floor(fx);
    let iz = Math.floor(fz);
    let u = fx - ix;
    let v = fz - iz;
    const m = this.res - 2;
    if (ix < 0) { ix = 0; u = 0; } else if (ix > m) { ix = m; u = 1; }
    if (iz < 0) { iz = 0; v = 0; } else if (iz > m) { iz = m; v = 1; }
    const W = this.weights;
    const r = this.res;
    const o00 = (iz * r + ix) * CHANNELS;
    const o10 = o00 + CHANNELS;
    const o01 = o00 + r * CHANNELS;
    const o11 = o01 + CHANNELS;
    const a = (1 - u) * (1 - v);
    const b = u * (1 - v);
    const c = (1 - u) * v;
    const d = u * v;
    for (let k = 0; k < CHANNELS; k++) out[k] = (W[o00 + k] * a + W[o10 + k] * b + W[o01 + k] * c + W[o11 + k] * d) / 255;
  }

  /** Bir noktadaki baskın kanal. */
  dominant(x: number, z: number): number {
    this.sample(x, z, TMP);
    let best = 0;
    for (let k = 1; k < CHANNELS; k++) if (TMP[k] > TMP[best]) best = k;
    return best;
  }

  /** Ağırlıklara göre karışık fizik özellikleri. */
  props(x: number, z: number, out: SurfaceProps): void {
    this.sample(x, z, TMP);
    mixProps(TMP, out);
  }
}

const TMP = new Float32Array(CHANNELS);

export function mixProps(w: Float32Array, out: SurfaceProps): void {
  let grip = 0;
  let rolling = 0;
  let sink = 0;
  let dig = 0;
  let splash = 0;
  let sum = 0;
  for (let k = 0; k < CHANNELS; k++) {
    const t = TABLE[k];
    const wk = w[k];
    grip += t.grip * wk;
    rolling += t.rolling * wk;
    sink += t.sink * wk;
    dig += t.dig * wk;
    splash += t.splash * wk;
    sum += wk;
  }
  const inv = sum > 0 ? 1 / sum : 0;
  out.grip = grip * inv;
  out.rolling = rolling * inv;
  out.sink = sink * inv;
  out.dig = dig * inv;
  out.splash = splash * inv;
  for (let k = 0; k < CHANNELS; k++) out.weights[k] = w[k] * inv;
}

/** Tek tip yüzey (testler için). */
export function uniformSurface(channel: number): (x: number, z: number, out: SurfaceProps) => void {
  const w = new Float32Array(CHANNELS);
  w[channel] = 1;
  return (_x, _z, out) => mixProps(w, out);
}
