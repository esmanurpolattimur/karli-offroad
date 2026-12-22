// Arazi shader'ı: MeshStandardMaterial üzerine yüzey karışımı, eğime göre kaya/kar, kar parıltısı,
// ıslak çamur, su birikintisi yansıması, buz çatlakları ve tekerlek izi (çökme + renk).
// Aynı malzeme kodu iki mesh'te çalışır: tüm arazi ve aracın çevresindeki ince örgülü iz parçası.
import {
  DataTexture,
  FloatType,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  NearestFilter,
  RedFormat,
  RGBAFormat,
  UnsignedByteType,
  Vector2,
  Vector3,
  type Texture,
} from 'three';
import type { Heightmap } from './heightmap.ts';
import { CHANNELS, type SurfaceMap } from './surfaceMap.ts';
import type { DistanceField } from './layout.ts';

export interface TerrainUniforms {
  uSplatA: { value: Texture };
  uSplatB: { value: Texture };
  uHeight: { value: Texture };
  uHeightInfo: { value: Vector3 }; // (n, cell, half)
  uMapSize: { value: number };
  uTrackLocal: { value: Texture | null };
  uTrackLocalInfo: { value: Vector3 }; // (merkezX, merkezZ, boyut)
  uTrackGlobal: { value: Texture | null };
  uPatch: { value: Vector3 }; // (merkezX, merkezZ, yarı boyut)
  uSunDir: { value: Vector3 };
  uTime: { value: number };
  uSnowfall: { value: number };
  uWetness: { value: Vector2 };
}

/** trackDF: parkura işaretli yanal mesafe B.z kanalına yazılır (±6 m → 0..255). */
export function makeSplatTextures(sm: SurfaceMap, trackDF?: DistanceField): [DataTexture, DataTexture] {
  const r = sm.res;
  const a = new Uint8Array(r * r * 4);
  const b = new Uint8Array(r * r * 4);
  const w = sm.weights;
  for (let i = 0; i < r * r; i++) {
    const o = i * CHANNELS;
    a[i * 4] = w[o];
    a[i * 4 + 1] = w[o + 1];
    a[i * 4 + 2] = w[o + 2];
    a[i * 4 + 3] = w[o + 3];
    b[i * 4] = w[o + 4];
    b[i * 4 + 1] = w[o + 5];
    b[i * 4 + 2] = trackDF && trackDF.dist[i] < 6 ? Math.round((0.5 + (trackDF.dist[i] * trackDF.side[i]) / 12) * 255) : 0;
    b[i * 4 + 3] = 255;
  }
  const make = (data: Uint8Array) => {
    const t = new DataTexture(data, r, r, RGBAFormat, UnsignedByteType);
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  return [make(a), make(b)];
}

/** Yükseklik dokusu: texel (ix, iz). */
export function makeHeightTexture(hm: Heightmap): DataTexture {
  const n = hm.n;
  const d = new Float32Array(n * n);
  for (let ix = 0; ix < n; ix++) for (let iz = 0; iz < n; iz++) d[iz * n + ix] = hm.heights[ix * n + iz];
  const t = new DataTexture(d, n, n, RedFormat, FloatType);
  t.magFilter = NearestFilter;
  t.minFilter = NearestFilter;
  t.needsUpdate = true;
  return t;
}

const COMMON = /* glsl */ `
uniform sampler2D uSplatA;
uniform sampler2D uSplatB;
uniform sampler2D uTrackLocal;
uniform vec3 uTrackLocalInfo;
uniform sampler2D uTrackGlobal;
uniform float uMapSize;
uniform vec3 uPatch;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uSnowfall;
uniform vec2 uWetness;
varying vec3 vWorld;
varying vec3 vWorldNormal;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm3(vec2 p) {
  return 0.5 * vnoise(p) + 0.25 * vnoise(p * 2.03 + 7.1) + 0.125 * vnoise(p * 4.07 - 3.3);
}
`;

const VERT_HEAD = /* glsl */ `
uniform sampler2D uHeight;
uniform vec3 uHeightInfo;
uniform sampler2D uTrackLocal;
uniform vec3 uTrackLocalInfo;
uniform vec3 uPatch;
varying vec3 vWorld;
varying vec3 vWorldNormal;
#ifdef TERRAIN_PATCH
float hAt(int ix, int iz) {
  int n = int(uHeightInfo.x) - 1;
  return texelFetch(uHeight, ivec2(clamp(ix, 0, n), clamp(iz, 0, n)), 0).r;
}
// Rapier ile aynı üçgenleme: köşegen (x1,z0)-(x0,z1)
float terrainHeight(vec2 p) {
  float cell = uHeightInfo.y;
  vec2 f = (p + uHeightInfo.z) / cell;
  vec2 i = floor(f);
  vec2 t = f - i;
  int ix = int(i.x);
  int iz = int(i.y);
  float h00 = hAt(ix, iz);
  float h10 = hAt(ix + 1, iz);
  float h01 = hAt(ix, iz + 1);
  if (t.x + t.y <= 1.0) return h00 + (h10 - h00) * t.x + (h01 - h00) * t.y;
  float h11 = hAt(ix + 1, iz + 1);
  return h11 + (h01 - h11) * (1.0 - t.x) + (h10 - h11) * (1.0 - t.y);
}
#endif
`;

export function createTerrainMaterial(sm: SurfaceMap, hm: Heightmap, patch: boolean, shared?: TerrainUniforms, trackDF?: DistanceField): { material: MeshStandardMaterial; uniforms: TerrainUniforms } {
  let uniforms: TerrainUniforms;
  if (shared) uniforms = shared;
  else {
    const [a, b] = makeSplatTextures(sm, trackDF);
    uniforms = {
      uSplatA: { value: a },
      uSplatB: { value: b },
      uHeight: { value: makeHeightTexture(hm) },
      uHeightInfo: { value: new Vector3(hm.n, hm.cell, hm.half) },
      uMapSize: { value: hm.size },
      uTrackLocal: { value: null },
      uTrackLocalInfo: { value: new Vector3(0, 0, 64) },
      uTrackGlobal: { value: null },
      uPatch: { value: new Vector3(0, 0, 40) },
      uSunDir: { value: new Vector3(0, 1, 0) },
      uTime: { value: 0 },
      uSnowfall: { value: 0 },
      uWetness: { value: new Vector2(0, 0) },
    };
  }
  const material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 });
  if (!patch) {
    material.polygonOffset = true;
    material.polygonOffsetFactor = 1;
    material.polygonOffsetUnits = 2;
  }
  material.defines = patch ? { TERRAIN_PATCH: '' } : {};
  material.customProgramCacheKey = () => (patch ? 'terrain-patch' : 'terrain-main');
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VERT_HEAD + shader.vertexShader
      .replace(
        '#include <beginnormal_vertex>',
        /* glsl */ `
        vec3 objectNormal = vec3(normal);
        #ifdef TERRAIN_PATCH
        {
          vec2 pp = position.xz + uPatch.xy;
          float e = uHeightInfo.y;
          objectNormal = normalize(vec3(terrainHeight(pp - vec2(e, 0.0)) - terrainHeight(pp + vec2(e, 0.0)), 2.0 * e,
                                        terrainHeight(pp - vec2(0.0, e)) - terrainHeight(pp + vec2(0.0, e))));
        }
        #endif
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3(tangent.xyz);
        #endif
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        vec3 transformed = vec3(position);
        #ifdef TERRAIN_PATCH
          transformed.x += uPatch.x;
          transformed.z += uPatch.y;
          transformed.y = terrainHeight(transformed.xz);
          vec2 tuv = (transformed.xz - uTrackLocalInfo.xy) / uTrackLocalInfo.z + 0.5;
          if (all(greaterThan(tuv, vec2(0.0))) && all(lessThan(tuv, vec2(1.0)))) {
            vec4 tr = texture2D(uTrackLocal, tuv);
            transformed.y -= tr.r * 0.42;
          }
        #endif
        `,
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        #include <worldpos_vertex>
        vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        `,
      );
    shader.fragmentShader = COMMON + shader.fragmentShader
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `
        #include <clipping_planes_fragment>
        #ifndef TERRAIN_PATCH
          vec2 pd = abs(vWorld.xz - uPatch.xy);
          if (max(pd.x, pd.y) < uPatch.z - 1.5) discard;
        #endif
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        vec2 suv = (vWorld.xz + uMapSize * 0.5) / uMapSize;
        vec4 sa = texture2D(uSplatA, suv);
        vec4 sb = texture2D(uSplatB, suv);
        // Ayrıntı gürültüsüyle kenarları kır
        float dn = fbm3(vWorld.xz * 0.35);
        float dn2 = fbm3(vWorld.xz * 2.7);
        float wPacked = sa.r;
        float wDeep = sa.g;
        float wMud = sa.b * smoothstep(0.15, 0.55, sa.b + (dn - 0.5) * 0.6);
        float wIce = sa.a;
        float wRock = sb.r;
        float wWater = sb.g * smoothstep(0.25, 0.6, sb.g + (dn2 - 0.5) * 0.35);
        // Eğim: dik yerde kaya, düz kayada çatlaklarda kar
        float slope = 1.0 - clamp(vWorldNormal.y, 0.0, 1.0);
        float slopeRock = smoothstep(0.16, 0.32, slope + (dn - 0.5) * 0.18);
        wRock = max(wRock, slopeRock);
        float snowOnRock = (1.0 - smoothstep(0.06, 0.22, slope)) * smoothstep(0.5, 0.75, dn2) * smoothstep(0.35, 0.6, dn);
        float total = wPacked + wDeep + wMud + wIce + wRock + wWater + 1e-4;

        // Tekerlek izi: yerel (ince) ve global (kalıcı, kaba) haritalar
        vec4 trk = vec4(0.0);
        vec2 luv = (vWorld.xz - uTrackLocalInfo.xy) / uTrackLocalInfo.z + 0.5;
        float inLocal = step(0.0, luv.x) * step(luv.x, 1.0) * step(0.0, luv.y) * step(luv.y, 1.0);
        vec4 tg = texture2D(uTrackGlobal, suv);
        trk = tg;
        if (inLocal > 0.5) { trk = max(texture2D(uTrackLocal, luv), tg * 0.85); }
        float rut = clamp(trk.r * 3.0 + trk.b, 0.0, 1.0);
        // Parkurdaki eski tekerlek yolları (işaretli yanal mesafe)
        float lat = (sb.b - 0.5) * 12.0;
        float onRoad = step(0.004, sb.b) * (1.0 - smoothstep(4.5, 5.8, abs(lat)));
        float latW = lat + (vnoise(vWorld.xz * 0.08) - 0.5) * 0.7;
        float lanes = 1.0 - smoothstep(0.12, 0.3, abs(abs(latW) - 0.86));
        lanes *= 0.55 + 0.45 * vnoise(vWorld.xz * vec2(0.9, 0.9));
        float oldRut = lanes * onRoad;

        vec3 cPacked = mix(vec3(0.62, 0.67, 0.75), vec3(0.73, 0.77, 0.84), dn2);
        vec3 cDeep = mix(vec3(0.80, 0.84, 0.91), vec3(0.88, 0.91, 0.96), dn);
        vec3 cMud = mix(vec3(0.11, 0.062, 0.03), vec3(0.24, 0.145, 0.07), smoothstep(0.25, 0.85, dn2) * (1.0 - sa.b * 0.45));
        vec3 cIce = mix(vec3(0.30, 0.44, 0.54), vec3(0.55, 0.66, 0.74), smoothstep(0.35, 0.7, dn));
        // Buz çatlakları
        float crack = 1.0 - smoothstep(0.0, 0.025, abs(vnoise(vWorld.xz * 0.45) - 0.5)) ;
        crack = max(crack, 1.0 - smoothstep(0.0, 0.02, abs(vnoise(vWorld.xz * 1.3 + 5.0) - 0.5)) * 0.6);
        cIce = mix(cIce, vec3(0.75, 0.82, 0.88), crack * 0.7);
        cIce = mix(cIce, cDeep, smoothstep(0.55, 0.75, fbm3(vWorld.xz * 0.12)) * 0.8);
        vec3 cRock = mix(vec3(0.085, 0.075, 0.065), vec3(0.24, 0.21, 0.175), fbm3(vWorld.xz * vec2(0.6, 2.4) + vWorld.y * 0.3));
        cRock = mix(cRock, cDeep, snowOnRock * 0.6);
        vec3 cWater = vec3(0.035, 0.028, 0.02);

        vec3 col = (cPacked * wPacked + cDeep * wDeep + cMud * wMud + cIce * wIce + cRock * wRock + cWater * wWater) / total;
        // İz: karda sıkışmış mavimsi gri oluk, çamurda koyu ıslak, taşınan çamur kahverengi
        float snowAmt = (wPacked + wDeep) / total;
        col = mix(col, col * vec3(0.66, 0.70, 0.79), rut * snowAmt);
        col = mix(col, col * vec3(0.80, 0.80, 0.80) + vec3(0.03, 0.022, 0.012), oldRut * snowAmt * 0.9);
        rut = max(rut, oldRut * 0.6);
        col = mix(col, vec3(0.09, 0.065, 0.045), trk.g * 0.85);
        col = mix(col, col * 0.55, rut * (wMud / total));
        diffuseColor.rgb = col;
        float terrainWetMud = wMud / total;
        float terrainWater = wWater / total;
        float terrainIce = wIce / total;
        float terrainSnow = snowAmt;
        float terrainRut = rut;
        vec2 trackGrad = vec2(0.0);
        if (inLocal > 0.5) {
          // Oluk eğimi (m/m): derinlik 0,42 m ölçekli, iki texel aralık
          float e = 1.5 / 1024.0;
          float meters = 2.0 * e * uTrackLocalInfo.z;
          trackGrad = vec2(
            texture2D(uTrackLocal, luv + vec2(e, 0.0)).r - texture2D(uTrackLocal, luv - vec2(e, 0.0)).r,
            texture2D(uTrackLocal, luv + vec2(0.0, e)).r - texture2D(uTrackLocal, luv - vec2(0.0, e)).r
          ) * 0.42 / meters;
        }
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        #include <roughnessmap_fragment>
        roughnessFactor = 0.9 - terrainSnow * 0.08 + (1.0 - terrainSnow) * 0.06;
        roughnessFactor = mix(roughnessFactor, mix(0.62, 0.4, smoothstep(0.5, 0.95, terrainWetMud)), terrainWetMud);
        roughnessFactor = mix(roughnessFactor, 0.12, terrainIce * (1.0 - smoothstep(0.55, 0.75, fbm3(vWorld.xz * 0.12))));
        roughnessFactor = mix(roughnessFactor, 0.035, terrainWater);
        roughnessFactor = mix(roughnessFactor, 0.24, terrainRut * terrainWetMud);
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        {
          // Ayrıntı normali: kar dalgaları, çamur topakları, kaya pürüzü; su düz kalır
          float s = 0.6;
          vec2 p = vWorld.xz;
          float n0 = fbm3(p * 1.6);
          float nx = fbm3((p + vec2(0.05, 0.0)) * 1.6);
          float nz = fbm3((p + vec2(0.0, 0.05)) * 1.6);
          float amp = (0.35 * terrainSnow + 0.9 * terrainWetMud + 0.25 * terrainIce) * (1.0 - terrainWater);
          vec3 wn = normalize(vWorldNormal + vec3(-(nx - n0), 0.0, -(nz - n0)) * amp * 20.0 * s);
          // Oluk kenarları: derinlik arttıkça yüzey aşağı eğilir (dünya eğimi + abartı)
          wn = normalize(wn + vec3(trackGrad.x, 0.0, trackGrad.y) * 2.5);
          // Su yüzeyinde hafif dalgacık
          float rip = sin(dot(p, vec2(3.1, 1.7)) + uTime * 2.0) * 0.5 + sin(dot(p, vec2(-1.3, 2.9)) + uTime * 1.6) * 0.5;
          wn = normalize(wn + vec3(rip * 0.012, 0.0, rip * 0.01) * terrainWater);
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }
        `,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `
        #include <emissivemap_fragment>
        {
          // Kar parıltısı: rastgele yönlü kristal yüzeyler güneşi göze yansıttığında
          vec2 cellP = floor(vWorld.xz * 22.0);
          float h = hash12(cellP);
          if (h > 0.93) {
            vec3 facet = normalize(vec3(hash12(cellP + 1.7) - 0.5, 1.2, hash12(cellP + 3.1) - 0.5));
            vec3 V = normalize(cameraPosition - vWorld);
            vec3 Hh = normalize(V + uSunDir);
            float g = pow(max(dot(facet, Hh), 0.0), 220.0);
            float dist = length(cameraPosition - vWorld);
            totalEmissiveRadiance += vec3(1.0, 0.97, 0.9) * g * 6.0 * terrainSnow * (1.0 - terrainRut) * smoothstep(60.0, 8.0, dist) * (1.0 - uSnowfall * 0.7) * step(0.0, uSunDir.y);
          }
        }
        `,
      );
  };
  return { material, uniforms };
}
