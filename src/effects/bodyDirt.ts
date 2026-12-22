// Araç gövdesi kirlenmesi ve kar birikimi (3. şahıs).
// Kir birikimlidir: önce çamurluk ve alt kısım, sonra kapılar. Derin sudan geçince kısmen temizlenir.
// Kar kaput ve tavanda birikir, hızda savrulur.
import type { MeshStandardMaterial } from 'three';
import { clamp } from '../core/noise.ts';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';
import type { VehicleMaterials } from '../vehicle/vehicleModel.ts';

const SHARED = {
  uDirtLow: { value: 0 },
  uDirtHigh: { value: 0 },
  uDirtWet: { value: 0 },
  uSnow: { value: 0 },
};

const NOISE = /* glsl */ `
  float bdHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float bdNoise(vec3 p) {
    vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(bdHash(i), bdHash(i + vec3(1, 0, 0)), f.x), mix(bdHash(i + vec3(0, 1, 0)), bdHash(i + vec3(1, 1, 0)), f.x), f.y),
               mix(mix(bdHash(i + vec3(0, 0, 1)), bdHash(i + vec3(1, 0, 1)), f.x), mix(bdHash(i + vec3(0, 1, 1)), bdHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
  }`;

/** mode 0: boyalı gövde (yükseklik ve çamurluğa bağlı), 1: siyah parçalar, 2: lastik. */
function patch(mat: MeshStandardMaterial, mode: number): void {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, SHARED);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBdLocal;\nvarying vec3 vBdNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBdLocal = position;\nvBdNormal = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vBdLocal;
        varying vec3 vBdNormal;
        uniform float uDirtLow;
        uniform float uDirtHigh;
        uniform float uDirtWet;
        uniform float uSnow;
        float bdDirt;
        float bdSnowMask;
        ${NOISE}`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 p = vBdLocal;
          float n = bdNoise(p * 7.0) * 0.6 + bdNoise(p * 23.0) * 0.4;
          float amount;
          ${
            mode === 0
              ? `float low = 1.0 - smoothstep(-0.62, 0.05, p.y);
          // Çamurluk çevresi: tekerlek merkezlerine yakınlık
          float fz = min(abs(p.z - 1.42), abs(p.z + 1.38));
          float fender = (1.0 - smoothstep(0.45, 1.0, length(vec2(fz, p.y + 0.78)))) ;
          float lowMask = clamp(low * 1.1 + fender * 0.8, 0.0, 1.0);
          // Kapılar (bel çizgisine kadar) tam, üst kısım (camlar, tavan, kaput üstü) yalnızca hafif sıçrama
          float doors = (1.0 - low) * (1.0 - smoothstep(-0.05, 0.25, p.y)) * (1.0 - smoothstep(0.5, 0.9, vBdNormal.y));
          amount = uDirtLow * lowMask + uDirtHigh * (doors * 0.95 + (1.0 - low) * 0.12);
          // Yukarı doğru seyrelen sıçrama lekeleri
          amount *= 0.55 + 0.9 * n;`
              : mode === 1
                ? `amount = clamp(uDirtLow * 1.1 * (0.6 + 0.8 * n), 0.0, 1.0);`
                : `amount = clamp(uDirtLow * 1.3 + 0.15, 0.0, 1.0) * (0.7 + 0.6 * n);`
          }
          bdDirt = smoothstep(0.3, 0.75, amount);
          vec3 wet = vec3(0.07, 0.045, 0.026);
          vec3 dry = vec3(0.32, 0.26, 0.19);
          vec3 dirtCol = mix(dry, wet, uDirtWet) * (0.8 + 0.4 * n);
          diffuseColor.rgb = mix(diffuseColor.rgb, dirtCol, bdDirt);
          // Kar: yukarı bakan yüzeylerde (kaput, tavan)
          bdSnowMask = ${mode === 0 ? 'smoothstep(0.7, 0.95, vBdNormal.y) * smoothstep(-0.05, 0.05, p.y) * smoothstep(0.25, 0.75, uSnow + (n - 0.5) * 0.5)' : '0.0'};
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.9, 0.95), bdSnowMask);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, mix(0.95, 0.35, uDirtWet), bdDirt);
        roughnessFactor = mix(roughnessFactor, 0.8, bdSnowMask);`,
      )
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - max(bdDirt, bdSnowMask);');
  };
  mat.needsUpdate = true;
}

export class BodyDirt {
  dirtLow = 0;
  dirtHigh = 0;
  wet = 0;
  snow = 0;

  constructor(m: VehicleMaterials) {
    patch(m.paint, 0);
    patch(m.trim, 1);
    patch(m.rubber, 2);
  }

  update(dt: number, v: VehiclePhysics, snowfall: number): void {
    let mudRate = 0;
    let wash = 0;
    for (const w of v.wheels) {
      if (!w.contact) continue;
      const W = w.surface.weights;
      const slip = Math.min(Math.abs(w.longSlip), 10);
      const gs = Math.abs(w.groundSpeed);
      mudRate += W[2] * (slip * 0.5 + gs * 0.08) + W[1] * gs * 0.01 + W[5] * gs * 0.02;
      // Derin su (batmış teker, hızla geçiş) yıkar
      wash += W[5] * Math.min(1, gs / 6) * (0.5 + w.sinkDepth * 4);
    }
    mudRate *= 0.25;
    this.dirtLow = clamp(this.dirtLow + mudRate * 0.03 * dt - wash * 0.06 * dt, 0, 1);
    // Alt kısım dolduktan sonra kapılara yükselir
    const spill = clamp((this.dirtLow - 0.45) / 0.55, 0, 1);
    this.dirtHigh = clamp(this.dirtHigh + mudRate * 0.012 * spill * dt - wash * 0.03 * dt, 0, 1);
    this.wet = clamp(this.wet + mudRate * 0.4 * dt + wash * 0.5 * dt - dt / 50, 0, 1);
    const sp = v.speedKmh;
    this.snow = clamp(this.snow + snowfall * 0.006 * dt * (sp < 35 ? 1 : 0.2) - Math.max(0, sp - 45) * 0.0012 * dt, 0, 1);
    SHARED.uDirtLow.value = this.dirtLow;
    SHARED.uDirtHigh.value = this.dirtHigh;
    SHARED.uDirtWet.value = this.wet;
    SHARED.uSnow.value = this.snow;
  }
}
