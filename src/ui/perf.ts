// F3 performans paneli ve otomatik kalite düşürme.
// FPS 3 sn boyunca 45'in altında kalırsa sırayla: ortam gölgelemesi kapanır → parçacık sayısı azalır → gölge çözünürlüğü düşer.
import type { WebGLRenderer } from 'three';
import { PERF } from '../config.ts';

export interface PerfHooks {
  renderer: WebGLRenderer;
  particleCount(): number;
  /** Bir kademe düşür; yapılan işin açıklamasını döner (yapılacak iş yoksa null). */
  degrade(): string | null;
  notify(msg: string): void;
}

export class PerfMonitor {
  private readonly el = document.createElement('div');
  private readonly hooks: PerfHooks;
  visible = false;
  fps = 60;
  private frames = 0;
  private acc = 0;
  private slowTime = 0;
  private grace = 4;
  /** Uygulanan düşürme kademesi sayısı. */
  level = 0;
  private lastText = '';
  /** CPU süreleri (ms, üstel ortalama): toplam kare, fizik, çizim komutları. */
  cpuMs = 0;
  physMs = 0;
  renderMs = 0;
  cpu(total: number, phys: number, render: number): void {
    this.cpuMs += (total - this.cpuMs) * 0.1;
    this.physMs += (phys - this.physMs) * 0.1;
    this.renderMs += (render - this.renderMs) * 0.1;
  }
  /** Otomatik düşürme açık mı (testlerde kapatılabilir). */
  auto = true;

  constructor(hooks: PerfHooks) {
    this.hooks = hooks;
    this.el.style.cssText =
      'position:fixed;left:12px;top:12px;padding:8px 11px;background:#05080cc8;color:#cfe3f5;font:600 12px/1.5 ui-monospace,Consolas,monospace;border-radius:8px;pointer-events:none;white-space:pre;display:none;z-index:5';
    document.body.appendChild(this.el);
  }

  toggle(): void {
    this.visible = !this.visible;
    this.el.style.display = this.visible ? 'block' : 'none';
  }

  /** Kalite değişince (ayar) düşürme sayacını sıfırla. */
  resetLevel(): void {
    this.level = 0;
    this.slowTime = 0;
    this.grace = 4;
  }

  update(dt: number): void {
    this.frames++;
    this.acc += dt;
    if (this.acc < 0.5) return;
    this.fps = this.frames / this.acc;
    const window = this.acc;
    this.frames = 0;
    this.acc = 0;

    if (this.auto) {
      if (this.grace > 0) this.grace -= window;
      else if (this.fps < PERF.minFps) {
        this.slowTime += window;
        if (this.slowTime >= PERF.window) {
          const msg = this.hooks.degrade();
          if (msg) {
            this.level++;
            this.hooks.notify(msg);
          }
          this.slowTime = 0;
          this.grace = 2;
        }
      } else this.slowTime = 0;
    }

    if (!this.visible) return;
    const info = this.hooks.renderer.info;
    const text =
      `FPS        ${this.fps.toFixed(0)}  (${(1000 / Math.max(this.fps, 1)).toFixed(1)} ms)\n` +
      `CPU        ${this.cpuMs.toFixed(1)} ms (fizik ${this.physMs.toFixed(1)}, çizim ${this.renderMs.toFixed(1)})\n` +
      `Draw call  ${info.render.calls}\n` +
      `Üçgen      ${(info.render.triangles / 1000).toFixed(0)} bin\n` +
      `Parçacık   ${this.hooks.particleCount()}\n` +
      `Çözünürlük ×${this.hooks.renderer.getPixelRatio().toFixed(2)}\n` +
      `Düşürme    ${this.level}`;
    if (text !== this.lastText) {
      this.el.textContent = text;
      this.lastText = text;
    }
  }
}
