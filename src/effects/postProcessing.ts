// Görüntü işleme (EffectComposer): sahne HDR (doğrusal) MSAA hedefe çizilir →
// derinlikten ortam gölgelemesi → hafif bloom → ACES tone mapping + sRGB (OutputPass) →
// çok hafif vignette, film grain ve yalnızca yüksek hızda hareket bulanıklığı.
// Kokpitte ön cam ayrı katmanda: sahne çizildikten sonra çözülmüş (resolve) doku camın arkası olarak kullanılır.
import {
  DepthTexture,
  HalfFloatType,
  LinearFilter,
  Matrix4,
  NoBlending,
  RedFormat,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  WebGLRenderTarget,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { POST } from '../config.ts';

const FS_VS = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Sahne geçişi: dışarıda tek çizim; içeride cam hariç sahne → çözülmüş doku → cam katmanı. */
class ScenePass extends Pass {
  private readonly scene: Scene;
  private readonly camera: PerspectiveCamera;
  inside = false;
  /** İçeride cam geçişinden önce çağrılır: camın arkasını gösteren doku. */
  onSceneTexture: ((t: Texture) => void) | null = null;
  /** MSAA yokken camın okuyacağı kopya (aynı hedefe yazarken okumak geri besleme döngüsü olur). */
  private copyRT: WebGLRenderTarget | null = null;
  private readonly copyQuad = new FullScreenQuad(
    new ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: FS_VS,
      fragmentShader: 'precision highp float; uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }',
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    }),
  );

  constructor(scene: Scene, camera: PerspectiveCamera) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = false;
  }

  render(renderer: WebGLRenderer, _write: WebGLRenderTarget, read: WebGLRenderTarget): void {
    renderer.setRenderTarget(read);
    renderer.clear();
    const cam = this.camera;
    if (!this.inside) {
      renderer.render(this.scene, cam);
      return;
    }
    cam.layers.set(0);
    renderer.render(this.scene, cam);
    if (read.samples > 0) {
      // MSAA hedef her render sonunda dokusuna çözülür; cam bu dokuyu okurken çizim çok örnekli tampona gider
      this.onSceneTexture?.(read.texture);
    } else {
      if (!this.copyRT || this.copyRT.width !== read.width || this.copyRT.height !== read.height) {
        this.copyRT?.dispose();
        this.copyRT = new WebGLRenderTarget(read.width, read.height, { type: HalfFloatType, depthBuffer: false });
      }
      (this.copyQuad.material as ShaderMaterial).uniforms.tDiffuse.value = read.texture;
      renderer.setRenderTarget(this.copyRT);
      this.copyQuad.render(renderer);
      renderer.setRenderTarget(read);
      this.onSceneTexture?.(this.copyRT.texture);
    }
    cam.layers.set(1);
    const autoClear = renderer.autoClear;
    const shadowAuto = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.render(this.scene, cam);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = shadowAuto;
    cam.layers.enable(0);
  }
}

const AO_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D tDepth;
  uniform mat4 uProj;
  uniform mat4 uInvProj;
  uniform vec2 uTexel;
  uniform float uRadius;
  uniform float uFrame;
  varying vec2 vUv;
  vec3 viewPos(vec2 uv) {
    float d = texture2D(tDepth, uv).r;
    vec4 c = vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    vec4 v = uInvProj * c;
    return v.xyz / v.w;
  }
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  void main() {
    float d = texture2D(tDepth, vUv).r;
    if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
    vec3 p = viewPos(vUv);
    // Normal: komşu piksellerden (kenarlarda kısa olan farkı seç)
    vec3 n = normalize(cross(dFdx(p), dFdy(p)));
    float dist = -p.z;
    float radius = uRadius * (1.0 + dist * 0.02);
    float rot = ign(gl_FragCoord.xy + uFrame * 7.0) * 6.2832;
    vec3 t = normalize(cross(n, abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 b = cross(n, t);
    float occ = 0.0;
    const int N = 6;
    for (int i = 0; i < N; i++) {
      float fi = (float(i) + 0.5) / float(N);
      float a = rot + float(i) * 2.39996;
      float r = sqrt(fi);
      float h = sqrt(1.0 - fi);
      vec3 dir = t * cos(a) * r + b * sin(a) * r + n * h;
      vec3 s = p + dir * radius * mix(0.2, 1.0, fi);
      vec4 c = uProj * vec4(s, 1.0);
      vec2 suv = c.xy / c.w * 0.5 + 0.5;
      if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
      float sz = viewPos(suv).z;
      float range = smoothstep(0.0, 1.0, radius / max(abs(p.z - sz), 1e-3));
      occ += step(s.z + 0.03 * radius, sz) * range;
    }
    float ao = 1.0 - occ / float(N);
    // Uzakta (geniş ölçekli arazi) etkisiz
    ao = mix(ao, 1.0, smoothstep(45.0, 90.0, dist));
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }`;

const AO_APPLY_FS = /* glsl */ `
  precision highp float;
  uniform sampler2D tDiffuse;
  uniform sampler2D tAO;
  uniform sampler2D tDepth;
  uniform vec2 uAOTexel;
  uniform float uIntensity;
  uniform float uNear;
  uniform float uFar;
  varying vec2 vUv;
  float lin(float d) { float z = d * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
  void main() {
    vec4 col = texture2D(tDiffuse, vUv);
    float d0 = lin(texture2D(tDepth, vUv).r);
    float sum = 0.0;
    float wsum = 0.0;
    for (int x = -1; x <= 1; x++)
      for (int y = -1; y <= 1; y++) {
        vec2 o = vec2(float(x), float(y)) * uAOTexel * 1.5;
        float dd = lin(texture2D(tDepth, vUv + o * 0.5).r);
        float w = 1.0 / (1.0 + abs(dd - d0) / (0.02 * d0 + 0.05) * 8.0);
        sum += texture2D(tAO, vUv + o).r * w;
        wsum += w;
      }
    float ao = sum / max(wsum, 1e-4);
    ao = pow(ao, uIntensity);
    gl_FragColor = vec4(col.rgb * ao, col.a);
  }`;

/** Ortam gölgelemesi: yarım çözünürlükte hesap + derinliğe duyarlı bulanıklaştırarak uygula. */
class AOPass extends Pass {
  private readonly camera: PerspectiveCamera;
  private aoRT: WebGLRenderTarget;
  private readonly aoMat: ShaderMaterial;
  private readonly applyMat: ShaderMaterial;
  private readonly aoQuad: FullScreenQuad;
  private readonly applyQuad: FullScreenQuad;
  private frame = 0;

  constructor(camera: PerspectiveCamera, width: number, height: number) {
    super();
    this.camera = camera;
    this.aoRT = this.makeRT(width, height);
    this.aoMat = new ShaderMaterial({
      uniforms: {
        tDepth: { value: null },
        uProj: { value: new Matrix4() },
        uInvProj: { value: new Matrix4() },
        uTexel: { value: new Vector2() },
        uRadius: { value: POST.aoRadius },
        uFrame: { value: 0 },
      },
      vertexShader: FS_VS,
      fragmentShader: AO_FS,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.applyMat = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        tAO: { value: this.aoRT.texture },
        tDepth: { value: null },
        uAOTexel: { value: new Vector2() },
        uIntensity: { value: POST.aoIntensity },
        uNear: { value: 0.1 },
        uFar: { value: 1000 },
      },
      vertexShader: FS_VS,
      fragmentShader: AO_APPLY_FS,
      blending: NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.aoQuad = new FullScreenQuad(this.aoMat);
    this.applyQuad = new FullScreenQuad(this.applyMat);
    this.setSize(width, height);
  }

  private makeRT(w: number, h: number): WebGLRenderTarget {
    return new WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), { type: UnsignedByteType, format: RedFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  }

  setSize(width: number, height: number): void {
    this.aoRT.setSize(Math.max(1, width >> 1), Math.max(1, height >> 1));
    this.aoMat.uniforms.uTexel.value.set(1 / width, 1 / height);
    this.applyMat.uniforms.uAOTexel.value.set(2 / width, 2 / height);
  }

  render(renderer: WebGLRenderer, write: WebGLRenderTarget, read: WebGLRenderTarget): void {
    const cam = this.camera;
    const A = this.aoMat.uniforms;
    A.tDepth.value = read.depthTexture;
    A.uProj.value.copy(cam.projectionMatrix);
    A.uInvProj.value.copy(cam.projectionMatrixInverse);
    A.uFrame.value = this.frame = (this.frame + 1) % 64;
    renderer.setRenderTarget(this.aoRT);
    this.aoQuad.render(renderer);
    const P = this.applyMat.uniforms;
    P.tDiffuse.value = read.texture;
    P.tDepth.value = read.depthTexture;
    P.uNear.value = cam.near;
    P.uFar.value = cam.far;
    renderer.setRenderTarget(this.renderToScreen ? null : write);
    this.applyQuad.render(renderer);
  }

  dispose(): void {
    this.aoRT.dispose();
    this.aoMat.dispose();
    this.applyMat.dispose();
    this.aoQuad.dispose();
    this.applyQuad.dispose();
  }
}

const FINISH_FS = /* glsl */ `
  precision highp float;
  #include <tonemapping_pars_fragment>
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uMotion;
  uniform vec2 uCenter;
  uniform vec2 uPx;
  uniform float uFxaa;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  vec3 tm(vec2 uv) { return ACESFilmicToneMapping(texture2D(tDiffuse, uv).rgb); }
  float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
  // Hafif FXAA (MSAA kapalıyken kenar yumuşatma), tone mapping sonrası değerlerle
  vec3 fxaa(vec2 uv) {
    vec3 rgbM = tm(uv);
    float lNW = luma(tm(uv + vec2(-1.0, -1.0) * uPx));
    float lNE = luma(tm(uv + vec2(1.0, -1.0) * uPx));
    float lSW = luma(tm(uv + vec2(-1.0, 1.0) * uPx));
    float lSE = luma(tm(uv + vec2(1.0, 1.0) * uPx));
    float lM = luma(rgbM);
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin < max(0.0312, lMax * 0.125)) return rgbM;
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
    float reduce = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125);
    float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
    dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * uPx;
    vec3 a = 0.5 * (tm(uv + dir * (1.0 / 3.0 - 0.5)) + tm(uv + dir * (2.0 / 3.0 - 0.5)));
    vec3 b = a * 0.5 + 0.25 * (tm(uv - dir * 0.5) + tm(uv + dir * 0.5));
    float lB = luma(b);
    return (lB < lMin || lB > lMax) ? a : b;
  }
  void main() {
    vec3 col = uFxaa > 0.5 ? fxaa(vUv) : tm(vUv);
    // Hareket bulanıklığı: yalnızca yüksek hızda, merkezden kenarlara artan radyal iz
    if (uMotion > 0.001) {
      vec2 dir = (vUv - uCenter);
      float k = uMotion * smoothstep(0.08, 0.6, length(dir));
      vec3 acc = col;
      for (int i = 1; i <= 6; i++) acc += tm(vUv - dir * k * float(i) / 6.0 * 0.05);
      col = acc / 7.0;
    }
    // sRGB (OutputPass'in işi; ayrı tam ekran geçişi olmasın diye tone mapping ile birlikte burada)
    col = sRGBTransferOETF(vec4(col, 1.0)).rgb;
    vec2 v = (vUv - 0.5) * vec2(1.0, 0.85);
    col *= 1.0 - uVignette * smoothstep(0.25, 0.75, length(v) * 1.15);
    float g = hash(vUv * 1024.0 + fract(uTime) * 61.0) - 0.5;
    col += g * uGrain * (0.6 + 0.4 * (1.0 - dot(col, vec3(0.333))));
    gl_FragColor = vec4(col, 1.0);
  }`;

class FinishPass extends Pass {
  readonly mat: ShaderMaterial;
  private readonly quad: FullScreenQuad;
  constructor() {
    super();
    this.mat = new ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uVignette: { value: POST.vignette },
        uGrain: { value: POST.grain },
        uMotion: { value: 0 },
        uCenter: { value: new Vector2(0.5, 0.52) },
        toneMappingExposure: { value: 1 },
        uPx: { value: new Vector2() },
        uFxaa: { value: 0 },
      },
      vertexShader: FS_VS,
      fragmentShader: FINISH_FS,
      blending: NoBlending,
      toneMapped: false,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.mat);
  }
  render(renderer: WebGLRenderer, write: WebGLRenderTarget, read: WebGLRenderTarget): void {
    this.mat.uniforms.tDiffuse.value = read.texture;
    this.mat.uniforms.toneMappingExposure.value = renderer.toneMappingExposure;
    renderer.setRenderTarget(this.renderToScreen ? null : write);
    this.quad.render(renderer);
  }
  dispose(): void {
    this.mat.dispose();
    this.quad.dispose();
  }
}

/** Bloom yarım çözünürlükte: hafif parlama için yeterli, maliyeti dörtte bir. */
class HalfBloomPass extends UnrealBloomPass {
  setSize(width: number, height: number): void {
    super.setSize(Math.max(1, width >> 1), Math.max(1, height >> 1));
  }
}

export class PostProcessing {
  readonly composer: EffectComposer;
  private readonly scenePass: ScenePass;
  private readonly aoPass: AOPass;
  private readonly bloom: HalfBloomPass;
  private readonly finish: FinishPass;
  private time = 0;
  private readonly size = new Vector2();

  constructor(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new Vector2());
    const rt = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, format: RGBAFormat, samples: 4 });
    rt.depthTexture = new DepthTexture(size.x, size.y, UnsignedIntType);
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(1);
    this.scenePass = new ScenePass(scene, camera);
    this.aoPass = new AOPass(camera, size.x, size.y);
    this.bloom = new HalfBloomPass(new Vector2(size.x >> 1, size.y >> 1), POST.bloomStrength, POST.bloomRadius, POST.bloomThreshold);
    this.finish = new FinishPass();
    this.composer.addPass(this.scenePass);
    this.composer.addPass(this.aoPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.finish);
    this.finish.mat.uniforms.uPx.value.set(1 / size.x, 1 / size.y);
  }

  set onSceneTexture(f: ((t: Texture) => void) | null) {
    this.scenePass.onSceneTexture = f;
  }

  get aoEnabled(): boolean {
    return this.aoPass.enabled;
  }

  set aoEnabled(v: boolean) {
    this.aoPass.enabled = v;
  }

  setSize(renderer: WebGLRenderer): void {
    const size = renderer.getDrawingBufferSize(this.size);
    this.composer.setPixelRatio(1);
    this.composer.setSize(size.x, size.y);
    this.aoPass.setSize(size.x, size.y);
    this.finish.mat.uniforms.uPx.value.set(1 / size.x, 1 / size.y);
  }

  /** Kalite: MSAA örnek sayısı (0 ise FXAA), ortam gölgelemesi ve bloom. */
  setQuality(msaa: number, ao: boolean, bloom: boolean): void {
    const c = this.composer;
    for (const rt of [c.renderTarget1, c.renderTarget2]) {
      if (rt.samples !== msaa) {
        rt.samples = msaa;
        rt.dispose();
      }
    }
    this.finish.mat.uniforms.uFxaa.value = msaa === 0 ? 1 : 0;
    this.aoPass.enabled = ao;
    this.bloom.enabled = bloom;
  }

  /** speedKmh: hareket bulanıklığı için. */
  render(dt: number, inside: boolean, speedKmh: number): void {
    this.time += dt;
    this.scenePass.inside = inside;
    const U = this.finish.mat.uniforms;
    U.uTime.value = this.time;
    const m = Math.min(1, Math.max(0, (speedKmh - POST.motionBlurFrom) / (POST.motionBlurFull - POST.motionBlurFrom)));
    U.uMotion.value = m * m * POST.motionBlur;
    this.composer.render(dt);
  }
}
