import type { Mode, ModeChoice } from '../types';
import { DEFAULT_LAT, DEFAULT_LON, DEFAULT_SITE_ID, DEFAULT_STATION, METRO_LINE } from '../config/defaults';
import { hhmmToMin } from '../utils/time';
import { createStore } from './store';

export const PREFS_KEY = 'hemma.prefs';
export const PREFS_VERSION = 1;

export type OverrideDuration = 'none' | '30' | '60' | 'next';

export interface Prefs {
  v: number;
  mode: ModeChoice;
  /** epoch ms when a manual override expires; null = until Auto is chosen */
  overrideUntil: number | null;
  overrideDuration: OverrideDuration;
  schedule: Record<Mode, string>; // "HH:MM" start times
  sunsetEvening: boolean;
  nightTimeoutSec: number;
  softwareDim: boolean;
  fullyBrightness: boolean;
  brightness: Record<Mode, number>; // percent
  transport: {
    stationName: string;
    siteId: number | null; // resolved from SL /v1/sites, never guessed
    line: number;
    directionCode: number | null; // null = learn from destinations
    count: number;
    walkMin: number | null; // null = walking-time feature off
    marginMin: number;
    proxyBase: string; // '' = call SL directly
  };
  weather: {
    name: string;
    lat: number;
    lon: number;
    unit: 'C' | 'F';
    refreshMin: number;
  };
  spotify: {
    clientId: string;
  };
}

export function defaultPrefs(): Prefs {
  return {
    v: PREFS_VERSION,
    mode: 'auto',
    overrideUntil: null,
    overrideDuration: 'none',
    schedule: { morning: '06:00', day: '09:30', evening: '17:00', night: '22:30' },
    sunsetEvening: false,
    nightTimeoutSec: 60,
    softwareDim: true,
    fullyBrightness: false,
    brightness: { morning: 70, day: 60, evening: 35, night: 12 },
    transport: {
      stationName: DEFAULT_STATION,
      siteId: DEFAULT_SITE_ID,
      line: METRO_LINE,
      directionCode: null,
      count: 3,
      walkMin: null,
      marginMin: 2,
      proxyBase: '',
    },
    weather: { name: 'Stockholm', lat: DEFAULT_LAT, lon: DEFAULT_LON, unit: 'C', refreshMin: 15 },
    spotify: { clientId: (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined) || '' },
  };
}

const MODE_CHOICES: ModeChoice[] = ['auto', 'morning', 'day', 'evening', 'night'];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const num = (x: unknown, lo: number, hi: number, d: number) =>
  typeof x === 'number' && isFinite(x) && x >= lo && x <= hi ? x : d;
const numOrNull = (x: unknown, lo: number, hi: number, d: number | null) =>
  x === null ? null : typeof x === 'number' && isFinite(x) && x >= lo && x <= hi ? x : d;
const str = (x: unknown, d: string, max = 200) => (typeof x === 'string' && x.length <= max ? x : d);
const bool = (x: unknown, d: boolean) => (typeof x === 'boolean' ? x : d);
const hhmm = (x: unknown, d: string) => (typeof x === 'string' && hhmmToMin(x) !== null ? x : d);

/** Validate untrusted stored data field by field; anything invalid falls back to its default. */
export function validatePrefs(raw: unknown): Prefs {
  const d = defaultPrefs();
  if (!isObj(raw)) return d;
  // Future migrations: switch on raw.v here. Unknown newer versions are reset to defaults.
  if (typeof raw.v !== 'number' || raw.v > PREFS_VERSION) return d;

  const sch = isObj(raw.schedule) ? raw.schedule : {};
  const br = isObj(raw.brightness) ? raw.brightness : {};
  const t = isObj(raw.transport) ? raw.transport : {};
  const w = isObj(raw.weather) ? raw.weather : {};
  const s = isObj(raw.spotify) ? raw.spotify : {};
  const dur = raw.overrideDuration;

  const p: Prefs = {
    v: PREFS_VERSION,
    mode: MODE_CHOICES.indexOf(raw.mode as ModeChoice) >= 0 ? (raw.mode as ModeChoice) : d.mode,
    overrideUntil: numOrNull(raw.overrideUntil, 0, 1e14, null),
    overrideDuration: dur === 'none' || dur === '30' || dur === '60' || dur === 'next' ? dur : d.overrideDuration,
    schedule: {
      morning: hhmm(sch.morning, d.schedule.morning),
      day: hhmm(sch.day, d.schedule.day),
      evening: hhmm(sch.evening, d.schedule.evening),
      night: hhmm(sch.night, d.schedule.night),
    },
    sunsetEvening: bool(raw.sunsetEvening, d.sunsetEvening),
    nightTimeoutSec: num(raw.nightTimeoutSec, 15, 900, d.nightTimeoutSec),
    softwareDim: bool(raw.softwareDim, d.softwareDim),
    fullyBrightness: bool(raw.fullyBrightness, d.fullyBrightness),
    brightness: {
      morning: num(br.morning, 1, 100, d.brightness.morning),
      day: num(br.day, 1, 100, d.brightness.day),
      evening: num(br.evening, 1, 100, d.brightness.evening),
      night: num(br.night, 1, 100, d.brightness.night),
    },
    transport: {
      stationName: str(t.stationName, d.transport.stationName, 80),
      siteId: numOrNull(t.siteId, 1, 99_999_999, null),
      // (fixed up below: the default station always uses the verified id)
      line: num(t.line, 1, 999, d.transport.line),
      directionCode: numOrNull(t.directionCode, 1, 2, null),
      count: num(t.count, 1, 8, d.transport.count),
      walkMin: numOrNull(t.walkMin, 1, 60, null),
      marginMin: num(t.marginMin, 0, 15, d.transport.marginMin),
      proxyBase: typeof t.proxyBase === 'string' && (t.proxyBase === '' || /^https:\/\/[^\s]+$/.test(t.proxyBase)) ? t.proxyBase : '',
    },
    weather: {
      name: str(w.name, d.weather.name, 80),
      lat: num(w.lat, -90, 90, d.weather.lat),
      lon: num(w.lon, -180, 180, d.weather.lon),
      unit: w.unit === 'F' ? 'F' : 'C',
      refreshMin: num(w.refreshMin, 10, 60, d.weather.refreshMin),
    },
    spotify: {
      clientId: typeof s.clientId === 'string' && /^[0-9a-zA-Z]{0,64}$/.test(s.clientId) ? (s.clientId || d.spotify.clientId) : d.spotify.clientId,
    },
  };
  if (p.mode === 'auto') p.overrideUntil = null;
  if (p.transport.siteId === null && p.transport.stationName.toLocaleLowerCase('sv-SE') === DEFAULT_STATION.toLocaleLowerCase('sv-SE')) {
    p.transport.siteId = DEFAULT_SITE_ID;
  }
  return p;
}

export function loadPrefs(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Prefs {
  if (!storage) return defaultPrefs();
  try {
    const raw = storage.getItem(PREFS_KEY);
    return raw ? validatePrefs(JSON.parse(raw)) : defaultPrefs();
  } catch {
    return defaultPrefs();
  }
}

export function savePrefs(p: Prefs, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(PREFS_KEY, JSON.stringify(p)); } catch { /* quota / private mode */ }
}

export function safeStorage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export const prefs = createStore<Prefs>(defaultPrefs());

let persist = true;
export function initPrefs(opts: { persist: boolean }): void {
  persist = opts.persist;
  if (persist) prefs.set(loadPrefs());
  prefs.subscribe((p) => { if (persist) savePrefs(p); });
}

export function updatePrefs(fn: (p: Prefs) => void): void {
  const next: Prefs = JSON.parse(JSON.stringify(prefs.get()));
  fn(next);
  prefs.set(validatePrefs(next));
}
