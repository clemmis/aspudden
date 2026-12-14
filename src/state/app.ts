import type { Departures, Disruption, Mode, ModeChoice, Playback, Weather } from '../types';
import { MUSIC_CATEGORIES, POLL, STALE, STATIONS, stationProfile, type CategoryKey, type StationKey } from '../config/defaults';
import { createStore } from './store';
import { initPrefs, MAX_FAVORITES, prefs, updatePrefs, type FavoritePlaylist } from './prefs';
import { activeMode, overrideExpiry } from './modes';
import { createPoller, emptyState, type Poller } from '../services/poller';
import { FatalError } from '../services/http';
import { fetchWeather, loadWeatherCache, normalizeWeather, saveWeatherCache } from '../services/weather';
import { fetchDepartures, normalizeDepartures } from '../services/transport';
import { fetchDeviations, normalizeDeviations, resetDeviationCache } from '../services/deviations';
import * as spotify from '../services/spotify';
import { freezeTime, minute, now, startMinuteTicker } from '../utils/clock';
import { minutesOfDay, sameLocalDay } from '../utils/time';
import { DEMO_SITE_ID, DEMO_TIME, demoDepartures, demoDeviations, demoPlayback, demoPlaylists, demoSearch, demoWeather, type Scenario } from '../mock/demo';
import { applyBrightness } from '../services/brightness';

// ---------------- demo detection ----------------
const params = new URLSearchParams(location.search);
export const DEMO = params.get('demo') === 'true';
const demoMode = (['morning', 'day', 'evening', 'night'] as Mode[]).find((m) => m === params.get('mode')) ?? 'day';
export const scenarios = new Set<Scenario>((params.get('scenario') ?? 'normal').split(',') as Scenario[]);
const BASE = import.meta.env.BASE_URL;

// ---------------- UI state ----------------
export type View = null | 'weather' | 'metro' | 'spotify' | 'settings';
/** Category the Spotify view opens on (set by the icons on the home card). */
export const musicCategory = createStore<CategoryKey>('mine');
/** Section Settings should scroll to when it opens (e.g. from the Spotify view). */
export const settingsFocus = createStore<'spotify' | null>(null);
export const view = createStore<View>(null);
export const nightAwake = createStore<boolean>(false);
export const mode = createStore<Mode>('day');
export const modeChoice = createStore<ModeChoice>('auto');
export const offline = createStore<boolean>(typeof navigator !== 'undefined' ? !navigator.onLine : false);

// ---------------- pollers ----------------
export let weatherP: Poller<Weather>;
export let departuresP: Poller<Departures>;
export let deviationsP: Poller<Disruption[]>;
export let playbackP: Poller<Playback | null>;

const fail = (msg = 'Nätverksfel') => Promise.reject(new Error(msg));

function demoDeps(at: number): Departures {
  const a = STATIONS.aspudden;
  return normalizeDepartures(demoDepartures(at, scenarios), { lines: a.lines, directionCode: null, serves: a.serves }, at, { siteId: DEMO_SITE_ID, stationName: a.name });
}

/** Switch the departure station: drop the old station's data so it never shows under the new name. */
export function changeStation(key: StationKey): void {
  if (prefs.get().transport.station === key) return;
  updatePrefs((x) => { x.transport.station = key; x.transport.directionCode = null; });
  resetDeviationCache();
  departuresP?.state.set(emptyState<Departures>());
  deviationsP?.state.set(emptyState<Disruption[]>());
  departuresP?.refresh();
  deviationsP?.refresh();
}

function makePollers() {
  const p = prefs.get();
  const offlineDemo = DEMO && scenarios.has('offline');

  // Weather ---------------------------------------------------
  const cached = DEMO ? null : loadWeatherCache();
  weatherP = createPoller<Weather>({
    name: 'weather',
    fetch: (signal) => {
      const w = prefs.get().weather;
      if (DEMO) return scenarios.has('weatherfail') || offlineDemo ? fail() : Promise.resolve(normalizeWeather(demoWeather(now()), 'C'));
      return fetchWeather(w.lat, w.lon, w.unit, signal);
    },
    interval: () => prefs.get().weather.refreshMin * 60_000,
    staleMs: STALE.weather,
    baseBackoffMs: 30_000,
    maxBackoffMs: 15 * 60_000,
    initial: offlineDemo
      ? { ...emptyState<Weather>(), data: normalizeWeather(demoWeather(now() - 90 * 60_000), 'C'), updatedAt: now() - 90 * 60_000 }
      : cached ? { ...emptyState<Weather>(), data: cached.data, updatedAt: cached.updatedAt } : undefined,
    onSuccess: (d) => { if (!DEMO) saveWeatherCache(d); },
  });

  // Departures ------------------------------------------------
  departuresP = createPoller<Departures>({
    name: 'departures',
    fetch: async (signal) => {
      const t = prefs.get().transport;
      if (DEMO) {
        if (scenarios.has('stalemetro') || offlineDemo) return fail();
        return demoDeps(now());
      }
      const prof = stationProfile(t.station);
      const raw = await fetchDepartures(prof.siteId, t.proxyBase, signal);
      return normalizeDepartures(raw, { lines: prof.lines, directionCode: t.directionCode, serves: prof.serves }, now(), { siteId: prof.siteId, stationName: prof.name });
    },
    interval: () => POLL.departures,
    staleMs: STALE.departures,
    initial: DEMO && scenarios.has('stalemetro')
      ? {
          ...emptyState<Departures>(),
          data: demoDeps(now() - 6 * 60_000),
          updatedAt: now() - 6 * 60_000,
        }
      : undefined,
  });

  // Deviations ------------------------------------------------
  deviationsP = createPoller<Disruption[]>({
    name: 'deviations',
    fetch: (signal) => {
      const t = prefs.get().transport;
      if (DEMO) return offlineDemo ? fail() : Promise.resolve(normalizeDeviations(demoDeviations(now(), scenarios), { ...STATIONS.aspudden, siteId: DEMO_SITE_ID }, now()));
      return fetchDeviations(stationProfile(t.station), t.proxyBase, signal, now());
    },
    interval: () => POLL.deviations,
    staleMs: STALE.deviations,
  });

  // Spotify ---------------------------------------------------
  playbackP = createPoller<Playback | null>({
    name: 'spotify',
    fetch: async (signal) => {
      if (DEMO) {
        if (offlineDemo) return fail();
        const pb = demoPlayback(now(), scenarios, BASE, mode.get());
        return pb ?? spotify.normalizePlayback(null, now());
      }
      if (spotify.spotifyConn.get() !== 'connected') throw new FatalError('Inte ansluten');
      return spotify.fetchPlayback(signal);
    },
    interval: (d) => (d?.isPlaying ? POLL.spotifyPlaying : d?.hasDevice ? POLL.spotifyPaused : POLL.spotifyIdle),
    staleMs: STALE.playback,
    baseBackoffMs: 10_000,
    // Once music is actually playing, an earlier "couldn't start" message is no longer true.
    onSuccess: (d) => { if (d?.isPlaying && d.hasDevice) clearActionError(); },
  });
  void p;
}

// ---------------- mode logic ----------------
function sunsetMinToday(): number | null {
  if (!prefs.get().sunsetEvening) return null;
  const w = weatherP?.state.get().data;
  const d = w?.days.find((x) => sameLocalDay(x.date, now()));
  return d && d.sunset ? minutesOfDay(d.sunset) : null;
}

function recomputeMode() {
  const p = prefs.get();
  const a = activeMode(p, now(), sunsetMinToday());
  if (a.expired) {
    updatePrefs((x) => { x.mode = 'auto'; x.overrideUntil = null; });
    return; // prefs subscription re-runs this
  }
  modeChoice.set(a.choice);
  const prev = mode.get();
  mode.set(a.mode);
  if (a.mode !== 'night') nightAwake.set(false);
  if (prev !== a.mode) onActivityChanged();
}

export function chooseMode(c: ModeChoice): void {
  updatePrefs((x) => {
    x.mode = c;
    x.overrideUntil = c === 'auto' ? null : overrideExpiry(x.overrideDuration, x, now(), sunsetMinToday());
  });
  if (c === 'night') nightAwake.set(true); // you chose it while touching the screen; idle after timeout
}

// ---------------- night idle / polling suspension ----------------
let lastInteraction = Date.now();
export function touch(): void { lastInteraction = Date.now(); }

function onActivityChanged() {
  const idle = mode.get() === 'night' && !nightAwake.get();
  for (const p of [departuresP, deviationsP, playbackP]) {
    if (!p) continue;
    if (idle) p.pause(); else p.resume();
  }
  const pr = prefs.get();
  applyBrightness(mode.get(), idle, pr.fullyBrightness ? pr.brightness : null);
}

export function wakeNight(): void {
  touch();
  if (mode.get() === 'night' && !nightAwake.get()) nightAwake.set(true);
}

function idleCheck() {
  if (mode.get() !== 'night' || !nightAwake.get()) return;
  if (DEMO && scenarios.has('nightexpanded')) return;
  const base = prefs.get().nightTimeoutSec * 1000;
  // Keep a details view open longer (reading), but never forever.
  const limit = view.get() ? Math.max(base, 5 * 60_000) : base;
  if (Date.now() - lastInteraction > limit) {
    nightAwake.set(false);
    view.set(null);
  }
}

// ---------------- boot ----------------
export async function boot(): Promise<void> {
  initPrefs({ persist: !DEMO });
  if (DEMO) {
    freezeTime(params.get('t') ? Number(params.get('t')) : DEMO_TIME[demoMode]);
    // Frozen demo times fall inside each mode's default schedule, so Auto resolves to the requested mode.
    // &manual=true shows the selector in manual state instead.
    if (params.get('manual') === 'true' || params.get('t')) prefs.set({ ...prefs.get(), mode: demoMode });
    if (scenarios.has('walk')) updatePrefs((x) => { x.transport.walkMin = 6; });
    // test hook: short night timeout (bypasses the 15 s minimum on purpose; demo only)
    if (params.get('idle')) prefs.set({ ...prefs.get(), nightTimeoutSec: Number(params.get('idle')) });
  }

  // Spotify setup and OAuth callback (before pollers start)
  if (DEMO) {
    spotify.spotifyConn.set(scenarios.has('disconnected') ? 'disconnected' : 'connected');
  } else {
    // One-time setup link: ?sp_client=<Client ID> stores the (public) Spotify Client ID and is stripped from the URL.
    const sp = params.get('sp_client');
    if (sp !== null) {
      if (/^[0-9a-zA-Z]{20,64}$/.test(sp)) updatePrefs((x) => { x.spotify.clientId = sp; });
      const u = new URL(location.href);
      u.searchParams.delete('sp_client');
      history.replaceState(null, '', u.pathname + u.search + u.hash);
    }
    spotify.configureSpotify(prefs.get().spotify.clientId);
    try { await spotify.handleCallback(); } catch { spotify.spotifyError.set('Inloggningen misslyckades'); }
  }

  makePollers();
  startMinuteTicker();
  recomputeMode();
  if (DEMO && (scenarios.has('nightexpanded'))) nightAwake.set(true);

  minute.subscribe(recomputeMode);
  prefs.subscribe(() => recomputeMode());
  nightAwake.subscribe(onActivityChanged);
  spotify.spotifyConn.subscribe((c) => { if (c === 'connected') playbackP.refresh(); });

  weatherP.start();
  departuresP.start();
  deviationsP.start();
  if (!(DEMO && scenarios.has('disconnected'))) playbackP.start();
  onActivityChanged();

  // Recalculate sunset-based schedule when new weather arrives
  weatherP.state.subscribe(() => { if (prefs.get().sunsetEvening) recomputeMode(); });

  // Interaction tracking for night idle
  const onUser = () => touch();
  document.addEventListener('pointerdown', onUser, { passive: true });
  document.addEventListener('keydown', onUser);
  setInterval(idleCheck, DEMO && params.get('idle') ? 500 : 5000);

  window.addEventListener('online', () => offline.set(false));
  window.addEventListener('offline', () => offline.set(true));
  if (DEMO && scenarios.has('offline')) offline.set(true);
}

/** Send a Spotify command and refresh shortly after (Spotify needs a moment to apply it). */
export async function spotifyCommand(cmd: spotify.Command, arg?: number | boolean | string): Promise<void> {
  if (DEMO) {
    const d = playbackP.state.get().data;
    if (!d) return;
    const t = now();
    const next: Playback = { ...d, progressMs: spotify.progressAt(d, t), sampledAt: t };
    if (cmd === 'play') next.isPlaying = true;
    if (cmd === 'pause') next.isPlaying = false;
    if (cmd === 'seek') next.progressMs = Number(arg);
    if (cmd === 'shuffle') next.shuffle = !!arg;
    if (cmd === 'repeat') next.repeat = arg as Playback['repeat'];
    if (cmd === 'next' || cmd === 'previous') next.progressMs = 0;
    if (cmd === 'volume') next.volume = Number(arg);
    playbackP.state.set({ ...playbackP.state.get(), data: next });
    return;
  }
  // Optimistic local update for play/pause so the button responds instantly on a slow device.
  const st = playbackP.state.get();
  if (st.data && (cmd === 'play' || cmd === 'pause')) {
    const t = now();
    playbackP.state.set({ ...st, data: { ...st.data, isPlaying: cmd === 'play', progressMs: spotify.progressAt(st.data, t), sampledAt: t } });
  }
  if (st.data && cmd === 'volume') playbackP.state.set({ ...st, data: { ...st.data, volume: Number(arg) } });
  try {
    await spotify.command(cmd, arg);
    spotify.spotifyError.set(null);
  } catch (e) {
    spotify.spotifyError.set(e instanceof Error ? e.message : 'Fel');
  }
  setTimeout(() => playbackP.refresh(), 600);
}

// ---------------- playlist quick buttons ----------------
export interface PlaylistsState { list: spotify.PlaylistTile[] | null; error: string | null; loadedAt: number }
export const playlists = createStore<PlaylistsState>({ list: null, error: null, loadedAt: 0 });
export const quickBusy = createStore<string | null>(null);
let playlistsLoading = false;

/** Loads the user's playlists at most every 6 hours (or when forced from Settings). */
export async function loadPlaylists(force = false): Promise<void> {
  const st = playlists.get();
  if (playlistsLoading || (!force && st.list && Date.now() - st.loadedAt < 6 * 3600_000)) return;
  if (DEMO) { playlists.set({ list: demoPlaylists(BASE), error: null, loadedAt: Date.now() }); return; }
  if (spotify.spotifyConn.get() !== 'connected') return;
  playlistsLoading = true;
  try {
    playlists.set({ list: await spotify.fetchPlaylists(), error: null, loadedAt: Date.now() });
  } catch (e) {
    playlists.set({ ...st, error: e instanceof Error ? e.message : 'Kunde inte hämta spellistor', loadedAt: Date.now() });
  } finally { playlistsLoading = false; }
}

/** Favourites (with names filled in from the library where missing), in starred order. */
export function favoriteTiles(st: PlaylistsState, favorites: FavoritePlaylist[]): spotify.PlaylistTile[] {
  const list = st.list ?? [];
  return favorites
    .map((f): spotify.PlaylistTile => {
      const hit = list.find((p) => p.id === f.id);
      return { id: f.id, name: f.name || hit?.name || '', image: f.image ?? hit?.image ?? null, ...(f.kind ? { kind: f.kind } : {}) };
    })
    .filter((f) => f.name);
}

/** Quick buttons: the first four favourites, else the first four playlists. */
export function quickTiles(st: PlaylistsState, favorites: FavoritePlaylist[]): spotify.PlaylistTile[] {
  const fav = favoriteTiles(st, favorites);
  return (fav.length ? fav : st.list ?? []).slice(0, 4);
}

export const LIKED_TILE: spotify.PlaylistTile = { id: spotify.LIKED_ID, name: 'Liked Songs', image: null };

export function isFavorite(id: string): boolean {
  return prefs.get().spotify.favorites.some((f) => f.id === id);
}

/** Star / unstar a playlist. Returns false when the list is full. */
export function toggleFavorite(t: spotify.PlaylistTile): boolean {
  if (t.id === spotify.LIKED_ID) return false;
  const favs = prefs.get().spotify.favorites;
  if (favs.some((f) => f.id === t.id)) { updatePrefs((x) => { x.spotify.favorites = favs.filter((f) => f.id !== t.id); }); return true; }
  if (favs.length >= MAX_FAVORITES) return false;
  updatePrefs((x) => { x.spotify.favorites = [...favs, { id: t.id, name: t.name, image: t.image, ...(t.kind ? { kind: t.kind } : {}) }]; });
  return true;
}

export async function quickPlay(tile: spotify.PlaylistTile): Promise<void> {
  if (quickBusy.get()) return;
  const speaker = prefs.get().spotify.speaker;
  quickBusy.set(tile.id);
  try {
    if (DEMO) {
      const t = now();
      playbackP.state.set({ ...playbackP.state.get(), data: {
        ...spotify.normalizePlayback(null, t), hasDevice: true, deviceName: speaker, deviceId: 'demo-living-room', volume: 40, supportsVolume: true, contextUri: spotify.tileUri(tile), isPlaying: true, trackId: 'demo-' + tile.id,
        title: tile.name, artists: 'Spellista', album: tile.name, artSmall: tile.image, artLarge: tile.image, durationMs: 240_000,
      } });
      return;
    }
    const cur = playbackP.state.get().data;
    const active = cur?.hasDevice ? cur.deviceId : null;
    if (tile.id === spotify.LIKED_ID) await spotify.playLikedOn(speaker, active);
    else await spotify.playTileOn(tile, speaker, active);
    spotify.spotifyError.set(null);
    setTimeout(() => playbackP.refresh(), 800);
  } catch (e) {
    spotify.spotifyError.set(e instanceof Error ? e.message : 'Kunde inte starta spellistan');
  } finally {
    quickBusy.set(null);
  }
}

// ---------------- playlist categories ----------------
export interface CategoryState { list: spotify.PlaylistTile[] | null; error: string | null; loading: boolean }
const CAT_KEY = 'hemma.spotify.categories.v2'; // v2: refined multi-query categories
const CAT_TTL = 24 * 3600_000;
export const categoryLists = createStore<Partial<Record<CategoryKey, CategoryState>>>({});

function catCache(): Record<string, { at: number; list: spotify.PlaylistTile[] }> {
  try { return JSON.parse(localStorage.getItem(CAT_KEY) || '{}') || {}; } catch { return {}; }
}

/** Search results per category, cached for a day so the frame doesn't search on every visit. */
export async function loadCategory(key: CategoryKey, force = false): Promise<void> {
  if (key === 'mine' || key === 'favorites') return loadPlaylists(force);
  const cat = MUSIC_CATEGORIES.find((c) => c.key === key);
  const cur = categoryLists.get()[key];
  if (!cat?.query?.length || cur?.loading || (cur?.list && !force)) return;
  const setCat = (v: CategoryState) => categoryLists.set({ ...categoryLists.get(), [key]: v });
  if (DEMO) { setCat({ list: demoSearch(cat.label, BASE), error: null, loading: false }); return; }
  const cached = catCache()[key];
  if (!force && cached && Date.now() - cached.at < CAT_TTL && Array.isArray(cached.list)) { setCat({ list: cached.list, error: null, loading: false }); return; }
  if (spotify.spotifyConn.get() !== 'connected') return;
  setCat({ list: cur?.list ?? null, error: null, loading: true });
  try {
    const list = await spotify.searchPlaylists(cat.query);
    setCat({ list, error: null, loading: false });
    try { localStorage.setItem(CAT_KEY, JSON.stringify({ ...catCache(), [key]: { at: Date.now(), list } })); } catch { /* ignore */ }
  } catch (e) {
    setCat({ list: cur?.list ?? cached?.list ?? null, error: e instanceof Error ? e.message : 'Sökningen misslyckades', loading: false });
  }
}


// Drop playlist data and its errors whenever the Spotify login changes, so nothing stale outlives it.
spotify.spotifyConn.subscribe(() => {
  playlists.set({ list: null, error: null, loadedAt: 0 });
  categoryLists.set({});
});

// ---------------- random playlist from a category (home card icons) ----------------
export const randomBusy = createStore<CategoryKey | null>(null);
/** The playlist a category icon last started, shown on the card while it plays. */
export const startedFrom = createStore<{ tile: spotify.PlaylistTile; category: CategoryKey | 'radio'; basedOn?: string; at: number } | null>(null);
export const radioBusy = createStore(false);

/** "Starta radio" for the song that's playing (see spotify.startRadio for how close this gets to Spotify's radio). */
export async function startRadioNow(): Promise<void> {
  const p = playbackP.state.get().data;
  if (radioBusy.get() || !p?.trackId || !p.title) return;
  const artist = (p.artists ?? '').split(',')[0].trim();
  radioBusy.set(true);
  try {
    let tile: spotify.PlaylistTile;
    if (DEMO) {
      tile = { id: 'demoRadio' + p.trackId.replace(/[^A-Za-z0-9]/g, '').padEnd(6, 'x'), name: `${p.title} Radio`, image: BASE + 'demo/cover.svg' };
      playbackP.state.set({ ...playbackP.state.get(), data: { ...p, contextUri: spotify.tileUri(tile) } });
    } else {
      if (!p.deviceId) throw new Error('Ingen aktiv Spotify-enhet');
      tile = await spotify.startRadio(p.trackId, p.title, artist, p.deviceId, spotify.progressAt(p, now()));
      setTimeout(() => playbackP.refresh(), 800);
    }
    spotify.spotifyError.set(null);
    startedFrom.set({ tile, category: 'radio', basedOn: p.title, at: Date.now() });
  } catch (e) {
    spotify.spotifyError.set(e instanceof Error ? e.message : 'Kunde inte starta radion');
  } finally {
    radioBusy.set(false);
  }
}
const lastRandom: Partial<Record<CategoryKey, string>> = {};

/** Picks a random playlist in the category (never the same one twice in a row) and starts it. */
export async function playRandom(key: CategoryKey, pick: (n: number) => number = (n) => Math.floor(Math.random() * n)): Promise<void> {
  if (randomBusy.get()) return;
  randomBusy.set(key);
  try {
    await loadCategory(key);
    const st = key === 'mine' ? { list: playlists.get().list, error: playlists.get().error } : categoryLists.get()[key];
    const all = st?.list ?? [];
    if (!all.length) { spotify.spotifyError.set(st?.error ?? 'Hittade inga spellistor i kategorin'); return; }
    const pool = all.length > 1 ? all.filter((p) => p.id !== lastRandom[key]) : all;
    const choice = pool[Math.min(pool.length - 1, Math.max(0, pick(pool.length)))];
    lastRandom[key] = choice.id;
    await quickPlay(choice);
    if (!spotify.spotifyError.get()) startedFrom.set({ tile: choice, category: key, at: Date.now() });
  } finally {
    randomBusy.set(null);
  }
}

// ---------------- volume ----------------
/** Volume the user is steering towards. Shown instead of polled values until Spotify has caught up. */
export const pendingVolume = createStore<number | null>(null);
let volSendTimer: ReturnType<typeof setTimeout> | undefined;
let volClearTimer: ReturnType<typeof setTimeout> | undefined;

export function shownVolume(p: Playback | null, pending: number | null): number | null {
  return pending ?? p?.volume ?? null;
}

/** Sets the volume: shows it at once, sends one request after taps settle, and ignores stale polls meanwhile. */
export function setVolume(target: number): void {
  const v = Math.max(0, Math.min(100, Math.round(target)));
  pendingVolume.set(v);
  clearTimeout(volSendTimer);
  clearTimeout(volClearTimer);
  volSendTimer = setTimeout(async () => {
    if (DEMO) {
      const st = playbackP.state.get();
      if (st.data) playbackP.state.set({ ...st, data: { ...st.data, volume: v } });
    } else {
      try { await spotify.command('volume', v); spotify.spotifyError.set(null); } catch (e) { spotify.spotifyError.set(e instanceof Error ? e.message : 'Fel'); }
    }
    // Spotify reports the new volume a little later; keep showing the target until then.
    volClearTimer = setTimeout(() => { pendingVolume.set(null); if (!DEMO) playbackP.refresh(); }, DEMO ? 0 : 2500);
  }, DEMO ? 0 : 350);
}

export function nudgeVolume(delta: number): void {
  const cur = shownVolume(playbackP.state.get().data, pendingVolume.get());
  if (cur === null) return;
  setVolume(cur + delta);
}

// ---------------- action errors ----------------
// Messages from a tap (speaker not found, couldn't start…) describe that moment only: they clear when music plays
// and fade on their own after 20 s. Login problems (reconnect needed) stay until they're fixed.
let errTimer: ReturnType<typeof setTimeout> | undefined;
function clearActionError(): void {
  const e = spotify.spotifyError.get();
  if (e && !e.startsWith(spotify.RECONNECT_MSG)) spotify.spotifyError.set(null);
}
spotify.spotifyError.subscribe((e) => {
  clearTimeout(errTimer);
  if (e && !e.startsWith(spotify.RECONNECT_MSG)) errTimer = setTimeout(clearActionError, 20_000);
});
