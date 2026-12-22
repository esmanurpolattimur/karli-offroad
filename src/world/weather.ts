// Hava: rüzgârla savrulan kar (GPU'da hareket eden noktalar), yerde savrulan kar tozu, zamanla tipiye geçiş.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Points,
  ShaderMaterial,
  Vector3,
  type Texture,
} from 'three';
import { WEATHER as W } from '../config.ts';
import { clamp, mulberry32, smoothstep } from '../core/noise.ts';

const FLAKE_VERT = /* glsl */ `
attribute vec4 seed;
uniform vec3 uCam;
uniform vec3 uBox;
uniform vec3 uDrift;
uniform float uTime;
uniform float uActive;
uniform float uScale;
varying float vAlpha;
void main() {
  float r = seed.w;
  vec3 p = seed.xyz * uBox;
  p += uDrift * (0.75 + 0.5 * r);
  p.y -= uTime * (0.6 + r * 0.7);
  p.x += sin(uTime * (0.7 + r) + seed.y * 40.0) * 0.6;
  p.z += cos(uTime * (0.9 + r) + seed.x * 40.0) * 0.6;
  vec3 origin = uCam - uBox * 0.5;
  p = mod(p - origin, uBox) + origin;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  float on = step(r, uActive);
  // Kutunun kenarında sönümle (sarma sırasında belirip kaybolmasın)
  vec3 q = abs(p - uCam) / (uBox * 0.5);
  float edge = 1.0 - smoothstep(0.8, 1.0, max(max(q.x, q.y), q.z));
  // Kameraya çok yakın taneler dev leke olmasın: sönümle ve boyutu sınırla
  vAlpha = on * edge * smoothstep(1.2, 4.0, dist);
  gl_PointSize = on * min(uScale * (0.035 + 0.05 * r) / max(dist, 0.1), uScale * 0.009);
}`;

const FLAKE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.15, d) * vAlpha * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

const DRIFT_VERT = /* glsl */ `
attribute vec4 seed;
uniform vec3 uCam;
uniform vec3 uBox;
uniform vec3 uDrift;
uniform float uTime;
uniform float uActive;
uniform float uScale;
uniform sampler2D uHeight;
uniform vec3 uHeightInfo;
varying float vAlpha;
float hAt(vec2 p) {
  vec2 f = (p + uHeightInfo.z) / uHeightInfo.y;
  int n = int(uHeightInfo.x) - 1;
  ivec2 i = ivec2(floor(f));
  vec2 t = fract(f);
  float a = texelFetch(uHeight, clamp(i, ivec2(0), ivec2(n)), 0).r;
  float b = texelFetch(uHeight, clamp(i + ivec2(1, 0), ivec2(0), ivec2(n)), 0).r;
  float c = texelFetch(uHeight, clamp(i + ivec2(0, 1), ivec2(0), ivec2(n)), 0).r;
  float d = texelFetch(uHeight, clamp(i + ivec2(1, 1), ivec2(0), ivec2(n)), 0).r;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
void main() {
  float r = seed.w;
  vec2 box = uBox.xz;
  vec2 p = seed.xz * box + uDrift.xz * (1.6 + r);
  vec2 origin = uCam.xz - box * 0.5;
  p = mod(p - origin, box) + origin;
  float life = fract(uTime * (0.25 + r * 0.3) + seed.y);
  float y = hAt(p) + 0.05 + pow(life, 1.6) * (0.4 + 1.8 * r) * uActive;
  vec4 mv = modelViewMatrix * vec4(p.x, y, p.y, 1.0);
  gl_Position = projectionMatrix * mv;
  float dist = -mv.z;
  vec2 q = abs(p - uCam.xz) / (box * 0.5);
  float edge = 1.0 - smoothstep(0.75, 1.0, max(q.x, q.y));
  vAlpha = step(r, uActive) * edge * sin(life * 3.14159) * smoothstep(2.0, 6.0, dist);
  gl_PointSize = min(uScale * (0.06 + 0.08 * r) / max(dist, 0.1), uScale * 0.008);
}`;

export class Weather {
  readonly flakes: Points;
  readonly drift: Points;
  /** 0 hafif kar .. 1 tipi */
  intensity = W.minIntensity;
  /** Rüzgâr (m/s, dünya ekseni) */
  readonly wind = new Vector3();
  windSpeed = W.windCalm;
  private windAngle = 0.6;
  private readonly driftOffset = new Vector3();
  private time = 0;
  private readonly flakeMat: ShaderMaterial;
  private readonly driftMat: ShaderMaterial;
  /** Kalite çarpanı: etkin parçacık oranı */
  density = 1;
  /** Zaman ölçeği (test ve ayar için) */
  cycleTime = 0;

  constructor(heightTex: Texture, heightInfo: Vector3) {
    const rnd = mulberry32(99);
    const makeGeo = (n: number) => {
      const seeds = new Float32Array(n * 4);
      for (let i = 0; i < n * 4; i++) seeds[i] = rnd();
      const g = new BufferGeometry();
      g.setAttribute('seed', new BufferAttribute(seeds, 4));
      g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3), 3));
      return g;
    };
    this.flakeMat = new ShaderMaterial({
      vertexShader: FLAKE_VERT,
      fragmentShader: FLAKE_FRAG,
      uniforms: {
        uCam: { value: new Vector3() },
        uBox: { value: new Vector3(...W.box) },
        uDrift: { value: new Vector3() },
        uTime: { value: 0 },
        uActive: { value: 0.2 },
        uScale: { value: 900 },
        uColor: { value: new Color(0.92, 0.95, 1.0) },
        uOpacity: { value: 0.9 },
      },
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    });
    this.flakes = new Points(makeGeo(W.flakes), this.flakeMat);
    this.flakes.frustumCulled = false;
    this.flakes.renderOrder = 10;

    this.driftMat = new ShaderMaterial({
      vertexShader: DRIFT_VERT,
      fragmentShader: FLAKE_FRAG,
      uniforms: {
        uCam: { value: new Vector3() },
        uBox: { value: new Vector3(46, 3, 46) },
        uDrift: { value: new Vector3() },
        uTime: { value: 0 },
        uActive: { value: 0 },
        uScale: { value: 900 },
        uHeight: { value: heightTex },
        uHeightInfo: { value: heightInfo },
        uColor: { value: new Color(0.9, 0.93, 0.98) },
        uOpacity: { value: 0.16 },
      },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.drift = new Points(makeGeo(6000), this.driftMat);
    this.drift.frustumCulled = false;
    this.drift.renderOrder = 9;
  }

  /** Hava döngüsü: zamana göre yoğunluk. */
  static cycle(t: number): number {
    const T = W.calmAgainAt + 120;
    const u = t % T;
    let k: number;
    if (u < W.calmUntil) k = 0;
    else if (u < W.stormPeakAt) k = smoothstep(W.calmUntil, W.stormPeakAt, u);
    else if (u < W.stormHoldUntil) k = 1;
    else if (u < W.calmAgainAt) k = 1 - smoothstep(W.stormHoldUntil, W.calmAgainAt, u) * 0.75;
    else k = 0.25 * (1 - smoothstep(W.calmAgainAt, T, u));
    return W.minIntensity + (1 - W.minIntensity) * k;
  }

  update(dt: number, cam: Vector3, pixelScale: number): void {
    this.time += dt;
    this.cycleTime += dt;
    const target = Weather.cycle(this.cycleTime);
    this.intensity += (target - this.intensity) * clamp(dt * 0.5, 0, 1);
    const i = this.intensity;
    this.windAngle += Math.sin(this.time * 0.05) * dt * 0.04;
    this.windSpeed = W.windCalm + (W.windStorm - W.windCalm) * i * i;
    // Rüzgâr hamleleri
    const gust = 1 + 0.35 * Math.sin(this.time * 0.7) * Math.sin(this.time * 0.23 + 1.3);
    const ws = this.windSpeed * gust;
    this.wind.set(Math.sin(this.windAngle) * ws, 0, Math.cos(this.windAngle) * ws);
    this.driftOffset.addScaledVector(this.wind, dt);

    const fu = this.flakeMat.uniforms;
    fu.uCam.value.copy(cam);
    fu.uDrift.value.copy(this.driftOffset);
    fu.uTime.value = this.time;
    fu.uActive.value = clamp((0.18 + i * 0.82) * this.density, 0, 1);
    fu.uScale.value = 900 * pixelScale * (1 + i * 0.25);
    fu.uOpacity.value = 0.75 + i * 0.2;
    const du = this.driftMat.uniforms;
    du.uCam.value.copy(cam);
    du.uDrift.value.copy(this.driftOffset);
    du.uTime.value = this.time;
    du.uActive.value = smoothstep(0.35, 0.9, i) * this.density;
    du.uScale.value = 900 * pixelScale;
  }
}
