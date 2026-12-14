import type { PlaylistTile } from '../services/spotify';
/*
 * DEMO DATA ONLY. Loaded exclusively when the URL contains ?demo=true. Nothing in here is ever used as a
 * production fallback. Times are relative to a frozen clock so screenshots are deterministic.
 * Raw payloads imitate the provider schemas so the real normalisers and filters are exercised.
 */
import type { Mode, Playback } from '../types';
import { fromZoned } from '../utils/time';

export type Scenario =
  | 'normal' | 'minor' | 'major' | 'suspended' | 'cancelled' | 'nodepartures' | 'stalemetro'
  | 'weatherfail' | 'playing' | 'paused' | 'disconnected' | 'nodevice' | 'idle' | 'offline' | 'nightexpanded'
  | 'walk' | 'longtitle';

export const DEMO_SITE_ID = 1000001; // fictional, clearly not an SL id

/** Sunday 13 December 2026, Stockholm time. */
export const DEMO_TIME: Record<Mode, number> = {
  morning: fromZoned(2026, 12, 13, 7, 32),
  day: fromZoned(2026, 12, 13, 12, 0),
  evening: fromZoned(2026, 12, 13, 19, 40),
  night: fromZoned(2026, 12, 13, 22, 47),
};

const pad = (n: number) => String(n).padStart(2, '0');
function localIso(epoch: number): string {
  // Demo-only: format as Stockholm local without offset (like SL). Uses Intl via a fixed formatter.
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const p: Record<string, string> = {};
  f.formatToParts(new Date(epoch)).forEach((x) => { p[x.type] = x.value; });
  return `${p.year}-${p.month}-${p.day}T${pad(+p.hour % 24)}:${p.minute}:${p.second}`;
}

export function demoDepartures(now: number, s: Set<Scenario>): unknown {
  if (s.has('nodepartures')) return { departures: [], stop_deviations: [] };
  const mk = (min: number, dest: string, dir: number, extra: Record<string, unknown> = {}) => {
    const t = now + min * 60_000;
    return {
      destination: dest, direction_code: dir, direction: dest,
      state: 'EXPECTED', scheduled: localIso(t - (min > 10 ? 60_000 : 0)), expected: localIso(t),
      journey: { id: 9000 + min, state: 'EXPECTED' },
      line: { id: 13, designation: '13', transport_mode: 'METRO', group_of_lines: 'Tunnelbanans röda linje' },
      deviations: [], ...extra,
    };
  };
  const list = [
    mk(4, 'Ropsten', 2),
    mk(3, 'Norsborg', 1), // opposite direction: must be filtered out
    mk(12, 'Ropsten', 2, s.has('cancelled') ? { state: 'CANCELLED', journey: { id: 9012, state: 'CANCELLED' } } : {}),
    mk(9, 'Fittja', 1),
    mk(16, 'Liljeholmen', 2), // short-turn: does not reach T-Centralen, must be excluded
    mk(20, 'Ropsten', 2),
    mk(28, 'Ropsten', 2, { state: 'NOTEXPECTED', expected: undefined }),
    mk(36, 'Ropsten', 2),
    mk(44, 'Ropsten', 2),
    mk(52, 'Gärdet', 2),
    mk(-2, 'Ropsten', 2, { state: 'DEPARTED' }),
  ];
  return { departures: list, stop_deviations: [] };
}

export function demoDeviations(now: number, s: Set<Scenario>): unknown[] {
  const iso = (t: number) => localIso(t);
  const line13 = [{ id: 13, designation: '13', transport_mode: 'METRO', name: 'Röda linjen' }];
  const out: unknown[] = [];
  const add = (id: number, header: string, details: string, areas: { id: number; name: string }[] = [], from = now - 20 * 60_000) =>
    out.push({
      deviation_case_id: id, version: 1,
      publish: { from: iso(from), upto: iso(now + 3 * 3600_000) },
      priority: { importance_level: 5, influence_level: 4, urgency_level: 3 },
      message_variants: [{ header, details, language: 'sv' }],
      scope: { lines: line13, stop_areas: areas },
    });
  if (s.has('minor')) add(501, 'Försenad trafik på röda linjen', 'Tågen mot Ropsten och Mörby centrum är försenade på grund av ett signalfel vid Liljeholmen. Räkna med längre restid.', [{ id: 9294, name: 'Liljeholmen' }]);
  if (s.has('major')) add(502, 'Begränsad trafik på linje 13', 'På grund av ett spårfel vid Slussen går färre tåg mot city. Räkna med förseningar och glesare trafik.', [{ id: 9192, name: 'Slussen' }]);
  if (s.has('suspended')) add(503, 'Trafiken på röda linjen är inställd', 'Ingen trafik mellan Liljeholmen och T-Centralen på grund av ett tekniskt fel. Ersättningsbussar är beställda.');
  // Irrelevant: other line, should be filtered out
  out.push({
    deviation_case_id: 777, version: 1,
    publish: { from: iso(now - 3600_000), upto: iso(now + 3600_000) },
    message_variants: [{ header: 'Hissen ur funktion vid Fridhemsplan', details: 'Hissen till plattformen är ur funktion.', language: 'sv' }],
    scope: { lines: [{ id: 17, designation: '17', transport_mode: 'METRO' }], stop_areas: [{ id: 9115, name: 'Fridhemsplan' }] },
  });
  // Planned works (future)
  out.push({
    deviation_case_id: 888, version: 2,
    publish: { from: iso(now + 5 * 86400_000), upto: iso(now + 7 * 86400_000) },
    message_variants: [{ header: 'Planerat arbete: ersättningsbussar Liljeholmen–Slussen', details: 'Natten mot 19 december ersätts tunnelbanan av bussar mellan Liljeholmen och Slussen.', language: 'sv' }],
    scope: { lines: line13, stop_areas: [] },
  });
  return [out];
}

export function demoWeather(now: number): unknown {
  // Plausible mid-December Stockholm values. Hour 0 = start of current hour.
  const hour0 = Math.floor(now / 3600_000) * 3600_000;
  const hoursN = 48;
  const time: number[] = [], temp: number[] = [], feels: number[] = [], pp: number[] = [], code: number[] = [], isDay: number[] = [], wind: number[] = [];
  for (let i = 0; i < hoursN; i++) {
    const t = hour0 + i * 3600_000;
    const h = new Date(t + 3600_000).getUTCHours(); // CET in December
    time.push(t / 1000);
    temp.push(Math.round((1.5 * Math.sin(((h - 9) / 24) * 2 * Math.PI) + (i < 24 ? 1 : -0.5)) * 10) / 10);
    feels.push(temp[i] - 4);
    pp.push([5, 10, 10, 20, 35, 40, 30, 15][i % 8]);
    code.push(i % 7 === 4 ? 61 : i % 5 === 0 ? 3 : 2);
    isDay.push(h >= 9 && h < 15 ? 1 : 0);
    wind.push(3 + (i % 4));
  }
  const day0 = fromZoned(2026, 12, 13);
  const days = 8;
  const dTime: number[] = [], dMin: number[] = [], dMax: number[] = [], dCode: number[] = [], dPp: number[] = [], sr: number[] = [], ss: number[] = [];
  const mins = [-1, -2, -1, 0, -3, -4, -2, -1];
  const maxs = [2, 1, 0, 2, 1, -1, 0, 1];
  const codes = [2, 3, 71, 2, 0, 3, 61, 2];
  for (let i = 0; i < days; i++) {
    const d = day0 + i * 86400_000;
    dTime.push(d / 1000); dMin.push(mins[i]); dMax.push(maxs[i]); dCode.push(codes[i]); dPp.push([20, 30, 70, 10, 0, 40, 60, 20][i]);
    sr.push((d + (8 * 60 + 41) * 60_000) / 1000); ss.push((d + (14 * 60 + 48) * 60_000) / 1000);
  }
  const ci = 0;
  return {
    current: { time: now / 1000, temperature_2m: 2.2, apparent_temperature: -1.6, weather_code: 2, is_day: isDay[ci], wind_speed_10m: 4.1 },
    hourly: { time, temperature_2m: temp, apparent_temperature: feels, precipitation_probability: pp, weather_code: code, is_day: isDay, wind_speed_10m: wind },
    daily: { time: dTime, weather_code: dCode, temperature_2m_max: dMax, temperature_2m_min: dMin, precipitation_probability_max: dPp, sunrise: sr, sunset: ss },
  };
}

export function demoPlayback(now: number, s: Set<Scenario>, base: string, mode: Mode): Playback | null {
  if (s.has('nodevice')) return null;
  const evening = mode === 'evening' || mode === 'night';
  return {
    hasDevice: true,
    deviceName: 'Living Room speaker',
    deviceId: 'demo-living-room',
    volume: 40,
    supportsVolume: true,
    contextUri: null,
    isPlaying: !s.has('paused'),
    trackId: 'demo-track',
    title: s.has('longtitle') ? 'All Too Well (10 Minute Version) (Taylor\'s Version) (From The Vault)' : evening ? 'Riverside' : 'Holocene',
    artists: s.has('longtitle') ? 'Taylor Swift, Phoebe Bridgers, Chris Stapleton' : evening ? 'Agnes Obel' : 'Bon Iver',
    album: evening ? 'Philharmonics' : 'Bon Iver, Bon Iver',
    artSmall: base + 'demo/cover.svg',
    artLarge: base + 'demo/cover.svg',
    progressMs: 98_000,
    durationMs: 336_000,
    shuffle: false,
    repeat: 'off',
    disallows: {},
    sampledAt: now,
  };
}

/** Demo playlist tiles (fictional names, local cover). */
export function demoPlaylists(base: string): PlaylistTile[] {
  return ['Söndagsmorgon', 'Middag', 'Fokus', 'Kvällslugnt', 'Fest'].map((name, i) => ({ id: 'demoPlaylist0' + i, name, image: base + 'demo/cover.svg' }));
}

/** Demo search results: clearly fictional names, local cover. */
export function demoSearch(label: string, base: string): PlaylistTile[] {
  return Array.from({ length: 12 }, (_, i) => ({ id: `demoSearch${label.replace(/[^A-Za-z]/g, '')}${i}`.padEnd(12, 'x'), name: `${label} ${i + 1}`, image: base + 'demo/cover.svg' }));
}
