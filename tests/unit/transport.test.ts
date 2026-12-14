import { describe, expect, it } from 'vitest';
import { countdown, firstCatchable, learnDirection, normalizeDepartures, slUrl } from '../../src/services/transport';
import { classify, isRelevant, normalizeDeviations, trafficStatus } from '../../src/services/deviations';
import { fromZoned } from '../../src/utils/time';
import { STATIONS } from '../../src/config/defaults';

const NOW = fromZoned(2026, 12, 13, 12, 0);
const iso = (min: number) => {
  const d = new Date(NOW + min * 60_000 + 3600_000); // CET = UTC+1
  return d.toISOString().slice(0, 19);
};
const dep = (min: number, dest: string, dir: number, extra: Record<string, unknown> = {}) => ({
  destination: dest, direction_code: dir, state: 'EXPECTED', scheduled: iso(min), expected: iso(min),
  journey: { id: 100 + min, state: 'EXPECTED' }, line: { id: 13, designation: '13', transport_mode: 'METRO' }, ...extra,
});
const meta = { siteId: 1, stationName: 'Aspudden' };
const norm = (deps: unknown[], directionCode: number | null = null) =>
  normalizeDepartures({ departures: deps }, { lines: [13], directionCode, serves: STATIONS.aspudden.serves }, NOW, meta);

describe('departure filtering', () => {
  it('keeps only city-bound trains that serve T-Centralen, sorted', () => {
    const r = norm([dep(12, 'Ropsten', 2), dep(3, 'Norsborg', 1), dep(4, 'Ropsten', 2), dep(8, 'Fittja', 1), dep(20, 'Gärdet', 2)]);
    expect(r.list.map((d) => d.destination)).toEqual(['Ropsten', 'Ropsten', 'Gärdet']);
    expect(r.list.map((d) => Math.round((d.time - NOW) / 60_000))).toEqual([4, 12, 20]);
  });
  it('real Aspudden response shape (2026-12-14): Ropsten is direction 1, Axelsberg/Norsborg direction 2', () => {
    const r = norm([dep(1, 'Axelsberg', 2), dep(2, 'Ropsten', 1), dep(5, 'Ropsten', 1), dep(7, 'Ropsten', 1), dep(7, 'Norsborg', 2), dep(12, 'Axelsberg', 2)]);
    expect(r.learnedDirection).toBe(1);
    expect(r.list.map((d) => d.destination)).toEqual(['Ropsten', 'Ropsten', 'Ropsten']);
    expect(r.shortTurns).toBe(0);
  });
  it('learns the direction code from destinations instead of assuming one', () => {
    expect(learnDirection([dep(1, 'Ropsten', 1), dep(2, 'Norsborg', 2)] as never, [13], STATIONS.aspudden.serves)).toBe(1);
    const r = norm([dep(4, 'Ropsten', 1), dep(5, 'Norsborg', 2)]);
    expect(r.list).toHaveLength(1);
  });
  it('excludes short-turning trains that do not reach T-Centralen and counts them', () => {
    const r = norm([dep(4, 'Ropsten', 2), dep(6, 'Liljeholmen', 2), dep(7, 'Slussen', 2)]);
    expect(r.list).toHaveLength(1);
    expect(r.shortTurns).toBe(2);
  });
  it('excludes other lines and modes', () => {
    const r = norm([dep(4, 'Ropsten', 2), dep(5, 'Ropsten', 2, { line: { id: 14, designation: '14', transport_mode: 'METRO' } }),
      dep(6, 'Ropsten', 2, { line: { id: 13, designation: '13', transport_mode: 'BUS' } })]);
    expect(r.list).toHaveLength(1);
  });
  it('removes departed trains, flags cancelled and skipped', () => {
    const r = norm([dep(-3, 'Ropsten', 2), dep(2, 'Ropsten', 2, { state: 'DEPARTED' }), dep(5, 'Ropsten', 2, { state: 'CANCELLED' }),
      dep(9, 'Ropsten', 2, { state: 'NOTCALLED' }), dep(11, 'Ropsten', 2, { journey: { id: 1, state: 'CANCELLED' } })]);
    expect(r.list.map((d) => d.kind)).toEqual(['cancelled', 'skipped', 'cancelled']);
  });
  it('falls back to scheduled time and marks it as not real-time', () => {
    const r = norm([dep(10, 'Ropsten', 2, { expected: undefined, state: 'NOTEXPECTED' })]);
    expect(r.list[0].realtime).toBe(false);
    expect(r.list[0].time).toBe(NOW + 10 * 60_000);
  });
  it('uses expected over scheduled when delayed', () => {
    const r = norm([dep(10, 'Ropsten', 2, { scheduled: iso(8) })]);
    expect(r.list[0].time - r.list[0].scheduled).toBe(2 * 60_000);
  });
  it('rejects malformed responses instead of inventing data', () => {
    expect(() => normalizeDepartures({ nope: 1 }, { lines: [13], directionCode: null, serves: [] }, NOW, meta)).toThrow();
    expect(norm([{ destination: 'Ropsten' }]).list).toHaveLength(0);
  });
  it('an empty but valid response is an empty list, not an error', () => {
    expect(norm([]).list).toEqual([]);
  });
});

describe('Blackeberg (green line)', () => {
  const g = (min: number, dest: string, dir: number, line = 19) => dep(min, dest, dir, { line: G(line) });
  const bnorm = (deps: unknown[]) =>
    normalizeDepartures({ departures: deps }, { lines: BLB.lines, directionCode: null, serves: BLB.serves }, NOW, { siteId: BLB.siteId, stationName: BLB.name });
  it('real Blackeberg shape (2026-12-14): city-bound lines 17/18/19 are direction 2, Hässelby/Vällingby direction 1', () => {
    const r = bnorm([g(1, 'Hässelby strand', 1), g(2, 'Skarpnäck', 2, 17), g(4, 'Hagsätra', 2, 19), g(6, 'Vällingby', 1), g(8, 'Farsta strand', 2, 18), g(9, 'Ropsten', 2, 13)]);
    expect(r.learnedDirection).toBe(2);
    expect(r.list.map((d) => `${d.line} ${d.destination}`)).toEqual(['17 Skarpnäck', '19 Hagsätra', '18 Farsta strand']);
  });
  it('Blackeberg departures never pass the line-13 filter used for Aspudden', () => {
    expect(norm([g(2, 'Skarpnäck', 2, 17)]).list).toHaveLength(0);
  });
});

describe('countdown and walking time', () => {
  it('shows Nu under one minute and floors minutes', () => {
    expect(countdown(NOW + 30_000, NOW).text).toBe('Nu');
    expect(countdown(NOW + 4 * 60_000 + 59_000, NOW).text).toBe('4 min');
  });
  it('first catchable train respects walk + margin and skips cancelled', () => {
    const list = norm([dep(4, 'Ropsten', 2), dep(9, 'Ropsten', 2, { state: 'CANCELLED' }), dep(12, 'Ropsten', 2)]).list;
    expect(firstCatchable(list, NOW, 6, 2)).toBe(2);
    expect(firstCatchable(list, NOW, null, 2)).toBe(-1);
  });
});

describe('SL URLs', () => {
  it('rewrites SL URLs only when a proxy is configured', () => {
    expect(slUrl('https://transport.integration.sl.se/v1/sites/1/departures', '')).toContain('transport.integration.sl.se');
    expect(slUrl('https://deviations.integration.sl.se/v1/messages?line=13', 'https://p.example.dev/')).toBe('https://p.example.dev/sl/deviations/messages?line=13');
  });
});

// ---------------- deviations ----------------
const msg = (id: number, header: string, scope: Record<string, unknown>, version = 1, fromMin = -10, toMin = 120) => ({
  deviation_case_id: id, version,
  publish: { from: iso(fromMin), upto: iso(toMin) },
  message_variants: [{ header, details: '', language: 'sv' }],
  scope,
});
const L13 = [{ id: 13, designation: '13', transport_mode: 'METRO' }];
const ASU = STATIONS.aspudden;
const BLB = STATIONS.blackeberg;
const G = (id: number) => ({ id, designation: String(id), transport_mode: 'METRO' });

describe('disruption relevance', () => {
  it('line 13 line-wide and on-segment messages are relevant; elsewhere on the line is not', () => {
    expect(isRelevant(msg(1, 'x', { lines: L13 }) as never, ASU)).toBe(true);
    expect(isRelevant(msg(1, 'x', { lines: L13, stop_areas: [{ name: 'Slussen' }] }) as never, ASU)).toBe(true);
    expect(isRelevant(msg(1, 'x', { lines: L13, stop_areas: [{ name: 'Gärdet' }] }) as never, ASU)).toBe(false);
    expect(isRelevant(msg(1, 'x', { lines: [{ id: 17, designation: '17', transport_mode: 'METRO' }], stop_areas: [{ name: 'Slussen' }] }) as never, ASU)).toBe(false);
    expect(isRelevant(msg(1, 'Hissen', { stop_areas: [{ name: 'Aspudden' }] }) as never, ASU)).toBe(true);
  });
  it('ignores delays that only concern the outbound direction (real SL message, 2026-12-14)', () => {
    const real = { deviation_case_id: 1, version: 1, publish: { from: iso(-10), upto: iso(60) },
      message_variants: [{ header: 'Försenad avgång mot Alvik', details: 'Försening på cirka 5 minuter för tunnelbanans gröna linje 18 från Odenplan kl 12:15.', language: 'sv' }],
      scope: { lines: [G(18)], stop_areas: [{ name: 'Odenplan' }] } };
    expect(isRelevant(real as never, BLB)).toBe(false);
    const cityBound = { ...real, message_variants: [{ header: 'Försenad avgång mot Hagsätra', details: 'Försening från Alvik.', language: 'sv' }] };
    expect(isRelevant(cityBound as never, BLB)).toBe(true);
    const both = { ...real, message_variants: [{ header: 'Förseningar', details: 'Tåg mot Hässelby strand och mot Farsta strand är försenade.', language: 'sv' }] };
    expect(isRelevant(both as never, BLB)).toBe(true);
    const red = msg(2, 'Försenad avgång mot Norsborg', { lines: L13 });
    expect(isRelevant(red as never, ASU)).toBe(false);
    expect(isRelevant(msg(3, 'Försenad avgång mot Ropsten', { lines: L13 }) as never, ASU)).toBe(true);
    expect(isRelevant(msg(4, 'Signalfel vid Slussen', { lines: L13 }) as never, ASU)).toBe(true); // no direction named
  });
  it('green-line messages count for Blackeberg only between Blackeberg and T-Centralen', () => {
    expect(isRelevant(msg(1, 'x', { lines: [G(18)] }) as never, BLB)).toBe(true);
    expect(isRelevant(msg(1, 'x', { lines: [G(19)], stop_areas: [{ name: 'Alvik' }] }) as never, BLB)).toBe(true);
    expect(isRelevant(msg(1, 'x', { lines: [G(19)], stop_areas: [{ name: 'Hässelby gård' }] }) as never, BLB)).toBe(false);
    expect(isRelevant(msg(1, 'x', { lines: L13 }) as never, BLB)).toBe(false);
    expect(isRelevant(msg(1, 'Hissen', { stop_areas: [{ name: 'Blackeberg' }] }) as never, BLB)).toBe(true);
  });
  it('deduplicates by case id keeping the newest version', () => {
    const out = normalizeDeviations([[msg(5, 'Gammal', { lines: L13 }, 1)], [msg(5, 'Ny text', { lines: L13 }, 3)]], ASU, NOW);
    expect(out).toHaveLength(1);
    expect(out[0].header).toBe('Ny text');
  });
  it('separates active from planned', () => {
    const out = normalizeDeviations([[msg(1, 'Nu', { lines: L13 }), msg(2, 'Sen', { lines: L13 }, 1, 600, 900)]], ASU, NOW);
    expect(out.find((d) => d.id === '1')!.active).toBe(true);
    expect(out.find((d) => d.id === '2')!.active).toBe(false);
  });
  it('classifies severity and facility notices', () => {
    expect(classify('Trafiken är inställd mellan Liljeholmen och Slussen').severity).toBe('suspended');
    expect(classify('Begränsad trafik på röda linjen').severity).toBe('major');
    expect(classify('Förseningar på grund av signalfel').severity).toBe('minor');
    expect(classify('Hissen ur funktion')).toEqual({ severity: 'info', affectsTraffic: false });
    // real SL message seen live 2026-12-13
    expect(classify('Avstängd hiss vid Zinkensdamm En av hissarna vid Zinkensdamm är avstängd på grund av tekniskt fel. Hissen omfattas av tillgänglighetsgarantin.')).toEqual({ severity: 'info', affectsTraffic: false });
    expect(classify('Inställda tåg mellan Liljeholmen och Slussen. Trafiken är inställd.').severity).toBe('suspended');
  });
});

describe('traffic status', () => {
  const minor = normalizeDeviations([[msg(1, 'Förseningar', { lines: L13 })]], ASU, NOW);
  it('is unknown without a successful fresh check', () => {
    expect(trafficStatus(null, null, NOW)).toBe('unknown');
    expect(trafficStatus([], NOW - 4 * 60_000, NOW)).toBe('unknown');
  });
  it('is normal only when fresh and clear', () => {
    expect(trafficStatus([], NOW - 30_000, NOW)).toBe('normal');
  });
  it('never normal with an active relevant disruption; facility notices do not count', () => {
    expect(trafficStatus(minor, NOW, NOW)).toBe('minor');
    const lift = normalizeDeviations([[msg(2, 'Hissen ur funktion', { stop_areas: [{ name: 'Aspudden' }] })]], ASU, NOW);
    expect(trafficStatus(lift, NOW, NOW)).toBe('normal');
  });
});
