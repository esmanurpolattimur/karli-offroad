// Harita yerleşimi: parkur, dere, göl, kayalık tepe, çamur bölümleri. Saf veri ve geometri, DOM yok.
import { mulberry32 } from '../core/noise.ts';

export interface Polyline {
  x: Float32Array;
  z: Float32Array;
  /** Başlangıçtan yay uzunluğu (m) */
  s: Float32Array;
  length: number;
  closed: boolean;
}

/** Kapalı/açık Catmull-Rom eğrisini yaklaşık `step` aralıklarla örnekler. */
export function sampleSpline(pts: [number, number][], closed: boolean, step: number): Polyline {
  const dense: [number, number][] = [];
  const n = pts.length;
  const segs = closed ? n : n - 1;
  const get = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
  for (let i = 0; i < segs; i++) {
    const p0 = get(i - 1);
    const p1 = get(i);
    const p2 = get(i + 1);
    const p3 = get(i + 2);
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const k = Math.max(2, Math.ceil(len / (step * 0.25)));
    for (let j = 0; j < k; j++) {
      const t = j / k;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      dense.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  if (!closed) dense.push(pts[n - 1]);
  // Eşit aralıklı yeniden örnekleme
  const out: [number, number][] = [dense[0]];
  let acc = 0;
  for (let i = 1; i < dense.length + (closed ? 1 : 0); i++) {
    const a = dense[i - 1];
    const b = dense[i % dense.length];
    let segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let ax = a[0];
    let az = a[1];
    while (acc + segLen >= step) {
      const t = (step - acc) / segLen;
      ax += (b[0] - ax) * t;
      az += (b[1] - az) * t;
      out.push([ax, az]);
      segLen = Math.hypot(b[0] - ax, b[1] - az);
      acc = 0;
    }
    acc += segLen;
  }
  const m = out.length;
  const pl: Polyline = { x: new Float32Array(m), z: new Float32Array(m), s: new Float32Array(m), length: 0, closed };
  let s = 0;
  for (let i = 0; i < m; i++) {
    if (i > 0) s += Math.hypot(out[i][0] - out[i - 1][0], out[i][1] - out[i - 1][1]);
    pl.x[i] = out[i][0];
    pl.z[i] = out[i][1];
    pl.s[i] = s;
  }
  pl.length = closed ? s + Math.hypot(out[0][0] - out[m - 1][0], out[0][1] - out[m - 1][1]) : s;
  return pl;
}

/** Yay uzunluğundaki noktayı ve yönü verir. */
export function pointAt(pl: Polyline, s: number, out: { x: number; z: number; dx: number; dz: number }): void {
  const L = pl.length;
  if (pl.closed) s = ((s % L) + L) % L;
  else s = Math.max(0, Math.min(L, s));
  const n = pl.x.length;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pl.s[mid] <= s) lo = mid;
    else hi = mid;
  }
  let i = lo;
  let j = i + 1;
  let segEnd = j < n ? pl.s[j] : L;
  if (j >= n) j = 0;
  if (s > segEnd) {
    i = n - 1;
    j = 0;
    segEnd = L;
  }
  const t = (s - pl.s[i]) / Math.max(1e-6, segEnd - pl.s[i]);
  out.x = pl.x[i] + (pl.x[j] - pl.x[i]) * t;
  out.z = pl.z[i] + (pl.z[j] - pl.z[i]) * t;
  const dx = pl.x[j] - pl.x[i];
  const dz = pl.z[j] - pl.z[i];
  const l = Math.hypot(dx, dz) || 1;
  out.dx = dx / l;
  out.dz = dz / l;
}

export interface DistanceField {
  res: number;
  size: number;
  /** Hücre merkezine en yakın çizgi mesafesi (m), maxDist dışı = maxDist */
  dist: Float32Array;
  /** En yakın noktanın yay parametresi */
  arc: Float32Array;
  /** İşaretli yan (sol pozitif) */
  side: Float32Array;
}

/**
 * Çizgiye mesafe alanı. Hücre (ix, iz) konumu: -size/2 + i * size/(res-1) (köşe ızgarası)
 * veya cellCentered ise -size/2 + (i+0.5) * size/res.
 */
export function distanceField(pl: Polyline, res: number, size: number, maxDist: number, cellCentered: boolean): DistanceField {
  const dist = new Float32Array(res * res).fill(maxDist);
  const arc = new Float32Array(res * res);
  const side = new Float32Array(res * res);
  const half = size / 2;
  const cell = cellCentered ? size / res : size / (res - 1);
  const off = cellCentered ? 0.5 : 0;
  const n = pl.x.length;
  const segs = pl.closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n;
    const ax = pl.x[i];
    const az = pl.z[i];
    const bx = pl.x[j];
    const bz = pl.z[j];
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    const segLen = Math.sqrt(l2);
    const s0 = pl.s[i];
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx) - maxDist + half) / cell - off));
    const x1 = Math.min(res - 1, Math.ceil((Math.max(ax, bx) + maxDist + half) / cell - off));
    const z0 = Math.max(0, Math.floor((Math.min(az, bz) - maxDist + half) / cell - off));
    const z1 = Math.min(res - 1, Math.ceil((Math.max(az, bz) + maxDist + half) / cell - off));
    for (let iz = z0; iz <= z1; iz++) {
      const pz = -half + (iz + off) * cell;
      for (let ix = x0; ix <= x1; ix++) {
        const px = -half + (ix + off) * cell;
        let t = ((px - ax) * dx + (pz - az) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = ax + dx * t - px;
        const qz = az + dz * t - pz;
        const d = Math.sqrt(qx * qx + qz * qz);
        const k = iz * res + ix;
        if (d < dist[k]) {
          dist[k] = d;
          arc[k] = s0 + t * segLen;
          // sol taraf: yön vektörünün solu (dz, -dx) değil; +Z ileri iken sol +X
          side[k] = Math.sign((px - ax) * dz - (pz - az) * dx) || 1;
        }
      }
    }
  }
  return { res, size, dist, arc, side };
}

// ---------------------------------------------------------------------------
// Yerleşim

/** Parkur kontrol noktaları (saat yönünün tersine, yukarıdan bakış). */
const TRACK_POINTS: [number, number][] = [
  [-40, -250],
  [60, -262],
  [150, -228],
  [218, -158],
  [252, -62],
  [268, 52],
  [244, 168],
  [168, 226],
  [70, 248],
  [-30, 262],
  [-140, 222],
  [-232, 140],
  [-286, 34],
  [-262, -78],
  [-196, -178],
  [-112, -236],
];

const CREEK_POINTS: [number, number][] = [
  [-60, 500],
  [-30, 420],
  [10, 340],
  [48, 272],
  [80, 222],
  [112, 186],
  [138, 158],
];

export const LAKE = { x: 150, z: 88, radius: 64 };
export const ROCK_HILL = { x: -262, z: 26, radius: 78, height: 36 };
export const TRACK_HALF_WIDTH = 4.2;

export interface MudZone {
  /** Parkur üzerinde yay konumu */
  s: number;
  /** Uzunluk boyunca yarı boy (m) */
  halfLength: number;
  /** Yanal kayma ve genişlik */
  offset: number;
  halfWidth: number;
  /** Ortasında su birikintisi var mı */
  puddle: boolean;
}

export interface Layout {
  track: Polyline;
  creek: Polyline;
  mud: MudZone[];
  spawn: { x: number; z: number; heading: number; s: number };
  /** Dere ile parkurun kesiştiği yay konumu */
  fordS: number;
}

let cached: Layout | null = null;

export function getLayout(): Layout {
  if (cached) return cached;
  const track = sampleSpline(TRACK_POINTS, true, 2);
  const creek = sampleSpline(CREEK_POINTS, false, 2);
  const spawnS = 6;
  const p = { x: 0, z: 0, dx: 0, dz: 0 };
  pointAt(track, spawnS, p);
  const spawn = { x: p.x, z: p.z, heading: Math.atan2(p.dx, p.dz), s: spawnS };

  // Dere geçidi: parkurun dereye en yakın noktası
  let fordS = 0;
  let best = 1e9;
  for (let i = 0; i < track.x.length; i++)
    for (let j = 0; j < creek.x.length; j += 2) {
      const d = Math.hypot(track.x[i] - creek.x[j], track.z[i] - creek.z[j]);
      if (d < best) {
        best = d;
        fordS = track.s[i];
      }
    }

  // Çamur bölgeleri: başlangıçtan 40 m sonra ilk birikinti, sonra sık aralıklarla erimiş kar çamuru
  const rnd = mulberry32(4242);
  const mud: MudZone[] = [{ s: spawnS + 42, halfLength: 9, offset: 0.6, halfWidth: 5.2, puddle: true }];
  let s = spawnS + 42 + 70;
  while (s < track.length - 40) {
    const nearFord = Math.abs(s - fordS) < 30;
    const nearHill = distToHill(track, s) < ROCK_HILL.radius * 0.8;
    if (!nearFord && !nearHill) {
      const long = rnd() < 0.35;
      mud.push({
        s,
        halfLength: long ? 18 + rnd() * 16 : 6 + rnd() * 6,
        offset: (rnd() - 0.5) * 3,
        halfWidth: 3.5 + rnd() * 2.5,
        puddle: rnd() < 0.7,
      });
    }
    s += 75 + rnd() * 70;
  }
  cached = { track, creek, mud, spawn, fordS };
  return cached;
}

function distToHill(track: Polyline, s: number): number {
  const p = { x: 0, z: 0, dx: 0, dz: 0 };
  pointAt(track, s, p);
  return Math.hypot(p.x - ROCK_HILL.x, p.z - ROCK_HILL.z);
}
