// Kalıcı tekerlek izleri. İki render target:
//  - yerel: aracın çevresinde 64 m, ~6 cm/piksel; araç ilerledikçe içerik kaydırılır (ping-pong)
//  - global: tüm harita, 0,5 m/piksel; uzaktaki izlerin rengi kalıcı kalır
// Kanal: R = çökme derinliği (×0,42 m), G = taşınan çamur rengi, B = sıkışma, A = 1
import {
  BufferAttribute,
  BufferGeometry,
  Camera,
  Color,
  CustomBlending,
  DynamicDrawUsage,
  LinearFilter,
  MaxEquation,
  Mesh,
  OneFactor,
  PlaneGeometry,
  RawShaderMaterial,
  RGBAFormat,
  Scene,
  Sphere,
  SrcColorFactor,
  UnsignedByteType,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  ZeroFactor,
  AddEquation,
  NoBlending,
  GLSL3,
  type WebGLRenderer,
} from 'three';
import { TRACKS } from '../config.ts';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';

const STAMP_VERT = /* glsl */ `
precision highp float;
in vec2 position;
in vec4 value;
in vec2 coord; // x: -1..1 yanal, y: boyuna metre
in vec2 lateral; // yanal birim vektör
uniform vec3 uView; // merkez x, z, boyut
uniform float uExtra; // kaba haritada en az bir piksel genişlik için ek yarı genişlik
out vec4 vValue;
out vec2 vCoord;
void main() {
  vValue = value;
  vCoord = coord;
  vec2 uv = (position + lateral * coord.x * uExtra - uView.xy) / uView.z;
  gl_Position = vec4(uv * 2.0, 0.0, 1.0);
}`;

const STAMP_FRAG = /* glsl */ `
precision highp float;
in vec4 vValue;
in vec2 vCoord;
uniform float uTread;
out vec4 outColor;
void main() {
  float edge = 1.0 - smoothstep(0.55, 1.0, abs(vCoord.x));
  // Diş izi: çapraz kabartmalar
  float tread = 0.82 + 0.18 * step(0.5, fract(vCoord.y * 5.5 + abs(vCoord.x) * 0.9));
  float d = vValue.r * edge * mix(1.0, tread, uTread);
  outColor = vec4(d, vValue.g * edge, vValue.b * edge, 1.0);
}`;

const COPY_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }`;

const COPY_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uOffset;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 s = vUv + uOffset;
  if (s.x < 0.0 || s.y < 0.0 || s.x > 1.0 || s.y > 1.0) outColor = vec4(0.0, 0.0, 0.0, 1.0);
  else outColor = texture(uSrc, s);
}`;

const FADE_FRAG = /* glsl */ `
precision highp float;
uniform float uKeep;
out vec4 outColor;
void main() { outColor = vec4(uKeep, uKeep, uKeep, 1.0); }`;

const MAX_QUADS = 4;

export class TireTracks {
  private localA: WebGLRenderTarget;
  private localB: WebGLRenderTarget;
  readonly global: WebGLRenderTarget;
  readonly localCenter = new Vector2();
  readonly localSize = TRACKS.localSize;
  private readonly stampScene = new Scene();
  private readonly stampMat: RawShaderMaterial;
  private readonly stampGeo = new BufferGeometry();
  private readonly copyScene = new Scene();
  private readonly copyMat: RawShaderMaterial;
  private readonly fadeScene = new Scene();
  private readonly fadeMat: RawShaderMaterial;
  private readonly camera = new Camera();
  private readonly prev: Vector3[] = [];
  private readonly prevValid: boolean[] = [];
  private readonly along = new Float32Array(4);
  private readonly pos = new Float32Array(MAX_QUADS * 4 * 2);
  private readonly val = new Float32Array(MAX_QUADS * 4 * 4);
  private readonly crd = new Float32Array(MAX_QUADS * 4 * 2);
  private readonly lat = new Float32Array(MAX_QUADS * 4 * 2);
  private initialized = false;
  private fadeTimer = 0;
  /** Teker başına taşınan çamur (0..1), çamurdan çıkınca yavaşça azalır */
  readonly mudCarry = new Float32Array(4);

  constructor() {
    const opts = { format: RGBAFormat, type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, stencilBuffer: false };
    this.localA = new WebGLRenderTarget(TRACKS.localRes, TRACKS.localRes, opts);
    this.localB = new WebGLRenderTarget(TRACKS.localRes, TRACKS.localRes, opts);
    this.global = new WebGLRenderTarget(TRACKS.globalRes, TRACKS.globalRes, opts);
    for (let i = 0; i < 4; i++) {
      this.prev.push(new Vector3());
      this.prevValid.push(false);
    }
    this.stampGeo.setAttribute('position', new BufferAttribute(this.pos, 2).setUsage(DynamicDrawUsage));
    this.stampGeo.setAttribute('value', new BufferAttribute(this.val, 4).setUsage(DynamicDrawUsage));
    this.stampGeo.setAttribute('coord', new BufferAttribute(this.crd, 2).setUsage(DynamicDrawUsage));
    this.stampGeo.setAttribute('lateral', new BufferAttribute(this.lat, 2).setUsage(DynamicDrawUsage));
    // position 2 bileşenli: sınır küresini elle ver (otomatik hesap NaN üretir)
    this.stampGeo.boundingSphere = new Sphere(new Vector3(), 1e9);
    const idx: number[] = [];
    for (let q = 0; q < MAX_QUADS; q++) idx.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4 + 2, q * 4 + 1, q * 4 + 3);
    this.stampGeo.setIndex(idx);
    this.stampMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: STAMP_VERT,
      fragmentShader: STAMP_FRAG,
      uniforms: { uView: { value: new Vector3() }, uTread: { value: 1 }, uExtra: { value: 0 } },
      blending: CustomBlending,
      blendEquation: MaxEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      depthTest: false,
      depthWrite: false,
    });
    const stamp = new Mesh(this.stampGeo, this.stampMat);
    stamp.frustumCulled = false;
    this.stampScene.add(stamp);

    const quad = new PlaneGeometry(1, 1);
    this.copyMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: COPY_VERT,
      fragmentShader: COPY_FRAG,
      uniforms: { uSrc: { value: null }, uOffset: { value: new Vector2() } },
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    const cm = new Mesh(quad, this.copyMat);
    cm.frustumCulled = false;
    this.copyScene.add(cm);
    this.fadeMat = new RawShaderMaterial({
      glslVersion: GLSL3,
      vertexShader: COPY_VERT,
      fragmentShader: FADE_FRAG,
      uniforms: { uKeep: { value: 0.99 } },
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: ZeroFactor,
      blendDst: SrcColorFactor,
      depthTest: false,
      depthWrite: false,
    });
    const fm = new Mesh(quad, this.fadeMat);
    fm.frustumCulled = false;
    this.fadeScene.add(fm);
  }

  get localTexture() {
    return this.localA.texture;
  }

  private clearTargets(renderer: WebGLRenderer): void {
    const prevColor = renderer.getClearColor(new Color());
    const prevAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 1);
    for (const t of [this.localA, this.localB, this.global]) {
      renderer.setRenderTarget(t);
      renderer.clear(true, false, false);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(prevColor, prevAlpha);
  }

  update(renderer: WebGLRenderer, v: VehiclePhysics, dt: number, snowfall: number): void {
    if (!this.initialized) {
      this.clearTargets(renderer);
      this.snap(v.pos.x, v.pos.z);
      this.initialized = true;
    }
    // Yerel hedefi kaydır
    const dx = v.pos.x - this.localCenter.x;
    const dz = v.pos.z - this.localCenter.y;
    if (Math.abs(dx) > TRACKS.shiftDistance || Math.abs(dz) > TRACKS.shiftDistance) {
      const texel = this.localSize / TRACKS.localRes;
      const nx = Math.round(v.pos.x / texel) * texel;
      const nz = Math.round(v.pos.z / texel) * texel;
      this.copyMat.uniforms.uSrc.value = this.localA.texture;
      this.copyMat.uniforms.uOffset.value.set((nx - this.localCenter.x) / this.localSize, (nz - this.localCenter.y) / this.localSize);
      renderer.setRenderTarget(this.localB);
      renderer.render(this.copyScene, this.camera);
      const t = this.localA;
      this.localA = this.localB;
      this.localB = t;
      this.localCenter.set(nx, nz);
    }

    // Damga dörtgenleri
    let q = 0;
    for (let i = 0; i < 4; i++) {
      const w = v.wheels[i];
      const mud = w.surface.weights[2] + w.surface.weights[5] * 0.5;
      // Çamur taşıma: çamurda dolar, karda metre başına azalır
      const moved = Math.abs(w.groundSpeed) * dt;
      this.mudCarry[i] = Math.max(mud, this.mudCarry[i] * Math.exp(-moved / 22));
      const p = w.contactPoint;
      if (!w.contact) {
        this.prevValid[i] = false;
        continue;
      }
      if (!this.prevValid[i]) {
        this.prev[i].copy(p);
        this.prevValid[i] = true;
        continue;
      }
      const ax = this.prev[i].x;
      const az = this.prev[i].z;
      const lx = p.x - ax;
      const lz = p.z - az;
      const len = Math.hypot(lx, lz);
      if (len < 0.04) continue;
      if (len > 3) {
        this.prev[i].copy(p);
        continue;
      }
      const s = w.surface;
      const soft = s.weights[0] + s.weights[1] + s.weights[2] + s.weights[5];
      // Karda fiziksel batma küçük olsa da oluk okunabilir olsun: görsel ek derinlik
      const depth = Math.min(1, (w.sinkDepth + visualRutExtra(s.weights)) / 0.42);
      const dirt = Math.min(1, this.mudCarry[i] * 0.9) * (1 - s.weights[3]);
      const compaction = Math.min(1, soft * 0.55 + (Math.abs(w.longSlip) > 2 ? 0.25 : 0));
      // Yanal yön
      const nx = -lz / len;
      const nz = lx / len;
      const hw = 0.17;
      const base = q * 4;
      const a0 = this.along[i];
      const a1 = a0 + len;
      this.along[i] = a1 % 1000;
      const set = (k: number, x: number, z: number, side: number, al: number) => {
        this.pos[(base + k) * 2] = x;
        this.pos[(base + k) * 2 + 1] = z;
        this.val[(base + k) * 4] = depth;
        this.val[(base + k) * 4 + 1] = dirt;
        this.val[(base + k) * 4 + 2] = compaction;
        this.val[(base + k) * 4 + 3] = 1;
        this.crd[(base + k) * 2] = side;
        this.crd[(base + k) * 2 + 1] = al;
        this.lat[(base + k) * 2] = nx;
        this.lat[(base + k) * 2 + 1] = nz;
      };
      set(0, ax + nx * hw, az + nz * hw, 1, a0);
      set(1, ax - nx * hw, az - nz * hw, -1, a0);
      set(2, p.x + nx * hw, p.z + nz * hw, 1, a1);
      set(3, p.x - nx * hw, p.z - nz * hw, -1, a1);
      this.prev[i].copy(p);
      q++;
    }
    // Kullanılmayan dörtgenleri sıfır alana indir
    for (let k = q * 4; k < MAX_QUADS * 4; k++) {
      this.pos[k * 2] = this.pos[k * 2 + 1] = 1e6;
    }
    if (q > 0) {
      (this.stampGeo.getAttribute('position') as BufferAttribute).needsUpdate = true;
      (this.stampGeo.getAttribute('value') as BufferAttribute).needsUpdate = true;
      (this.stampGeo.getAttribute('coord') as BufferAttribute).needsUpdate = true;
      (this.stampGeo.getAttribute('lateral') as BufferAttribute).needsUpdate = true;
      this.stampMat.uniforms.uView.value.set(this.localCenter.x, this.localCenter.y, this.localSize);
      this.stampMat.uniforms.uTread.value = 1;
      this.stampMat.uniforms.uExtra.value = 0;
      renderer.setRenderTarget(this.localA);
      renderer.render(this.stampScene, this.camera);
      this.stampMat.uniforms.uView.value.set(0, 0, TRACKS.mapSize);
      this.stampMat.uniforms.uTread.value = 0;
      this.stampMat.uniforms.uExtra.value = (TRACKS.mapSize / TRACKS.globalRes) * 0.6;
      renderer.setRenderTarget(this.global);
      renderer.render(this.stampScene, this.camera);
    }

    // Tipide izler yavaşça karla dolar
    this.fadeTimer += dt;
    if (this.fadeTimer > 1) {
      this.fadeTimer = 0;
      if (snowfall > 0.2) {
        this.fadeMat.uniforms.uKeep.value = 1 - 0.006 * snowfall;
        renderer.setRenderTarget(this.localA);
        renderer.render(this.fadeScene, this.camera);
        renderer.setRenderTarget(this.global);
        renderer.render(this.fadeScene, this.camera);
      }
    }
    renderer.setRenderTarget(null);
  }

  private snap(x: number, z: number): void {
    const texel = this.localSize / TRACKS.localRes;
    this.localCenter.set(Math.round(x / texel) * texel, Math.round(z / texel) * texel);
  }

  dispose(): void {
    this.localA.dispose();
    this.localB.dispose();
    this.global.dispose();
  }
}

/** Karda okunabilir oluk için görsel ek derinlik (m). Teker görseli de aynı miktar iner. */
export function visualRutExtra(w: Float32Array): number {
  return 0.05 * w[0] + 0.06 * w[1] + 0.02 * w[2];
}
