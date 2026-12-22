// Karla kaplı çamlar, kayalar ve çalılar: kodla üretilen geometri, parçalı InstancedMesh, büyük nesnelere çarpışma.
import RAPIER from '@dimforge/rapier3d-compat';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Sphere,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEGETATION } from '../config.ts';
import { mulberry32, Simplex2, smoothstep } from '../core/noise.ts';
import type { Heightmap } from './heightmap.ts';
import { LAKE, ROCK_HILL, TRACK_HALF_WIDTH, type DistanceField } from './layout.ts';
import { SPAWN } from './worldGen.ts';

/** Köşe rengini yukarı bakan yüzlerde kara boyar. */
function paint(geo: BufferGeometry, base: Color, snowColor: Color, snowAmount: number, seed: number): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.getAttribute('position');
  const nrm = g.getAttribute('normal');
  const col = new Float32Array(pos.count * 3);
  const noise = new Simplex2(seed);
  const c = new Color();
  for (let i = 0; i < pos.count; i++) {
    const ny = nrm.getY(i);
    const n = noise.noise(pos.getX(i) * 2.1, pos.getZ(i) * 2.1 + pos.getY(i) * 1.7);
    const snow = smoothstep(0.35, 0.75, ny + n * 0.4) * snowAmount;
    c.copy(base).lerp(snowColor, snow);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  return g;
}

function displace(geo: BufferGeometry, amount: number, seed: number, flatBottom: boolean): BufferGeometry {
  const pos = geo.getAttribute('position');
  const noise = new Simplex2(seed);
  const v = new Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = noise.fbm(v.x * 1.3 + 3, v.y * 1.3 + v.z * 1.1, 3);
    v.multiplyScalar(1 + n * amount);
    if (flatBottom && v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

/** lod: true ise uzak görünüm için az üçgenli sürüm (aynı siluet ve renk). */
export function makePineGeometry(lod = false): BufferGeometry {
  const parts: BufferGeometry[] = [];
  const trunk = new CylinderGeometry(0.12, 0.2, 2.2, lod ? 4 : 6, 1);
  trunk.translate(0, 1.1, 0);
  parts.push(paint(trunk, new Color(0.11, 0.07, 0.045), new Color(0.6, 0.62, 0.66), 0.15, 1));
  const tiers = 5;
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const r = 2.1 - f * 1.55;
    const h = 2.7 - f * 0.9;
    const cone = new ConeGeometry(r, h, lod ? 5 : 9, lod ? 1 : 2, true);
    // Dalları sarkıt: alt halka biraz aşağı ve dalgalı
    const pos = cone.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < -h * 0.4) {
        const a = Math.atan2(pos.getZ(i), pos.getX(i));
        pos.setY(i, y - 0.18 * (1 + Math.sin(a * 9)));
      }
    }
    cone.translate(0, 2.0 + t * 1.45 + h / 2, 0);
    parts.push(paint(cone, new Color(0.03, 0.07, 0.045), new Color(0.8, 0.84, 0.9), 0.8, 10 + t));
  }
  const g = mergeGeometries(parts.map((p) => {
    p.deleteAttribute('uv');
    return p;
  }));
  g.computeBoundingSphere();
  return g;
}

export function makeRockGeometry(seed: number, lod = false): BufferGeometry {
  const g = displace(new IcosahedronGeometry(1, lod ? 0 : 2), 0.38, seed, true);
  g.scale(1.25, 0.75, 1);
  return paint(g, new Color(0.11, 0.105, 0.1), new Color(0.84, 0.87, 0.93), 0.95, seed + 3);
}

export function makeBushGeometry(lod = false): BufferGeometry {
  const g = displace(new IcosahedronGeometry(0.7, lod ? 0 : 1), 0.45, 77, true);
  g.scale(1.2, 0.7, 1.2);
  g.translate(0, 0.3, 0);
  return paint(g, new Color(0.05, 0.055, 0.03), new Color(0.85, 0.88, 0.93), 0.75, 78);
}

export interface Placement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  tint: number;
}

export interface VegetationPlacement {
  trees: Placement[];
  rocks: Placement[];
  bushes: Placement[];
}

/** Ağaç, kaya ve çalıları yerleştirir (saf veri; fizik ve görsel aynı sonucu kullanır). */
export function placeVegetation(hm: Heightmap, trackDF: DistanceField, creekDF: DistanceField, seed: number): VegetationPlacement {
  const out: VegetationPlacement = { trees: [], rocks: [], bushes: [] };
  const rnd = mulberry32(seed);
  const noise = new Simplex2(seed + 5);
  const res = trackDF.res;
  const cellSize = trackDF.size / res;
  const sampleDF = (df: DistanceField, x: number, z: number) => {
    const ix = Math.min(res - 1, Math.max(0, Math.floor((x + trackDF.size / 2) / cellSize)));
    const iz = Math.min(res - 1, Math.max(0, Math.floor((z + trackDF.size / 2) / cellSize)));
    return df.dist[iz * res + ix];
  };
  const half = hm.half - 6;
  const step = VEGETATION.treeSpacing;
  for (let gx = -half; gx < half; gx += step) {
    for (let gz = -half; gz < half; gz += step) {
      const x = gx + rnd() * step;
      const z = gz + rnd() * step;
      const dT = sampleDF(trackDF, x, z);
      const dC = sampleDF(creekDF, x, z);
      const dL = Math.hypot(x - LAKE.x, z - LAKE.z) - LAKE.radius;
      const dS = Math.hypot(x - SPAWN.x, z - SPAWN.z);
      const dH = Math.hypot(x - ROCK_HILL.x, z - ROCK_HILL.z) / ROCK_HILL.radius;
      const h = hm.height(x, z);
      const slope = hm.slope(x, z);
      const forest = noise.fbm(x / 180, z / 180, 3) * 0.8 + noise.fbm(x / 45, z / 45, 2) * 0.4;
      const edge = Math.max(Math.abs(x), Math.abs(z)) / hm.half;
      const r = rnd();
      let pTree = smoothstep(-0.12, 0.25, forest) * 0.85;
      pTree *= smoothstep(TRACK_HALF_WIDTH + 4, TRACK_HALF_WIDTH + 12, dT);
      pTree *= smoothstep(5, 10, dC) * smoothstep(4, 14, dL) * smoothstep(22, 34, dS);
      pTree *= 1 - smoothstep(0.22, 0.34, slope);
      pTree *= 1 - smoothstep(0.82, 0.95, edge) * 0.85;
      pTree *= 1 - smoothstep(110, 170, h) * 0.9;
      pTree *= dH < 0.8 ? 0.15 : 1;
      if (r < pTree) {
        out.trees.push({ x, y: h - 0.25, z, scale: 0.75 + rnd() * 0.75, rot: rnd() * Math.PI * 2, tint: rnd() });
        continue;
      }
      let pRock = 0.04 + smoothstep(0.12, 0.3, slope) * 0.35 + (dH < 1 ? 0.35 : 0);
      pRock *= smoothstep(TRACK_HALF_WIDTH + 1.5, TRACK_HALF_WIDTH + 5, dT) * smoothstep(3, 5, dC) * smoothstep(1, 6, dL) * smoothstep(14, 24, dS);
      if (r < pTree + pRock * 0.5) {
        const big = rnd() < 0.3;
        const sc = big ? 1.2 + rnd() * 1.6 : 0.3 + rnd() * 0.6;
        out.rocks.push({ x, y: h - sc * 0.25, z, scale: sc, rot: rnd() * Math.PI * 2, tint: rnd() });
        continue;
      }
      const pBush = 0.35 * smoothstep(-0.3, 0.1, forest) * smoothstep(TRACK_HALF_WIDTH + 1.5, TRACK_HALF_WIDTH + 4, dT) * smoothstep(3, 6, dC) * smoothstep(1, 4, dL) * smoothstep(10, 16, dS) * (1 - smoothstep(0.25, 0.4, slope));
      if (r < pTree + pRock * 0.5 + pBush) out.bushes.push({ x, y: h - 0.1, z, scale: 0.6 + rnd() * 0.9, rot: rnd() * Math.PI * 2, tint: rnd() });
    }
  }
  return out;
}

/** Büyük ağaç ve kayalara statik çarpıştırıcı ekler. */
export function addVegetationColliders(world: RAPIER.World, v: VegetationPlacement): void {
  for (const t of v.trees) {
    const r = 0.22 * t.scale + 0.08;
    world.createCollider(RAPIER.ColliderDesc.cylinder(2.5 * t.scale, r).setTranslation(t.x, t.y + 2.5 * t.scale, t.z).setFriction(0.6));
  }
  for (const r of v.rocks) {
    if (r.scale < VEGETATION.rockColliderMinScale) continue;
    world.createCollider(RAPIER.ColliderDesc.ball(r.scale * 0.82).setTranslation(r.x, r.y + r.scale * 0.05, r.z).setFriction(0.8));
  }
}

export class Vegetation {
  readonly group = new Group();
  private readonly meshes: InstancedMesh[] = [];
  /** Parça başına ayrıntılı ve uzak sürüm; kameraya uzaklığa göre biri gösterilir. */
  private readonly chunks: { hi: InstancedMesh; lo: InstancedMesh; lodDist: number }[] = [];
  readonly placement: VegetationPlacement;

  constructor(placement: VegetationPlacement) {
    this.placement = placement;
    this.buildChunks(makePineGeometry(), makePineGeometry(true), placement.trees, true, 0.18, VEGETATION.treeLodDistance);
    this.buildChunks(makeRockGeometry(9), makeRockGeometry(9, true), placement.rocks, true, 0.25, VEGETATION.rockLodDistance);
    this.buildChunks(makeBushGeometry(), makeBushGeometry(true), placement.bushes, false, 0.3, VEGETATION.rockLodDistance);
  }

  /** Her kare: parça merkezine (sınır küresine) uzaklığa göre ayrıntı düzeyi ve uzak kesme. */
  update(cam: Vector3): void {
    const far = VEGETATION.drawDistance;
    for (const c of this.chunks) {
      const sph = c.hi.boundingSphere!;
      const d = Math.max(0, sph.center.distanceTo(cam) - sph.radius * 0.5);
      c.hi.visible = d < c.lodDist;
      c.lo.visible = !c.hi.visible && d < far;
    }
  }

  private buildChunks(geo: BufferGeometry, loGeo: BufferGeometry, items: Placement[], castShadow: boolean, tintVar: number, lodDist: number): void {
    const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const chunk = VEGETATION.chunkSize;
    const buckets = new Map<string, Placement[]>();
    for (const it of items) {
      const key = `${Math.floor(it.x / chunk)},${Math.floor(it.z / chunk)}`;
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = []));
      b.push(it);
    }
    const m = new Matrix4();
    const q = new Quaternion();
    const s = new Vector3();
    const p = new Vector3();
    const up = new Vector3(0, 1, 0);
    const c = new Color();
    const radius = (geo.boundingSphere?.radius ?? 5) * 2.4;
    for (const list of buckets.values()) {
      const mesh = new InstancedMesh(geo, mat, list.length);
      let cx = 0;
      let cy = 0;
      let cz = 0;
      list.forEach((it, i) => {
        q.setFromAxisAngle(up, it.rot);
        s.setScalar(it.scale);
        p.set(it.x, it.y, it.z);
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
        const t = 1 - tintVar * 0.5 + it.tint * tintVar;
        mesh.setColorAt(i, c.setRGB(t, t, t));
        cx += it.x;
        cy += it.y;
        cz += it.z;
      });
      cx /= list.length;
      cy /= list.length;
      cz /= list.length;
      let r = 0;
      for (const it of list) r = Math.max(r, Math.hypot(it.x - cx, it.y - cy, it.z - cz));
      mesh.boundingSphere = new Sphere(new Vector3(cx, cy, cz), r + radius);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.meshes.push(mesh);
      // Uzak sürüm: aynı örnek matrisleri ve renkleri paylaşır; gölge düşürmez (gölge kamerası yakını kapsar)
      const lo = new InstancedMesh(loGeo, mat, list.length);
      lo.instanceMatrix = mesh.instanceMatrix;
      lo.instanceColor = mesh.instanceColor;
      lo.boundingSphere = mesh.boundingSphere;
      lo.receiveShadow = true;
      lo.visible = false;
      this.group.add(lo);
      this.chunks.push({ hi: mesh, lo, lodDist });
    }
  }

  get counts() {
    const p = this.placement;
    return { trees: p.trees.length, rocks: p.rocks.length, bushes: p.bushes.length, meshes: this.meshes.length };
  }
}

/**
 * Çam taçları için kamera engel sorgusu. Taç, tabanı ~2 m'de 2,1 m yarıçaplı, tepesi 9,6 m'de olan bir koni kabul edilir (ölçekle büyür).
 * Fizik çarpıştırıcısı yalnızca gövdeyi kapsadığı için kamera dallara girmesin diye ayrıca kullanılır.
 */
export class FoliageQuery {
  private readonly cell = 8;
  private readonly res: number;
  private readonly half: number;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  private readonly trees: Placement[];

  constructor(trees: Placement[], worldSize: number) {
    this.trees = trees;
    this.res = Math.ceil(worldSize / this.cell);
    this.half = worldSize / 2;
    const n = this.res * this.res;
    const count = new Int32Array(n + 1);
    const cellOf = (t: Placement) => {
      const cx = Math.min(this.res - 1, Math.max(0, Math.floor((t.x + this.half) / this.cell)));
      const cz = Math.min(this.res - 1, Math.max(0, Math.floor((t.z + this.half) / this.cell)));
      return cz * this.res + cx;
    };
    for (const t of trees) count[cellOf(t) + 1]++;
    for (let i = 0; i < n; i++) count[i + 1] += count[i];
    this.start = count.slice();
    this.items = new Int32Array(trees.length);
    const fill = count.slice();
    trees.forEach((t, i) => (this.items[fill[cellOf(t)]++] = i));
  }

  /** Nokta tacın içinde mi (pay: m). */
  inside(x: number, y: number, z: number, margin: number): boolean {
    const cx = Math.floor((x + this.half) / this.cell);
    const cz = Math.floor((z + this.half) / this.cell);
    for (let dz = -1; dz <= 1; dz++) {
      const zz = cz + dz;
      if (zz < 0 || zz >= this.res) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = cx + dx;
        if (xx < 0 || xx >= this.res) continue;
        const c = zz * this.res + xx;
        for (let k = this.start[c]; k < this.start[c + 1]; k++) {
          const t = this.trees[this.items[k]];
          const s = t.scale;
          const ly = (y - t.y) / s;
          if (ly < 1.5 - margin / s || ly > 9.6 + margin / s) continue;
          const r = (2.1 * Math.min(1, (9.6 - ly) / 7.6) + 0.05) * s + margin;
          const ddx = x - t.x;
          const ddz = z - t.z;
          if (ddx * ddx + ddz * ddz < r * r) return true;
        }
      }
    }
    return false;
  }

  /** from→to yolunun taçlara değmeden gidilebilen oranı (0..1). */
  segment(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number, margin: number): number {
    const len = Math.hypot(tx - fx, ty - fy, tz - fz);
    const n = Math.max(2, Math.ceil(len / 0.25));
    for (let i = 1; i <= n; i++) {
      const f = i / n;
      if (this.inside(fx + (tx - fx) * f, fy + (ty - fy) * f, fz + (tz - fz) * f, margin)) return (i - 1) / n;
    }
    return 1;
  }
}
