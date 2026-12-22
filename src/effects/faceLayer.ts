// Yüze sıçrama katmanı (cam katmanından ayrı): ekrana çok yakın, odak dışı büyük lekeler ve ışığı kıran damlalar.
// İsabette: göz kırpma kararması (0,15 sn), hafif bulanıklık (0,5 sn); E ile eldivenle silme.
// 3. şahısta aynı katman kamera merceğine düşen birkaç küçük damla için kullanılır.
import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  FramebufferTexture,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type WebGLRenderer,
} from 'three';
import { mulberry32 } from '../core/noise.ts';

const RES_X = 320;
const RES_Y = 180;
const MAX_SPLATS = 64;
/** Görüş hiçbir zaman bundan fazla kapanmaz. */
const MAX_COVER = 0.6;
const WIPE_TIME = 0.7;

const VS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const UPDATE_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D uPrev;
  uniform float uDt;
  uniform float uAspect;
  uniform vec4 uHand;  // x, y, yarıçap, etkin
  uniform float uClearMud;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main() {
    vec4 c = texture2D(uPrev, vUv);
    // Damlalar ve ıslak çamur yavaşça aşağı süzülür
    vec4 up = texture2D(uPrev, vUv + vec2(0.0, 0.012 * uDt));
    c.g = mix(c.g, up.g, 0.5);
    c.r = mix(c.r, up.r, 0.08);
    // Ortadan daha çabuk açılır
    vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
    float center = 1.0 - smoothstep(0.08, 0.5, length(d));
    c.r = max(0.0, c.r - uDt * (0.03 + 0.45 * center) * (0.5 + c.r));
    c.g = max(0.0, c.g - uDt * (0.09 + 0.25 * center));
    c.b = max(0.0, c.b - uDt * 0.05);
    // Eldivenle silme: geçtiği yer temizlenir, hafif bulaşık iz kalır
    if (uHand.w > 0.5) {
      vec2 hd = (vUv - uHand.xy) * vec2(uAspect, 1.0) / vec2(uHand.z, uHand.z * 1.25);
      float k = 1.0 - smoothstep(0.7, 1.0, length(hd));
      float streak = 0.55 + 0.45 * hash(vec2(floor(vUv.y * 70.0), 3.0));
      c.b = max(c.b, c.r * k * 0.5 * streak);
      c.r *= 1.0 - k * 0.92;
      c.g *= 1.0 - k * 0.9;
    }
    c.r *= 1.0 - uClearMud;
    c.b *= 1.0 - uClearMud;
    gl_FragColor = clamp(c, 0.0, 2.0);
  }`;

const SPLAT_VS = /* glsl */ `
  attribute vec2 aCorner;
  attribute vec4 aSplat;  // u, v, yarıçap (ekran yüksekliği), tohum
  attribute vec2 aKind;   // tür (0 çamur, 1 su), miktar
  uniform float uAspect;
  varying vec2 vQ;
  varying vec3 vInfo;
  void main() {
    vec2 q = aCorner * 2.6;
    vQ = q;
    vInfo = vec3(aSplat.w, aKind);
    vec2 uv = aSplat.xy + q * aSplat.z * vec2(1.0 / uAspect, 1.0);
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  }`;

const SPLAT_FS = /* glsl */ `
  precision highp float;
  varying vec2 vQ;
  varying vec3 vInfo;
  float h1(float n) { return fract(sin(n) * 43758.5453); }
  float vn(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
  void main() {
    float seed = vInfo.x;
    float d = length(vQ);
    float a = atan(vQ.y, vQ.x);
    float rr = 0.8 + 0.4 * vn(a * 1.3 + seed * 9.0) + 0.2 * vn(a * 3.7 + seed * 5.0);
    float body = 1.0 - smoothstep(rr * 0.55, rr, d);
    float dots = 0.0;
    for (int k = 0; k < 6; k++) {
      float fk = float(k) + seed * 11.0;
      float ang = h1(fk * 1.9) * 6.2832;
      float dist = 1.1 + h1(fk * 2.7) * 1.3;
      float rad = 0.1 + h1(fk * 3.3) * 0.25;
      dots = max(dots, 1.0 - smoothstep(rad * 0.4, rad, length(vQ - vec2(cos(ang), sin(ang)) * dist)));
    }
    float shape = max(body, dots * 0.6);
    if (shape <= 0.001) discard;
    gl_FragColor = vInfo.y < 0.5 ? vec4(shape * vInfo.z, shape * 0.35, 0.0, 0.0) : vec4(0.0, shape * vInfo.z, 0.0, 0.0);
  }`;

const OVERLAY_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D uFrame;
  uniform sampler2D uMask;
  uniform vec2 uTexel;     // maske texel
  uniform vec2 uPx;        // ekran pikseli (uv)
  uniform float uBlur;
  uniform float uBlink;
  uniform float uCap;
  uniform float uAspect;
  uniform vec4 uHand;
  uniform float uTime;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  vec4 softMask(vec2 uv) {
    // Odak dışı: maske zaten düşük çözünürlüklü ve doğrusal süzülü; 3x3 geniş aralık yeterli
    vec4 s = vec4(0.0);
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++)
        s += textureLod(uMask, uv + vec2(float(x), float(y)) * uTexel * 2.2, 0.0);
    return s / 9.0;
  }
  void main() {
    vec4 m = softMask(vUv);
    // Damla kırılması: su yüksekliğinin eğimi (ham maskeden 4 örnek)
    vec2 e = uTexel * 3.0;
    float gx = textureLod(uMask, vUv + vec2(e.x, 0.0), 0.0).g - textureLod(uMask, vUv - vec2(e.x, 0.0), 0.0).g;
    float gy = textureLod(uMask, vUv + vec2(0.0, e.y), 0.0).g - textureLod(uMask, vUv - vec2(0.0, e.y), 0.0).g;
    vec2 refr = clamp(vec2(gx, gy) * 0.02, vec2(-0.012), vec2(0.012));
    vec2 uv = clamp(vUv - refr, 0.001, 0.999);
    vec3 col = texture2D(uFrame, uv).rgb;
    // Bulanıklık (isabetten sonra) ve damla içi hafif bulanıklık
    float blur = max(uBlur, smoothstep(0.05, 0.5, m.g) * 0.35);
    if (blur > 0.01) {
      vec3 acc = col;
      float w = 1.0;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 2.39996;
        float r = sqrt(float(i) + 0.5) / 3.6;
        vec2 o = vec2(cos(a), sin(a)) * r * blur * 14.0 * uPx;
        acc += textureLod(uFrame, clamp(uv + o, 0.001, 0.999), 0.0).rgb;
        w += 1.0;
      }
      col = acc / w;
    }
    col += vec3(smoothstep(0.1, 0.6, m.g) * 0.04);
    // Çamur: yumuşak kenarlı, merkezde koyu ve opak
    float mud = smoothstep(0.04, 0.7, m.r) * uCap;
    vec3 mudCol = mix(vec3(0.07, 0.045, 0.026), vec3(0.16, 0.11, 0.065), vnoise(vUv * vec2(28.0, 16.0)) * 0.6 + 0.2 * smoothstep(0.3, 1.2, m.r));
    col = mix(col, mudCol, min(mud, 0.94));
    // Silme izi
    col = mix(col, vec3(0.2, 0.15, 0.1), smoothstep(0.02, 0.5, m.b) * 0.25 * uCap);
    // Eldiven (göze çok yakın, odak dışı): avuç + birleşik parmaklar + başparmak, yumuşak kenar
    if (uHand.w > 0.5) {
      vec2 hd = (vUv - uHand.xy) * vec2(uAspect, 1.0) / uHand.z;
      float soft = 0.28;
      float palm = 1.0 - smoothstep(1.0 - soft, 1.0 + soft, length(hd / vec2(0.95, 1.05)));
      vec2 fq = hd - vec2(-0.05, 0.95);
      float fingers = 1.0 - smoothstep(0.7 - soft, 0.7 + soft, length(fq / vec2(1.25, 0.75)));
      vec2 tq = hd - vec2(-0.95, 0.15);
      float thumb = 1.0 - smoothstep(0.42 - soft * 0.6, 0.42 + soft * 0.6, length(tq / vec2(0.75, 1.1)));
      float glove = max(max(palm, fingers), thumb);
      // Kumaş dokusu ve yandan gelen ışık
      float fabric = 0.85 + 0.15 * vnoise(vUv * vec2(260.0, 150.0));
      vec3 gcol = vec3(0.075, 0.08, 0.07) * fabric * (0.7 + 0.6 * smoothstep(-1.2, 1.2, hd.x + hd.y * 0.5));
      // Eldivene bulaşmış çamur
      gcol = mix(gcol, vec3(0.13, 0.09, 0.055), smoothstep(0.55, 0.85, vnoise(hd * 3.0)) * 0.6);
      col = mix(col, gcol, glove * 0.97);
    }
    // Göz kırpma: göz kapakları üstten ve alttan kapanır
    float lid = smoothstep(0.5 - uBlink * 0.55, 0.5 - uBlink * 0.55 + 0.08, abs(vUv.y - 0.5));
    col *= 1.0 - lid * min(1.0, uBlink * 1.4);
    col *= 1.0 - uBlink * 0.6;
    gl_FragColor = vec4(col, 1.0);
  }`;

export class FaceLayer {
  /** Eldiven konumu (x, y, yarıçap, etkin); kare başına bellek ayırmasın diye tek nesne. */
  private readonly hand = new Vector4();
  private rtA: WebGLRenderTarget;
  private rtB: WebGLRenderTarget;
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly updateScene = new Scene();
  private readonly splatScene = new Scene();
  private readonly overlayScene = new Scene();
  private readonly updateMat: ShaderMaterial;
  private readonly overlayMat: ShaderMaterial;
  private readonly splatGeo: BufferGeometry;
  private readonly splatAttr = new Float32Array(MAX_SPLATS * 16);
  private readonly kindAttr = new Float32Array(MAX_SPLATS * 8);
  private splatCount = 0;
  private readonly rnd = mulberry32(53);
  frameTex: FramebufferTexture;
  /** Kaba kaplama tahmini (0..): 60% sınırı için. */
  private coverage = 0;
  private drops = 0;
  private blink = 0;
  private blur = 0;
  private wipe = -1;
  private time = 0;
  private clearMud = 0;
  /** Yüz efekti azaltma ayarı (0..1). */
  reduced = false;

  constructor(width: number, height: number) {
    const opts = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false };
    this.rtA = new WebGLRenderTarget(RES_X, RES_Y, opts);
    this.rtB = new WebGLRenderTarget(RES_X, RES_Y, opts);
    this.updateMat = new ShaderMaterial({
      uniforms: { uPrev: { value: null }, uDt: { value: 0 }, uAspect: { value: 16 / 9 }, uHand: { value: this.hand }, uClearMud: { value: 0 } },
      vertexShader: VS,
      fragmentShader: UPDATE_FS,
      depthTest: false,
      depthWrite: false,
    });
    const q1 = new Mesh(new PlaneGeometry(2, 2), this.updateMat);
    q1.frustumCulled = false;
    this.updateScene.add(q1);

    this.splatGeo = new BufferGeometry();
    const corners = new Float32Array(MAX_SPLATS * 8);
    const idx: number[] = [];
    for (let i = 0; i < MAX_SPLATS; i++) {
      corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
      const b = i * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    this.splatGeo.setAttribute('position', new BufferAttribute(new Float32Array(MAX_SPLATS * 12), 3));
    this.splatGeo.setAttribute('aCorner', new BufferAttribute(corners, 2));
    this.splatGeo.setAttribute('aSplat', new BufferAttribute(this.splatAttr, 4));
    this.splatGeo.setAttribute('aKind', new BufferAttribute(this.kindAttr, 2));
    this.splatGeo.setIndex(idx);
    const splatMat = new ShaderMaterial({
      uniforms: { uAspect: { value: 16 / 9 } },
      vertexShader: SPLAT_VS,
      fragmentShader: SPLAT_FS,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: CustomBlending,
      blendEquation: AddEquation,
      blendSrc: OneFactor,
      blendDst: OneFactor,
    });
    const sm = new Mesh(this.splatGeo, splatMat);
    sm.frustumCulled = false;
    this.splatScene.add(sm);

    this.frameTex = new FramebufferTexture(width, height);
    this.overlayMat = new ShaderMaterial({
      uniforms: {
        uFrame: { value: this.frameTex },
        uMask: { value: this.rtA.texture },
        uTexel: { value: new Vector2(1 / RES_X, 1 / RES_Y) },
        uPx: { value: new Vector2(1 / width, 1 / height) },
        uBlur: { value: 0 },
        uBlink: { value: 0 },
        uCap: { value: 1 },
        uAspect: { value: width / height },
        uHand: { value: this.hand },
        uTime: { value: 0 },
      },
      vertexShader: VS,
      fragmentShader: OVERLAY_FS,
      depthTest: false,
      depthWrite: false,
    });
    const q2 = new Mesh(new PlaneGeometry(2, 2), this.overlayMat);
    q2.frustumCulled = false;
    this.overlayScene.add(q2);
  }

  resize(width: number, height: number): void {
    this.frameTex.dispose();
    this.frameTex = new FramebufferTexture(width, height);
    const U = this.overlayMat.uniforms;
    U.uFrame.value = this.frameTex;
    U.uPx.value.set(1 / width, 1 / height);
    U.uAspect.value = width / height;
    this.updateMat.uniforms.uAspect.value = width / height;
    (this.splatScene.children[0] as Mesh<BufferGeometry, ShaderMaterial>).material.uniforms.uAspect.value = width / height;
  }

  private addSplat(u: number, v: number, radius: number, kind: number, amount: number): void {
    if (this.splatCount >= MAX_SPLATS) return;
    const i = this.splatCount++;
    const seed = this.rnd() * 100;
    for (let k = 0; k < 4; k++) {
      const o = (i * 4 + k) * 4;
      this.splatAttr[o] = u;
      this.splatAttr[o + 1] = v;
      this.splatAttr[o + 2] = radius;
      this.splatAttr[o + 3] = seed;
      const o2 = (i * 4 + k) * 2;
      this.kindAttr[o2] = kind;
      this.kindAttr[o2 + 1] = amount;
    }
  }

  /**
   * Yüze çamur/su isabeti. side: camdaki yatay konum (0 arka, 1 ön), h: yükseklik 0..1.
   * Sürücü camı solda: lekeler ekranın sol yarısına yoğunlaşır.
   */
  hit(side: number, h: number, mud: boolean, size: number): void {
    const scale = this.reduced ? 0.45 : 1;
    const big = Math.min(1, size * 16);
    const u = 0.04 + (1 - side) * 0.15 + this.rnd() * 0.5;
    const v = 0.25 + h * 0.4 + (this.rnd() - 0.5) * 0.3;
    if (mud) {
      const r = (0.05 + big * 0.1 + this.rnd() * 0.05) * scale;
      this.addSplat(u, v, r, 0, 0.9 + this.rnd() * 0.5);
      this.coverage += Math.PI * r * r * 2.2 * (9 / 16);
    }
    // Her isabet birkaç damla getirir
    const n = 2 + Math.floor(this.rnd() * 3);
    for (let i = 0; i < n; i++) {
      this.addSplat(u + (this.rnd() - 0.5) * 0.25, v + (this.rnd() - 0.5) * 0.3, (0.012 + this.rnd() * 0.03) * scale, 1, 0.8);
    }
    this.drops += n;
  }

  /** İsabet anı tepkisi (aynı karede): göz kırpma ve bulanıklık. */
  flinch(strength: number): void {
    this.blink = Math.max(this.blink, 0.15);
    this.blur = Math.max(this.blur, 0.5 * (this.reduced ? 0.5 : 1) * (0.5 + strength * 0.5));
  }

  /** 3. şahıs: merceğe birkaç küçük damla. */
  lensDrop(count: number): void {
    for (let i = 0; i < count; i++) {
      this.addSplat(0.08 + this.rnd() * 0.84, 0.15 + this.rnd() * 0.8, 0.006 + this.rnd() * 0.012, 1, 0.7);
    }
    this.drops += count;
  }

  /** E: eldivenle yüzü sil. */
  startWipe(): void {
    if (this.wipe < 0) this.wipe = 0;
  }

  /** Yüzdeki çamuru temizle (3. şahsa geçince). */
  clearFace(): void {
    this.clearMud = 1;
    this.coverage = 0;
  }

  get active(): boolean {
    return this.coverage > 0.003 || this.drops > 0.5 || this.blink > 0 || this.blur > 0 || this.wipe >= 0 || this.splatCount > 0 || this.clearMud > 0;
  }

  update(renderer: WebGLRenderer, dt: number): void {
    this.time += dt;
    this.blink = Math.max(0, this.blink - dt);
    this.blur = Math.max(0, this.blur - dt);
    this.coverage *= Math.exp(-0.16 * dt);
    this.drops *= Math.exp(-0.25 * dt);
    const hand = this.hand.set(0, 0, 0, 0);
    if (this.wipe >= 0) {
      this.wipe += dt;
      const t = this.wipe / WIPE_TIME;
      if (t >= 1) {
        this.wipe = -1;
        this.coverage *= 0.15;
      } else {
        // Sağ alttan sol üste yay çizerek geçer
        const e = t * t * (3 - 2 * t);
        hand.set(1.3 - e * 1.6, 0.05 + e * 0.5 + Math.sin(e * Math.PI) * 0.2, 0.26, 1);
      }
    }
    if (!this.active) return;
    const U = this.updateMat.uniforms;
    U.uPrev.value = this.rtA.texture;
    U.uDt.value = Math.min(dt, 0.05);
    U.uClearMud.value = this.clearMud;
    this.clearMud = 0;
    const prev = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rtB);
    renderer.render(this.updateScene, this.cam);
    if (this.splatCount > 0) {
      (this.splatGeo.getAttribute('aSplat') as BufferAttribute).needsUpdate = true;
      (this.splatGeo.getAttribute('aKind') as BufferAttribute).needsUpdate = true;
      this.splatGeo.setDrawRange(0, this.splatCount * 6);
      renderer.render(this.splatScene, this.cam);
      this.splatCount = 0;
    }
    renderer.setRenderTarget(prev);
    renderer.autoClear = autoClear;
    const t = this.rtA;
    this.rtA = this.rtB;
    this.rtB = t;
    const O = this.overlayMat.uniforms;
    O.uMask.value = this.rtA.texture;
    O.uBlur.value = this.blur / 0.5;
    O.uBlink.value = this.blink > 0 ? Math.sin((1 - this.blink / 0.15) * Math.PI) : 0;
    O.uCap.value = Math.min(1, MAX_COVER / Math.max(this.coverage, 1e-3));
    O.uTime.value = this.time;
  }

  /** Sahne ve cam çizildikten sonra: ekranı kopyala ve katmanı üstüne çiz. */
  render(renderer: WebGLRenderer): void {
    if (!this.active) return;
    renderer.copyFramebufferToTexture(this.frameTex);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.overlayScene, this.cam);
    renderer.autoClear = autoClear;
  }
}
