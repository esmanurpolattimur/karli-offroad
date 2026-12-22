// Özgün köşeli 4x4: tamamen kodla üretilir. Gövde yerel ekseni: +Z ileri, +Y yukarı, +X sol.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Shape,
  SpotLight,
  TorusGeometry,
  Vector3,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEHICLE as V } from '../config.ts';

export const BODY = {
  halfWidth: 0.93,
  beltY: 0.04,
  roofY: 0.72,
  /** Ön cam alt ve üst kenarı (z, y) */
  windshieldBase: [0.93, 0.05] as [number, number],
  windshieldTop: [0.48, 0.7] as [number, number],
  rearZ: -2.2,
  frontZ: 2.24,
  bPillarZ: -0.36,
  cPillarZ: -1.32,
};

export interface VehicleMaterials {
  paint: MeshStandardMaterial;
  trim: MeshStandardMaterial;
  metal: MeshStandardMaterial;
  rubber: MeshStandardMaterial;
  rim: MeshStandardMaterial;
  glass: MeshStandardMaterial;
  lamp: MeshStandardMaterial;
  tail: MeshStandardMaterial;
}

export function makeMaterials(): VehicleMaterials {
  return {
    paint: new MeshStandardMaterial({ color: 0xb4541c, roughness: 0.42, metalness: 0.25 }),
    trim: new MeshStandardMaterial({ color: 0x18191b, roughness: 0.75, metalness: 0.05 }),
    metal: new MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.45, metalness: 0.8 }),
    rubber: new MeshStandardMaterial({ color: 0x141414, roughness: 0.92 }),
    rim: new MeshStandardMaterial({ color: 0x2c2e30, roughness: 0.5, metalness: 0.6 }),
    glass: new MeshStandardMaterial({ color: 0x9fb2c0, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.22, side: DoubleSide, depthWrite: false }),
    lamp: new MeshStandardMaterial({ color: 0xdde6ee, roughness: 0.1, metalness: 0.3, emissive: 0xfff3dc, emissiveIntensity: 0 }),
    tail: new MeshStandardMaterial({ color: 0x5a0d0a, roughness: 0.3, emissive: 0xff2a10, emissiveIntensity: 0.15 }),
  };
}

const up = new Vector3(0, 1, 0);

/** İki nokta arasında dikdörtgen kesitli çubuk. */
export function barBetween(a: Vector3, b: Vector3, w: number, d: number): BufferGeometry {
  const len = a.distanceTo(b);
  const g = new BoxGeometry(w, len, d);
  const dir = b.clone().sub(a).normalize();
  const q = new Quaternion().setFromUnitVectors(up, dir);
  g.applyQuaternion(q);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

/** İki nokta arasında boru. */
export function tubeBetween(a: Vector3, b: Vector3, r: number, seg = 8): BufferGeometry {
  const len = a.distanceTo(b);
  const g = new CylinderGeometry(r, r, len, seg, 1);
  const q = new Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize());
  g.applyQuaternion(q);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return g;
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

/** Dörtgen düzlem (cam): köşeler sırayla, UV 0..1. */
export function quad(p0: Vector3, p1: Vector3, p2: Vector3, p3: Vector3): BufferGeometry {
  const g = new BufferGeometry();
  const pos = new Float32Array([p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z]);
  // p0 sol alt, p1 sağ alt, p2 sağ üst, p3 sol üst (dışarıdan bakışa göre)
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}

function stripUv(geos: BufferGeometry[]): BufferGeometry[] {
  return geos.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (!n.getAttribute('uv')) n.setAttribute('uv', new BufferAttribute(new Float32Array(n.getAttribute('position').count * 2), 2));
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    return n;
  });
}

function merged(geos: BufferGeometry[]): BufferGeometry {
  const g = mergeGeometries(stripUv(geos));
  g.computeBoundingSphere();
  return g;
}

const ARCH_R = 0.56;
const ARCH_Y = -0.78;
const BOTTOM_Y = -0.6;
const FLOOR_Y = -0.42;
const FIREWALL_Z = 0.8;
const ARCH_A = Math.asin((BOTTOM_Y - ARCH_Y) / ARCH_R);

/** Alt kenar: arkadan öne, iki tekerlek kemeriyle. */
function bottomWithArches(s: Shape, frontEndZ: number): void {
  const wf = V.wheelBaseFront;
  const wr = V.wheelBaseRear;
  const dx = Math.cos(ARCH_A) * ARCH_R;
  s.moveTo(BODY.rearZ, BOTTOM_Y);
  s.lineTo(wr - dx, BOTTOM_Y);
  s.absarc(wr, ARCH_Y, ARCH_R, Math.PI - ARCH_A, ARCH_A, true);
  if (frontEndZ < wf - dx) {
    s.lineTo(frontEndZ, BOTTOM_Y);
    return;
  }
  s.lineTo(wf - dx, BOTTOM_Y);
  s.absarc(wf, ARCH_Y, ARCH_R, Math.PI - ARCH_A, ARCH_A, true);
  s.lineTo(frontEndZ - 0.12, BOTTOM_Y);
}

/** Şekil düzlemindeki (z, y) profili X boyunca çıkar; x0..x1 arasına yerleştir. */
function extrudeX(shape: Shape, x0: number, x1: number): BufferGeometry {
  const depth = x1 - x0;
  const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 10 });
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, pos.getZ(i) + x0, pos.getY(i), pos.getX(i));
  // Eksen değişimi yönü çevirdi: üçgenleri ters sar
  const idx = g.index;
  if (idx) {
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, a);
    }
  } else {
    const n = pos.count;
    for (let i = 0; i < n; i += 3) {
      const ax = pos.getX(i + 1), ay = pos.getY(i + 1), az = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, ax, ay, az);
    }
    const uv = g.getAttribute('uv');
    for (let i = 0; i < n; i += 3) {
      const u = uv.getX(i + 1), v = uv.getY(i + 1);
      uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
      uv.setXY(i + 2, u, v);
    }
  }
  g.computeVertexNormals();
  return g;
}

/** Alt gövde: motor bölümü dolu, kabin bölümü içi boş (taban + yan sacklar + arka bagaj tabanı). */
function lowerBodyGeometry(): BufferGeometry[] {
  const hw = BODY.halfWidth;
  // Çekirdek: motor bloğu + kabin tabanı + arka tekerlek havuzu
  const core = new Shape();
  bottomWithArches(core, BODY.frontZ);
  core.lineTo(BODY.frontZ, -0.42);
  core.lineTo(BODY.frontZ, -0.12);
  core.lineTo(2.16, -0.02);
  core.lineTo(BODY.windshieldBase[0] + 0.02, BODY.beltY + 0.03);
  core.lineTo(FIREWALL_Z, FLOOR_Y + 0.08);
  core.lineTo(FIREWALL_Z - 0.1, FLOOR_Y);
  core.lineTo(V.wheelBaseRear + 0.66, FLOOR_Y);
  core.lineTo(V.wheelBaseRear + 0.6, -0.05);
  core.lineTo(BODY.rearZ, -0.05);
  core.lineTo(BODY.rearZ, BOTTOM_Y);
  const coreGeo = extrudeX(core, -(hw - 0.015), hw - 0.015);
  // Yan saclar (kapılar): kabin boyunca, kemer çizgisine kadar
  const skin = new Shape();
  bottomWithArches(skin, 0.98);
  skin.lineTo(0.98, -0.1);
  skin.lineTo(BODY.windshieldBase[0] + 0.02, BODY.beltY + 0.03);
  skin.lineTo(BODY.rearZ + 0.02, BODY.beltY);
  skin.lineTo(BODY.rearZ, BODY.beltY - 0.04);
  skin.lineTo(BODY.rearZ, BOTTOM_Y);
  const t = 0.05;
  const parts = [coreGeo, extrudeX(skin, hw - t, hw), extrudeX(skin, -hw, -hw + t)];
  // Arka kapı alt paneli
  parts.push(box(hw * 2 - 0.02, BODY.beltY + 0.05, 0.05, 0, (BODY.beltY - 0.05) / 2, BODY.rearZ + 0.025));
  return parts;
}

function tireGeometry(): BufferGeometry {
  const r = V.wheelRadius;
  const w = V.wheelWidth;
  const parts: BufferGeometry[] = [];
  const core = new CylinderGeometry(r - 0.035, r - 0.035, w, 32, 1);
  core.rotateZ(Math.PI / 2);
  parts.push(core);
  // Yanaklar: yuvarlatılmış kenar
  for (const s of [-1, 1]) {
    const t = new TorusGeometry(r - 0.06, 0.05, 6, 32);
    t.rotateY(Math.PI / 2);
    t.translate((s * w) / 2 - s * 0.03, 0, 0);
    parts.push(t);
  }
  // Diş blokları (çapraz, iki sıra)
  const n = 26;
  for (let i = 0; i < n; i++) {
    for (const side of [-1, 1]) {
      const a = ((i + (side > 0 ? 0.5 : 0)) / n) * Math.PI * 2;
      const b = new BoxGeometry(w * 0.44, 0.045, 0.085);
      b.rotateX(-a);
      const rr = r - 0.018;
      b.translate(side * w * 0.22, Math.cos(a) * rr, Math.sin(a) * rr);
      parts.push(b);
    }
  }
  return merged(parts);
}

function rimGeometry(): BufferGeometry {
  const w = V.wheelWidth;
  const parts: BufferGeometry[] = [];
  const disc = new CylinderGeometry(0.25, 0.25, w * 0.7, 24, 1);
  disc.rotateZ(Math.PI / 2);
  parts.push(disc);
  const hub = new CylinderGeometry(0.07, 0.08, w * 0.85, 10);
  hub.rotateZ(Math.PI / 2);
  parts.push(hub);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const sp = new BoxGeometry(0.035, 0.2, 0.05);
    sp.translate(0, 0.13, 0);
    sp.rotateX(a);
    sp.translate(w * 0.37, 0, 0);
    parts.push(sp);
  }
  return merged(parts);
}

export interface WheelVisual {
  steer: Object3D;
  spin: Object3D;
}

export class VehicleModel {
  readonly root = new Group();
  readonly body = new Group();
  readonly materials: VehicleMaterials;
  readonly wheels: WheelVisual[] = [];
  readonly windshield: Mesh;
  /** Sürücü tarafı yan cam (G ile iner) */
  readonly driverWindow: Mesh;
  readonly driverWindowClosedY: number;
  readonly headlights: SpotLight[] = [];
  readonly paintMeshes: Mesh[] = [];

  constructor() {
    const M = (this.materials = makeMaterials());
    const hw = BODY.halfWidth;
    const add = (g: BufferGeometry, m: Material, shadow = true) => {
      const mesh = new Mesh(g, m);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      this.body.add(mesh);
      return mesh;
    };

    // --- Boyalı gövde: alt gövde + direkler + tavan ---
    const wb = new Vector3(hw - 0.06, BODY.windshieldBase[1], BODY.windshieldBase[0]);
    const wt = new Vector3(hw - 0.1, BODY.windshieldTop[1], BODY.windshieldTop[0]);
    const paintParts: BufferGeometry[] = lowerBodyGeometry();
    for (const s of [1, -1]) {
      // A direği
      paintParts.push(barBetween(new Vector3(s * wb.x, wb.y, wb.z), new Vector3(s * wt.x, wt.y, wt.z), 0.07, 0.07));
      // B, C, D direkleri
      for (const z of [BODY.bPillarZ, BODY.cPillarZ]) paintParts.push(box(0.06, BODY.roofY - BODY.beltY, 0.09, s * (hw - 0.08), (BODY.roofY + BODY.beltY) / 2, z));
      paintParts.push(box(0.07, BODY.roofY - BODY.beltY, 0.12, s * (hw - 0.08), (BODY.roofY + BODY.beltY) / 2, BODY.rearZ + 0.06));
      // Tavan kenarı
      paintParts.push(barBetween(new Vector3(s * (hw - 0.1), BODY.roofY, BODY.windshieldTop[0]), new Vector3(s * (hw - 0.08), BODY.roofY, BODY.rearZ + 0.02), 0.08, 0.06));
    }
    // Tavan paneli ve ön cam üst traversi
    paintParts.push(box(hw * 2 - 0.16, 0.05, BODY.windshieldTop[0] - BODY.rearZ - 0.04, 0, BODY.roofY + 0.01, (BODY.windshieldTop[0] + BODY.rearZ) / 2));
    paintParts.push(box(hw * 2 - 0.18, 0.06, 0.08, 0, BODY.windshieldTop[1] + 0.01, BODY.windshieldTop[0] + 0.02));
    // Arka kapı alt traversi ve arka cam üstü
    paintParts.push(box(hw * 2 - 0.16, 0.08, 0.06, 0, BODY.roofY - 0.04, BODY.rearZ + 0.03));
    const paint = add(merged(paintParts), M.paint);
    this.paintMeshes.push(paint);

    // --- Siyah plastik / metal parçalar ---
    const trim: BufferGeometry[] = [];
    // Çamurluk genişletmeleri (kemer çevresi)
    for (const wz of [V.wheelBaseFront, V.wheelBaseRear]) {
      for (const s of [1, -1]) {
        // Kemer çevresinde dış çamurluk dodik (torus ZY düzlemine döndürülür)
        const g = new TorusGeometry(ARCH_R + 0.03, 0.05, 4, 16, Math.PI - 2 * ARCH_A);
        g.rotateZ(ARCH_A);
        g.rotateY(Math.PI / 2);
        g.scale(1.6, 1, 1);
        g.translate(s * (hw + 0.02), ARCH_Y, wz);
        trim.push(g);
      }
    }
    // Kapı aralıkları ve kolları (ince koyu çizgiler)
    for (const s of [1, -1]) {
      for (const z of [BODY.windshieldBase[0] - 0.02, BODY.bPillarZ, BODY.cPillarZ + 0.04]) trim.push(box(0.012, 0.6, 0.012, s * (hw + 0.002), -0.26, z));
      for (const z of [BODY.bPillarZ + 0.2, BODY.cPillarZ + 0.24]) trim.push(box(0.03, 0.025, 0.14, s * (hw + 0.012), -0.06, z));
    }
    // Tamponlar ve alt koruma
    trim.push(box(hw * 2 + 0.06, 0.2, 0.16, 0, -0.48, BODY.frontZ + 0.08));
    trim.push(box(hw * 2 + 0.02, 0.2, 0.14, 0, -0.5, BODY.rearZ - 0.07));
    trim.push(box(1.2, 0.04, 0.9, 0, -0.64, 1.75));
    // Izgara
    trim.push(box(1.0, 0.26, 0.04, 0, -0.17, BODY.frontZ + 0.01));
    // Basamaklar
    for (const s of [1, -1]) trim.push(box(0.16, 0.05, 1.6, s * (hw + 0.06), -0.6, 0.0));
    // Ayna kolları ve kafaları
    for (const s of [1, -1]) {
      trim.push(box(0.16, 0.03, 0.04, s * (hw + 0.05), 0.12, 0.8));
      trim.push(box(0.05, 0.16, 0.2, s * (hw + 0.14), 0.16, 0.78));
    }
    const mirrorGlass = new MeshStandardMaterial({ color: 0xc8d0d8, roughness: 0.02, metalness: 1 });
    for (const s of [1, -1]) {
      const mg = new Mesh(new PlaneGeometry(0.17, 0.13), mirrorGlass);
      mg.position.set(s * (hw + 0.14), 0.16, 0.677);
      mg.rotation.y = Math.PI;
      this.body.add(mg);
    }
    // Silecek kolları (dinlenme konumu)
    for (const x of [0.38, -0.25]) trim.push(barBetween(new Vector3(x, 0.07, 0.95), new Vector3(x - 0.5, 0.09, 0.97), 0.02, 0.015));
    add(merged(trim), M.trim);
    // Çamurluk içi (koyu astar): kemer boyunca açık yarım silindir, içten görülür
    const liners: BufferGeometry[] = [];
    for (const wz of [V.wheelBaseFront, V.wheelBaseRear]) {
      const liner = new CylinderGeometry(ARCH_R - 0.01, ARCH_R - 0.01, hw * 2 - 0.04, 16, 1, true, ARCH_A, Math.PI - 2 * ARCH_A);
      liner.rotateZ(Math.PI / 2);
      liner.translate(0, ARCH_Y, wz);
      liners.push(liner);
    }
    add(merged(liners), new MeshStandardMaterial({ color: 0x121212, roughness: 0.95, side: DoubleSide }));

    const metal: BufferGeometry[] = [];
    // Ön koruma borusu
    const bb = [new Vector3(0.78, -0.42, 2.36), new Vector3(0.78, 0.02, 2.36), new Vector3(-0.78, 0.02, 2.36), new Vector3(-0.78, -0.42, 2.36)];
    for (let i = 0; i < 3; i++) metal.push(tubeBetween(bb[i], bb[i + 1], 0.035));
    metal.push(tubeBetween(new Vector3(0.3, -0.42, 2.37), new Vector3(0.3, -0.02, 2.37), 0.03));
    metal.push(tubeBetween(new Vector3(-0.3, -0.42, 2.37), new Vector3(-0.3, -0.02, 2.37), 0.03));
    // Tavan barı
    for (const s of [1, -1]) metal.push(tubeBetween(new Vector3(s * 0.72, BODY.roofY + 0.12, 0.3), new Vector3(s * 0.72, BODY.roofY + 0.12, -1.95), 0.022));
    for (let z = 0.3; z >= -1.95; z -= 0.45) metal.push(tubeBetween(new Vector3(0.72, BODY.roofY + 0.12, z), new Vector3(-0.72, BODY.roofY + 0.12, z), 0.018));
    for (const s of [1, -1]) for (const z of [0.3, -1.95]) metal.push(tubeBetween(new Vector3(s * 0.72, BODY.roofY + 0.03, z), new Vector3(s * 0.72, BODY.roofY + 0.12, z), 0.02));
    // Şnorkel (sağ ön, A direği boyunca)
    metal.push(tubeBetween(new Vector3(-(hw + 0.05), -0.25, 1.2), new Vector3(-(hw + 0.05), 0.08, 1.08), 0.05));
    metal.push(tubeBetween(new Vector3(-(hw + 0.05), 0.08, 1.08), new Vector3(-(hw - 0.02), BODY.roofY + 0.06, 0.55), 0.05));
    add(merged(metal), M.metal);

    // Yedek teker (arka kapıda)
    const spare = new Mesh(tireGeometry(), M.rubber);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0, 0.0, BODY.rearZ - 0.2);
    spare.castShadow = true;
    this.body.add(spare);

    // Farlar ve stop lambaları
    const lampGeo = new CylinderGeometry(0.11, 0.11, 0.06, 18);
    lampGeo.rotateX(Math.PI / 2);
    for (const s of [1, -1]) {
      const l = new Mesh(lampGeo, M.lamp);
      l.position.set(s * 0.68, -0.15, BODY.frontZ + 0.02);
      this.body.add(l);
      const tl = new Mesh(new BoxGeometry(0.12, 0.26, 0.04), M.tail);
      tl.position.set(s * (hw - 0.04), -0.22, BODY.rearZ - 0.02);
      this.body.add(tl);
      const spot = new SpotLight(0xfff1dd, 0, 90, 0.42, 0.45, 1.6);
      spot.position.set(s * 0.68, -0.15, BODY.frontZ + 0.1);
      spot.target.position.set(s * 0.3, -1.6, BODY.frontZ + 22);
      this.body.add(spot, spot.target);
      this.headlights.push(spot);
    }

    // --- Camlar ---
    const glassInset = 0.02;
    this.windshield = new Mesh(
      quad(
        new Vector3(-(wb.x - 0.03), wb.y + 0.02, wb.z - 0.01),
        new Vector3(wb.x - 0.03, wb.y + 0.02, wb.z - 0.01),
        new Vector3(wt.x - 0.03, wt.y - 0.03, wt.z + 0.01),
        new Vector3(-(wt.x - 0.03), wt.y - 0.03, wt.z + 0.01),
      ),
      M.glass,
    );
    this.windshield.renderOrder = 5;
    this.body.add(this.windshield);
    // Yan camlar: ön kapı (A–B), arka kapı (B–C), arka yan (C–D); sürücü (sol, +X) ön kapı ayrı
    const sideGlass = (s: number, z0: number, z1: number, topZ0: number) =>
      quad(
        new Vector3(s * (hw - 0.06 - glassInset), BODY.beltY + 0.02, z0),
        new Vector3(s * (hw - 0.06 - glassInset), BODY.beltY + 0.02, z1),
        new Vector3(s * (hw - 0.09 - glassInset), BODY.roofY - 0.03, z1),
        new Vector3(s * (hw - 0.09 - glassInset), BODY.roofY - 0.03, topZ0),
      );
    const frontDoorZ0 = BODY.windshieldBase[0] - 0.05;
    const others: BufferGeometry[] = [sideGlass(-1, frontDoorZ0, BODY.bPillarZ + 0.05, BODY.windshieldTop[0] - 0.03)];
    for (const s of [1, -1]) {
      others.push(sideGlass(s, BODY.bPillarZ - 0.05, BODY.cPillarZ + 0.05, BODY.bPillarZ - 0.05));
      others.push(sideGlass(s, BODY.cPillarZ - 0.05, BODY.rearZ + 0.13, BODY.cPillarZ - 0.05));
    }
    others.push(
      quad(new Vector3(hw - 0.12, BODY.beltY + 0.04, BODY.rearZ + 0.01), new Vector3(-(hw - 0.12), BODY.beltY + 0.04, BODY.rearZ + 0.01), new Vector3(-(hw - 0.12), BODY.roofY - 0.08, BODY.rearZ + 0.01), new Vector3(hw - 0.12, BODY.roofY - 0.08, BODY.rearZ + 0.01)),
    );
    const og = new Mesh(merged(others), M.glass);
    og.renderOrder = 5;
    this.body.add(og);
    this.driverWindow = new Mesh(sideGlass(1, frontDoorZ0, BODY.bPillarZ + 0.05, BODY.windshieldTop[0] - 0.03), M.glass);
    this.driverWindow.renderOrder = 5;
    this.driverWindowClosedY = 0;
    this.body.add(this.driverWindow);

    this.root.add(this.body);

    // --- Tekerlekler ---
    const tire = tireGeometry();
    const rim = rimGeometry();
    for (let i = 0; i < 4; i++) {
      const steer = new Object3D();
      const spin = new Object3D();
      const t = new Mesh(tire, M.rubber);
      t.castShadow = true;
      const rm = new Mesh(rim, M.rim);
      // Jant dışa baksın
      if (i % 2 === 1) rm.scale.x = -1;
      spin.add(t, rm);
      steer.add(spin);
      this.root.add(steer);
      this.wheels.push({ steer, spin });
    }
  }

  setHeadlights(on: boolean): void {
    for (const h of this.headlights) h.intensity = on ? 60 : 0;
    this.materials.lamp.emissiveIntensity = on ? 4 : 0;
    this.materials.tail.emissiveIntensity = on ? 1.2 : 0.15;
  }

  /** Yan cam açıklığı 0 (kapalı) .. 1 (tamamen açık). */
  setDriverWindow(open: number): void {
    this.driverWindow.position.y = -open * (BODY.roofY - BODY.beltY - 0.04);
    this.driverWindow.visible = open < 0.98;
  }
}

/** Kullanılmayan yardımcıları dışa aç (iç mekân modülü kullanır). */
export { box as boxAt, merged as mergeParts };
