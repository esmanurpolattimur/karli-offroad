// Ön cam kiri: render target maskesi (R = çamur kalınlığı, G = ıslaklık, B = kar, A = su damlası).
// Her karede: akış/kuruma/silecek/cam suyu güncellemesi (ping-pong), ardından o karede çarpan lekelerin çizimi.
// Cam malzemesi maskeyi okur: kalın çamur opak ve kabartmalı, ince çamur yarı saydam, damlalar arkayı kırarak gösterir.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DoubleSide,
  FramebufferTexture,
  Group,
  HalfFloatType,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  OneFactor,
  OrthographicCamera,
  PlaneGeometry,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  AddEquation,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { mulberry32 } from '../core/noise.ts';
import { GLASS, KIND_MUD, KIND_SNOW, KIND_STONE, KIND_WATER, type GlassHitSink } from './wheelParticles.ts';
import type { EffectEvents } from './events.ts';

const RES_X = 512;
const RES_Y = 256;
const MAX_SPLATS = 160;
/** Cam boyutları (m): genişlik alt kenardan, yükseklik eğim boyunca. */
const GW = GLASS.halfBottom * 2;
const GH = Math.hypot(GLASS.tz - GLASS.bz, GLASS.ty - GLASS.by);

/** Silecekler: pivot (cam metresi: sağ kenardan x, alt kenardan y), kol uzunluğu, açı aralığı. */
const WIPERS = [
  { px: 0.5, py: -0.03, r0: 0.1, r1: 0.5 },
  { px: 1.26, py: -0.03, r0: 0.1, r1: 0.62 },
];
const WIPER_REST = Math.PI - 0.07;
const WIPER_MAX = 1.18;
const STROKE_TIME = 0.55;
const PAUSE_TIME = 0.22;

const FULLSCREEN_VS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const UPDATE_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D uPrev;
  uniform float uDt;
  uniform float uSpeed;
  uniform float uTime;
  uniform float uWasher;
  uniform float uSnowfall;
  uniform vec2 uGlass;      // cam boyutu (m)
  uniform vec4 uWiperA;     // pivot x, y, r0, r1
  uniform vec4 uWiperB;
  uniform vec3 uSweep;      // önceki açı, şimdiki açı, etkin (0/1)
  varying vec2 vUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }

  // Silecek: süpürülen dilim temizlenir, önündeki ince bantta çamur birikir (kenarlarda yığılır)
  void wipe(inout vec4 c, vec2 m, vec4 w) {
    if (uSweep.z < 0.5) return;
    vec2 p = m - w.xy;
    float r = length(p);
    if (r < w.z || r > w.w) return;
    float a = atan(p.y, p.x);
    float a0 = uSweep.x;
    float a1 = uSweep.y;
    float dir = sign(a1 - a0);
    float lo = min(a0, a1);
    float hi = max(a0, a1);
    // Lastik izi: yarıçapa bağlı ince çizgiler (ilk geçişte bulaşık iz)
    float streak = vnoise(vec2(r * 180.0, 0.5)) * vnoise(vec2(r * 37.0, 3.1));
    if (a >= lo - 0.002 && a <= hi + 0.002) {
      float dry = 1.0 - smoothstep(0.15, 0.6, c.g);
      float residue = mix(0.06, 0.32, dry) * (0.5 + streak);
      c.r *= residue;
      c.b *= 0.04;
      c.a *= 0.08;
      c.g = max(c.g, 0.5 * step(0.01, c.r));
      return;
    }
    // Bıçağın önündeki bant: süpürülen dilimdeki çamur buraya itilir
    float band = 0.045;
    float ahead = (a - a1) * dir;
    if (ahead > 0.0 && ahead < band) {
      float carryR = 0.0;
      float carryB = 0.0;
      for (int k = 1; k <= 3; k++) {
        float t = float(k) / 3.0;
        float aa = mix(a1, a0, t);
        vec2 q = w.xy + vec2(cos(aa), sin(aa)) * r;
        vec4 s = textureLod(uPrev, q / uGlass, 0.0);
        carryR += s.r;
        carryB += s.b;
      }
      float k = (1.0 - ahead / band) * 0.33;
      c.r += carryR * k * 0.75;
      c.b += carryB * k * 0.8;
    }
  }

  void main() {
    vec2 texel = 1.0 / vec2(${RES_X}.0, ${RES_Y}.0);
    vec4 c = texture2D(uPrev, vUv);
    // Akış: ıslak çamur ve su yerçekimiyle aşağı, yüksek hızda rüzgârla yukarı
    float wind = smoothstep(35.0, 110.0, uSpeed) * 0.16;
    float mob = clamp(c.g * smoothstep(0.04, 0.7, c.r), 0.0, 1.0);
    float vMud = (-0.02 + wind * 0.6) * mob;
    float vDrop = -0.05 + wind;
    vec4 up = texture2D(uPrev, vUv - vec2(0.0, vMud * uDt));
    vec4 upd = texture2D(uPrev, vUv - vec2(0.0, vDrop * uDt) + vec2((hash(vUv * 91.0 + uTime) - 0.5) * texel.x * 0.6, 0.0));
    c.r = mix(c.r, up.r, clamp(mob * 1.5, 0.0, 1.0));
    c.a = mix(c.a, upd.a, clamp(c.a * 1.4, 0.0, 1.0));
    // Kuruma: ıslaklık azalır, çamur kalınlığı yavaşça sabitlenir
    c.g = max(0.0, c.g - uDt * (0.018 + uSpeed * 0.00025));
    c.a = max(0.0, c.a - uDt * (0.03 + uSpeed * 0.0012));
    // Kar: yavaş erir, hızda savrulur; kar yağışı cama tanecik bırakır
    c.b = max(0.0, c.b - uDt * (0.003 + smoothstep(45.0, 100.0, uSpeed) * 0.05));
    float flake = step(0.9965, hash(floor(vUv * vec2(${RES_X / 2}.0, ${RES_Y / 2}.0)) + floor(uTime * 2.0) * 7.31));
    c.b += flake * uSnowfall * 0.35;
    // Cam suyu: iki fıskiyeden gelen ıslaklık, kuru çamuru yeniden ıslatır
    if (uWasher > 0.0) {
      vec2 m = vUv * uGlass;
      float jet = exp(-pow(length((m - vec2(uGlass.x * 0.3, uGlass.y * 0.45)) * vec2(1.0, 1.6)), 2.0) * 6.0)
                + exp(-pow(length((m - vec2(uGlass.x * 0.72, uGlass.y * 0.45)) * vec2(1.0, 1.6)), 2.0) * 6.0);
      float sheet = jet + 0.25;
      c.g = min(1.0, c.g + uWasher * uDt * 4.0 * sheet);
      c.a = min(1.0, c.a + uWasher * uDt * 2.0 * sheet * hash(floor(vUv * 160.0) + floor(uTime * 20.0)));
      c.r *= 1.0 - uWasher * uDt * 0.08 * sheet;
    }
    vec2 m = vUv * uGlass;
    wipe(c, m, uWiperA);
    wipe(c, m, uWiperB);
    c = clamp(c, vec4(0.0), vec4(3.0, 1.0, 1.5, 1.0));
    gl_FragColor = c;
  }`;

const SPLAT_VS = /* glsl */ `
  attribute vec2 aCorner;
  attribute vec4 aSplat;   // merkez u, v, yarıçap (uv-x), uzama
  attribute vec4 aInfo;    // tohum, tür, miktar, dönüş
  uniform float uAspect;   // cam genişlik / yükseklik
  varying vec2 vQ;
  varying vec4 vInfo;
  varying float vStretch;
  void main() {
    float ext = 3.2;
    vec2 q = aCorner * ext;
    float c = cos(aInfo.w), s = sin(aInfo.w);
    vec2 rq = vec2(c * q.x - s * q.y * aSplat.w, s * q.x + c * q.y * aSplat.w);
    vec2 uv = aSplat.xy + rq * aSplat.z * vec2(1.0, uAspect);
    vQ = q;
    vInfo = aInfo;
    vStretch = aSplat.w;
    gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
  }`;

const SPLAT_FS = /* glsl */ `
  precision highp float;
  varying vec2 vQ;
  varying vec4 vInfo;
  varying float vStretch;
  float h1(float n) { return fract(sin(n) * 43758.5453); }
  float vn(float x) { float i = floor(x); float f = fract(x); f = f * f * (3.0 - 2.0 * f); return mix(h1(i), h1(i + 1.0), f); }
  void main() {
    float seed = vInfo.x;
    float kind = vInfo.y;
    float amount = vInfo.z;
    float d = length(vQ);
    float a = atan(vQ.y, vQ.x);
    // Düzensiz kenar: açıya bağlı gürültü, her lekede farklı tohum
    float rr = 0.85 + 0.38 * vn(a * 1.6 + seed * 13.0) + 0.22 * vn(a * 4.1 + seed * 7.0) + 0.1 * vn(a * 11.0 + seed);
    float body = 1.0 - smoothstep(rr * 0.82, rr, d);
    float thick = body * (0.55 + 0.45 * (1.0 - d / rr));
    // Çevresindeki küçük noktalar
    float dots = 0.0;
    for (int k = 0; k < 9; k++) {
      float fk = float(k) + seed * 17.0;
      float ang = h1(fk * 1.7) * 6.2832;
      float dist = 1.25 + h1(fk * 2.3) * 1.7;
      float rad = 0.07 + h1(fk * 3.1) * 0.22;
      vec2 c = vec2(cos(ang), sin(ang)) * dist;
      dots = max(dots, 1.0 - smoothstep(rad * 0.6, rad, length(vQ - c)));
    }
    // Uzamış kuyruk (çarpma yönünde, uzama > 1 ise)
    float tail = 0.0;
    if (vStretch > 1.05) {
      float along = vQ.y;
      float w = 0.32 * (1.0 - clamp(along / 3.0, 0.0, 1.0));
      tail = (1.0 - smoothstep(w * 0.6, w, abs(vQ.x + 0.15 * sin(along * 2.0 + seed)))) * step(0.0, along) * step(along, 3.0);
    }
    float shape = max(max(thick, dots * 0.7), tail * 0.6);
    if (shape <= 0.001) discard;
    vec4 o = vec4(0.0);
    if (kind < 0.5) { o = vec4(shape * amount, shape * 0.9, 0.0, shape * 0.1); }          // çamur
    else if (kind < 1.5) { o = vec4(0.0, shape * 0.6, 0.0, shape * amount); }            // su
    else if (kind < 2.5) { o = vec4(0.0, shape * 0.2, shape * amount, 0.0); }            // kar
    else { o = vec4(shape * amount * 0.5, shape * 0.3, 0.0, 0.0); }                      // taş tozu
    gl_FragColor = o;
  }`;

export class WindshieldDirt implements GlassHitSink {
  private rtA: WebGLRenderTarget;
  private rtB: WebGLRenderTarget;
  private readonly updateMat: ShaderMaterial;
  private readonly splatMat: ShaderMaterial;
  private readonly quadScene = new Scene();
  private readonly splatScene = new Scene();
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: Mesh;
  private readonly splatGeo: BufferGeometry;
  private readonly splatAttr: Float32Array;
  private readonly infoAttr: Float32Array;
  private splatCount = 0;
  private readonly rnd = mulberry32(31);
  private time = 0;
  readonly material: MeshStandardMaterial;
  readonly sceneTex: FramebufferTexture;
  private readonly glassUniforms = {
    uMask: { value: null as Texture | null },
    uScene: { value: null as Texture | null },
    uInside: { value: 0 },
    uResolution: { value: new Vector2(1, 1) },
    uExposure: { value: 1 },
  };
  readonly wiperGroup = new Group();
  private readonly wiperArms: Group[] = [];
  /** Silecek durumu */
  wipersOn = false;
  private wiperPhase = 0;
  private wiperAngle = WIPER_REST;
  private washerTime = 0;
  private readonly events: EffectEvents;

  constructor(events: EffectEvents, width: number, height: number) {
    this.events = events;
    const opts = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false };
    this.rtA = new WebGLRenderTarget(RES_X, RES_Y, opts);
    this.rtB = new WebGLRenderTarget(RES_X, RES_Y, opts);
    this.updateMat = new ShaderMaterial({
      uniforms: {
        uPrev: { value: null },
        uDt: { value: 0 },
        uSpeed: { value: 0 },
        uTime: { value: 0 },
        uWasher: { value: 0 },
        uSnowfall: { value: 0 },
        uGlass: { value: new Vector2(GW, GH) },
        uWiperA: { value: [WIPERS[0].px, WIPERS[0].py, WIPERS[0].r0, WIPERS[0].r1] },
        uWiperB: { value: [WIPERS[1].px, WIPERS[1].py, WIPERS[1].r0, WIPERS[1].r1] },
        uSweep: { value: [WIPER_REST, WIPER_REST, 0] },
      },
      vertexShader: FULLSCREEN_VS,
      fragmentShader: UPDATE_FS,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new Mesh(new PlaneGeometry(2, 2), this.updateMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);

    // Leke toplu çizimi: her leke 4 köşe
    this.splatGeo = new BufferGeometry();
    const corners = new Float32Array(MAX_SPLATS * 8);
    const idx: number[] = [];
    for (let i = 0; i < MAX_SPLATS; i++) {
      corners.set([-1, -1, 1, -1, 1, 1, -1, 1], i * 8);
      const b = i * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    this.splatAttr = new Float32Array(MAX_SPLATS * 16);
    this.infoAttr = new Float32Array(MAX_SPLATS * 16);
    this.splatGeo.setAttribute('position', new BufferAttribute(new Float32Array(MAX_SPLATS * 12), 3));
    this.splatGeo.setAttribute('aCorner', new BufferAttribute(corners, 2));
    this.splatGeo.setAttribute('aSplat', new BufferAttribute(this.splatAttr, 4));
    this.splatGeo.setAttribute('aInfo', new BufferAttribute(this.infoAttr, 4));
    this.splatGeo.setIndex(idx);
    this.splatMat = new ShaderMaterial({
      uniforms: { uAspect: { value: GW / GH } },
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
    const splatMesh = new Mesh(this.splatGeo, this.splatMat);
    splatMesh.frustumCulled = false;
    this.splatScene.add(splatMesh);

    this.sceneTex = new FramebufferTexture(width, height);
    this.glassUniforms.uMask.value = this.rtA.texture;
    this.glassUniforms.uScene.value = this.sceneTex;
    this.material = this.makeGlassMaterial();
    this.buildWipers();
  }

  resize(width: number, height: number): void {
    this.sceneTex.dispose();
    const t = new FramebufferTexture(width, height);
    (this as { sceneTex: FramebufferTexture }).sceneTex = t;
    this.glassUniforms.uScene.value = t;
  }

  private makeGlassMaterial(): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color: 0x000000, roughness: 0.04, metalness: 0, transparent: true, side: DoubleSide, depthWrite: false });
    m.toneMapped = false;
    const U = this.glassUniforms;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGUv = uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vGUv;
          uniform sampler2D uMask;
          uniform sampler2D uScene;
          uniform float uInside;
          uniform vec2 uResolution;
          uniform float uExposure;
          vec4 gMask;
          float gMud;
          float gSnow;
          float gDrop;
          vec3 glassPerturb(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection) {
            vec3 vSigmaX = normalize(dFdx(surf_pos));
            vec3 vSigmaY = normalize(dFdy(surf_pos));
            vec3 R1 = cross(vSigmaY, surf_norm);
            vec3 R2 = cross(surf_norm, vSigmaX);
            float fDet = dot(vSigmaX, R1) * faceDirection;
            vec3 vGrad = sign(fDet) * (dHdxy.x * R1 + dHdxy.y * R2);
            return normalize(abs(fDet) * surf_norm - vGrad);
          }
          vec3 acesFilm(vec3 color) {
            const mat3 ACESInputMat = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
            const mat3 ACESOutputMat = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
            color *= uExposure / 0.6;
            color = ACESInputMat * color;
            vec3 a = color * (color + 0.0245786) - 0.000090537;
            vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
            color = a / b;
            color = ACESOutputMat * color;
            return clamp(color, 0.0, 1.0);
          }
          vec3 srgbToLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
          float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float gNoise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
          }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          gMask = texture2D(uMask, vGUv);
          gMud = smoothstep(0.015, 0.55, gMask.r);
          gSnow = smoothstep(0.05, 0.55, gMask.b);
          gDrop = smoothstep(0.08, 0.6, gMask.a);
          // Islak koyu, kuruyunca açık kahve; ince yerde yarı saydam
          vec3 mudWet = vec3(0.075, 0.048, 0.028);
          vec3 mudDry = vec3(0.3, 0.24, 0.17);
          vec3 mudCol = mix(mudDry, mudWet, smoothstep(0.05, 0.6, gMask.g));
          mudCol *= 0.85 + 0.3 * gNoise(vGUv * vec2(260.0, 115.0));
          vec3 snowCol = vec3(0.86, 0.9, 0.95);
          float gCover = max(gMud, gSnow);
          diffuseColor.rgb = mix(mudCol * gMud, snowCol, gSnow) ;
          diffuseColor.a = gCover;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(0.035, mix(0.95, 0.32, smoothstep(0.1, 0.7, gMask.g)), gMud);
          roughnessFactor = mix(roughnessFactor, 0.75, gSnow);
          roughnessFactor = mix(roughnessFactor, 0.02, gDrop * (1.0 - gCover));`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            float H = gMask.r * 0.004 + gMask.b * 0.002 + gMask.a * 0.003;
            vec2 dH = vec2(dFdx(H), dFdy(H));
            normal = glassPerturb(-vViewPosition, normal, dH, faceDirection);
          }`,
        )
        .replace(
          '#include <opaque_fragment>',
          `{
            float a = gCover;
            if (uInside > 0.5) {
              vec2 suv = gl_FragCoord.xy / uResolution;
              // Damlalar ve ıslak film arkayı kırar
              float H = gMask.a;
              vec2 refr = clamp(vec2(dFdx(H), dFdy(H)) * -0.12, vec2(-0.02), vec2(0.02));
              vec3 bg = srgbToLin(texture2D(uScene, clamp(suv + refr, 0.001, 0.999)).rgb);
              // Damla kenarı hafif koyu
              bg *= 1.0 - gDrop * 0.12 * (1.0 - gDrop);
              // İçeriden bakış: çamur arkadan aydınlanır. İnce yer kahverengi süzer, kalın yer koyu ve opak.
              float thick = smoothstep(0.12, 1.1, gMask.r);
              float n = gNoise(vGUv * vec2(300.0, 130.0));
              vec3 through = bg * vec3(0.5, 0.36, 0.22) * (1.0 - thick);
              vec3 dark = mix(vec3(0.05, 0.034, 0.02), vec3(0.11, 0.075, 0.045), smoothstep(0.1, 0.6, gMask.g) * 0.0 + n * 0.5) * (0.7 + 0.3 * smoothstep(0.0, 0.5, 1.0 - gMask.g));
              vec3 mudIn = mix(through, dark, thick * 0.85 + 0.15);
              // Kuru çamur daha açık ve mat, ıslak çamurda içeri yansıyan hafif parlama
              mudIn = mix(mudIn, mudIn * 1.6 + vec3(0.03, 0.025, 0.02), 1.0 - smoothstep(0.05, 0.5, gMask.g));
              vec3 snowIn = bg * 0.6 + vec3(0.26, 0.28, 0.31) * (0.85 + 0.3 * n);
              vec3 col = mix(bg, mudIn, gMud);
              col = mix(col, snowIn, gSnow);
              // Cam ve damla parlamaları (yalnızca yansıma payı)
              vec3 spec = acesFilm(outgoingLight);
              col += spec * (0.12 + gDrop * 0.6) * (1.0 - a);
              gl_FragColor = vec4(col, 1.0);
            } else {
              vec3 lit = acesFilm(outgoingLight);
              gl_FragColor = vec4(lit + vec3(0.6, 0.66, 0.72) * 0.06 * (1.0 - a), max(a, 0.2 + gDrop * 0.25));
            }
          }`,
        );
    };
    return m;
  }

  private buildWipers(): void {
    // Silecek grubu cam düzleminde: X = +x (sol), Y = cam boyunca yukarı, Z = dışa normal
    const dz = GLASS.tz - GLASS.bz;
    const dy = GLASS.ty - GLASS.by;
    const g = this.wiperGroup;
    g.position.set(0, GLASS.by, GLASS.bz);
    // Y ekseni (0, dy, dz)/len'e döner: X etrafında
    g.rotation.x = Math.atan2(dz, dy);
    const armMat = new MeshStandardMaterial({ color: 0x141414, roughness: 0.6, metalness: 0.4 });
    const bladeMat = new MeshStandardMaterial({ color: 0x0c0c0c, roughness: 0.9 });
    for (const w of WIPERS) {
      const pivot = new Group();
      pivot.position.set(w.px - GLASS.halfBottom, w.py, 0.018);
      const arm = new Mesh(new BoxGeometry(w.r1 * 0.85, 0.014, 0.012), armMat);
      arm.position.x = w.r1 * 0.42;
      arm.position.z = 0.008;
      const blade = new Mesh(new BoxGeometry(w.r1 - w.r0, 0.02, 0.018), bladeMat);
      blade.position.x = (w.r0 + w.r1) / 2;
      const hub = new Mesh(new BoxGeometry(0.04, 0.04, 0.03), armMat);
      pivot.add(arm, blade, hub);
      arm.castShadow = true;
      pivot.rotation.z = WIPER_REST;
      g.add(pivot);
      this.wiperArms.push(pivot);
    }
  }

  // --- GlassHitSink ---
  glass(u: number, v: number, kind: number, size: number, speed: number): void {
    const big = kind === KIND_MUD || kind === KIND_STONE ? size : size * 0.8;
    const radiusM = Math.min(0.13, big * (kind === KIND_WATER ? 1.5 : 2.4) * (0.8 + this.rnd() * 0.6));
    const amount = kind === KIND_MUD ? 0.6 + size * 14 : kind === KIND_SNOW ? 0.4 : 0.9;
    const stretch = 1 + Math.min(1.6, Math.max(0, speed - 6) * 0.06);
    this.addSplat(u, v, radiusM / GW, stretch, kind, amount, 0);
  }

  face(): void {
    // Yüz katmanı ayrıdır (FaceLayer)
  }

  /** Bir lekeyi bu kareye ekle. */
  addSplat(u: number, v: number, radiusUv: number, stretch: number, kind: number, amount: number, rot: number): void {
    if (this.splatCount >= MAX_SPLATS) return;
    const i = this.splatCount++;
    const seed = this.rnd() * 100;
    for (let k = 0; k < 4; k++) {
      const o = (i * 4 + k) * 4;
      this.splatAttr[o] = u;
      this.splatAttr[o + 1] = v;
      this.splatAttr[o + 2] = radiusUv;
      this.splatAttr[o + 3] = stretch;
      this.infoAttr[o] = seed;
      this.infoAttr[o + 1] = kind;
      this.infoAttr[o + 2] = amount;
      this.infoAttr[o + 3] = rot + (this.rnd() - 0.5) * 0.5;
    }
  }

  toggleWipers(): boolean {
    this.wipersOn = !this.wipersOn;
    return this.wipersOn;
  }

  washer(): void {
    this.washerTime = 1.1;
    this.events.washer();
  }

  get washing(): boolean {
    return this.washerTime > 0;
  }

  /** Silecek açısını ilerlet; süpürülen aralığı döndür. */
  private advanceWipers(dt: number): [number, number, boolean] {
    const prev = this.wiperAngle;
    // Cam suyu sıkılınca silecek de birkaç kez çalışır
    const run = this.wipersOn || this.washerTime > 0 || this.wiperPhase > 0;
    if (!run) return [prev, prev, false];
    const cycle = STROKE_TIME * 2 + PAUSE_TIME;
    const before = this.wiperPhase;
    this.wiperPhase += dt;
    if (this.wiperPhase >= cycle) {
      this.wiperPhase = this.wipersOn || this.washerTime > 0 ? this.wiperPhase - cycle : 0;
    }
    const p = this.wiperPhase;
    let t: number;
    if (p < STROKE_TIME) t = p / STROKE_TIME;
    else if (p < STROKE_TIME * 2) t = 1 - (p - STROKE_TIME) / STROKE_TIME;
    else t = 0;
    const e = 0.5 - 0.5 * Math.cos(Math.PI * t);
    this.wiperAngle = WIPER_REST + (WIPER_MAX - WIPER_REST) * e;
    if ((before < STROKE_TIME && p >= STROKE_TIME) || (before < STROKE_TIME * 2 && p >= STROKE_TIME * 2)) this.events.wiperStroke();
    return [prev, this.wiperAngle, true];
  }

  update(renderer: WebGLRenderer, dt: number, speedKmh: number, snowfall: number): void {
    this.time += dt;
    this.washerTime = Math.max(0, this.washerTime - dt);
    const [a0, a1, active] = this.advanceWipers(dt);
    for (const p of this.wiperArms) p.rotation.z = this.wiperAngle;
    const U = this.updateMat.uniforms;
    U.uPrev.value = this.rtA.texture;
    U.uDt.value = Math.min(dt, 0.05);
    U.uSpeed.value = speedKmh;
    U.uTime.value = this.time;
    U.uWasher.value = this.washerTime > 0 ? 1 : 0;
    U.uSnowfall.value = snowfall * Math.min(dt * 2, 0.1);
    U.uSweep.value = [a0, a1, active ? 1 : 0];

    const prevTarget = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.rtB);
    renderer.render(this.quadScene, this.cam);
    if (this.splatCount > 0) {
      const g = this.splatGeo;
      (g.getAttribute('aSplat') as BufferAttribute).needsUpdate = true;
      (g.getAttribute('aInfo') as BufferAttribute).needsUpdate = true;
      g.setDrawRange(0, this.splatCount * 6);
      renderer.render(this.splatScene, this.cam);
      this.splatCount = 0;
    }
    renderer.setRenderTarget(prevTarget);
    renderer.autoClear = autoClear;
    const t = this.rtA;
    this.rtA = this.rtB;
    this.rtB = t;
    this.glassUniforms.uMask.value = this.rtA.texture;
  }

  /** Cam çizilmeden önce: içeriden mi bakılıyor, ekran çözünürlüğü, pozlama. */
  setView(inside: boolean, width: number, height: number, exposure: number): void {
    this.glassUniforms.uInside.value = inside ? 1 : 0;
    this.glassUniforms.uResolution.value.set(width, height);
    this.glassUniforms.uExposure.value = exposure;
  }

  /** Test/hata ayıklama: maske ortalaması için RT. */
  get maskTarget(): WebGLRenderTarget {
    return this.rtA;
  }

  clear(renderer: WebGLRenderer): void {
    for (const t of [this.rtA, this.rtB]) {
      renderer.setRenderTarget(t);
      renderer.clear();
    }
    renderer.setRenderTarget(null);
  }
}

