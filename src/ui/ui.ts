// Türkçe arayüz: HUD (hız, vites, çekiş modu, eğim göstergesi), bildirimler, başlangıç/duraklatma menüsü,
// ayarlar ve ilk açılışta kısa kontrol kartı.
import { QUALITY, type QualityLevel } from '../config.ts';
import { formatTime, saveSettings, type Settings } from './settings.ts';

const CSS = /* css */ `
.ui-hud{position:fixed;left:18px;bottom:16px;color:#eef4fa;font:600 14px/1.25 system-ui,sans-serif;text-shadow:0 1px 3px #000a;pointer-events:none;display:flex;align-items:flex-end;gap:14px;user-select:none}
.ui-speed{font:700 44px/1 system-ui,sans-serif;letter-spacing:-1px}
.ui-speed small{font:600 14px system-ui;margin-left:4px;opacity:.8}
.ui-row{display:flex;gap:6px;margin-top:4px}
.ui-chip{padding:2px 7px;border-radius:5px;background:#0006;font:700 12px system-ui;letter-spacing:.3px}
.ui-chip.on{background:#e8641ccc}
.ui-surface{opacity:.75;font-size:12px;margin-top:3px}
.ui-tilt{width:86px;height:86px}
.ui-hud.inside .ui-big{display:none}
.ui-hud.inside .ui-tilt{width:64px;height:64px;opacity:.8}
.ui-race{position:fixed;right:20px;top:16px;color:#fff;text-align:right;font:700 30px/1.1 system-ui;text-shadow:0 1px 4px #000b;pointer-events:none;display:none}
.ui-race small{display:block;font:600 14px system-ui;opacity:.85}
.ui-center{position:fixed;left:50%;top:30%;transform:translate(-50%,-50%);color:#fff;font:800 72px system-ui;text-shadow:0 2px 10px #000b;pointer-events:none;opacity:0;transition:opacity .25s}
.ui-toast{position:fixed;left:50%;top:16%;transform:translateX(-50%);color:#fff;font:600 18px system-ui;text-shadow:0 1px 4px #000a;transition:opacity .4s;opacity:0;pointer-events:none}
.ui-hint{position:fixed;right:18px;bottom:16px;color:#eef4fa;background:#0b1118b8;border-radius:10px;padding:12px 16px;font:500 13px/1.55 system-ui;pointer-events:none;transition:opacity 1.2s;backdrop-filter:blur(4px)}
.ui-hint{display:grid;grid-template-columns:auto 1fr;gap:1px 12px}
.ui-hint b{color:#ffb27a;white-space:nowrap}
.ui-menu{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:radial-gradient(ellipse at center,#0b111877 0%,#05080cdd 100%);color:#eef4fa;font:500 15px system-ui,sans-serif;z-index:10}
.ui-menu.hidden{display:none}
.ui-panel{display:grid;grid-template-columns:minmax(240px,300px) minmax(280px,360px) minmax(250px,300px);gap:28px;max-width:96vw;padding:28px 32px;background:#0e151dcc;border:1px solid #ffffff1a;border-radius:16px;box-shadow:0 20px 60px #0009}
.ui-panel h1{margin:0 0 2px;font:800 34px system-ui;letter-spacing:-.5px}
.ui-panel h2{margin:0 0 12px;font:700 13px system-ui;letter-spacing:1.2px;text-transform:uppercase;color:#ffb27a}
.ui-sub{opacity:.7;margin-bottom:22px}
.ui-btn{display:block;width:100%;margin:0 0 10px;padding:12px 14px;border:0;border-radius:10px;background:#ffffff14;color:#fff;font:700 16px system-ui;text-align:left;cursor:pointer}
.ui-btn:hover,.ui-btn:focus-visible{background:#ffffff26;outline:none}
.ui-btn.primary{background:#e8641c}
.ui-btn.primary:hover{background:#f37a36}
.ui-btn small{display:block;font:500 12px system-ui;opacity:.75;margin-top:2px}
.ui-field{margin-bottom:14px}
.ui-field label{display:flex;justify-content:space-between;margin-bottom:6px;font-weight:600}
.ui-field label span{opacity:.7;font-weight:500}
.ui-field input[type=range]{width:100%;accent-color:#e8641c}
.ui-seg{display:flex;gap:6px}
.ui-seg button{flex:1;padding:8px 0;border:0;border-radius:8px;background:#ffffff14;color:#fff;font:600 14px system-ui;cursor:pointer}
.ui-seg button.on{background:#e8641c}
.ui-check{display:flex;align-items:center;gap:8px;cursor:pointer;font-weight:600}
.ui-check input{width:18px;height:18px;accent-color:#e8641c}
.ui-keys{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:13.5px}
.ui-keys kbd{font:700 12px system-ui;padding:2px 6px;border-radius:5px;background:#ffffff1f;white-space:nowrap;justify-self:start}
.ui-note{font-size:12px;opacity:.6;margin-top:12px}
@media (max-width:980px){.ui-panel{grid-template-columns:1fr;max-height:92vh;overflow:auto}}
`;

const KEYS: [string, string][] = [
  ['W / S · ↑ / ↓', 'Gaz / fren ve geri'],
  ['A / D · ← / →', 'Direksiyon'],
  ['Boşluk', 'El freni'],
  ['C', 'Kamera (dış / sürücü)'],
  ['V / F', 'Silecek / cam suyu'],
  ['E', 'Yüzünü sil'],
  ['G', 'Yan camı aç / kapat'],
  ['Q', '4H / 4L'],
  ['X', 'Diferansiyel kilidi'],
  ['L', 'Farlar'],
  ['R', 'Aracı düzelt'],
  ['Fare', 'Etrafa bak'],
  ['Esc', 'Duraklat ve ayarlar'],
];

const PAD_NOTE = 'Gamepad: RT/LT gaz–fren, sol çubuk direksiyon, A el freni, Y kamera, X silecek, B yüz sil, LB 4H/4L, RB kilit, ↑ far, ↓ yan cam, → cam suyu, Back düzelt, Start duraklat.';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, html?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

export interface HudData {
  speedKmh: number;
  gear: number;
  lowRange: boolean;
  diffLock: boolean;
  surface: string;
  /** rad */
  pitch: number;
  roll: number;
  inside: boolean;
}

export class Hud {
  private readonly root = el('div', 'ui-hud');
  private readonly speed = el('div', 'ui-speed');
  private readonly gear = el('div');
  private readonly chipRange = el('span', 'ui-chip', '4H');
  private readonly chipLock = el('span', 'ui-chip', 'KİLİT');
  private readonly surface = el('div', 'ui-surface');
  private readonly tilt = el('canvas', 'ui-tilt');
  private readonly g: CanvasRenderingContext2D;
  private readonly race = el('div', 'ui-race');
  private readonly center = el('div', 'ui-center');
  private readonly toastEl = el('div', 'ui-toast');
  private toastTimer = 0;
  private centerTimer = 0;
  private accum = 0;
  private last = { speed: -1, gear: 99, low: false, lock: false, surface: '', inside: false };

  constructor() {
    const style = el('style', undefined, CSS);
    document.head.appendChild(style);
    const big = el('div', 'ui-big');
    big.append(this.speed, this.gear);
    const info = el('div');
    const row = el('div', 'ui-row');
    row.append(this.chipRange, this.chipLock);
    info.append(big, row, this.surface);
    this.tilt.width = this.tilt.height = 172;
    this.g = this.tilt.getContext('2d')!;
    this.chipLock.style.display = 'none';
    this.root.append(this.tilt, info);
    document.body.append(this.root, this.race, this.center, this.toastEl);
  }

  setVisible(v: boolean): void {
    this.root.style.display = v ? 'flex' : 'none';
  }

  toast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.opacity = '1';
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toastEl.style.opacity = '0'), 1600);
  }

  /** Büyük orta yazı (geri sayım, BAŞLA!, derece). */
  big(msg: string, seconds = 1): void {
    this.center.textContent = msg;
    this.center.style.opacity = '1';
    clearTimeout(this.centerTimer);
    this.centerTimer = window.setTimeout(() => (this.center.style.opacity = '0'), seconds * 1000);
  }

  /** Parkur bilgisi; null ise gizli. */
  setRace(text: string | null): void {
    if (text === null) {
      this.race.style.display = 'none';
      return;
    }
    this.race.style.display = 'block';
    if (this.race.innerHTML !== text) this.race.innerHTML = text;
  }

  update(dt: number, d: HudData): void {
    this.drawTilt(d.pitch, d.roll);
    this.accum += dt;
    if (this.accum < 0.1) return; // metinler 10 Hz
    this.accum = 0;
    const L = this.last;
    const sp = Math.round(d.speedKmh);
    if (sp !== L.speed) {
      this.speed.innerHTML = `${sp}<small>km/s</small>`;
      L.speed = sp;
    }
    if (d.gear !== L.gear) {
      this.gear.textContent = d.gear < 0 ? 'Geri vites' : `${d.gear}. vites`;
      L.gear = d.gear;
    }
    if (d.lowRange !== L.low) {
      this.chipRange.textContent = d.lowRange ? '4L' : '4H';
      this.chipRange.classList.toggle('on', d.lowRange);
      L.low = d.lowRange;
    }
    if (d.diffLock !== L.lock) {
      this.chipLock.style.display = d.diffLock ? '' : 'none';
      this.chipLock.classList.toggle('on', d.diffLock);
      L.lock = d.diffLock;
    }
    if (d.surface !== L.surface) {
      this.surface.textContent = d.surface;
      L.surface = d.surface;
    }
    if (d.inside !== L.inside) {
      this.root.classList.toggle('inside', d.inside);
      L.inside = d.inside;
    }
  }

  /** Küçük eğim göstergesi: arkadan görünen araç (yatış) ve yandan görünen araç (eğim). */
  private drawTilt(pitch: number, roll: number): void {
    const g = this.g;
    const W = 172;
    g.clearRect(0, 0, W, W);
    g.fillStyle = '#0b111899';
    g.beginPath();
    g.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2);
    g.fill();
    const danger = Math.max(Math.abs(roll) / 0.6, Math.abs(pitch) / 0.7);
    const col = danger > 1 ? '#ff5b3a' : danger > 0.65 ? '#ffb27a' : '#eef4fa';
    // Ufuk çizgisi
    g.strokeStyle = '#ffffff40';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(18, W / 2);
    g.lineTo(W - 18, W / 2);
    g.stroke();
    // Arkadan araç (yatış)
    g.save();
    g.translate(W / 2, W / 2 - 18);
    g.rotate(-roll);
    g.fillStyle = col;
    g.fillRect(-26, -12, 52, 18);
    g.fillRect(-18, -24, 36, 13);
    g.fillStyle = '#0b1118';
    g.fillRect(-14, -21, 28, 8);
    g.fillStyle = col;
    g.fillRect(-30, 4, 12, 10);
    g.fillRect(18, 4, 12, 10);
    g.restore();
    // Yandan araç (eğim)
    g.save();
    g.translate(W / 2, W / 2 + 38);
    g.rotate(-pitch);
    g.fillStyle = col;
    g.fillRect(-34, -9, 68, 12);
    g.fillRect(-26, -20, 38, 12);
    g.beginPath();
    g.arc(-20, 5, 7, 0, Math.PI * 2);
    g.arc(20, 5, 7, 0, Math.PI * 2);
    g.fill();
    g.restore();
    g.fillStyle = '#eef4fa';
    g.font = '600 15px system-ui';
    g.textAlign = 'center';
    g.fillText(`${Math.round((Math.abs(roll) * 180) / Math.PI)}°`, W / 2 + 54, W / 2 - 12);
    g.fillText(`${Math.round(Math.tan(Math.abs(pitch)) * 100)}%`, W / 2 + 56, W / 2 + 44);
  }
}

export type MenuAction = 'resume' | 'free' | 'parkur';

export interface MenuCallbacks {
  onAction(a: MenuAction): void;
  onSettings(s: Settings): void;
}

const TOUCH_NOTE =
  'Tablette: soldaki joystick direksiyondur; ileri itince gaz, geri çekince fren ve geri vites. ' +
  'Sağda GAZ, FREN ve EL FRENİ. Ekranın boş yerinde parmağını sürükleyerek etrafa bakarsın. ' +
  'Üstteki düğmeler: durdur, kamera, silecek, cam suyu, yüzü sil, yan cam, far, 4H/4L, kilit, düzelt.';

export class Menu {
  private readonly root = el('div', 'ui-menu');
  private readonly modeBox = el('div');
  private readonly title = el('h1', undefined, 'Karlı Geçit');
  private readonly sub = el('div', 'ui-sub');
  private readonly hint = el('div', 'ui-hint');
  open = true;
  started = false;
  private readonly settings: Settings;
  private readonly cb: MenuCallbacks;
  private best: number | null = null;
  private parkurActive = false;

  constructor(settings: Settings, cb: MenuCallbacks) {
    this.settings = settings;
    this.cb = cb;
    const panel = el('div', 'ui-panel');
    const c1 = el('div');
    c1.append(this.title, this.sub, this.modeBox);
    const c2 = el('div');
    c2.append(el('h2', undefined, 'Ayarlar'), this.buildSettings());
    const c3 = el('div');
    const keys = el('div', 'ui-keys');
    for (const [k, v] of KEYS) keys.append(el('kbd', undefined, k), el('span', undefined, v));
    c3.append(el('h2', undefined, 'Kontroller'), el('div', 'ui-note ui-touchnote', TOUCH_NOTE), keys, el('div', 'ui-note', PAD_NOTE));
    panel.append(c1, c2, c3);
    this.root.append(panel);
    this.hint.style.opacity = '0';
    const hk = KEYS.slice(0, 11)
      .map(([k, v]) => `<b>${k}</b><span>${v}</span>`)
      .join('');
    this.hint.innerHTML = hk;
    document.body.append(this.root, this.hint);
    this.render();
  }

  setBest(best: number | null, parkurActive: boolean): void {
    this.best = best;
    this.parkurActive = parkurActive;
    this.render();
  }

  private render(): void {
    this.sub.textContent = this.started ? 'Duraklatıldı' : 'Karlı ve çamurlu dağ yollarında 4x4 sürüşü';
    this.modeBox.innerHTML = '';
    const add = (label: string, small: string, a: MenuAction, primary: boolean) => {
      const b = el('button', 'ui-btn' + (primary ? ' primary' : ''), `${label}<small>${small}</small>`);
      b.addEventListener('click', () => this.cb.onAction(a));
      this.modeBox.append(b);
    };
    const bestTxt = this.best !== null ? `En iyi derece: ${formatTime(this.best)}` : 'Henüz derece yok';
    if (this.started) add('Devam et', 'Kaldığın yerden sür', 'resume', true);
    add('Serbest sürüş', 'Dağda istediğin yere git', 'free', !this.started);
    add(this.parkurActive ? 'Parkuru yeniden başlat' : 'Parkur', `8 kontrol noktası, süreye karşı · ${bestTxt}`, 'parkur', false);
  }

  private buildSettings(): HTMLElement {
    const s = this.settings;
    const box = el('div');
    const changed = () => {
      saveSettings(s);
      this.cb.onSettings(s);
    };
    // Kalite
    const q = el('div', 'ui-field');
    q.append(el('label', undefined, 'Grafik kalitesi'));
    const seg = el('div', 'ui-seg');
    const btns: HTMLButtonElement[] = [];
    for (const lvl of ['low', 'medium', 'high'] as QualityLevel[]) {
      const b = el('button', s.quality === lvl ? 'on' : '', QUALITY[lvl].label);
      b.addEventListener('click', () => {
        s.quality = lvl;
        for (const x of btns) x.classList.toggle('on', x === b);
        changed();
      });
      btns.push(b);
      seg.append(b);
    }
    q.append(seg);
    box.append(q);
    const slider = (label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string) => {
      const f = el('div', 'ui-field');
      const lab = el('label', undefined, `${label} <span>${fmt(get())}</span>`);
      const inp = el('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(get());
      inp.setAttribute('aria-label', label);
      inp.addEventListener('input', () => {
        set(Number(inp.value));
        lab.querySelector('span')!.textContent = fmt(get());
        changed();
      });
      f.append(lab, inp);
      box.append(f);
    };
    const pct = (v: number) => `%${Math.round(v * 100)}`;
    slider('Ses', 0, 1, 0.05, () => s.volume, (v) => (s.volume = v), pct);
    slider('Fare hassasiyeti', 0.3, 2.5, 0.05, () => s.mouseSensitivity, (v) => (s.mouseSensitivity = v), (v) => v.toFixed(2) + '×');
    slider('Kamera sarsıntısı', 0, 1.5, 0.05, () => s.cameraShake, (v) => (s.cameraShake = v), pct);
    const chk = el('label', 'ui-check');
    const inp = el('input');
    inp.type = 'checkbox';
    inp.checked = s.reducedFace;
    inp.addEventListener('change', () => {
      s.reducedFace = inp.checked;
      changed();
    });
    chk.append(inp, document.createTextNode('Yüz efektini azalt'));
    box.append(chk);
    return box;
  }

  show(): void {
    this.open = true;
    this.root.classList.remove('hidden');
    this.render();
  }

  hide(): void {
    this.open = false;
    this.started = true;
    this.root.classList.add('hidden');
  }

  /** İlk açılışta kontrolleri kısa süre göster. */
  showHintOnce(): void {
    if (this.settings.seenControls) return;
    this.settings.seenControls = true;
    saveSettings(this.settings);
    this.hint.style.opacity = '1';
    window.setTimeout(() => (this.hint.style.opacity = '0'), 9000);
  }
}
