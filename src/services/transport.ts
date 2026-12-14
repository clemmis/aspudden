import type { Departure, Departures } from '../types';
import { ENDPOINTS } from '../config/defaults';
import { parseLocalIso } from '../utils/time';
import { getJson, HttpError } from './http';

// ---------------- URL handling (direct or via the optional allow-listed proxy) ----------------

/** Rewrites an SL URL to go through the optional proxy (see /worker). '' = direct. */
export function slUrl(url: string, proxyBase: string): string {
  if (!proxyBase) return url;
  const base = proxyBase.replace(/\/+$/, '');
  return url
    .replace('https://transport.integration.sl.se/v1/', base + '/sl/transport/')
    .replace('https://deviations.integration.sl.se/v1/', base + '/sl/deviations/');
}

export const norm = (s: unknown): string =>
  typeof s === 'string' ? s.trim().toLocaleLowerCase('sv-SE').replace(/\s+/g, ' ') : '';

// ---------------- Departures ----------------

const GONE = new Set(['DEPARTED', 'PASSED', 'ASSUMEDDEPARTED', 'ABORTED', 'MISSING', 'REPLACED']);

export interface DepartureFilter {
  lines: number[];
  /** null = learn from data */
  directionCode: number | null;
  /** destinations that prove the train passes T-Centralen */
  serves: string[];
}

export interface RawDep {
  direction_code?: number;
  destination?: string;
  state?: string;
  scheduled?: string;
  expected?: string;
  journey?: { id?: number | string; state?: string };
  line?: { id?: number; designation?: string; transport_mode?: string };
  deviations?: { message?: string; consequence?: string; importance_level?: number }[];
}

/** Direction code used by trains whose destination proves they pass T-Centralen. */
export function learnDirection(deps: RawDep[], lines: number[], serves: string[]): number | null {
  const servesSet = new Set(serves.map(norm));
  const counts: Record<number, number> = {};
  for (const d of deps) {
    if (!isLine(d, lines) || typeof d.direction_code !== 'number') continue;
    if (servesSet.has(norm(d.destination))) counts[d.direction_code] = (counts[d.direction_code] || 0) + 1;
  }
  let best: number | null = null;
  for (const k in counts) if (best === null || counts[+k] > counts[best]) best = +k;
  return best;
}

function isLine(d: RawDep, lines: number[]): boolean {
  const mode = d.line?.transport_mode;
  if (mode && mode !== 'METRO') return false;
  return lines.some((l) => d.line?.id === l || d.line?.designation === String(l));
}

export function normalizeDepartures(
  raw: unknown,
  f: DepartureFilter,
  now: number,
  meta: { siteId: number; stationName: string },
): Departures & { learnedDirection: number | null; stationNotes: string[] } {
  const r = raw as { departures?: unknown; stop_deviations?: unknown };
  if (!r || !Array.isArray(r.departures)) throw new Error('Ogiltigt avgångssvar');
  const deps = r.departures as RawDep[];
  const servesSet = new Set(f.serves.map(norm));
  const learned = learnDirection(deps, f.lines, f.serves);
  const dir = f.directionCode ?? learned;

  const list: Departure[] = [];
  let shortTurns = 0;
  for (const d of deps) {
    if (!isLine(d, f.lines)) continue;
    if (dir !== null && d.direction_code !== dir) continue; // excludes Norsborg/Fruängen-bound trains
    const state = String(d.state ?? '').toUpperCase();
    const jstate = String(d.journey?.state ?? '').toUpperCase();
    if (GONE.has(state) || GONE.has(jstate)) continue;
    if (!servesSet.has(norm(d.destination))) {
      // Same direction but terminates before T-Centralen (or unknown destination): never present as serving it.
      shortTurns++;
      continue;
    }
    const scheduled = parseLocalIso(d.scheduled);
    const expected = parseLocalIso(d.expected);
    const time = expected ?? scheduled;
    if (time === null || scheduled === null) continue;
    if (time < now - 30_000) continue; // already left
    const cancelled = state === 'CANCELLED' || jstate === 'CANCELLED';
    const skipped = state === 'NOTCALLED';
    list.push({
      id: String(d.journey?.id ?? '') + '@' + scheduled,
      line: d.line?.designation ?? String(d.line?.id ?? ''),
      destination: String(d.destination),
      time,
      scheduled,
      realtime: expected !== null && state !== 'NOTEXPECTED',
      kind: cancelled ? 'cancelled' : skipped ? 'skipped' : 'normal',
      notes: (d.deviations ?? []).map((x) => String(x?.message ?? '')).filter(Boolean),
    });
  }
  list.sort((a, b) => a.time - b.time);

  const stationNotes = Array.isArray(r.stop_deviations)
    ? (r.stop_deviations as { message?: string }[]).map((x) => String(x?.message ?? '')).filter(Boolean)
    : [];

  return { ...meta, list: dedupe(list).slice(0, 12), shortTurns, learnedDirection: learned, stationNotes };
}

function dedupe(list: Departure[]): Departure[] {
  const seen = new Set<string>();
  return list.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)));
}

let paramsUnsupported = false;
export async function fetchDepartures(siteId: number, proxyBase: string, signal: AbortSignal): Promise<unknown> {
  const base = ENDPOINTS.departures(siteId);
  if (!paramsUnsupported) {
    try {
      return await getJson(slUrl(base + '?transport=METRO&forecast=60', proxyBase), signal);
    } catch (e) {
      // If the optional filters are rejected, fall back to the unfiltered call; we filter client-side anyway.
      if (!(e instanceof HttpError && e.status === 400)) throw e;
      paramsUnsupported = true;
    }
  }
  return getJson(slUrl(base, proxyBase), signal);
}

// ---------------- Presentation helpers ----------------

/** "Nu" when < 1 minute, otherwise whole minutes (floored, like SL's own signs). */
export function countdown(time: number, now: number): { text: string; minutes: number } {
  const diff = time - now;
  const minutes = Math.floor(diff / 60_000);
  if (diff < 60_000) return { text: 'Nu', minutes: 0 };
  return { text: `${minutes} min`, minutes };
}

/** Index of the first departure reachable with walking time + margin; -1 if none or feature off. */
export function firstCatchable(list: Departure[], now: number, walkMin: number | null, marginMin: number): number {
  if (walkMin === null) return -1;
  const need = (walkMin + marginMin) * 60_000;
  return list.findIndex((d) => d.kind === 'normal' && d.time - now >= need);
}
