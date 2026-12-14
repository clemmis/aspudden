import type { Disruption, Severity, TrafficStatus } from '../types';
import { ENDPOINTS, STALE, type StationProfile } from '../config/defaults';
import { parseLocalIso } from '../utils/time';
import { getJson } from './http';
import { norm, slUrl } from './transport';

interface RawVariant { header?: string; details?: string; language?: string; scope_alias?: string }
interface RawDeviation {
  deviation_case_id?: number | string;
  version?: number;
  publish?: { from?: string; upto?: string };
  priority?: { importance_level?: number; influence_level?: number; urgency_level?: number };
  message_variants?: RawVariant[];
  scope?: {
    stop_areas?: { id?: number; name?: string }[];
    lines?: { id?: number; designation?: string; transport_mode?: string }[];
  };
}


const RE_FACILITY = /\b(hiss|hissen|hissar|rulltrappa|rulltrappan|rulltrappor|entré|entrén|uppgång|uppgången|ingång|toalett)/;
const RE_SUSPENDED = /(trafiken är inställd|trafiken inställd|inställd trafik|inställda tåg|ingen trafik|trafiken är avstängd|trafikstopp|stopp i trafiken)/;
const RE_TRAIN = /(trafik|tåg|tågen|spår|signal)/;
const RE_MAJOR = /(begränsad|stora förseningar|större förseningar|kraftiga förseningar|ersättningsbuss|stannar inte|passerar utan uppehåll|glesare trafik|färre avgångar|kortare tåg)/;

export function classify(text: string): { severity: Severity; affectsTraffic: boolean } {
  const t = text.toLocaleLowerCase('sv-SE');
  // Lifts, escalators, entrances: station facilities, not train service (e.g. "Avstängd hiss vid Zinkensdamm").
  if (RE_FACILITY.test(t) && !RE_TRAIN.test(t.replace(/tillgänglighet\w*/g, ''))) return { severity: 'info', affectsTraffic: false };
  if (RE_SUSPENDED.test(t)) return { severity: 'suspended', affectsTraffic: true };
  if (RE_MAJOR.test(t)) return { severity: 'major', affectsTraffic: true };
  return { severity: 'minor', affectsTraffic: true };
}

/**
 * Relevance for home → T-Centralen:
 *  - scoped to one of the station's lines and either line-wide or touching a station on the home–T-Centralen segment, or
 *  - scoped to the home site itself (station-level notices such as lifts).
 */
export type RouteScope = Pick<StationProfile, 'lines' | 'segment' | 'siteId' | 'serves' | 'away'>;

const lc = (s: string) => s.toLocaleLowerCase('sv-SE');
const isLetter = (c: string | undefined) => !!c && /[a-zåäöéü0-9]/.test(c);
function saysTowards(text: string, name: string): boolean {
  const needle = 'mot ' + lc(name);
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
    if (!isLetter(text[i - 1]) && !isLetter(text[i + needle.length])) return true;
  }
  return false;
}

/** True when the message only names outbound destinations ("mot Alvik"), never a city-bound one. */
export function outboundOnly(d: RawDeviation, route: RouteScope): boolean {
  const text = lc((d.message_variants ?? []).map((v) => `${v?.header ?? ''} ${v?.details ?? ''}`).join(' '));
  const away = [...route.away, ...route.segment.slice(0, -1)]; // the segment minus T-Centralen is behind a city-bound rider
  return away.some((n) => saysTowards(text, n)) && !route.serves.some((n) => saysTowards(text, n));
}

export function isRelevant(d: RawDeviation, route: RouteScope): boolean {
  const lines = d.scope?.lines ?? [];
  const areas = d.scope?.stop_areas ?? [];
  const segment = new Set(route.segment.map(norm));
  const onLine = lines.some((l) => route.lines.some((n) => l?.id === n || l?.designation === String(n)) && (!l.transport_mode || l.transport_mode === 'METRO'));
  const onSegment = areas.some((a) => segment.has(norm(a?.name)) || a?.id === route.siteId);
  const atHome = areas.some((a) => norm(a?.name) === norm(route.segment[0]) || a?.id === route.siteId);
  if (onLine) return (areas.length === 0 || onSegment) && !outboundOnly(d, route);
  if (lines.length === 0) return atHome;
  return false;
}

export function normalizeDeviations(lists: unknown[], route: RouteScope, now: number): Disruption[] {
  // Deduplicate on deviation_case_id, keeping the highest version.
  const byId = new Map<string, RawDeviation>();
  for (const raw of lists) {
    if (!Array.isArray(raw)) continue;
    for (const d of raw as RawDeviation[]) {
      if (!d || d.deviation_case_id === undefined) continue;
      if (!isRelevant(d, route)) continue;
      const id = String(d.deviation_case_id);
      const prev = byId.get(id);
      if (!prev || (d.version ?? 0) > (prev.version ?? 0)) byId.set(id, d);
    }
  }
  const out: Disruption[] = [];
  byId.forEach((d, id) => {
    const variants = d.message_variants ?? [];
    const v = variants.find((x) => x?.language === 'sv') ?? variants[0];
    if (!v) return;
    const header = String(v.header ?? '').trim();
    const details = String(v.details ?? '').trim();
    const from = parseLocalIso(d.publish?.from);
    const until = parseLocalIso(d.publish?.upto);
    const { severity, affectsTraffic } = classify(header + ' ' + details);
    out.push({
      id, header, details, severity, affectsTraffic,
      active: (from === null || from <= now) && (until === null || now <= until),
      from, until,
    });
  });
  const rank: Record<Severity, number> = { suspended: 3, major: 2, minor: 1, info: 0 };
  return out.sort((a, b) => Number(b.active) - Number(a.active) || rank[b.severity] - rank[a.severity]);
}

let cycle = 0;
let cachedSite: unknown = [];
let cachedFuture: unknown = [];
/** Call when the home station changes so cached station/planned results from the old station are not reused. */
export function resetDeviationCache(): void { cycle = 0; cachedSite = []; cachedFuture = []; }

/**
 * One poll = all-metro query every minute; station query and planned (future) query every 5th cycle.
 * Filters are combined client-side and deduplicated; we never assume one combined query returns everything.
 */
export async function fetchDeviations(route: RouteScope, proxyBase: string, signal: AbortSignal, now: number): Promise<Disruption[]> {
  const base = ENDPOINTS.deviations;
  // One query for all metro messages (a short list), filtered client-side by line; avoids one request per line.
  const lineQ = getJson(slUrl(`${base}?transport_mode=METRO`, proxyBase), signal);
  const full = cycle % 5 === 0;
  cycle++;
  const [byLine, bySite, future] = await Promise.all([
    lineQ,
    full ? getJson(slUrl(`${base}?site=${route.siteId}`, proxyBase), signal) : Promise.resolve(cachedSite),
    full ? getJson(slUrl(`${base}?future=true&transport_mode=METRO`, proxyBase), signal) : Promise.resolve(cachedFuture),
  ]);
  if (!Array.isArray(byLine)) throw new Error('Ogiltigt störningssvar');
  cachedSite = bySite;
  cachedFuture = future;
  return normalizeDeviations([byLine, bySite, future], route, now);
}

/**
 * Traffic status. "normal" only after a successful AND fresh check with no relevant active traffic disruption.
 */
export function trafficStatus(list: Disruption[] | null, updatedAt: number | null, now: number, staleMs = STALE.deviations): TrafficStatus {
  if (!list || updatedAt === null || now - updatedAt > staleMs) return 'unknown';
  const active = list.filter((d) => d.active && d.affectsTraffic);
  if (active.some((d) => d.severity === 'suspended')) return 'suspended';
  if (active.some((d) => d.severity === 'major')) return 'major';
  if (active.length) return 'minor';
  return 'normal';
}

export const STATUS_TEXT: Record<TrafficStatus, string> = {
  normal: 'Normal trafik',
  minor: 'Mindre förseningar',
  major: 'Begränsad trafik',
  suspended: 'Trafiken inställd',
  unknown: 'Trafikstatus ej tillgänglig',
};
