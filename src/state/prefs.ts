import type { Mode, ModeChoice } from '../types';
import { DEFAULT_LAT, DEFAULT_LON, DEFAULT_STATION, STATIONS, type StationKey } from '../config/defaults';
import { hhmmToMin } from '../utils/time';
import { createStore } from './store';

export const PREFS_KEY = 'hemma.prefs';
export const PREFS_VERSION = 2;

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
    station: StationKey; // verified profile in config/defaults.ts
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
    /** Spotify Connect name of the speaker the quick buttons start playback on. */
    speaker: string;
    /** Starred playlists (max 12). The first four are the quick buttons; none = the first four of the user's playlists. */
    favorites: FavoritePlaylist[];
  };
}

export interface FavoritePlaylist { id: string; name: string; image: string | null; kind?: 'album' }
export const MAX_FAVORITES = 12;
const PLAYLIST_ID = /^[0-9A-Za-z]{10,40}$/;

/** v1 stored bare ids; v2 stores id, name and cover so favourites from search results can be shown anywhere. */
function validFavorites(raw: unknown[]): FavoritePlaylist[] {
  const out: FavoritePlaylist[] = [];
  for (const x of raw) {
    const f = typeof x === 'string' ? { id: x, name: '', image: null } : isObj(x) ? x : null;
    if (!f || typeof f.id !== 'string' || !PLAYLIST_ID.test(f.id) || out.some((o) => o.id === f.id)) continue;
    const name = typeof f.name === 'string' ? f.name.slice(0, 200) : '';
    const image = typeof f.image === 'string' && /^https:\/\//.test(f.image) && f.image.length < 500 ? f.image : null;
    out.push({ id: f.id, name, image, ...(f.kind === 'album' ? { kind: 'album' as const } : {}) });
  }
  return out.slice(0, MAX_FAVORITES);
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
      station: DEFAULT_STATION,
      directionCode: null,
      count: 4,
      walkMin: null,
      marginMin: 2,
      proxyBase: '',
    },
    weather: { name: 'Stockholm', lat: DEFAULT_LAT, lon: DEFAULT_LON, unit: 'C', refreshMin: 15 },
    spotify: { clientId: (import.meta.env.VITE_SPOTIFY_CLIENT_ID as string | undefined) || '', speaker: 'Living Room speaker', favorites: [] },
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

/** Station key from stored prefs; older versions stored a free-text station name. */
function pickStation(t: Record<string, unknown>): StationKey {
  if (typeof t.station === 'string' && t.station in STATIONS) return t.station as StationKey;
  const name = typeof t.stationName === 'string' ? t.stationName.trim().toLocaleLowerCase('sv-SE') : '';
  const hit = (Object.keys(STATIONS) as StationKey[]).find((k) => STATIONS[k].name.toLocaleLowerCase('sv-SE') === name);
  return hit ?? DEFAULT_STATION;
}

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
      station: pickStation(t),
      directionCode: numOrNull(t.directionCode, 1, 2, null),
      // v1 defaulted to 3 departures; v2 shows 4 on the home card.
      count: raw.v < 2 && t.count === 3 ? 4 : num(t.count, 1, 4, d.transport.count),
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
      speaker: str(s.speaker, d.spotify.speaker, 80) || d.spotify.speaker,
      favorites: Array.isArray(s.favorites)
        ? validFavorites(s.favorites)
        : [],
    },
  };
  if (p.mode === 'auto') p.overrideUntil = null;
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
