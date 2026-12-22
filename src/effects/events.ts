// Efektler arası olay kanalı (ses, sarsıntı ve görsel katmanlar aynı karede tepki verir). Yayında bellek ayırmaz.

export type SplashKind = 'mud' | 'water' | 'snow';

export interface EffectListener {
  /** Ön cama parçacık çarptı. strength 0..1 */
  glassHit?(kind: SplashKind, strength: number): void;
  /** Yüze çamur/su geldi. */
  faceHit?(kind: SplashKind, strength: number): void;
  /** Teker sert biçimde çamura/suya girdi (sıçrama başladı). */
  wheelSplash?(kind: SplashKind, strength: number): void;
  /** Silecek kolu bir uca vardı. */
  wiperStroke?(): void;
  /** Cam suyu fışkırtıldı. */
  washer?(): void;
}

export class EffectEvents {
  private readonly listeners: EffectListener[] = [];

  add(l: EffectListener): void {
    this.listeners.push(l);
  }

  glassHit(kind: SplashKind, strength: number): void {
    for (const l of this.listeners) l.glassHit?.(kind, strength);
  }

  faceHit(kind: SplashKind, strength: number): void {
    for (const l of this.listeners) l.faceHit?.(kind, strength);
  }

  wheelSplash(kind: SplashKind, strength: number): void {
    for (const l of this.listeners) l.wheelSplash?.(kind, strength);
  }

  wiperStroke(): void {
    for (const l of this.listeners) l.wiperStroke?.();
  }

  washer(): void {
    for (const l of this.listeners) l.washer?.();
  }
}
