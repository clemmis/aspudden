import type { Weather, WeatherDay, WeatherHour } from '../types';
import { ENDPOINTS } from '../config/defaults';
import { getJson } from './http';

/** WMO weather interpretation codes (Open-Meteo) → Swedish description. */
export function weatherText(code: number, isDay = true): string {
  if (code === 0) return isDay ? 'Soligt' : 'Klart';
  if (code === 1) return isDay ? 'Mestadels soligt' : 'Mestadels klart';
  if (code === 2) return 'Delvis molnigt';
  if (code === 3) return 'Molnigt';
  if (code === 45 || code === 48) return 'Dimma';
  if (code >= 51 && code <= 55) return 'Duggregn';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'Underkylt regn';
  if (code >= 61 && code <= 65) return 'Regn';
  if (code >= 71 && code <= 77) return 'Snö';
  if (code >= 80 && code <= 82) return 'Regnskurar';
  if (code === 85 || code === 86) return 'Snöbyar';
  if (code >= 95) return 'Åska';
  return 'Okänt väder';
}

export type WeatherIconKind =
  | 'sun' | 'moon' | 'partly-day' | 'partly-night' | 'cloud' | 'fog'
  | 'drizzle' | 'rain' | 'sleet' | 'snow' | 'thunder' | 'unknown';

export function weatherIcon(code: number, isDay = true): WeatherIconKind {
  if (code === 0) return isDay ? 'sun' : 'moon';
  if (code === 1 || code === 2) return isDay ? 'partly-day' : 'partly-night';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 55) return 'drizzle';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'sleet';
  if ((code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95) return 'thunder';
  return 'unknown';
}

export function buildWeatherUrl(lat: number, lon: number, unit: 'C' | 'F'): string {
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: 'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m',
    hourly: 'temperature_2m,apparent_temperature,precipitation_probability,weather_code,is_day,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
    timezone: 'Europe/Stockholm',
    timeformat: 'unixtime',
    wind_speed_unit: 'ms',
    forecast_days: '8',
  });
  if (unit === 'F') q.set('temperature_unit', 'fahrenheit');
  return ENDPOINTS.weather + '?' + q.toString();
}

const isNum = (x: unknown): x is number => typeof x === 'number' && isFinite(x);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** Strict normalisation: missing/garbled fields throw instead of being invented. */
export function normalizeWeather(raw: unknown, unit: 'C' | 'F'): Weather {
  const r = raw as Record<string, Record<string, unknown>>;
  const c = r?.current;
  if (!c || !isNum(c.temperature_2m) || !isNum(c.weather_code)) throw new Error('Ogiltigt vädersvar');

  const h = r.hourly ?? {};
  const ht = arr(h.time);
  const hours: WeatherHour[] = [];
  for (let i = 0; i < ht.length; i++) {
    const t = ht[i], temp = arr(h.temperature_2m)[i], code = arr(h.weather_code)[i];
    if (!isNum(t) || !isNum(temp) || !isNum(code)) continue;
    const pp = arr(h.precipitation_probability)[i];
    const fl = arr(h.apparent_temperature)[i];
    const w = arr(h.wind_speed_10m)[i];
    hours.push({
      time: t * 1000, temp, code,
      feelsLike: isNum(fl) ? fl : temp,
      precipProb: isNum(pp) ? pp : null,
      isDay: arr(h.is_day)[i] !== 0,
      wind: isNum(w) ? w : 0,
    });
  }

  const d = r.daily ?? {};
  const dt = arr(d.time);
  const days: WeatherDay[] = [];
  for (let i = 0; i < dt.length; i++) {
    const t = dt[i], mn = arr(d.temperature_2m_min)[i], mx = arr(d.temperature_2m_max)[i], code = arr(d.weather_code)[i];
    if (!isNum(t) || !isNum(mn) || !isNum(mx) || !isNum(code)) continue;
    const pp = arr(d.precipitation_probability_max)[i];
    const sr = arr(d.sunrise)[i], ss = arr(d.sunset)[i];
    days.push({
      date: t * 1000, code, min: mn, max: mx,
      precipProb: isNum(pp) ? pp : null,
      sunrise: isNum(sr) ? sr * 1000 : 0,
      sunset: isNum(ss) ? ss * 1000 : 0,
    });
  }

  return {
    now: {
      temp: c.temperature_2m,
      feelsLike: isNum(c.apparent_temperature) ? c.apparent_temperature : c.temperature_2m,
      code: c.weather_code,
      isDay: c.is_day !== 0,
      wind: isNum(c.wind_speed_10m) ? c.wind_speed_10m : 0,
    },
    hours,
    days,
    unit,
  };
}

export async function fetchWeather(lat: number, lon: number, unit: 'C' | 'F', signal: AbortSignal): Promise<Weather> {
  return normalizeWeather(await getJson(buildWeatherUrl(lat, lon, unit), signal), unit);
}

/** Round to whole degrees and avoid "-0". Uses the typographic minus sign. */
export function fmtTemp(t: number): string {
  const r = Math.round(t);
  return (r < 0 ? '−' + Math.abs(r) : String(r === 0 ? 0 : r)) + '°';
}

// ---- local cache of last good response (non-sensitive) ----
const KEY = 'hemma.cache.weather';
export function loadWeatherCache(): { data: Weather; updatedAt: number } | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || !isNum(p.updatedAt) || !p.data?.now) return null;
    return p;
  } catch { return null; }
}
export function saveWeatherCache(data: Weather): void {
  try { localStorage.setItem(KEY, JSON.stringify({ data, updatedAt: Date.now() })); } catch { /* ignore */ }
}
