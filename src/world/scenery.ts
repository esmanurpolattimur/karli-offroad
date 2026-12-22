// Dere su yüzeyi ve harita dışındaki uzak dağ kuşağı.
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
} from 'three';
import { Simplex2, smoothstep } from '../core/noise.ts';
import type { Heightmap } from './heightmap.ts';
import type { Polyline } from './layout.ts';

export interface WaterUniforms {
  uTime: { value: number };
}

/** Dere boyunca şerit su yüzeyi: akışla hareket eden dalgacıklar, gökyüzü yansıması. */
export function buildCreekWater(creek: Polyline, bed: Float32Array, depth: number): { mesh: Mesh; uniforms: WaterUniforms } {
  const n = creek.x.length;
  const halfW = 5.5;
  const pos = new Float32Array(n * 2 * 3);
  const uv = new Float32Array(n * 2 * 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1);
    const b = Math.min(n - 1, i + 1);
    let tx = creek.x[b] - creek.x[a];
    let tz = creek.z[b] - creek.z[a];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const y = bed[i] + depth;
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? 1 : -1;
      const k = i * 2 + s;
      pos[k * 3] = creek.x[i] + tz * halfW * side;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = creek.z[i] - tx * halfW * side;
      uv[k * 2] = s;
      uv[k * 2 + 1] = creek.s[i];
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const uniforms: WaterUniforms = { uTime: { value: 0 } };
  const mat = new MeshStandardMaterial({ color: new Color(0.03, 0.05, 0.055), roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.86, side: DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vFlowUv;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvFlowUv = uv;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying vec2 vFlowUv;')
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #include <normal_fragment_maps>
        {
          vec2 p = vec2(vFlowUv.x * 11.0, vFlowUv.y - uTime * 1.4);
          float a = sin(p.y * 2.3 + sin(p.x * 1.7) * 1.5) + sin(p.y * 4.1 - p.x * 2.2 + uTime) * 0.5;
          float b = cos(p.y * 3.1 + p.x * 1.3) * 0.6;
          vec3 wn = normalize(vec3(a * 0.08, 1.0, b * 0.08));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`,
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        float edgeA = smoothstep(0.0, 0.25, vFlowUv.x) * smoothstep(1.0, 0.75, vFlowUv.x);
        diffuseColor.a *= mix(0.55, 1.0, edgeA);
        #include <opaque_fragment>`,
      );
  };
  const mesh = new Mesh(g, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 2;
  return { mesh, uniforms };
}

/** Harita kenarından ufka uzanan dağ kuşağı (çarpışmasız, sisli). */
export function buildBackdrop(hm: Heightmap, seed: number): Mesh {
  const noise = new Simplex2(seed + 777);
  const A = 320;
  const R = 40;
  const pos = new Float32Array(A * R * 3);
  const half = hm.half;
  for (let a = 0; a < A; a++) {
    const th = (a / A) * Math.PI * 2;
    const c = Math.cos(th);
    const s = Math.sin(th);
    const m = Math.max(Math.abs(c), Math.abs(s));
    const ex = (c / m) * half;
    const ez = (s / m) * half;
    const edgeH = hm.height(ex * 0.999, ez * 0.999);
    const inner = Math.hypot(ex, ez);
    for (let r = 0; r < R; r++) {
      const t = r / (R - 1);
      const rad = inner + (3200 - inner) * t * t;
      const x = c * rad;
      const z = s * rad;
      const ridge = 140 + 360 * noise.ridged(x / 800, z / 800, 4) + 40 * noise.fbm(x / 220, z / 220, 3);
      const rise = smoothstep(0, 0.08, t);
      const far = 1 - smoothstep(0.55, 1, t) * 0.7;
      const h = edgeH * (1 - rise) + Math.max(edgeH, ridge) * rise * far;
      const k = (a * R + r) * 3;
      pos[k] = x;
      pos[k + 1] = r === 0 ? edgeH - 2 : h;
      pos[k + 2] = z;
    }
  }
  const idx: number[] = [];
  for (let a = 0; a < A; a++) {
    const a2 = (a + 1) % A;
    for (let r = 0; r < R - 1; r++) {
      const i0 = a * R + r;
      const i1 = a2 * R + r;
      idx.push(i0, i1, i0 + 1, i1, i1 + 1, i0 + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Eğime göre kar / kaya
  const nrm = g.getAttribute('normal');
  const col = new Float32Array(A * R * 3);
  const snow = new Color(0.86, 0.89, 0.95);
  const rock = new Color(0.16, 0.16, 0.17);
  const cc = new Color();
  for (let i = 0; i < A * R; i++) {
    const ny = nrm.getY(i);
    const nn = noise.noise(pos[i * 3] / 40, pos[i * 3 + 2] / 40);
    cc.copy(rock).lerp(snow, smoothstep(0.35, 0.62, ny + nn * 0.15));
    col[i * 3] = cc.r;
    col[i * 3 + 1] = cc.g;
    col[i * 3 + 2] = cc.b;
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  // Uzak dağlar sisten daha az etkilensin (silüet görünsün)
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      /* glsl */ `
      #ifdef USE_FOG
        float fogFactorB = 1.0 - exp(- fogDensity * fogDensity * 0.22 * vFogDepth * vFogDepth);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, clamp(fogFactorB * 1.0, 0.0, 0.97));
      #endif`,
    );
  };
  const mesh = new Mesh(g, mat);
  mesh.frustumCulled = false;
  return mesh;
}
