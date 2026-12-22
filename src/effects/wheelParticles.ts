// Tekerlekten çıkan parçacıklar: çamur topakları, ince damlacıklar ve sis / kar tozu.
// Miktar ve hız = patinaj x yüzey x teker hızı. Yön teker dönüşünün teğeti + araç hızı + yerçekimi.
// Tüm havuzlar baştan ayrılır (GPU instancing + object pool); oyun sırasında bellek ayrılmaz.
// Ön cama ve açık yan camdan yüze çarpma, parçacığın araç yerelindeki gerçek yolundan hesaplanır (~120 ms gecikme kendiliğinden oluşur).
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshStandardMaterial,
  NormalBlending,
  OctahedronGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
  type Scene,
} from 'three';
import { VEHICLE as V } from '../config.ts';
import { mulberry32 } from '../core/noise.ts';
import type { Heightmap } from '../world/heightmap.ts';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';
import { BODY } from '../vehicle/vehicleModel.ts';
import type { EffectEvents, SplashKind } from './events.ts';

export const KIND_MUD = 0;
export const KIND_WATER = 1;
export const KIND_SNOW = 2;
export const KIND_STONE = 3;
const KIND_NAMES: SplashKind[] = ['mud', 'water', 'snow', 'mud'];

/** Ön cam dörtgeni (gövde yereli): alt kenar B, üst kenar T. */
export const GLASS = {
  bz: BODY.windshieldBase[0] - 0.01,
  by: BODY.windshieldBase[1] + 0.02,
  tz: BODY.windshieldTop[0] + 0.01,
  ty: BODY.windshieldTop[1] - 0.03,
  halfBottom: BODY.halfWidth - 0.09,
  halfTop: BODY.halfWidth - 0.13,
};
const GL_DZ = GLASS.tz - GLASS.bz;
const GL_DY = GLASS.ty - GLASS.by;
const GL_LEN = Math.hypot(GL_DZ, GL_DY);
/** Cam boyunca yukarı birim vektör (z, y) ve dışa normal (z, y). */
const GU_Z = GL_DZ / GL_LEN;
const GU_Y = GL_DY / GL_LEN;
const GN_Z = GU_Y;
const GN_Y = -GU_Z;
const WIN_X = BODY.halfWidth - 0.08;

export interface GlassHitSink {
  /** Ön cama çarpma: uv (0..1), tür, büyüklük (m). */
  glass(u: number, v: number, kind: number, size: number, speed: number): void;
  /** Açık camdan yüze: yatay konum 0..1 (cam boyunca), dikey 0..1, tür, büyüklük. */
  face(u: number, v: number, kind: number, size: number): void;
}

class Pool {
  readonly cap: number;
  readonly pos: Float32Array;
  readonly vel: Float32Array;
  readonly life: Float32Array;
  readonly maxLife: Float32Array;
  readonly size: Float32Array;
  readonly kind: Uint8Array;
  readonly stuck: Uint8Array;
  readonly col: Float32Array;
  cursor = 0;
  live = 0;

  constructor(cap: number) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.maxLife = new Float32Array(cap);
    this.size = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
    this.stuck = new Uint8Array(cap);
    this.col = new Float32Array(cap * 3);
  }

  /** Boş yuva bul (yoksa en eskinin üstüne yaz). */
  alloc(): number {
    for (let n = 0; n < this.cap; n++) {
      const i = (this.cursor + n) % this.cap;
      if (this.life[i] <= 0) {
        this.cursor = (i + 1) % this.cap;
        return i;
      }
    }
    const i = this.cursor;
    this.cursor = (i + 1) % this.cap;
    return i;
  }
}

// Ölü bellek ayırmayan geçici değişkenler
const f = new Float64Array(3);
const u = new Float64Array(3);
const s = new Float64Array(3);
const hub = new Float64Array(3);
const wf = new Float64Array(3);
const tmpQ = new Quaternion();
const tmpV = new Vector3();

function rotate(q: Quaternion, x: number, y: number, z: number, out: Float64Array): void {
  // v' = q v q*
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const ix = qw * x + qy * z - qz * y;
  const iy = qw * y + qz * x - qx * z;
  const iz = qw * z + qx * y - qy * x;
  const iw = -qx * x - qy * y - qz * z;
  out[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
  out[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
  out[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
}

const MUD_COLORS = [new Color(0.13, 0.08, 0.042), new Color(0.2, 0.13, 0.07), new Color(0.1, 0.065, 0.04)];
const SNOW_COLOR = new Color(0.86, 0.9, 0.95);
const STONE_COLOR = new Color(0.33, 0.32, 0.31);
const WATER_COLOR = new Color(0.62, 0.68, 0.74);

export class WheelParticles {
  private readonly chunks = new Pool(900);
  private readonly drops = new Pool(1800);
  private readonly dust = new Pool(700);
  private readonly chunkMesh: InstancedMesh;
  private readonly dropMesh: InstancedMesh;
  private readonly dustPoints: Points;
  private readonly dustPos: Float32Array;
  private readonly dustSize: Float32Array;
  private readonly dustAlpha: Float32Array;
  private readonly dustCol: Float32Array;
  private readonly chunkRot = new Float32Array(900 * 9);
  private readonly acc = new Float32Array(4 * 4);
  private readonly prevWet = new Float32Array(4);
  private readonly rnd = mulberry32(77);
  private readonly heightmap: Heightmap;
  private readonly events: EffectEvents;
  /** Kalite bütçesi 0..1 (otomatik düşürmede azalır). */
  budget = 1;
  /** Yan cam açık mı (yüze çarpma için). */
  windowOpen = false;
  sink: GlassHitSink | null = null;
  private readonly lastCarPos = new Vector3();
  private readonly lastCarQuat = new Quaternion();
  private readonly invQ = new Quaternion();
  private readonly invPrevQ = new Quaternion();
  private hasLast = false;
  private glassCooldown = 0;
  private faceCooldown = 0;
  /** Sayım (F3 paneli için). */
  get count(): number {
    return this.chunks.live + this.drops.live + this.dust.live;
  }

  constructor(scene: Scene, heightmap: Heightmap, events: EffectEvents) {
    this.heightmap = heightmap;
    this.events = events;
    const chunkGeo = new IcosahedronGeometry(1, 0);
    // Topak: hafif yassı ve düzensiz
    const p = chunkGeo.getAttribute('position');
    const r0 = mulberry32(5);
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.8 + r0() * 0.4), p.getY(i) * (0.6 + r0() * 0.3), p.getZ(i) * (0.8 + r0() * 0.4));
    chunkGeo.computeVertexNormals();
    const chunkMat = new MeshStandardMaterial({ roughness: 0.55, metalness: 0 });
    this.chunkMesh = new InstancedMesh(chunkGeo, chunkMat, this.chunks.cap);
    this.chunkMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.chunkMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(this.chunks.cap * 3), 3).setUsage(DynamicDrawUsage);
    this.chunkMesh.frustumCulled = false;
    this.chunkMesh.count = 0;
    scene.add(this.chunkMesh);
    // Her yuvaya sabit rastgele yönelim
    for (let i = 0; i < this.chunks.cap; i++) {
      tmpQ.set(r0() - 0.5, r0() - 0.5, r0() - 0.5, r0() - 0.5).normalize();
      const x = tmpQ.x, y = tmpQ.y, z = tmpQ.z, w = tmpQ.w;
      const o = i * 9;
      this.chunkRot[o] = 1 - 2 * (y * y + z * z);
      this.chunkRot[o + 1] = 2 * (x * y + z * w);
      this.chunkRot[o + 2] = 2 * (x * z - y * w);
      this.chunkRot[o + 3] = 2 * (x * y - z * w);
      this.chunkRot[o + 4] = 1 - 2 * (x * x + z * z);
      this.chunkRot[o + 5] = 2 * (y * z + x * w);
      this.chunkRot[o + 6] = 2 * (x * z + y * w);
      this.chunkRot[o + 7] = 2 * (y * z - x * w);
      this.chunkRot[o + 8] = 1 - 2 * (x * x + y * y);
    }

    const dropGeo = new OctahedronGeometry(1, 0);
    dropGeo.scale(0.5, 1, 0.5);
    const dropMat = new MeshStandardMaterial({ roughness: 0.15, metalness: 0, transparent: true, opacity: 0.85 });
    this.dropMesh = new InstancedMesh(dropGeo, dropMat, this.drops.cap);
    this.dropMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.dropMesh.instanceColor = new InstancedBufferAttribute(new Float32Array(this.drops.cap * 3), 3).setUsage(DynamicDrawUsage);
    this.dropMesh.frustumCulled = false;
    this.dropMesh.count = 0;
    scene.add(this.dropMesh);

    const n = this.dust.cap;
    this.dustPos = new Float32Array(n * 3);
    this.dustSize = new Float32Array(n);
    this.dustAlpha = new Float32Array(n);
    this.dustCol = new Float32Array(n * 3);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.dustPos, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('aSize', new BufferAttribute(this.dustSize, 1).setUsage(DynamicDrawUsage));
    g.setAttribute('aAlpha', new BufferAttribute(this.dustAlpha, 1).setUsage(DynamicDrawUsage));
    g.setAttribute('aColor', new BufferAttribute(this.dustCol, 3).setUsage(DynamicDrawUsage));
    g.setDrawRange(0, 0);
    const mat = new ShaderMaterial({
      uniforms: { uScale: { value: 600 }, uLight: { value: new Color(1, 1, 1) } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        uniform float uScale;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float d = max(-mv.z, 0.05);
          gl_PointSize = min(uScale * aSize / d, uScale * 0.35);
          // Kameraya çok yakın bulut görüşü kapatmasın
          vAlpha = aAlpha * smoothstep(0.4, 2.5, d);
          vColor = aColor;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uLight;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float r = length(c) * 2.0;
          float a = (1.0 - smoothstep(0.35, 1.0, r)) * vAlpha;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vColor * uLight, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    });
    this.dustPoints = new Points(g, mat);
    this.dustPoints.frustumCulled = false;
    scene.add(this.dustPoints);
  }

  /** Toz bulutunun ışığı (ortam/güneş) ve ekran ölçeği. */
  setLighting(light: Color, pixelScale: number): void {
    const m = this.dustPoints.material as ShaderMaterial;
    m.uniforms.uLight.value.copy(light);
    m.uniforms.uScale.value = 520 * pixelScale;
  }

  private spawn(pool: Pool, kind: number, size: number, life: number, px: number, py: number, pz: number, vx: number, vy: number, vz: number, c: Color, jitter: number): void {
    const i = pool.alloc();
    const o = i * 3;
    pool.pos[o] = px;
    pool.pos[o + 1] = py;
    pool.pos[o + 2] = pz;
    pool.vel[o] = vx;
    pool.vel[o + 1] = vy;
    pool.vel[o + 2] = vz;
    pool.life[i] = life;
    pool.maxLife[i] = life;
    pool.size[i] = size;
    pool.kind[i] = kind;
    pool.stuck[i] = 0;
    const k = 1 + (this.rnd() - 0.5) * jitter;
    pool.col[o] = c.r * k;
    pool.col[o + 1] = c.g * k;
    pool.col[o + 2] = c.b * k;
  }

  update(dt: number, v: VehiclePhysics, carPos: Vector3, carQuat: Quaternion, wind: Vector3): void {
    if (dt <= 0) return;
    if (!this.hasLast) {
      this.lastCarPos.copy(carPos);
      this.lastCarQuat.copy(carQuat);
      this.hasLast = true;
    }
    this.glassCooldown -= dt;
    this.faceCooldown -= dt;
    this.emit(dt, v, carPos, carQuat);
    this.simulate(dt, carPos, carQuat, wind);
    this.lastCarPos.copy(carPos);
    this.lastCarQuat.copy(carQuat);
  }

  private emit(dt: number, v: VehiclePhysics, carPos: Vector3, carQuat: Quaternion): void {
    const r = V.wheelRadius;
    const rnd = this.rnd;
    rotate(carQuat, 0, 0, 1, f);
    rotate(carQuat, 0, 1, 0, u);
    rotate(carQuat, 1, 0, 0, s);
    const cv = v.velocity;
    const b = this.budget;
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i];
      if (!w.contact) {
        this.prevWet[i] = 0;
        continue;
      }
      const W = w.surface.weights;
      const packed = W[0], deep = W[1], mud = W[2], rock = W[4], water = W[5];
      const slip = Math.min(Math.abs(w.longSlip), 14);
      const gs = Math.abs(w.groundSpeed);
      const rim = w.omega * r;
      const dir = rim >= 0 ? 1 : -1;
      // Teker merkezi (dünya)
      rotate(carQuat, w.anchor.x, w.anchor.y - w.suspension - w.sinkDepth, w.anchor.z, hub);
      hub[0] += carPos.x;
      hub[1] += carPos.y;
      hub[2] += carPos.z;
      const cs = Math.cos(w.steer);
      const sn = Math.sin(w.steer);
      for (let k = 0; k < 3; k++) wf[k] = f[k] * cs + s[k] * sn;
      const out = i % 2 === 0 ? 1 : -1; // sol teker +X

      // Sürekli üretim oranları (adet/sn)
      const base = i * 4;
      this.acc[base] += dt * b * (mud * (slip * 14 + gs * 1.6) + deep * (slip * 7 + gs * 0.8) + rock * slip * 4);
      this.acc[base + 1] += dt * b * (mud * (slip * 26 + gs * 4) + water * (slip * 30 + gs * 12));
      this.acc[base + 2] += dt * b * (deep * (slip * 9 + gs * 2.6) + packed * (slip * 4 + gs * 0.6) + water * gs * 1.5 + mud * slip * 1.5);
      // Ön tekerin önüne itilen yay dalgası (cama ulaşan sıçrama)
      const bowSpeed = Math.max(0, gs - 4);
      this.acc[base + 3] += i < 2 ? dt * b * bowSpeed * (mud * 9 + water * 12 + deep * 2) : 0;

      // Sert giriş: ani patlama
      const wet = mud + water + deep * 0.5;
      if (i < 2 && wet > 0.45 && this.prevWet[i] < 0.2 && gs > 5) {
        const strength = Math.min(1, (gs - 5) / 12) * Math.min(1, wet);
        this.acc[base + 3] += 30 * strength * b;
        const kind: SplashKind = water > mud && water > deep ? 'water' : mud >= deep ? 'mud' : 'snow';
        this.events.wheelSplash(kind, strength);
        // Kaput üstüne kalkan dalga: tekerin önünden içe ve yukarı fırlar, araç içine sürer (~120 ms'de cama).
        // Kalite bütçesiyle azaltılmaz: çamur sisteminin özü.
        const n = Math.round(14 + 34 * strength);
        const pk = kind === 'water' ? KIND_WATER : kind === 'mud' ? KIND_MUD : KIND_SNOW;
        const c = pk === KIND_MUD ? MUD_COLORS[i % 3] : pk === KIND_WATER ? WATER_COLOR : SNOW_COLOR;
        for (let k = 0; k < n; k++) {
          const pool = pk === KIND_MUD && rnd() < 0.45 ? this.chunks : this.drops;
          const sz = pool === this.chunks ? 0.035 + rnd() * 0.05 : 0.012 + rnd() * 0.016;
          const px = hub[0] + wf[0] * r * 0.8;
          const py = hub[1] + wf[1] * r * 0.8;
          const pz = hub[2] + wf[2] * r * 0.8;
          const keep = 0.45 + rnd() * 0.3;
          const up = 3.2 + rnd() * 3.6;
          const side = -out * (0.2 + rnd() * 1.4);
          this.spawn(pool, pk, sz, 1.6 + rnd(), px, py, pz,
            cv.x * keep + u[0] * up + s[0] * side, cv.y * keep + u[1] * up + s[1] * side, cv.z * keep + u[2] * up + s[2] * side, c, 0.35);
        }
        // Sol ön teker (sürücü tarafı): dış yanaktan yan cama doğru savrulan pay (cam açıksa yüze ulaşır)
        if (out > 0) {
          const m = Math.round(8 + 16 * strength);
          for (let k = 0; k < m; k++) {
            const pool = pk === KIND_MUD && rnd() < 0.5 ? this.chunks : this.drops;
            const sz = pool === this.chunks ? 0.03 + rnd() * 0.04 : 0.012 + rnd() * 0.014;
            const px = hub[0] + s[0] * 0.38 + wf[0] * r * 0.5;
            const py = hub[1] + s[1] * 0.38 + wf[1] * r * 0.5;
            const pz = hub[2] + s[2] * 0.38 + wf[2] * r * 0.5;
            // ~0,3 sn'de 1,5 m geriye (cam hizasına) ve ~0,35 m içe: yan cam düzlemini cam yüksekliğinde keser
            const keep = 0.55 + rnd() * 0.23;
            const up = 4.0 + rnd() * 2.5;
            const side = -(0.9 + rnd() * 1.3);
            this.spawn(pool, pk, sz, 1.6 + rnd(), px, py, pz,
              cv.x * keep + u[0] * up + s[0] * side, cv.y * keep + u[1] * up + s[1] * side, cv.z * keep + u[2] * up + s[2] * side, c, 0.3);
          }
        }
      }
      this.prevWet[i] = wet;

      const mudCol = MUD_COLORS[i % 3];
      // Topaklar
      while (this.acc[base] >= 1) {
        this.acc[base] -= 1;
        const isMud = rnd() < mud / Math.max(mud + deep + rock, 1e-3);
        const isStone = !isMud && rnd() < rock / Math.max(deep + rock, 1e-3);
        const kind = isMud ? KIND_MUD : isStone ? KIND_STONE : KIND_SNOW;
        this.emitFromTread(this.chunks, kind, isStone ? 0.012 + rnd() * 0.02 : 0.025 + rnd() * 0.05, 2.4 + rnd() * 1.5, slip, gs, dir, out, cv, isMud ? mudCol : isStone ? STONE_COLOR : SNOW_COLOR, 0.3);
      }
      while (this.acc[base + 1] >= 1) {
        this.acc[base + 1] -= 1;
        const isMud = rnd() < mud / Math.max(mud + water, 1e-3);
        this.emitFromTread(this.drops, isMud ? KIND_MUD : KIND_WATER, 0.008 + rnd() * 0.012, 0.9 + rnd() * 0.6, slip, gs, dir, out, cv, isMud ? mudCol : WATER_COLOR, 0.25);
      }
      while (this.acc[base + 2] >= 1) {
        this.acc[base + 2] -= 1;
        const isSnow = rnd() < (deep + packed) / Math.max(deep + packed + water + mud, 1e-3);
        const c = isSnow ? SNOW_COLOR : water > mud ? WATER_COLOR : mudCol;
        const sz = isSnow ? 0.35 + rnd() * 0.5 * (0.5 + deep) : 0.25 + rnd() * 0.3;
        const px = hub[0] - wf[0] * r * 0.5 * dir - u[0] * r * 0.8 + s[0] * out * (rnd() - 0.3) * 0.3;
        const py = hub[1] - wf[1] * r * 0.5 * dir - u[1] * r * 0.8 + s[1] * out * (rnd() - 0.3) * 0.3;
        const pz = hub[2] - wf[2] * r * 0.5 * dir - u[2] * r * 0.8 + s[2] * out * (rnd() - 0.3) * 0.3;
        const k = 0.45 + rnd() * 0.3;
        const up = 0.6 + rnd() * 1.4 + slip * 0.15;
        const back = slip * 0.35 * dir;
        this.spawn(this.dust, isSnow ? KIND_SNOW : KIND_WATER, sz, 1.0 + rnd() * 1.4, px, py, pz,
          cv.x * k - wf[0] * back + (rnd() - 0.5) * 1.2, cv.y * k + up, cv.z * k - wf[2] * back + (rnd() - 0.5) * 1.2, c, 0.08);
      }
      // Yay dalgası: ön tekerden yukarı ve biraz yana, araca göre geriye
      while (this.acc[base + 3] >= 1) {
        this.acc[base + 3] -= 1;
        const total = mud + water + deep * 0.3 + 1e-3;
        const pick = rnd() * total;
        const kind = pick < mud ? KIND_MUD : pick < mud + water ? KIND_WATER : KIND_SNOW;
        const pool = kind === KIND_WATER || rnd() < 0.55 ? this.drops : this.chunks;
        const sz = pool === this.drops ? 0.01 + rnd() * 0.014 : 0.03 + rnd() * 0.05;
        const px = hub[0] + wf[0] * r * 0.7 - u[0] * r * 0.55 + s[0] * out * (rnd() - 0.4) * 0.3;
        const py = hub[1] + wf[1] * r * 0.7 - u[1] * r * 0.55 + s[1] * out * (rnd() - 0.4) * 0.3;
        const pz = hub[2] + wf[2] * r * 0.7 - u[2] * r * 0.55 + s[2] * out * (rnd() - 0.4) * 0.3;
        const keep = 0.42 + rnd() * 0.42;
        const speedF = Math.min(1.4, gs / 12);
        const up = (3.5 + rnd() * 6.5) * speedF;
        const side = (rnd() - 0.35) * 1.8 * out;
        const c = kind === KIND_MUD ? mudCol : kind === KIND_WATER ? WATER_COLOR : SNOW_COLOR;
        this.spawn(pool, kind, sz, 1.6 + rnd(), px, py, pz,
          cv.x * keep + u[0] * up + s[0] * side, cv.y * keep + u[1] * up + s[1] * side, cv.z * keep + u[2] * up + s[2] * side, c, 0.3);
      }
    }
  }

  /** Lastik sırtından teğet fırlatma: patinaj ve teker hızı büyüklüğü belirler. */
  private emitFromTread(pool: Pool, kind: number, size: number, life: number, slip: number, gs: number, dir: number, out: number, cv: Vector3, c: Color, jitter: number): void {
    const rnd = this.rnd;
    const r = V.wheelRadius;
    // Tekerin arka-alt çeyreğinden kopma noktası
    const a = 0.25 + rnd() * 0.75;
    const ox = -Math.cos(a) * r * dir;
    const oy = -Math.sin(a) * r * 0.9;
    const lat = (rnd() - 0.5) * V.wheelWidth;
    const px = hub[0] + wf[0] * ox + u[0] * oy + s[0] * lat;
    const py = hub[1] + wf[1] * ox + u[1] * oy + s[1] * lat;
    const pz = hub[2] + wf[2] * ox + u[2] * oy + s[2] * lat;
    // Teğet: arka tarafta yukarı ve geriye
    const mag = slip * (0.5 + rnd() * 0.6) + gs * 0.28 * (0.3 + rnd() * 0.7);
    const ang = 0.25 + rnd() * 0.75;
    const back = -Math.cos(ang) * mag * dir;
    const up = Math.sin(ang) * mag + 0.4;
    const side = (rnd() - 0.5) * mag * 0.45 + out * rnd() * 0.4;
    this.spawn(pool, kind, size, life, px, py, pz,
      cv.x + wf[0] * back + u[0] * up + s[0] * side, cv.y + wf[1] * back + u[1] * up + s[1] * side, cv.z + wf[2] * back + u[2] * up + s[2] * side, c, jitter);
  }

  private simulate(dt: number, carPos: Vector3, carQuat: Quaternion, wind: Vector3): void {
    const hm = this.heightmap;
    this.invQ.copy(carQuat).invert();
    this.invPrevQ.copy(this.lastCarQuat).invert();
    // --- Topaklar ---
    {
      const P = this.chunks;
      const m = this.chunkMesh.instanceMatrix.array as Float32Array;
      const ca = this.chunkMesh.instanceColor!.array as Float32Array;
      let n = 0;
      for (let i = 0; i < P.cap; i++) {
        if (P.life[i] <= 0) continue;
        P.life[i] -= dt;
        if (P.life[i] <= 0) continue;
        const o = i * 3;
        if (!P.stuck[i]) {
          P.vel[o + 1] -= 9.81 * dt;
          const drag = Math.exp(-0.15 * dt);
          P.vel[o] *= drag;
          P.vel[o + 2] *= drag;
          const px = P.pos[o], py = P.pos[o + 1], pz = P.pos[o + 2];
          P.pos[o] += P.vel[o] * dt;
          P.pos[o + 1] += P.vel[o + 1] * dt;
          P.pos[o + 2] += P.vel[o + 2] * dt;
          if (this.collideCar(P, i, px, py, pz, carPos, dt)) continue;
          const h = hm.height(P.pos[o], P.pos[o + 2]);
          if (P.pos[o + 1] < h) {
            if (P.kind[i] === KIND_SNOW) {
              P.life[i] = Math.min(P.life[i], 0.25);
            } else {
              P.life[i] = Math.min(P.life[i], 1.2);
            }
            P.pos[o + 1] = h + P.size[i] * 0.3;
            P.stuck[i] = 1;
          }
        }
        const fade = Math.min(1, P.life[i] / 0.4);
        const sc = P.size[i] * fade;
        const rO = i * 9;
        const R = this.chunkRot;
        const b = n * 16;
        m[b] = R[rO] * sc;
        m[b + 1] = R[rO + 1] * sc;
        m[b + 2] = R[rO + 2] * sc;
        m[b + 3] = 0;
        m[b + 4] = R[rO + 3] * sc;
        m[b + 5] = R[rO + 4] * sc;
        m[b + 6] = R[rO + 5] * sc;
        m[b + 7] = 0;
        m[b + 8] = R[rO + 6] * sc;
        m[b + 9] = R[rO + 7] * sc;
        m[b + 10] = R[rO + 8] * sc;
        m[b + 11] = 0;
        m[b + 12] = P.pos[o];
        m[b + 13] = P.pos[o + 1];
        m[b + 14] = P.pos[o + 2];
        m[b + 15] = 1;
        ca[n * 3] = P.col[o];
        ca[n * 3 + 1] = P.col[o + 1];
        ca[n * 3 + 2] = P.col[o + 2];
        n++;
      }
      P.live = n;
      this.chunkMesh.count = n;
      this.chunkMesh.instanceMatrix.needsUpdate = true;
      this.chunkMesh.instanceColor!.needsUpdate = true;
    }
    // --- Damlacıklar: hız yönünde uzamış ---
    {
      const P = this.drops;
      const m = this.dropMesh.instanceMatrix.array as Float32Array;
      const ca = this.dropMesh.instanceColor!.array as Float32Array;
      let n = 0;
      for (let i = 0; i < P.cap; i++) {
        if (P.life[i] <= 0) continue;
        P.life[i] -= dt;
        if (P.life[i] <= 0) continue;
        const o = i * 3;
        P.vel[o + 1] -= 9.81 * dt;
        const drag = Math.exp(-0.6 * dt);
        P.vel[o] = (P.vel[o] - wind.x) * drag + wind.x;
        P.vel[o + 2] = (P.vel[o + 2] - wind.z) * drag + wind.z;
        const px = P.pos[o], py = P.pos[o + 1], pz = P.pos[o + 2];
        P.pos[o] += P.vel[o] * dt;
        P.pos[o + 1] += P.vel[o + 1] * dt;
        P.pos[o + 2] += P.vel[o + 2] * dt;
        if (this.collideCar(P, i, px, py, pz, carPos, dt)) continue;
        if (P.pos[o + 1] < hm.height(P.pos[o], P.pos[o + 2])) {
          P.life[i] = 0;
          continue;
        }
        // Y eksenini hıza hizala
        let yx = P.vel[o], yy = P.vel[o + 1], yz = P.vel[o + 2];
        const sp = Math.hypot(yx, yy, yz) + 1e-5;
        yx /= sp;
        yy /= sp;
        yz /= sp;
        // x = normalize(y × up') ; up' dikeyse X kullan
        let xx = yz, xy = 0, xz = -yx;
        let xl = Math.hypot(xx, xz);
        if (xl < 1e-3) {
          xx = 1;
          xz = 0;
          xl = 1;
        }
        xx /= xl;
        xz /= xl;
        const zx = xy * yz - xz * yy, zy = xz * yx - xx * yz, zz = xx * yy - xy * yx;
        const sc = P.size[i] * Math.min(1, P.life[i] / 0.2);
        const len = sc * (1.2 + Math.min(sp * 0.12, 2.5));
        const b = n * 16;
        m[b] = xx * sc;
        m[b + 1] = xy * sc;
        m[b + 2] = xz * sc;
        m[b + 3] = 0;
        m[b + 4] = yx * len;
        m[b + 5] = yy * len;
        m[b + 6] = yz * len;
        m[b + 7] = 0;
        m[b + 8] = zx * sc;
        m[b + 9] = zy * sc;
        m[b + 10] = zz * sc;
        m[b + 11] = 0;
        m[b + 12] = P.pos[o];
        m[b + 13] = P.pos[o + 1];
        m[b + 14] = P.pos[o + 2];
        m[b + 15] = 1;
        ca[n * 3] = P.col[o];
        ca[n * 3 + 1] = P.col[o + 1];
        ca[n * 3 + 2] = P.col[o + 2];
        n++;
      }
      P.live = n;
      this.dropMesh.count = n;
      this.dropMesh.instanceMatrix.needsUpdate = true;
      this.dropMesh.instanceColor!.needsUpdate = true;
    }
    // --- Toz / sis: büyüyerek söner, rüzgârla sürüklenir ---
    {
      const P = this.dust;
      let n = 0;
      for (let i = 0; i < P.cap; i++) {
        if (P.life[i] <= 0) continue;
        P.life[i] -= dt;
        if (P.life[i] <= 0) continue;
        const o = i * 3;
        const drag = Math.exp(-2.2 * dt);
        P.vel[o] = (P.vel[o] - wind.x) * drag + wind.x;
        P.vel[o + 1] = P.vel[o + 1] * drag - 0.25 * dt;
        P.vel[o + 2] = (P.vel[o + 2] - wind.z) * drag + wind.z;
        P.pos[o] += P.vel[o] * dt;
        P.pos[o + 1] += P.vel[o + 1] * dt;
        P.pos[o + 2] += P.vel[o + 2] * dt;
        const h = hm.height(P.pos[o], P.pos[o + 2]) + 0.05;
        if (P.pos[o + 1] < h) P.pos[o + 1] = h;
        const t = 1 - P.life[i] / P.maxLife[i];
        const n3 = n * 3;
        this.dustPos[n3] = P.pos[o];
        this.dustPos[n3 + 1] = P.pos[o + 1];
        this.dustPos[n3 + 2] = P.pos[o + 2];
        this.dustSize[n] = P.size[i] * (1 + t * 2.2);
        this.dustAlpha[n] = (P.kind[i] === KIND_SNOW ? 0.42 : 0.28) * Math.min(1, t * 8) * (1 - t) * (1 - t);
        this.dustCol[n3] = P.col[o];
        this.dustCol[n3 + 1] = P.col[o + 1];
        this.dustCol[n3 + 2] = P.col[o + 2];
        n++;
      }
      P.live = n;
      const g = this.dustPoints.geometry;
      g.setDrawRange(0, n);
      for (const k of ['position', 'aSize', 'aAlpha', 'aColor']) {
        const a = g.getAttribute(k) as BufferAttribute;
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * a.itemSize);
        a.needsUpdate = true;
      }
    }
  }

  /**
   * Parçacığın önceki ve şimdiki konumunu (sırasıyla önceki ve şimdiki araç dönüşümüyle) araç yereline çevirip
   * ön cam düzlemini veya açık sürücü camını geçip geçmediğine bak.
   */
  private collideCar(P: Pool, i: number, px: number, py: number, pz: number, carPos: Vector3, dt: number): boolean {
    const o = i * 3;
    const x = P.pos[o], y = P.pos[o + 1], z = P.pos[o + 2];
    const dx = x - carPos.x, dy = y - carPos.y, dz = z - carPos.z;
    if (dx * dx + dy * dy + dz * dz > 16) return false;
    tmpV.set(dx, dy, dz).applyQuaternion(this.invQ);
    const cx = tmpV.x, cy = tmpV.y, cz = tmpV.z;
    tmpV.set(px - this.lastCarPos.x, py - this.lastCarPos.y, pz - this.lastCarPos.z).applyQuaternion(this.invPrevQ);
    const qx = tmpV.x, qy = tmpV.y, qz = tmpV.z;
    // Ön cam düzlemi: dışarıdan içeri geçiş
    const dPrev = (qz - GLASS.bz) * GN_Z + (qy - GLASS.by) * GN_Y;
    const dNow = (cz - GLASS.bz) * GN_Z + (cy - GLASS.by) * GN_Y;
    if (dPrev > 0 && dNow <= 0) {
      const t = dPrev / (dPrev - dNow);
      const hx = qx + (cx - qx) * t;
      const hy = qy + (cy - qy) * t;
      const hz = qz + (cz - qz) * t;
      const along = (hz - GLASS.bz) * GU_Z + (hy - GLASS.by) * GU_Y;
      const v = along / GL_LEN;
      if (v >= 0 && v <= 1) {
        const half = GLASS.halfBottom + (GLASS.halfTop - GLASS.halfBottom) * v;
        if (Math.abs(hx) < half) {
          const relSpeed = Math.hypot(cx - qx, cy - qy, cz - qz) / Math.max(1e-4, dt);
          this.sink?.glass((hx + half) / (2 * half), v, P.kind[i], P.size[i], relSpeed);
          if (this.glassCooldown <= 0) {
            this.events.glassHit(KIND_NAMES[P.kind[i]], Math.min(1, P.size[i] * 18));
            this.glassCooldown = 0.12;
          }
          P.life[i] = 0;
          return true;
        }
      }
    }
    // Sürücü camı (sol, +X): açıkken yüze
    if (qx > WIN_X && cx <= WIN_X && cy > BODY.beltY && cy < BODY.roofY - 0.03) {
      const zFront = 0.88 - ((cy - BODY.beltY) / (BODY.roofY - BODY.beltY)) * 0.43;
      if (cz > BODY.bPillarZ + 0.05 && cz < zFront) {
        if (this.windowOpen) {
          this.sink?.face((cz - BODY.bPillarZ) / (zFront - BODY.bPillarZ), (cy - BODY.beltY) / (BODY.roofY - BODY.beltY), P.kind[i], P.size[i]);
          if (this.faceCooldown <= 0) {
            this.events.faceHit(KIND_NAMES[P.kind[i]], Math.min(1, P.size[i] * 20));
            this.faceCooldown = 0.35;
          }
        }
        P.life[i] = 0;
        return true;
      }
    }
    // Kabin ve bagaj kapalı gövde: kapı sacından, tabandan vb. içeri sızan parçacık olmasın
    if (Math.abs(cx) < BODY.halfWidth - 0.02 && cy > -0.45 && cy < BODY.roofY && cz > BODY.rearZ && cz < 0.86) {
      P.life[i] = 0;
      return true;
    }
    return false;
  }
}
