import type { Mode } from '../types';

/*
 * Two layers:
 *  1. Software dimming (always available): CSS variable --dim drives a fixed overlay's opacity.
 *     It only darkens pixels; the LCD backlight and power draw are unchanged.
 *  2. Optional hardware backlight via Fully Kiosk's JavaScript Interface (Fully PLUS licence,
 *     "Enable JavaScript Interface" in Advanced Web Settings). Detected at runtime; never assumed.
 *     No Fully remote-admin password is used or stored here.
 */

interface FullyApi {
  setScreenBrightness?: (v: number) => void;
  getScreenBrightness?: () => number;
}

export function fully(): FullyApi | null {
  const f = (window as unknown as { fully?: FullyApi }).fully;
  return f && typeof f.setScreenBrightness === 'function' ? f : null;
}

const SOFT_DIM: Record<Mode, number> = { morning: 0, day: 0, evening: 0.06, night: 0.1 };

export function applyBrightness(mode: Mode, nightIdle: boolean, hw: Record<Mode, number> | null): void {
  const root = document.documentElement;
  const soft = root.dataset.softdim !== 'off';
  root.style.setProperty('--dim', soft ? String(SOFT_DIM[mode] + (nightIdle ? 0.05 : 0)) : '0');
  if (!hw) return;
  const f = fully();
  if (!f) return;
  const pct = Math.max(1, Math.min(100, hw[mode] * (nightIdle ? 0.7 : 1)));
  try { f.setScreenBrightness!(Math.round((pct / 100) * 255)); } catch { /* interface disabled */ }
}

// ---------- Wi-Fi via Fully Kiosk (same JavaScript Interface requirement) ----------
interface FullyWifi { openWifiSettings?: () => void; getWifiSsid?: () => string; isWifiConnected?: () => boolean }

/** Fully's Wi-Fi helpers, or null outside Fully / with the JavaScript Interface off. A web page can't change Wi-Fi itself. */
export function fullyWifi(): Required<Pick<FullyWifi, 'openWifiSettings'>> & FullyWifi | null {
  const f = (window as unknown as { fully?: FullyWifi }).fully;
  return f && typeof f.openWifiSettings === 'function' ? (f as Required<Pick<FullyWifi, 'openWifiSettings'>> & FullyWifi) : null;
}

export function wifiName(): string | null {
  try {
    const s = fullyWifi()?.getWifiSsid?.();
    return s ? s.replace(/^"|"$/g, '') : null; // Android wraps SSIDs in quotes
  } catch { return null; }
}
