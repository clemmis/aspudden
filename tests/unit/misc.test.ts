import { describe, expect, it } from 'vitest';
import { fmtTemp, normalizeWeather, weatherText, weatherIcon } from '../../src/services/weather';
import { normalizePlayback, progressAt, base64url, challengeFor } from '../../src/services/spotify';
import { defaultPrefs, loadPrefs, PREFS_KEY, savePrefs, validatePrefs } from '../../src/state/prefs';
import { backoffDelay, createPoller } from '../../src/services/poller';
import { demoWeather } from '../../src/mock/demo';
import { STATIONS } from '../../src/config/defaults';

describe('weather', () => {
  it('maps WMO codes to Swedish', () => {
    expect(weatherText(0, true)).toBe('Soligt');
    expect(weatherText(0, false)).toBe('Klart');
    expect(weatherText(2)).toBe('Delvis molnigt');
    expect(weatherText(3)).toBe('Molnigt');
    expect(weatherText(45)).toBe('Dimma');
    expect(weatherText(63)).toBe('Regn');
    expect(weatherText(73)).toBe('Snö');
    expect(weatherText(67)).toBe('Underkylt regn');
    expect(weatherText(95)).toBe('Åska');
    expect(weatherIcon(1, false)).toBe('partly-night');
  });
  it('rounds and uses a real minus without -0', () => {
    expect(fmtTemp(-0.4)).toBe('0°');
    expect(fmtTemp(-1.6)).toBe('−2°');
    expect(fmtTemp(2.5)).toBe('3°');
  });
  it('normalises a valid payload and rejects garbage', () => {
    const w = normalizeWeather(demoWeather(Date.UTC(2026, 11, 13, 11)), 'C');
    expect(w.hours.length).toBeGreaterThan(24);
    expect(w.days.length).toBe(8);
    expect(() => normalizeWeather({ current: {} }, 'C')).toThrow();
    expect(() => normalizeWeather(null, 'C')).toThrow();
  });
});

describe('spotify', () => {
  it('local progress advances only while playing and clamps to duration', () => {
    const p = normalizePlayback({ is_playing: true, progress_ms: 1000, item: { duration_ms: 5000, name: 'x' }, device: { name: 'd' } }, 0);
    expect(progressAt(p, 2000)).toBe(3000);
    expect(progressAt(p, 99_000)).toBe(5000);
    expect(progressAt({ ...p, isPlaying: false }, 99_000)).toBe(1000);
  });
  it('no active device when the API returns 204', () => {
    expect(normalizePlayback(null, 0).hasDevice).toBe(false);
  });
  it('picks real artwork urls from the response', () => {
    const p = normalizePlayback({ item: { name: 't', album: { images: [{ url: 'big', width: 640 }, { url: 'mid', width: 300 }, { url: 'small', width: 64 }] } }, device: {} }, 0);
    expect(p.artSmall).toBe('mid');
    expect(p.artLarge).toBe('big');
  });
  it('PKCE challenge is base64url SHA-256 (RFC 7636 appendix B vector)', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(base64url(new Uint8Array([251, 255]))).toBe('-_8');
  });
});

describe('preferences', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it('round-trips through storage', () => {
    const s = mem();
    const p = defaultPrefs();
    p.mode = 'evening'; p.transport.walkMin = 7; p.schedule.night = '23:15';
    savePrefs(p, s);
    expect(loadPrefs(s)).toEqual(p);
  });
  it('defaults to auto on first launch', () => {
    expect(loadPrefs(mem()).mode).toBe('auto');
  });
  it('shows four departures by default and moves the old default of three to four', () => {
    expect(defaultPrefs().transport.count).toBe(4);
    expect(validatePrefs({ v: 1, transport: { count: 3 } }).transport.count).toBe(4);
    expect(validatePrefs({ v: 1, transport: { count: 2 } }).transport.count).toBe(2);
    expect(validatePrefs({ v: 2, transport: { count: 3 } }).transport.count).toBe(3);
  });
  it('defaults to Aspudden and migrates older stored station names to a profile', () => {
    expect(defaultPrefs().transport.station).toBe('aspudden');
    expect(STATIONS.aspudden.siteId).toBe(9293);
    expect(STATIONS.blackeberg.siteId).toBe(9105);
    expect(validatePrefs({ v: 1, transport: { stationName: 'Aspudden', siteId: null } }).transport.station).toBe('aspudden');
    expect(validatePrefs({ v: 1, transport: { stationName: 'blackeberg ', siteId: null } }).transport.station).toBe('blackeberg');
    expect(validatePrefs({ v: 1, transport: { station: 'blackeberg' } }).transport.station).toBe('blackeberg');
    expect(validatePrefs({ v: 1, transport: { station: 'mars' } }).transport.station).toBe('aspudden');
  });
  it('repairs invalid fields individually and survives corrupt JSON', () => {
    const p = validatePrefs({ v: 1, mode: 'party', schedule: { morning: '25:00', day: '10:00' }, transport: { count: 99, proxyBase: 'http://evil' }, weather: { lat: 'x' } });
    expect(p.mode).toBe('auto');
    expect(p.schedule.morning).toBe('06:00');
    expect(p.schedule.day).toBe('10:00');
    expect(p.transport.count).toBe(4);
    expect(p.transport.proxyBase).toBe('');
    const s = mem(); s.setItem(PREFS_KEY, '{not json');
    expect(loadPrefs(s)).toEqual(defaultPrefs());
  });
  it('resets unknown future schema versions', () => {
    expect(validatePrefs({ v: 99, mode: 'night' }).mode).toBe('auto');
  });
});

describe('poller', () => {
  it('exponential backoff with cap', () => {
    expect([1, 2, 3, 4, 10].map((n) => backoffDelay(n, 15_000, 300_000))).toEqual([15_000, 30_000, 60_000, 120_000, 300_000]);
  });
  it('detects stale data and never overlaps requests', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const p = createPoller<number>({
      name: 't', staleMs: 1000, interval: () => 60_000,
      fetch: () => { calls++; return new Promise<number>((r) => { release = () => r(1); }); },
    });
    expect(p.isStale()).toBe(true);
    p.refresh(); p.refresh(); p.refresh();
    expect(calls).toBe(1);
    release();
    await new Promise((r) => setTimeout(r, 0));
    expect(p.isStale()).toBe(false);
    expect(p.isStale(Date.now() + 5000)).toBe(true);
    p.stop();
  });
});
