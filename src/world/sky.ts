// Gökyüzü kubbesi, alçak kış güneşi, soğuk ortam ışığı, araçla gelen gölge ve yansıma ortam haritası.
import {
  BackSide,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { ATMOSPHERE as A } from '../config.ts';
import { damp } from '../core/noise.ts';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform float uOvercast;
varying vec3 vDir;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float noise3(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 d = normalize(vDir);
  float h = max(d.y, 0.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  // Ufuk altı: sis rengine
  col = mix(col, uHorizon * 0.92, smoothstep(0.02, -0.12, d.y));
  float sd = max(dot(d, uSunDir), 0.0);
  // Güneş halesi ve diski
  col += uSunColor * (pow(sd, 6.0) * 0.18 + pow(sd, 64.0) * 0.5) * (1.0 - uOvercast * 0.85);
  col += uSunColor * smoothstep(0.9993, 0.9997, sd) * 12.0 * (1.0 - uOvercast);
  // İnce yüksek bulut
  float c = noise3(d * vec3(3.0, 9.0, 3.0) + vec3(0.0, 0.0, 0.0)) * 0.6 + noise3(d * 11.0) * 0.4;
  float cloud = smoothstep(0.45, 0.85, c) * smoothstep(0.02, 0.25, d.y);
  col = mix(col, uHorizon * 1.05 + uSunColor * pow(sd, 4.0) * 0.15, cloud * (0.12 + uOvercast * 0.8));
  // Kapalı hava: düz gri
  col = mix(col, uHorizon, uOvercast * 0.7);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Atmosphere {
  readonly sky: Mesh;
  readonly sun: DirectionalLight;
  readonly hemi: HemisphereLight;
  readonly fog: FogExp2;
  readonly sunDir = new Vector3();
  private readonly skyMat: ShaderMaterial;
  private readonly envScene = new Scene();
  private envTarget: WebGLRenderTarget | null = null;
  private pmrem: PMREMGenerator | null = null;
  private envTimer = 99;
  private lastEnvOvercast = -1;
  private readonly zenithClear = new Color(A.zenith);
  private readonly horizonClear = new Color(A.horizon);
  private readonly stormColor = new Color(A.stormColor);
  readonly horizon = new Color();
  private readonly tmp = new Color();
  private shadowSize = A.shadowSize;

  constructor() {
    const az = A.sunAzimuth;
    const el = A.sunElevation;
    this.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
    this.skyMat = new ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: {
        uSunDir: { value: this.sunDir },
        uZenith: { value: new Color(A.zenith) },
        uHorizon: { value: new Color(A.horizon) },
        uSunColor: { value: new Color(A.sunColor) },
        uOvercast: { value: 0 },
      },
      side: BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new Mesh(new SphereGeometry(3000, 48, 24), this.skyMat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    this.envScene.add(new Mesh(new SphereGeometry(100, 48, 24), this.skyMat));

    this.sun = new DirectionalLight(A.sunColor, A.sunIntensity);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(A.shadowMapSize, A.shadowMapSize);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -this.shadowSize / 2;
    sc.right = sc.top = this.shadowSize / 2;
    sc.near = 1;
    sc.far = 600;
    this.sun.shadow.bias = -0.00025;
    this.sun.shadow.normalBias = 0.04;
    this.hemi = new HemisphereLight(A.hemiSky, A.hemiGround, A.hemiIntensity);
    this.fog = new FogExp2(A.horizon, A.fogDensity);
    this.horizon.set(A.horizon);
  }

  setShadowResolution(size: number): void {
    if (this.sun.shadow.mapSize.x === size) return;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as never;
  }

  /** overcast 0..1: açık güneş → tipi. */
  update(renderer: WebGLRenderer, dt: number, focus: Vector3, overcast: number): Texture | null {
    const u = this.skyMat.uniforms;
    u.uOvercast.value = overcast;
    this.tmp.copy(this.zenithClear).lerp(this.stormColor, overcast * 0.85);
    (u.uZenith.value as Color).copy(this.tmp);
    this.horizon.copy(this.horizonClear).lerp(this.stormColor, overcast * 0.75);
    (u.uHorizon.value as Color).copy(this.horizon);
    this.fog.color.copy(this.horizon);
    const target = A.fogDensity + (A.fogDensityStorm - A.fogDensity) * overcast * overcast;
    this.fog.density += (target - this.fog.density) * damp(1, dt);
    this.sun.intensity = A.sunIntensity * (1 - overcast * 0.78);
    this.hemi.intensity = A.hemiIntensity * (1 + overcast * 0.35);

    // Gölge kamerası aracı takip eder; texel ızgarasına oturtulur (titreme olmasın)
    const texel = this.shadowSize / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx + this.sunDir.x * 250, focus.y + this.sunDir.y * 250, fz + this.sunDir.z * 250);
    this.sun.target.updateMatrixWorld();
    this.sky.position.copy(focus);

    // Ortam haritası: hava belirgin değişince yenile
    this.envTimer += dt;
    let env: Texture | null = null;
    if (this.envTimer > 4 && Math.abs(overcast - this.lastEnvOvercast) > 0.04) {
      this.envTimer = 0;
      this.lastEnvOvercast = overcast;
      if (!this.pmrem) this.pmrem = new PMREMGenerator(renderer);
      const old = this.envTarget;
      this.envTarget = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000);
      old?.dispose();
      env = this.envTarget.texture;
    }
    return env;
  }
}
