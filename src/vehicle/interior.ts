// İç mekân: torpido, çalışan göstergeler, dönen direksiyon, eldivenli eller, koltuklar, dikiz aynası.
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  WebGLRenderTarget,
  type BufferGeometry,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { DRIVETRAIN, VEHICLE as V } from '../config.ts';
import { BODY, boxAt, mergeParts, tubeBetween } from './vehicleModel.ts';
import type { VehiclePhysics } from './vehiclePhysics.ts';

/** Sürücü göz konumu (gövde yerel). Sürücü solda (+X). */
export const EYE = new Vector3(0.42, 0.47, -0.16);
const WHEEL_CENTER = new Vector3(0.42, 0.04, 0.33);
/** Direksiyon düzlemi: üst kenar sürücüden uzakta, kolon öne-aşağı iner. */
const WHEEL_TILT = 0.5;
const WHEEL_R = 0.18;
/** Direksiyonun tam kilitte dönüşü (rad). */
const WHEEL_LOCK = Math.PI * 0.8;
const SPEEDO_MAX = 140;
const TACHO_MAX = 5000;
const NEEDLE_SWEEP = Math.PI * 1.5;

const tmpQ = new Quaternion();
const tmpV = new Vector3();
const tmpA = new Vector3();
const Y = new Vector3(0, 1, 0);

function dialCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0d0e10';
  g.fillRect(0, 0, 512, 256);
  const dial = (cx: number, max: number, step: number, minor: number, label: string, red: number, scale: number) => {
    const r = 112;
    g.beginPath();
    g.arc(cx, 128, r + 6, 0, Math.PI * 2);
    g.fillStyle = '#16181b';
    g.fill();
    g.lineWidth = 3;
    g.strokeStyle = '#3b3f44';
    g.stroke();
    const a0 = Math.PI * 0.75;
    // Kırmızı bölge
    if (red < max) {
      g.beginPath();
      g.arc(cx, 128, r - 8, a0 + (red / max) * NEEDLE_SWEEP, a0 + NEEDLE_SWEEP);
      g.lineWidth = 12;
      g.strokeStyle = '#a3241a';
      g.stroke();
    }
    for (let v = 0; v <= max + 1e-6; v += minor) {
      const a = a0 + (v / max) * NEEDLE_SWEEP;
      const major = Math.abs(v / step - Math.round(v / step)) < 1e-6;
      const r0 = major ? r - 22 : r - 12;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * r0, 128 + Math.sin(a) * r0);
      g.lineTo(cx + Math.cos(a) * (r - 2), 128 + Math.sin(a) * (r - 2));
      g.lineWidth = major ? 4 : 2;
      g.strokeStyle = '#e8e4da';
      g.stroke();
      if (major) {
        g.fillStyle = '#e8e4da';
        g.font = '600 22px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(Math.round(v / scale)), cx + Math.cos(a) * (r - 44), 128 + Math.sin(a) * (r - 44));
      }
    }
    g.fillStyle = '#9aa0a6';
    g.font = '500 15px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(label, cx, 128 + 58);
  };
  dial(128, SPEEDO_MAX, 20, 10, 'km/s', 999, 1);
  dial(384, TACHO_MAX, 1000, 500, 'x1000 d/dk', DRIVETRAIN.redlineRpm, 1000);
  return c;
}

export class Interior {
  readonly root = new Group();
  private readonly steering = new Group();
  private readonly steeringSpin = new Group();
  private readonly speedNeedle = new Object3D();
  private readonly tachoNeedle = new Object3D();
  private readonly hands: Mesh[] = [];
  private readonly forearms: Mesh[] = [];
  private readonly upperArms: Mesh[] = [];
  private readonly lampLow: MeshStandardMaterial;
  private readonly lampLock: MeshStandardMaterial;
  private readonly gearCanvas: HTMLCanvasElement;
  private readonly gearTex: CanvasTexture;
  private lastGear = 99;
  private readonly elbows = [new Vector3(0.7, -0.04, -0.06), new Vector3(0.14, -0.04, -0.06)];
  private readonly shoulders = [new Vector3(0.62, 0.22, -0.32), new Vector3(0.22, 0.22, -0.32)];
  private readonly handLocal = [new Vector3(), new Vector3()];
  readonly mirrorTarget = new WebGLRenderTarget(384, 112);
  readonly mirrorCamera = new PerspectiveCamera(22, 384 / 112, 0.3, 600);
  private readonly mirrorAnchor = new Object3D();
  private frame = 0;

  constructor() {
    const hw = BODY.halfWidth;
    const dash = new MeshStandardMaterial({ color: 0x232527, roughness: 0.85 });
    const soft = new MeshStandardMaterial({ color: 0x34373a, roughness: 0.95 });
    const fabric = new MeshStandardMaterial({ color: 0x2e3033, roughness: 1 });
    const liner = new MeshStandardMaterial({ color: 0x8e8d88, roughness: 1 });
    const metal = new MeshStandardMaterial({ color: 0x585c60, roughness: 0.4, metalness: 0.8 });
    const glove = new MeshStandardMaterial({ color: 0x1d1c1b, roughness: 0.8 });
    const sleeve = new MeshStandardMaterial({ color: 0x27384d, roughness: 0.95 });
    const add = (g: BufferGeometry, m: MeshStandardMaterial | MeshBasicMaterial, parent: Object3D = this.root) => {
      const mesh = new Mesh(g, m);
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Torpido gövdesi ve üst yüzey (ön cam dibine yaslanır)
    const dz0 = 0.56;
    const dz1 = BODY.windshieldBase[0] - 0.02;
    const dashParts = [
      boxAt(hw * 2 - 0.12, 0.26, dz1 - dz0, 0, -0.08, (dz0 + dz1) / 2),
      boxAt(hw * 2 - 0.12, 0.05, 0.18, 0, 0.03, dz0 + 0.06),
      // Gösterge kalkanı
      boxAt(0.42, 0.04, 0.2, EYE.x, 0.2, 0.68),
      boxAt(0.03, 0.15, 0.2, EYE.x + 0.2, 0.13, 0.68),
      boxAt(0.03, 0.15, 0.2, EYE.x - 0.2, 0.13, 0.68),
      // Orta konsol ve vites tüneli
      boxAt(0.26, 0.3, 0.75, 0, -0.33, 0.25),
      boxAt(0.22, 0.32, 0.22, 0, -0.18, 0.55),
      // Kapı döşemeleri
      boxAt(0.03, 0.42, 2.0, hw - 0.065, -0.17, -0.15),
      boxAt(0.03, 0.42, 2.0, -(hw - 0.065), -0.17, -0.15),
      // Kolçaklar
      boxAt(0.07, 0.05, 0.4, hw - 0.1, -0.08, -0.1),
      boxAt(0.07, 0.05, 0.4, -(hw - 0.1), -0.08, -0.1),
      // Taban paspası
      boxAt(hw * 2 - 0.14, 0.02, 1.4, 0, -0.41, 0.05),
    ];
    add(mergeParts(dashParts), dash);
    // Torpido üst yüzü: yumuşak doku
    add(boxAt(hw * 2 - 0.14, 0.012, dz1 - dz0 - 0.04, 0, 0.056, (dz0 + dz1) / 2 + 0.03), soft);
    // Tavan döşemesi
    add(boxAt(hw * 2 - 0.18, 0.015, BODY.windshieldTop[0] - BODY.rearZ - 0.1, 0, BODY.roofY - 0.024, (BODY.windshieldTop[0] + BODY.rearZ) / 2), liner);
    // Güneşlikler
    add(boxAt(0.36, 0.012, 0.16, EYE.x, BODY.roofY - 0.04, 0.36), liner);
    add(boxAt(0.36, 0.012, 0.16, -EYE.x, BODY.roofY - 0.04, 0.36), liner);

    // Koltuklar: oturak, sırt, başlık; arka sıra
    const seats: BufferGeometry[] = [];
    for (const x of [EYE.x, -EYE.x]) {
      seats.push(boxAt(0.5, 0.14, 0.52, x, -0.28, -0.12));
      const back = boxAt(0.5, 0.66, 0.12, 0, 0.33, 0);
      back.rotateX(-0.2);
      back.translate(x, -0.24, -0.42);
      seats.push(back);
      seats.push(boxAt(0.26, 0.18, 0.1, x, 0.52, -0.6));
    }
    seats.push(boxAt(hw * 2 - 0.2, 0.14, 0.5, 0, -0.02, -1.15));
    const rb = boxAt(hw * 2 - 0.2, 0.5, 0.1, 0, 0.25, 0);
    rb.rotateX(-0.15);
    rb.translate(0, -0.02, -1.42);
    seats.push(rb);
    add(mergeParts(seats), fabric);

    // Vites ve redüktör kolu
    add(mergeParts([tubeBetween(new Vector3(0, -0.06, 0.5), new Vector3(0, 0.08, 0.44), 0.012), tubeBetween(new Vector3(0.07, -0.08, 0.36), new Vector3(0.06, 0.03, 0.3), 0.01)]), metal);
    const knob = new SphereGeometry(0.028, 10, 8);
    knob.translate(0, 0.09, 0.44);
    add(knob, dash);

    // Göstergeler
    const tex = new CanvasTexture(dialCanvas());
    tex.colorSpace = SRGBColorSpace;
    tex.anisotropy = 4;
    const face = new Mesh(new PlaneGeometry(0.34, 0.17), new MeshBasicMaterial({ map: tex, toneMapped: false, color: 0xb8b8b8 }));
    const cluster = new Group();
    cluster.position.set(EYE.x, 0.1, 0.63);
    cluster.rotation.set(0.32, Math.PI, 0, 'YXZ');
    cluster.add(face);
    const needleMat = new MeshBasicMaterial({ color: 0xff6a2a, toneMapped: false });
    const needleGeo = new BoxGeometry(0.004, 0.055, 0.002);
    needleGeo.translate(0, 0.022, 0.002);
    for (const [n, x] of [
      [this.speedNeedle, -0.085],
      [this.tachoNeedle, 0.085],
    ] as [Object3D, number][]) {
      n.position.set(x, 0, 0.001);
      n.add(new Mesh(needleGeo, needleMat));
      const hub = new Mesh(new CylinderGeometry(0.006, 0.006, 0.004, 10), new MeshBasicMaterial({ color: 0x222222 }));
      hub.rotation.x = Math.PI / 2;
      n.add(hub);
      cluster.add(n);
    }
    // İkaz lambaları ve vites göstergesi
    this.lampLow = new MeshStandardMaterial({ color: 0x1a1a10, emissive: 0x9cff3a, emissiveIntensity: 0 });
    this.lampLock = new MeshStandardMaterial({ color: 0x1a1410, emissive: 0xffa21a, emissiveIntensity: 0 });
    const lamp = new BoxGeometry(0.018, 0.01, 0.002);
    const l1 = new Mesh(lamp, this.lampLow);
    l1.position.set(-0.02, -0.07, 0.002);
    const l2 = new Mesh(lamp, this.lampLock);
    l2.position.set(0.02, -0.07, 0.002);
    cluster.add(l1, l2);
    this.gearCanvas = document.createElement('canvas');
    this.gearCanvas.width = 64;
    this.gearCanvas.height = 64;
    this.gearTex = new CanvasTexture(this.gearCanvas);
    this.gearTex.colorSpace = SRGBColorSpace;
    this.gearTex.minFilter = LinearFilter;
    const gear = new Mesh(new PlaneGeometry(0.026, 0.026), new MeshBasicMaterial({ map: this.gearTex, toneMapped: false }));
    gear.position.set(0, 0.035, 0.002);
    cluster.add(gear);
    this.root.add(cluster);

    // Direksiyon
    this.steering.position.copy(WHEEL_CENTER);
    this.steering.rotation.x = WHEEL_TILT;
    const rim = new TorusGeometry(WHEEL_R, 0.019, 10, 40);
    const spokes = [boxAt(WHEEL_R * 2 - 0.03, 0.035, 0.018, 0, -0.01, 0.01), boxAt(0.035, WHEEL_R - 0.02, 0.018, 0, -WHEEL_R / 2 - 0.005, 0.01)];
    const hubG = new CylinderGeometry(0.055, 0.06, 0.05, 16);
    hubG.rotateX(Math.PI / 2);
    hubG.translate(0, 0, 0.02);
    add(mergeParts([rim, ...spokes, hubG]), dash, this.steeringSpin);
    this.steering.add(this.steeringSpin);
    const column = new CylinderGeometry(0.03, 0.04, 0.3, 10);
    column.rotateX(Math.PI / 2);
    column.translate(0, 0, 0.18);
    add(column, dash, this.steering);
    this.root.add(this.steering);

    // Eldivenli eller (direksiyonla döner) ve kollar
    const palm = new SphereGeometry(1, 12, 8);
    palm.scale(0.042, 0.055, 0.036);
    const thumb = new SphereGeometry(1, 8, 6);
    thumb.scale(0.016, 0.03, 0.016);
    thumb.translate(0, 0.03, -0.03);
    const cuff = new CylinderGeometry(0.04, 0.042, 0.06, 12);
    cuff.rotateX(Math.PI / 2);
    cuff.translate(0, -0.02, -0.06);
    const handG = mergeParts([palm, thumb, cuff]);
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? 1 : -1;
      const h = add(handG, glove, this.steeringSpin);
      const a = s * (Math.PI / 3);
      h.position.set(Math.sin(a) * WHEEL_R, Math.cos(a) * WHEEL_R, -0.005);
      h.rotation.z = -a;
      this.hands.push(h);
      const fa = new Mesh(new CylinderGeometry(0.036, 0.042, 1, 10), sleeve);
      const ua = new Mesh(new CylinderGeometry(0.045, 0.05, 1, 10), sleeve);
      this.root.add(fa, ua);
      this.forearms.push(fa);
      this.upperArms.push(ua);
    }

    // Dikiz aynası: gerçek arka görüntü (RT), yatay çevrilmiş
    const mirrorPos = new Vector3(0, BODY.windshieldTop[1] - 0.12, BODY.windshieldTop[0] - 0.06);
    add(tubeBetween(new Vector3(0, BODY.windshieldTop[1] - 0.01, BODY.windshieldTop[0] - 0.02), mirrorPos, 0.008), metal);
    // Ayna grubu sürücüye (-Z) ve biraz sürücü tarafına döner
    const mirrorGroup = new Group();
    mirrorGroup.position.copy(mirrorPos);
    mirrorGroup.rotation.set(0.08, Math.PI - 0.24, 0, 'YXZ');
    add(boxAt(0.27, 0.085, 0.03, 0, 0, -0.016), dash, mirrorGroup);
    this.mirrorTarget.texture.colorSpace = SRGBColorSpace;
    const mirrorMat = new MeshBasicMaterial({ map: this.mirrorTarget.texture, toneMapped: false, color: 0xd8dde2 });
    const mirror = new Mesh(new PlaneGeometry(0.25, 0.07), mirrorMat);
    // Grup -Z'ye bakar: düzlemin önü sürücüye dönük; yansıma için U ekseni çevrilir
    mirror.position.z = 0.0015;
    mirror.scale.x = -1;
    mirrorGroup.add(mirror);
    this.root.add(mirrorGroup);
    this.mirrorAnchor.position.set(mirrorPos.x, mirrorPos.y, mirrorPos.z - 0.05);
    this.mirrorAnchor.rotation.set(0, Math.PI, 0);
    this.root.add(this.mirrorAnchor);
    this.mirrorCamera.matrixAutoUpdate = true;
  }

  update(p: VehiclePhysics, steerAngle: number): void {
    // Direksiyon: tekerlek açısına orantılı
    // Sola dönüş (pozitif açı) sürücüden bakınca saat yönü tersi: yerel Z etrafında negatif
    const wheelRot = -(steerAngle / V.steerMaxLow) * WHEEL_LOCK;
    this.steeringSpin.rotation.z = wheelRot;
    const d = p.drivetrain;
    this.speedNeedle.rotation.z = NEEDLE_SWEEP / 2 - Math.min(p.speedKmh / SPEEDO_MAX, 1.02) * NEEDLE_SWEEP;
    this.tachoNeedle.rotation.z = NEEDLE_SWEEP / 2 - Math.min(d.rpm / TACHO_MAX, 1.02) * NEEDLE_SWEEP;
    this.lampLow.emissiveIntensity = d.lowRange ? 2.5 : 0;
    this.lampLock.emissiveIntensity = d.diffLock ? 2.5 : 0;
    const gearKey = d.gear;
    if (gearKey !== this.lastGear) {
      this.lastGear = gearKey;
      const g = this.gearCanvas.getContext('2d')!;
      g.fillStyle = '#0d0e10';
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#ffb35a';
      g.font = '700 46px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(gearKey < 0 ? 'G' : gearKey === 0 ? 'N' : String(gearKey), 32, 35);
      this.gearTex.needsUpdate = true;
    }
    // Kollar: el (direksiyon yerelinden gövde yereline) — dirsek — omuz
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      const hl = this.handLocal[i];
      hl.copy(h.position).add(tmpA.set(i === 0 ? 0.02 : -0.02, -0.03, -0.04));
      hl.applyAxisAngle(tmpV.set(0, 0, 1), wheelRot);
      hl.applyAxisAngle(tmpV.set(1, 0, 0), WHEEL_TILT);
      hl.add(WHEEL_CENTER);
      this.limb(this.forearms[i], hl, this.elbows[i]);
      this.limb(this.upperArms[i], this.elbows[i], this.shoulders[i]);
    }
  }

  private limb(m: Mesh, a: Vector3, b: Vector3): void {
    tmpV.copy(b).sub(a);
    const len = tmpV.length();
    m.position.copy(a).add(b).multiplyScalar(0.5);
    tmpQ.setFromUnitVectors(Y, tmpV.divideScalar(len));
    m.quaternion.copy(tmpQ);
    m.scale.set(1, len, 1);
  }

  /** Dikiz aynası görüntüsü: düşük çözünürlük, iki karede bir. Gölge haritası yeniden çizilmez. */
  renderMirror(renderer: WebGLRenderer, scene: Scene): void {
    if (this.frame++ % 2 !== 0) return;
    this.mirrorAnchor.updateWorldMatrix(true, false);
    this.mirrorAnchor.matrixWorld.decompose(this.mirrorCamera.position, this.mirrorCamera.quaternion, tmpV);
    this.mirrorCamera.updateMatrixWorld();
    const auto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.mirrorTarget);
    renderer.render(scene, this.mirrorCamera);
    renderer.setRenderTarget(prev);
    renderer.shadowMap.autoUpdate = auto;
  }
}
