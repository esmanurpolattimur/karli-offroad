// Oyuncu ayarları: localStorage'da saklanır.
import type { QualityLevel } from '../config.ts';

export interface Settings {
  quality: QualityLevel;
  /** 0..1 */
  volume: number;
  /** Fare hassasiyeti çarpanı (0.3..2.5) */
  mouseSensitivity: number;
  /** Kamera sarsıntısı (0..1.5) */
  cameraShake: number;
  /** Yüz efektini azalt */
  reducedFace: boolean;
  /** Kontroller ilk açılışta gösterildi mi */
  seenControls: boolean;
}

const KEY = 'karli-offroad.settings';
const DEFAULTS: Settings = { quality: 'medium', volume: 0.8, mouseSensitivity: 1, cameraShake: 1, reducedFace: false, seenControls: false };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const s = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
    if (s.quality !== 'low' && s.quality !== 'medium' && s.quality !== 'high') s.quality = DEFAULTS.quality;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Gizli sekme vb.: ayarlar yalnızca bu oturumda geçerli kalır
  }
}

const BEST_KEY = 'karli-offroad.best';

export function loadBestTime(): number | null {
  try {
    const v = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

export function saveBestTime(t: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(t));
  } catch {
    // yok say
  }
}

/** 83.42 → "1:23.4" */
export function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}
