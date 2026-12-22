// Tablet için dokunmatik kontroller: solda joystick (direksiyon, ileri gaz / geri fren),
// sağda GAZ / FREN pedalları ve el freni, üstte işlev düğmeleri, boş ekranda sürükleyerek bakış.
// Değerler doğrudan Input'a yazılır; ana döngü klavye/gamepad ile aynı yoldan okur.

import type { Input } from '../core/input.ts';

const CSS = `
.tc{position:fixed;inset:0;pointer-events:none;z-index:5;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;display:none}
.tc.show{display:block}
.tc-stick{position:absolute;left:0;bottom:0;width:42vw;height:62vh;pointer-events:auto;touch-action:none}
.tc-base{position:absolute;width:150px;height:150px;margin:-75px 0 0 -75px;border-radius:50%;background:radial-gradient(circle,#ffffff10 0%,#ffffff22 70%,#ffffff38 100%);border:2px solid #ffffff55;box-shadow:0 2px 14px #0005;transition:opacity .2s}
.tc-knob{position:absolute;left:50%;top:50%;width:66px;height:66px;margin:-33px 0 0 -33px;border-radius:50%;background:radial-gradient(circle at 40% 35%,#ffffffd0,#c9d6e2a8);box-shadow:0 2px 8px #0007}
.tc-stick:not(.active) .tc-base{opacity:.55}
.tc-btn{position:absolute;pointer-events:auto;touch-action:none;border:2px solid #ffffff4d;background:#0b1118a6;color:#eef4fa;font:800 15px system-ui,sans-serif;letter-spacing:.5px;display:flex;align-items:center;justify-content:center;text-align:center;border-radius:16px;box-shadow:0 2px 12px #0006;backdrop-filter:blur(3px);-webkit-backdrop-filter:blur(3px)}
.tc-btn.on{background:#ffffff40;border-color:#ffffffaa;transform:scale(.96)}
.tc-gas{right:max(22px,env(safe-area-inset-right));bottom:30px;width:98px;height:158px;background:#1d4a2ab0;border-color:#7fe3a08c}
.tc-brake{right:calc(max(22px,env(safe-area-inset-right)) + 112px);bottom:30px;width:98px;height:112px;background:#5a1f1fb0;border-color:#ff9c9c8c}
.tc-hand{right:calc(max(22px,env(safe-area-inset-right)) + 112px);bottom:156px;width:98px;height:54px;font-size:12px;border-radius:12px}
.tc-row{position:absolute;left:max(12px,env(safe-area-inset-left));top:12px;display:flex;flex-wrap:wrap;gap:6px;max-width:82vw;pointer-events:none}
.tc-row .tc-btn{position:relative;width:58px;height:48px;font:700 11px/1.15 system-ui,sans-serif;border-radius:12px;flex-direction:column;gap:2px}
.tc-row .tc-btn i{font-style:normal;font-size:17px;line-height:1}
body.touch canvas{touch-action:none}
body.touch .ui-hud{left:50%;transform:translateX(-50%);bottom:12px}
body.touch .ui-hint{display:none}
.ui-touchnote{display:none}
body.touch .ui-touchnote{display:block;opacity:.85}
`;

/** [ikon, etiket, basılacak tuş kodu] */
const ROW: [string, string, string][] = [
  ['❚❚', 'Durdur', 'Escape'],
  ['◉', 'Kamera', 'KeyC'],
  ['⌒', 'Silecek', 'KeyV'],
  ['💧', 'Cam suyu', 'KeyF'],
  ['✋', 'Yüzü sil', 'KeyE'],
  ['▤', 'Yan cam', 'KeyG'],
  ['☀', 'Far', 'KeyL'],
  ['4L', '4H/4L', 'KeyQ'],
  ['⊕', 'Kilit', 'KeyX'],
  ['↻', 'Düzelt', 'KeyR'],
];

/** Joystick yarıçapı (px): bu kadar itince tam değer. */
const R = 62;

export class TouchControls {
  readonly root = document.createElement('div');
  enabled = false;
  private visible = false;
  private readonly input: Input;
  private readonly stick = document.createElement('div');
  private readonly base = document.createElement('div');
  private readonly knob = document.createElement('div');
  private stickId = -1;
  private cx = 0;
  private cy = 0;
  private lookId = -1;
  private lookX = 0;
  private lookY = 0;
  private gasOn = false;

  /** Dokunmatik cihaz mı (veya ?touch ile zorlandı mı)? */
  static wanted(): boolean {
    if (new URLSearchParams(location.search).has('touch')) return true;
    return navigator.maxTouchPoints > 0 && matchMedia('(any-pointer: coarse)').matches;
  }

  constructor(input: Input, canvas: HTMLElement) {
    this.input = input;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    this.root.className = 'tc';

    // --- Joystick ---
    this.stick.className = 'tc-stick';
    this.base.className = 'tc-base';
    this.knob.className = 'tc-knob';
    this.base.append(this.knob);
    this.stick.append(this.base);
    this.root.append(this.stick);
    this.restStick();
    this.stick.addEventListener('pointerdown', (e) => {
      if (this.stickId !== -1) return;
      e.preventDefault();
      this.stickId = e.pointerId;
      this.stick.setPointerCapture(e.pointerId);
      // Joystick parmağın indiği yerde açılır (kenara taşmadan)
      const r = this.stick.getBoundingClientRect();
      this.cx = Math.max(r.left + 80, Math.min(r.right - 80, e.clientX));
      this.cy = Math.max(r.top + 80, Math.min(r.bottom - 80, e.clientY));
      this.base.style.left = `${this.cx - r.left}px`;
      this.base.style.top = `${this.cy - r.top}px`;
      this.stick.classList.add('active');
      this.moveStick(e.clientX, e.clientY);
    });
    this.stick.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickId) this.moveStick(e.clientX, e.clientY);
    });
    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickId) return;
      this.stickId = -1;
      this.restStick();
    };
    this.stick.addEventListener('pointerup', endStick);
    this.stick.addEventListener('pointercancel', endStick);
    this.stick.addEventListener('lostpointercapture', endStick);

    // --- Pedallar ---
    this.hold('tc-btn tc-gas', 'GAZ', (on) => {
      this.gasOn = on;
      this.applyStick();
    });
    this.hold('tc-btn tc-brake', 'FREN', (on) => {
      this.brakeOn = on;
      this.applyStick();
    });
    this.hold('tc-btn tc-hand', 'EL FRENİ', (on) => (this.input.touchHandbrake = on));

    // --- İşlev düğmeleri ---
    const row = document.createElement('div');
    row.className = 'tc-row';
    for (const [icon, label, code] of ROW) {
      const b = document.createElement('div');
      b.className = 'tc-btn';
      b.innerHTML = `<i>${icon}</i>${label}`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('on');
        this.input.tap(code);
      });
      const off = () => b.classList.remove('on');
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('pointerleave', off);
      row.append(b);
    }
    if (document.documentElement.requestFullscreen) {
      const fs = document.createElement('div');
      fs.className = 'tc-btn';
      fs.innerHTML = '<i>⛶</i>Tam ekran';
      fs.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
        else document.documentElement.requestFullscreen().catch(() => undefined);
      });
      row.append(fs);
    }
    this.root.append(row);
    document.body.append(this.root);

    // --- Boş ekranda sürükleyerek bakış ---
    canvas.addEventListener('pointerdown', (e) => {
      if (!this.enabled || e.pointerType === 'mouse' || this.lookId !== -1) return;
      this.lookId = e.pointerId;
      this.lookX = e.clientX;
      this.lookY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookId) return;
      this.input.addLook((e.clientX - this.lookX) * 1.5, (e.clientY - this.lookY) * 1.5);
      this.lookX = e.clientX;
      this.lookY = e.clientY;
    });
    const endLook = (e: PointerEvent) => {
      if (e.pointerId === this.lookId) this.lookId = -1;
    };
    canvas.addEventListener('pointerup', endLook);
    canvas.addEventListener('pointercancel', endLook);
    canvas.addEventListener('lostpointercapture', endLook);

    // Dokunmatik algılanmadıysa bile ilk dokunuşta aç (dokunmatik ekranlı dizüstüler)
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' && !this.enabled) this.enable();
    }, { capture: true });
    if (TouchControls.wanted()) this.enable();
  }

  private brakeOn = false;

  enable(): void {
    this.enabled = true;
    this.input.touchMode = true;
    document.body.classList.add('touch');
    if (document.pointerLockElement) document.exitPointerLock();
    this.root.classList.toggle('show', this.visible);
  }

  /** Menü açıkken gizlenir; gizlenince tüm girdiler bırakılır. */
  setVisible(v: boolean): void {
    this.visible = v;
    this.root.classList.toggle('show', v && this.enabled);
    if (!v) {
      this.stickId = -1;
      this.lookId = -1;
      this.gasOn = this.brakeOn = false;
      this.input.touchHandbrake = false;
      this.restStick();
      for (const b of this.root.querySelectorAll('.on')) b.classList.remove('on');
    }
  }

  private sx = 0;
  private sy = 0;

  private moveStick(x: number, y: number): void {
    let dx = (x - this.cx) / R;
    let dy = (y - this.cy) / R;
    const l = Math.hypot(dx, dy);
    if (l > 1) {
      dx /= l;
      dy /= l;
    }
    this.knob.style.transform = `translate(${dx * R}px,${dy * R}px)`;
    this.sx = dx;
    this.sy = dy;
    this.applyStick();
  }

  private restStick(): void {
    this.sx = this.sy = 0;
    this.base.style.left = '120px';
    this.base.style.top = 'calc(100% - 130px)';
    this.knob.style.transform = '';
    this.stick.classList.remove('active');
    this.applyStick();
  }

  /** Joystick + pedalları Input'a yazar. Dikeyde ölü bölge geniş: direksiyon çevirirken istemeden gaz verilmesin. */
  private applyStick(): void {
    const ax = Math.abs(this.sx);
    const s = ax < 0.06 ? 0 : (ax - 0.06) / 0.94;
    this.input.touchSteer = Math.sign(this.sx) * s * (0.55 + 0.45 * s);
    const fwd = Math.max(0, (-this.sy - 0.3) / 0.7);
    const back = Math.max(0, (this.sy - 0.3) / 0.7);
    this.input.touchThrottle = this.gasOn ? 1 : fwd;
    this.input.touchBrake = this.brakeOn ? 1 : back;
  }

  private hold(cls: string, label: string, set: (on: boolean) => void): void {
    const b = document.createElement('div');
    b.className = cls;
    b.textContent = label;
    let id = -1;
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (id !== -1) return;
      id = e.pointerId;
      b.setPointerCapture(e.pointerId);
      b.classList.add('on');
      set(true);
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      b.classList.remove('on');
      set(false);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
    this.root.append(b);
  }
}
