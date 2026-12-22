// Arazi ve yüzey üretimi: dağ çemberi, vadi, donmuş göl, dere, kayalık tepe, parkur ve çamur bölümleri.
import { Simplex2, smoothstep } from '../core/noise.ts';
import { Heightmap } from './heightmap.ts';
import { CH, CHANNELS, SurfaceMap } from './surfaceMap.ts';
import { distanceField, getLayout, LAKE, pointAt, ROCK_HILL, TRACK_HALF_WIDTH, type DistanceField, type MudZone } from './layout.ts';

export const SPAWN = getLayout().spawn;

/** Üretim sonrası diğer modüllerin ihtiyaç duyduğu bilgiler. */
export interface WorldInfo {
  lakeLevel: number;
  /** Dere yatağı yüksekliği (dere örnekleri boyunca) */
  creekBed: Float32Array;
  /** Dere su seviyesi = yatak + derinlik */
  creekDepth: number;
  /** Parkur yüksekliği (parkur örnekleri boyunca) */
  trackHeight: Float32Array;
}

export const WORLD_INFO: WorldInfo = { lakeLevel: 0, creekBed: new Float32Array(0), creekDepth: 0.38, trackHeight: new Float32Array(0) };

function superRadius(x: number, z: number): number {
  const ax = Math.abs(x) / 512;
  const az = Math.abs(z) / 512;
  return Math.pow(ax ** 4 + az ** 4, 0.25);
}

export function baseHeight(noise: Simplex2, x: number, z: number): number {
  let h = 16 * noise.fbm(x / 280, z / 280, 4) + 5 * noise.fbm(x / 80 + 3, z / 80 - 7, 3) + 1.1 * noise.fbm(x / 22, z / 22, 2);
  // Dağ çemberi
  const e = smoothstep(0.58, 0.97, superRadius(x, z));
  if (e > 0) h += e * e * (60 + 190 * noise.ridged(x / 360 + 11, z / 360 - 4, 5)) + e * 22 * noise.fbm(x / 55, z / 55, 3);
  // Kayalık tepe
  const dh = Math.hypot(x - ROCK_HILL.x, z - ROCK_HILL.z) / ROCK_HILL.radius;
  if (dh < 1.6) {
    const g = Math.exp(-((dh * 1.7) ** 2));
    h += g * ROCK_HILL.height + g * (noise.ridged(x / 26, z / 26, 3) * 7 - 2.5);
  }
  return h;
}

/** Çamur bölgesi ağırlığı ve çukur derinliği için yerel koordinat (0 merkez, 1 kenar). */
function mudLocal(z: MudZone, cx: number, cz: number, dx: number, dz: number, x: number, y: number): number {
  const rx = x - cx;
  const rz = y - cz;
  const along = (rx * dx + rz * dz) / z.halfLength;
  const across = (rx * dz - rz * dx) / z.halfWidth;
  return Math.sqrt(along * along + across * across);
}

export function generateTerrain(hm: Heightmap, seed: number): WorldInfo {
  const L = getLayout();
  const noise = new Simplex2(seed);
  const n = hm.n;
  const H = hm.heights;
  for (let ix = 0; ix < n; ix++) {
    const x = hm.worldX(ix);
    for (let iz = 0; iz < n; iz++) H[ix * n + iz] = baseHeight(noise, x, hm.worldZ(iz));
  }

  // --- Göl: havza düzleştirme ---
  let lakeMin = 1e9;
  for (let a = 0; a < 64; a++) {
    for (const rr of [0, 0.3, 0.6]) {
      const x = LAKE.x + Math.cos((a / 64) * Math.PI * 2) * LAKE.radius * rr;
      const z = LAKE.z + Math.sin((a / 64) * Math.PI * 2) * LAKE.radius * rr;
      lakeMin = Math.min(lakeMin, hm.height(x, z));
    }
  }
  const lakeLevel = lakeMin - 1.2;
  for (let ix = 0; ix < n; ix++) {
    const x = hm.worldX(ix);
    for (let iz = 0; iz < n; iz++) {
      const z = hm.worldZ(iz);
      const d = Math.hypot(x - LAKE.x, z - LAKE.z) + 7 * noise.noise(x / 40, z / 40);
      const m = 1 - smoothstep(LAKE.radius * 0.88, LAKE.radius * 1.25, d);
      if (m > 0) {
        const k = ix * n + iz;
        // İç kısım düz buz, kıyı yavaşça yükselir
        H[k] = H[k] * (1 - m) + (lakeLevel - 0.3 * smoothstep(0.9, 1, m)) * m;
      }
    }
  }

  // --- Parkur yüksekliği: arazi boyunca yumuşatılmış profil ---
  const T = L.track;
  const tn = T.x.length;
  const raw = new Float32Array(tn);
  for (let i = 0; i < tn; i++) raw[i] = hm.height(T.x[i], T.z[i]);
  const th = new Float32Array(tn);
  for (let i = 0; i < tn; i++) {
    const hillD = Math.hypot(T.x[i] - ROCK_HILL.x, T.z[i] - ROCK_HILL.z) / ROCK_HILL.radius;
    const win = Math.round(hillD < 1 ? 4 : 16); // örnek sayısı (2 m)
    let sum = 0;
    let wsum = 0;
    for (let k = -win; k <= win; k++) {
      const w = Math.exp(-((k / win) ** 2) * 2.5);
      sum += raw[(i + k + tn) % tn] * w;
      wsum += w;
    }
    th[i] = Math.max(sum / wsum, lakeLevel + 1.4);
  }

  // Eğim sınırı (%38): ileri ve geri geçişlerle
  const maxStep = 0.38 * (T.length / tn);
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < tn + 1; i++) {
      const a = th[(i - 1) % tn];
      const k = i % tn;
      th[k] = Math.min(Math.max(th[k], a - maxStep), a + maxStep);
    }
    for (let i = tn - 1; i >= 0; i--) {
      const a = th[(i + 1) % tn];
      th[i] = Math.min(Math.max(th[i], a - maxStep), a + maxStep);
    }
  }

  // --- Parkuru oy ---
  const vdf = distanceField(T, n, hm.size, 30, false);
  for (let ix = 0; ix < n; ix++) {
    const x = hm.worldX(ix);
    for (let iz = 0; iz < n; iz++) {
      const z = hm.worldZ(iz);
      const k = ix * n + iz;
      const d = vdf.dist[iz * n + ix];
      if (d >= 30) continue;
      const w = 1 - smoothstep(TRACK_HALF_WIDTH + 0.5, TRACK_HALF_WIDTH + 12, d);
      const ht = sampleArc(th, T.length, vdf.arc[iz * n + ix]);
      // Hafif tümsekler ve tekerlek yolu dalgalanması
      const bumps = 0.2 * noise.noise(x / 7, z / 7) + 0.08 * noise.noise(x / 3.1, z / 3.1);
      H[k] = H[k] * (1 - w) + (ht + bumps) * w;
    }
  }

  // --- Çamur çukurları (su birikintisi tutar) ---
  const p = { x: 0, z: 0, dx: 0, dz: 0 };
  for (const zone of L.mud) {
    if (!zone.puddle) continue;
    pointAt(T, zone.s, p);
    const cx = p.x + p.dz * zone.offset;
    const cz = p.z - p.dx * zone.offset;
    const r = Math.max(zone.halfLength, zone.halfWidth) + 2;
    for (let ix = Math.max(0, Math.floor((cx - r + hm.half) / hm.cell)); ix <= Math.min(n - 1, Math.ceil((cx + r + hm.half) / hm.cell)); ix++)
      for (let iz = Math.max(0, Math.floor((cz - r + hm.half) / hm.cell)); iz <= Math.min(n - 1, Math.ceil((cz + r + hm.half) / hm.cell)); iz++) {
        const e = mudLocal(zone, cx, cz, p.dx, p.dz, hm.worldX(ix), hm.worldZ(iz));
        if (e < 1.1) H[ix * n + iz] -= 0.38 * (1 - smoothstep(0.2, 1.05, e));
      }
  }

  // --- Dere yatağı ---
  const C = L.creek;
  const cn = C.x.length;
  const bed = new Float32Array(cn);
  for (let i = 0; i < cn; i++) bed[i] = hm.height(C.x[i], C.z[i]) - 1.1;
  bed[cn - 1] = Math.min(bed[cn - 1], lakeLevel - 0.25);
  // Göle doğru sürekli inen, yumuşak yatak
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 1; i < cn - 1; i++) bed[i] = (bed[i - 1] + bed[i] * 2 + bed[i + 1]) / 4;
    for (let i = cn - 2; i >= 0; i--) bed[i] = Math.max(bed[i], bed[i + 1] + 0.015);
  }
  // Geçitte yatak parkurdan 0,55 m aşağıda (sığ geçit)
  pointAt(T, L.fordS, p);
  const fordH = sampleArc(th, T.length, L.fordS);
  const cdf = distanceField(C, n, hm.size, 26, false);
  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      const d = cdf.dist[iz * n + ix];
      if (d >= 26) continue;
      const k = ix * n + iz;
      const a = cdf.arc[iz * n + ix];
      let b = sampleArc(bed, C.length, a);
      const x = hm.worldX(ix);
      const z = hm.worldZ(iz);
      const nearFord = 1 - smoothstep(10, 34, Math.hypot(x - p.x, z - p.z));
      b = b * (1 - nearFord) + Math.max(b, fordH - 0.55) * nearFord;
      const bankSlope = 0.55 - 0.36 * nearFord;
      const target = b + Math.max(0, d - 2.6) * bankSlope + 0.25 * noise.noise(x / 5, z / 5) * smoothstep(2, 6, d);
      if (target < H[k]) H[k] = target;
    }
  }
  // Yatak dizisini geçit ayarıyla güncelle (su yüzeyi için)
  for (let i = 0; i < cn; i++) {
    const nearFord = 1 - smoothstep(10, 34, Math.hypot(C.x[i] - p.x, C.z[i] - p.z));
    bed[i] = bed[i] * (1 - nearFord) + Math.max(bed[i], fordH - 0.55) * nearFord;
  }

  WORLD_INFO.lakeLevel = lakeLevel;
  WORLD_INFO.creekBed = bed;
  WORLD_INFO.trackHeight = th;
  return WORLD_INFO;
}

function sampleArc(arr: Float32Array, length: number, s: number): number {
  const n = arr.length;
  const f = (s / length) * n;
  const i = Math.floor(f);
  const t = f - i;
  return arr[((i % n) + n) % n] * (1 - t) + arr[(((i + 1) % n) + n) % n] * t;
}

export interface SurfaceExtras {
  trackDF: DistanceField;
  creekDF: DistanceField;
}

export function generateSurfaces(hm: Heightmap, sm: SurfaceMap, seed: number): SurfaceExtras {
  const L = getLayout();
  const noise = new Simplex2(seed + 101);
  const res = sm.res;
  const tdf = distanceField(L.track, res, sm.size, 40, true);
  const cdf = distanceField(L.creek, res, sm.size, 16, true);
  const mudW = new Float32Array(res * res);
  const waterW = new Float32Array(res * res);
  const p = { x: 0, z: 0, dx: 0, dz: 0 };
  for (const zone of L.mud) {
    pointAt(L.track, zone.s, p);
    const cx = p.x + p.dz * zone.offset;
    const cz = p.z - p.dx * zone.offset;
    const r = Math.max(zone.halfLength, zone.halfWidth) + 3;
    const ix0 = Math.max(0, Math.floor((cx - r + sm.half) / sm.cell));
    const ix1 = Math.min(res - 1, Math.ceil((cx + r + sm.half) / sm.cell));
    const iz0 = Math.max(0, Math.floor((cz - r + sm.half) / sm.cell));
    const iz1 = Math.min(res - 1, Math.ceil((cz + r + sm.half) / sm.cell));
    for (let iz = iz0; iz <= iz1; iz++)
      for (let ix = ix0; ix <= ix1; ix++) {
        const x = -sm.half + (ix + 0.5) * sm.cell;
        const z = -sm.half + (iz + 0.5) * sm.cell;
        const wob = 0.18 * noise.noise(x / 3.5, z / 3.5) + 0.08 * noise.noise(x / 1.3, z / 1.3);
        const e = mudLocal(zone, cx, cz, p.dx, p.dz, x, z) + wob;
        const k = iz * res + ix;
        mudW[k] = Math.max(mudW[k], 1 - smoothstep(0.75, 1.05, e));
        if (zone.puddle) waterW[k] = Math.max(waterW[k], 1 - smoothstep(0.35, 0.55, e));
      }
  }

  const w = new Float32Array(CHANNELS);
  const lake = WORLD_INFO.lakeLevel;
  for (let iz = 0; iz < res; iz++) {
    const z = -sm.half + (iz + 0.5) * sm.cell;
    for (let ix = 0; ix < res; ix++) {
      const x = -sm.half + (ix + 0.5) * sm.cell;
      const k = iz * res + ix;
      w.fill(0);
      const h = hm.height(x, z);
      const slope = hm.slope(x, z);
      const dT = tdf.dist[k];
      const n1 = noise.fbm(x / 50, z / 50, 3);
      const n2 = noise.fbm(x / 9 + 40, z / 9 - 12, 2);
      const onTrack = 1 - smoothstep(TRACK_HALF_WIDTH - 0.5, TRACK_HALF_WIDTH + 1.5, dT);

      // Parkur: sıkışmış kar; dışı: derin taze kar
      w[CH.packed] = 0.4 + onTrack * 3;
      w[CH.deep] = (1 - onTrack) * (1.2 + 0.8 * smoothstep(-0.2, 0.4, n1));
      // Parkurda küçük erimiş çamur lekeleri
      w[CH.mud] += onTrack * smoothstep(0.45, 0.7, n2 + 0.25 * n1) * 2.5;
      // Çamur bölgeleri ve birikintiler
      w[CH.mud] += mudW[k] * 14;
      w[CH.water] += waterW[k] * 16;
      // Eğim ve kayalık tepe
      w[CH.rock] += smoothstep(0.07, 0.16, slope) * 6;
      const hillD = Math.hypot(x - ROCK_HILL.x, z - ROCK_HILL.z) / ROCK_HILL.radius;
      if (hillD < 1.1) w[CH.rock] += (1 - smoothstep(0.55, 1.05, hillD)) * (onTrack * 8 + smoothstep(0.1, 0.5, n2 + 0.3) * 4);
      // Göl buzu
      if (h < lake + 0.12) {
        const ld = Math.hypot(x - LAKE.x, z - LAKE.z);
        if (ld < LAKE.radius * 1.4) w[CH.ice] += 30;
      }
      // Dere: su ve çamurlu kıyı
      const dc = cdf.dist[k];
      if (dc < 16) {
        const bed = sampleArc(WORLD_INFO.creekBed, L.creek.length, cdf.arc[k]);
        if (h < bed + WORLD_INFO.creekDepth + 0.05) w[CH.water] += 40;
        else w[CH.mud] += (1 - smoothstep(3, 7, dc)) * 4;
        w[CH.rock] += (1 - smoothstep(1.5, 3.5, dc)) * 1.5;
      }
      sm.set(ix, iz, w);
    }
  }
  return { trackDF: tdf, creekDF: cdf };
}
