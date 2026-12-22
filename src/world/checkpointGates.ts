// Parkur kapıları: iki direk ve üstte numaralı pankart. Sıradaki kapı parlar, geçilenler söner.
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  SRGBColorSpace,
  type Scene,
} from 'three';
import type { Heightmap } from './heightmap.ts';
import type { Gate } from '../core/parkur.ts';

const POST_OFFSET = 5.6;
const POST_H = 3.6;

function bannerTexture(text: string, finish: boolean): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const g = c.getContext('2d')!;
  if (finish) {
    const sq = 24;
    for (let y = 0; y < c.height; y += sq)
      for (let x = 0; x < c.width; x += sq) {
        g.fillStyle = ((x + y) / sq) % 2 === 0 ? '#111' : '#f2f2f2';
        g.fillRect(x, y, sq, sq);
      }
    g.fillStyle = '#e8641c';
    g.fillRect(96, 14, 320, 68);
  } else {
    g.fillStyle = '#e8641c';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#1b1b1b';
    for (let x = -40; x < c.width; x += 64) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 24, 0);
      g.lineTo(x + 24 + 30, c.height);
      g.lineTo(x + 30, c.height);
      g.fill();
    }
    g.fillStyle = '#e8641c';
    g.fillRect(170, 12, 172, 72);
  }
  g.fillStyle = '#fff';
  g.font = finish ? '700 34px system-ui, sans-serif' : '700 54px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 256, 50);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

interface GateMesh {
  group: Group;
  mat: MeshStandardMaterial;
}

export class CheckpointGates {
  readonly root = new Group();
  private readonly meshes: GateMesh[] = [];
  private readonly postGeo = new CylinderGeometry(0.11, 0.14, POST_H, 8);
  private readonly bannerGeo = new BoxGeometry(POST_OFFSET * 2, 0.62, 0.05);
  private readonly postMat = new MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8 });

  /** gates: kontrol noktaları; start: başlangıç/bitiş kapısı (en sonda eklenir). */
  constructor(scene: Scene, hm: Heightmap, gates: Gate[], start: Gate) {
    const all = [...gates, start];
    for (let i = 0; i < all.length; i++) {
      const g = all[i];
      const finish = i === all.length - 1;
      const group = new Group();
      // Yanal yön (sağ): (dz, -dx)
      const rx = g.dz;
      const rz = -g.dx;
      let maxY = -Infinity;
      for (const side of [-1, 1]) {
        const px = g.x + rx * POST_OFFSET * side;
        const pz = g.z + rz * POST_OFFSET * side;
        const y = hm.height(px, pz);
        maxY = Math.max(maxY, y);
        const post = new Mesh(this.postGeo, this.postMat);
        post.position.set(px, y + POST_H / 2 - 0.3, pz);
        post.castShadow = true;
        group.add(post);
      }
      const mat = new MeshStandardMaterial({
        map: bannerTexture(finish ? 'BAŞLANGIÇ · BİTİŞ' : `KN ${i + 1}`, finish),
        roughness: 0.7,
        emissive: 0xffffff,
        emissiveMap: null,
        emissiveIntensity: 0,
      });
      mat.emissiveMap = mat.map;
      const banner = new Mesh(this.bannerGeo, mat);
      banner.position.set(g.x, maxY + POST_H - 0.55, g.z);
      banner.rotation.y = Math.atan2(rx, rz) + Math.PI / 2;
      banner.castShadow = true;
      group.add(banner);
      group.visible = false;
      this.root.add(group);
      this.meshes.push({ group, mat });
    }
    scene.add(this.root);
  }

  /** active: parkur açık mı; next: sıradaki kapı indeksi (gates.length = bitiş). time: titreşim için. */
  update(active: boolean, next: number, time: number): void {
    for (let i = 0; i < this.meshes.length; i++) {
      const m = this.meshes[i];
      m.group.visible = active;
      if (!active) continue;
      const isNext = i === next;
      const passed = i < next && i !== this.meshes.length - 1;
      m.mat.emissiveIntensity = isNext ? 0.55 + 0.35 * Math.sin(time * 5) : 0;
      m.mat.color.setScalar(passed ? 0.35 : 1);
    }
  }
}
