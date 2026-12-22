// Yükseklik haritasından görsel arazi. Fizikle aynı veri ve aynı üçgenleme.
import { BufferAttribute, BufferGeometry, Mesh, type Material } from 'three';
import type { Heightmap } from './heightmap.ts';

export function buildTerrainGeometry(hm: Heightmap): BufferGeometry {
  const n = hm.n;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let ix = 0; ix < n; ix++) {
    for (let iz = 0; iz < n; iz++) {
      const k = ix * n + iz;
      pos[k * 3] = hm.worldX(ix);
      pos[k * 3 + 1] = hm.heights[k];
      pos[k * 3 + 2] = hm.worldZ(iz);
      uv[k * 2] = ix / hm.cells;
      uv[k * 2 + 1] = iz / hm.cells;
    }
  }
  const cells = hm.cells;
  const idx = new Uint32Array(cells * cells * 6);
  let o = 0;
  for (let ix = 0; ix < cells; ix++) {
    for (let iz = 0; iz < cells; iz++) {
      const a = ix * n + iz; // (x0,z0)
      const b = (ix + 1) * n + iz; // (x1,z0)
      const c = ix * n + iz + 1; // (x0,z1)
      const d = (ix + 1) * n + iz + 1; // (x1,z1)
      // Rapier köşegeni b–c; yukarı bakan sarım
      idx[o++] = a;
      idx[o++] = c;
      idx[o++] = b;
      idx[o++] = b;
      idx[o++] = c;
      idx[o++] = d;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(new BufferAttribute(idx, 1));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export function buildTerrainMesh(hm: Heightmap, material: Material): Mesh {
  const mesh = new Mesh(buildTerrainGeometry(hm), material);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}
