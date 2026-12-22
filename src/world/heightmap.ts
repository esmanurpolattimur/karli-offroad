// Yükseklik verisi: görsel arazi ve Rapier heightfield aynı diziyi kullanır.
// Dizilim Rapier ile aynıdır: index = ix * n + iz (sütun öncelikli), harita merkezi (0,0).
// Hücre üçgenlemesi Rapier ile aynıdır: köşegen (x1,z0)–(x0,z1).

export class Heightmap {
  /** Kenar başına örnek sayısı. */
  readonly n: number;
  readonly cells: number;
  readonly size: number;
  readonly cell: number;
  readonly half: number;
  readonly heights: Float32Array;

  constructor(size: number, cells: number) {
    this.size = size;
    this.cells = cells;
    this.n = cells + 1;
    this.cell = size / cells;
    this.half = size / 2;
    this.heights = new Float32Array(this.n * this.n);
  }

  worldX(ix: number): number {
    return -this.half + ix * this.cell;
  }

  worldZ(iz: number): number {
    return -this.half + iz * this.cell;
  }

  at(ix: number, iz: number): number {
    const n = this.n;
    ix = ix < 0 ? 0 : ix >= n ? n - 1 : ix;
    iz = iz < 0 ? 0 : iz >= n ? n - 1 : iz;
    return this.heights[ix * n + iz];
  }

  /** Fizik üçgenlemesiyle birebir aynı yükseklik. */
  height(x: number, z: number): number {
    const fx = (x + this.half) / this.cell;
    const fz = (z + this.half) / this.cell;
    let ix = Math.floor(fx);
    let iz = Math.floor(fz);
    const max = this.cells - 1;
    if (ix < 0) ix = 0;
    else if (ix > max) ix = max;
    if (iz < 0) iz = 0;
    else if (iz > max) iz = max;
    let u = fx - ix;
    let v = fz - iz;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    const n = this.n;
    const h = this.heights;
    const h00 = h[ix * n + iz];
    const h10 = h[(ix + 1) * n + iz];
    const h01 = h[ix * n + iz + 1];
    if (u + v <= 1) return h00 + (h10 - h00) * u + (h01 - h00) * v;
    const h11 = h[(ix + 1) * n + iz + 1];
    return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  }

  /** Merkezi farkla yüzey normali; out = [x, y, z]. */
  normal(x: number, z: number, out: { x: number; y: number; z: number }): void {
    const e = this.cell;
    const dx = this.height(x + e, z) - this.height(x - e, z);
    const dz = this.height(x, z + e) - this.height(x, z - e);
    const nx = -dx;
    const ny = 2 * e;
    const nz = -dz;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l;
    out.y = ny / l;
    out.z = nz / l;
  }

  /** Eğim (0 = düz, 1 = dikey). */
  slope(x: number, z: number): number {
    const e = this.cell;
    const dx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e);
    const dz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
    return 1 - 1 / Math.sqrt(1 + dx * dx + dz * dz);
  }
}
