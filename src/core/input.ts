// Klavye, fare ve gamepad girdisi. Kare başına tek okuma; bellek ayırmaz.

export class Input {
  private down = new Set<string>();
  private pressedQueue = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  pointerLocked = false;
  /** Gamepad analog değerleri (yoksa 0). */
  padThrottle = 0;
  padBrake = 0;
  padSteer = 0;
  padLookX = 0;
  padLookY = 0;
  padHandbrake = false;
  private padPrev: boolean[] = [];
  private padPressed = new Set<number>();
  hasPad = false;
  /** Dokunmatik ekran kontrolleri (tablet). touchMode açıkken fare kilidi istenmez. */
  touchMode = false;
  touchSteer = 0;
  touchThrottle = 0;
  touchBrake = 0;
  touchHandbrake = false;
  private pad: Gamepad | null = null;
  private rumbleUntil = 0;

  private readonly canvas: HTMLElement;

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3' || e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Tab') e.preventDefault();
      if (!this.down.has(e.code)) this.pressedQueue.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    window.addEventListener('mousemove', (e) => {
      if (this.pointerLocked) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
    });
  }

  requestPointerLock(): void {
    if (this.touchMode) return;
    if (!this.pointerLocked) this.canvas.requestPointerLock?.()?.catch?.(() => undefined);
  }

  /** Ekran düğmesi: tuşa bir kez basılmış gibi davranır. */
  tap(code: string): void {
    this.pressedQueue.add(code);
  }

  /** Dokunmatik sürükleme ile bakış (fare kilidinden bağımsız). */
  addLook(dx: number, dy: number): void {
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  /** Bu karede yeni basıldı mı (bir kez tüketilir). */
  pressed(code: string): boolean {
    if (this.pressedQueue.has(code)) {
      this.pressedQueue.delete(code);
      return true;
    }
    return false;
  }

  padButtonPressed(index: number): boolean {
    if (this.padPressed.has(index)) {
      this.padPressed.delete(index);
      return true;
    }
    return false;
  }

  /** Kare başında çağrılır: gamepad durumunu okur. */
  poll(): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let pad: Gamepad | null = null;
    for (const p of pads) if (p && p.connected) pad = p;
    this.hasPad = !!pad;
    this.pad = pad;
    if (!pad) {
      this.padThrottle = this.padBrake = this.padSteer = this.padLookX = this.padLookY = 0;
      this.padHandbrake = false;
      return;
    }
    const dz = (v: number) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
    this.padSteer = dz(pad.axes[0] ?? 0);
    this.padLookX = dz(pad.axes[2] ?? 0);
    this.padLookY = dz(pad.axes[3] ?? 0);
    this.padThrottle = pad.buttons[7]?.value ?? 0;
    this.padBrake = pad.buttons[6]?.value ?? 0;
    this.padHandbrake = !!pad.buttons[0]?.pressed;
    for (let i = 0; i < pad.buttons.length; i++) {
      const p = pad.buttons[i].pressed;
      if (p && !this.padPrev[i]) this.padPressed.add(i);
      this.padPrev[i] = p;
    }
  }

  /** Gamepad titreşimi (varsa). strong/weak 0..1. Çok sık çağrıyı süzer. */
  rumble(strong: number, weak: number, ms: number): void {
    if (!this.pad && this.touchMode) {
      // Tablet: titreşim motoru varsa (Android) yalnızca güçlü darbelerde kısa titreşim
      if (strong < 0.45) return;
      const now = performance.now();
      if (now < this.rumbleUntil) return;
      this.rumbleUntil = now + ms + 150;
      navigator.vibrate?.(Math.min(60, ms * 0.5));
      return;
    }
    const act = (this.pad as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } }) | null)?.vibrationActuator;
    if (!act?.playEffect) return;
    const now = performance.now();
    if (now < this.rumbleUntil - ms * 0.5) return;
    this.rumbleUntil = now + ms;
    act.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) }).catch(() => undefined);
  }

  /** Fare hareketini tüketir. */
  consumeMouse(): void {
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  clearPressed(): void {
    this.pressedQueue.clear();
    this.padPressed.clear();
  }
}
