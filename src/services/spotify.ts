import type { Playback, SpotifyConnection } from '../types';
import { ENDPOINTS, SPOTIFY_SCOPES } from '../config/defaults';
import { createStore } from '../state/store';
import { FatalError, fetchWithTimeout, HttpError, parseRetryAfter } from './http';

/*
 * Browser-only Spotify Authorization Code + PKCE. No client secret exists anywhere.
 * Token storage: localStorage (needed for unattended kiosk use across reloads). Risk is documented in README:
 * anyone with access to the device/WebView storage can read the refresh token, which grants playback control
 * for this one account and these three scopes. Tokens are never put in URLs, logs or the service worker cache.
 */

const TOKEN_KEY = 'hemma.spotify.tokens';
const PKCE_KEY = 'hemma.spotify.pkce';

interface Tokens { access: string; refresh: string; expiresAt: number; scope: string }

export const spotifyConn = createStore<SpotifyConnection>('unconfigured');
export const RECONNECT_MSG = 'Spotify behöver nya behörigheter. Tryck Anslut igen under Inställningar → Spotify.';
export const spotifyError = createStore<string | null>(null);

let clientId = '';
let tokens: Tokens | null = null;
let refreshing: Promise<void> | null = null;

export function redirectUri(): string {
  return location.origin + location.pathname; // exact URL registered in the Spotify dashboard
}

// ---------- PKCE primitives (exported for tests) ----------
export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function randomString(byteLen = 48): string {
  const b = new Uint8Array(byteLen);
  crypto.getRandomValues(b);
  return base64url(b);
}
export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function loadTokens(): Tokens | null {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    if (t && typeof t.access === 'string' && typeof t.refresh === 'string' && typeof t.expiresAt === 'number') return t;
  } catch { /* ignore */ }
  return null;
}
function saveTokens(t: Tokens | null) {
  tokens = t;
  try {
    if (t) localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

export function configureSpotify(id: string): void {
  clientId = id;
  tokens = loadTokens();
  spotifyConn.set(!clientId ? 'unconfigured' : tokens ? 'connected' : 'disconnected');
}

export async function beginLogin(): Promise<void> {
  if (!clientId) throw new Error('Spotify Client ID saknas');
  const verifier = randomString(64);
  const state = randomString(24);
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state, redirect: redirectUri() }));
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    scope: SPOTIFY_SCOPES.join(' '),
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: await challengeFor(verifier),
    state,
    // Always show the consent screen, so a login made before new scopes were added really gets them.
    show_dialog: 'true',
  });
  location.assign(ENDPOINTS.spotifyAuth + '?' + q.toString());
}

/** Handles ?code=&state= or ?error= on load. Always strips OAuth params from the URL afterwards. */
export async function handleCallback(): Promise<void> {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const err = url.searchParams.get('error');
  if (!code && !err) return;
  ['code', 'state', 'error'].forEach((k) => url.searchParams.delete(k));
  history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);

  let saved: { verifier: string; state: string; redirect: string } | null = null;
  try { saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) || 'null'); } catch { /* ignore */ }
  sessionStorage.removeItem(PKCE_KEY);

  if (err) { spotifyError.set(err === 'access_denied' ? 'Åtkomst nekades' : 'Inloggningen misslyckades'); return; }
  if (!saved || !state || saved.state !== state) { spotifyError.set('Ogiltigt inloggningssvar (state)'); return; }

  const res = await fetchWithTimeout(ENDPOINTS.spotifyToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: code!,
      redirect_uri: saved.redirect,
      client_id: clientId,
      code_verifier: saved.verifier,
    }).toString(),
  });
  if (!res.ok) { spotifyError.set('Kunde inte hämta token'); return; }
  const j = await res.json();
  saveTokens({ access: j.access_token, refresh: j.refresh_token, expiresAt: Date.now() + j.expires_in * 1000, scope: j.scope ?? '' });
  spotifyError.set(null);
  spotifyConn.set('connected');
}


async function refreshToken(): Promise<void> {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    if (!tokens) throw new FatalError('Inte ansluten');
    const res = await fetchWithTimeout(ENDPOINTS.spotifyToken, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: tokens.refresh, client_id: clientId }).toString(),
    });
    if (res.status === 400 || res.status === 401) {
      // invalid_grant: revoked or expired refresh token → user must reconnect
      saveTokens(null);
      spotifyConn.set('expired');
      throw new FatalError('Spotify-sessionen har gått ut');
    }
    if (!res.ok) throw new HttpError(res.status, `Token HTTP ${res.status}`, parseRetryAfter(res.headers.get('Retry-After')));
    const j = await res.json();
    saveTokens({
      access: j.access_token,
      refresh: j.refresh_token || tokens.refresh, // Spotify may rotate the refresh token
      expiresAt: Date.now() + j.expires_in * 1000,
      scope: j.scope ?? tokens.scope,
    });
  })();
  try { await refreshing; } finally { refreshing = null; }
}

async function api(path: string, init: RequestInit = {}, signal?: AbortSignal, retried = false): Promise<Response> {
  if (!tokens) throw new FatalError('Inte ansluten');
  if (tokens.expiresAt - Date.now() < 60_000) await refreshToken();
  const res = await fetchWithTimeout(ENDPOINTS.spotifyApi + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + tokens!.access, ...(init.headers || {}) },
  }, 10_000, signal);
  if (res.status === 401 && !retried) { await refreshToken(); return api(path, init, signal, true); }
  if (res.status === 429) throw new HttpError(429, 'Spotify: för många anrop', parseRetryAfter(res.headers.get('Retry-After')) ?? 30_000);
  if (res.status === 403) {
    let msg = '';
    try { msg = String((await res.clone().json())?.error?.message ?? ''); } catch { /* ignore */ }
    // Token from a login made before a scope was added: only a new login helps.
    if (/scope/i.test(msg)) throw new FatalError(`${RECONNECT_MSG} (${path.split('?')[0]})`);
    // Account not allow-listed, app quota restriction, or Premium required: not recoverable by retrying.
    if (/registered|quota|restricted|premium/i.test(msg) || init.method === undefined) {
      throw new FatalError('Spotify nekade åtkomst' + (msg ? ': ' + msg : ''));
    }
    throw new HttpError(403, 'Spotify: åtgärden stöds inte just nu');
  }
  return res;
}

interface RawImage { url: string; width?: number | null }
export function normalizePlayback(j: Record<string, unknown> | null, sampledAt: number): Playback {
  const empty: Playback = {
    hasDevice: false, deviceName: null, deviceId: null, volume: null, supportsVolume: false, contextUri: null, isPlaying: false, trackId: null, title: null, artists: null, album: null,
    artSmall: null, artLarge: null, progressMs: 0, durationMs: 0, shuffle: false, repeat: 'off', disallows: {}, sampledAt,
  };
  if (!j) return empty;
  const item = j.item as Record<string, unknown> | null;
  const device = j.device as { id?: string | null; name?: string; volume_percent?: number | null; supports_volume?: boolean } | undefined;
  const images: RawImage[] =
    ((item?.album as { images?: RawImage[] } | undefined)?.images) ??
    ((item?.images as RawImage[] | undefined)) ??
    ((item?.show as { images?: RawImage[] } | undefined)?.images) ?? [];
  // Spotify returns widest first. Pick ~300px for the card and the largest for the expanded view.
  const sorted = images.slice().sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  const small = sorted.find((i) => (i.width ?? 0) >= 280) ?? sorted[sorted.length - 1];
  const artists = Array.isArray(item?.artists)
    ? (item!.artists as { name: string }[]).map((a) => a.name).join(', ')
    : (item?.show as { name?: string } | undefined)?.name ?? null;
  const actions = (j.actions as { disallows?: Record<string, boolean> } | undefined)?.disallows ?? {};
  const rep = j.repeat_state;
  return {
    hasDevice: !!device,
    deviceName: device?.name ?? null,
    deviceId: typeof device?.id === 'string' ? device.id : null,
    volume: typeof device?.volume_percent === 'number' ? Math.max(0, Math.min(100, Math.round(device.volume_percent))) : null,
    supportsVolume: device?.supports_volume !== false && typeof device?.volume_percent === 'number',
    contextUri: typeof (j.context as { uri?: unknown } | null)?.uri === 'string' ? (j.context as { uri: string }).uri : null,
    isPlaying: j.is_playing === true,
    trackId: (item?.id as string) ?? null,
    title: (item?.name as string) ?? null,
    artists,
    album: ((item?.album as { name?: string } | undefined)?.name) ?? null,
    artSmall: small?.url ?? null,
    artLarge: sorted[sorted.length - 1]?.url ?? null,
    progressMs: typeof j.progress_ms === 'number' ? j.progress_ms : 0,
    durationMs: typeof item?.duration_ms === 'number' ? (item.duration_ms as number) : 0,
    shuffle: j.shuffle_state === true,
    repeat: rep === 'track' || rep === 'context' ? rep : 'off',
    disallows: actions,
    sampledAt,
  };
}

export async function fetchPlayback(signal: AbortSignal): Promise<Playback> {
  const res = await api('/me/player?additional_types=episode', {}, signal);
  if (res.status === 204) return normalizePlayback(null, Date.now()); // no active device
  if (!res.ok) throw new HttpError(res.status, `Spotify HTTP ${res.status}`, parseRetryAfter(res.headers.get('Retry-After')));
  return normalizePlayback(await res.json(), Date.now());
}

export type Command = 'play' | 'pause' | 'next' | 'previous' | 'seek' | 'shuffle' | 'repeat' | 'volume';

export async function command(cmd: Command, arg?: number | boolean | string): Promise<void> {
  const map: Record<Command, [string, string]> = {
    play: ['PUT', '/me/player/play'],
    pause: ['PUT', '/me/player/pause'],
    next: ['POST', '/me/player/next'],
    previous: ['POST', '/me/player/previous'],
    seek: ['PUT', `/me/player/seek?position_ms=${Math.max(0, Math.round(Number(arg) || 0))}`],
    shuffle: ['PUT', `/me/player/shuffle?state=${arg ? 'true' : 'false'}`],
    repeat: ['PUT', `/me/player/repeat?state=${encodeURIComponent(String(arg))}`],
    volume: ['PUT', `/me/player/volume?volume_percent=${Math.max(0, Math.min(100, Math.round(Number(arg) || 0)))}`],
  };
  const [method, path] = map[cmd];
  const res = await api(path, { method });
  if (!res.ok && res.status !== 204) {
    if (res.status === 404) throw new HttpError(404, 'Ingen aktiv Spotify-enhet');
    throw new HttpError(res.status, 'Spotify-kommandot misslyckades');
  }
}

/** True when the stored login lacks a scope this version asks for (e.g. connected before playlists existed). */
export function missingScopes(): boolean {
  // Only judge when Spotify told us what it granted, and only on the scope playlists actually need.
  if (!tokens || !tokens.scope.trim()) return false;
  return !tokens.scope.split(/\s+/).includes('playlist-read-private');
}

/** Scopes granted to the stored login, for the diagnostics row in Settings. */
export function grantedScopes(): string {
  return tokens?.scope.trim() || '–';
}

export function disconnect(): void {
  spotifyError.set(null);
  saveTokens(null);
  spotifyConn.set(clientId ? 'disconnected' : 'unconfigured');
}

/** Local progress between polls: advances only while playing, clamped to duration. */
export function progressAt(p: Playback, at: number): number {
  if (!p.isPlaying) return Math.min(p.progressMs, p.durationMs || p.progressMs);
  const v = p.progressMs + Math.max(0, at - p.sampledAt);
  return p.durationMs ? Math.min(v, p.durationMs) : v;
}

export function fmtMs(ms: number): string {
  const s = Math.floor(ms / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

// ---------- Playlists and quick start on a named speaker ----------
export interface PlaylistTile { id: string; name: string; image: string | null; kind?: 'album' }
export const tileUri = (t: Pick<PlaylistTile, 'id' | 'kind'>) => `spotify:${t.kind === 'album' ? 'album' : 'playlist'}:${t.id}`;

const DEVICE_KEY = 'hemma.spotify.device'; // last seen id of the target speaker, keyed by name

export function normalizePlaylists(j: unknown): PlaylistTile[] {
  const items = (j as { items?: unknown[] } | null)?.items;
  if (!Array.isArray(items)) throw new Error('Oväntat svar från Spotify');
  const out: PlaylistTile[] = [];
  for (const raw of items) {
    const it = raw as { id?: unknown; name?: unknown; images?: RawImage[] | null } | null;
    if (!it || typeof it.id !== 'string' || !/^[0-9A-Za-z]{10,40}$/.test(it.id) || typeof it.name !== 'string') continue;
    const imgs = (it.images ?? []).slice().sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
    const img = imgs.find((i) => (i.width ?? 0) >= 150) ?? imgs[imgs.length - 1];
    out.push({ id: it.id, name: it.name, image: img && /^https:\/\//.test(img.url) ? img.url : null });
  }
  return out;
}

export async function fetchPlaylists(signal?: AbortSignal): Promise<PlaylistTile[]> {
  const res = await api('/me/playlists?limit=50', {}, signal);
  if (res.status === 401 || res.status === 403) throw new FatalError('Anslut Spotify igen för att visa spellistor');
  if (!res.ok) throw new HttpError(res.status, `Spotify HTTP ${res.status}`, parseRetryAfter(res.headers.get('Retry-After')));
  return normalizePlaylists(await res.json());
}

interface RawDevice { id?: string | null; name?: string; is_restricted?: boolean }
const sameName = (a: string | undefined, b: string) => (a ?? '').trim().toLocaleLowerCase('sv-SE') === b.trim().toLocaleLowerCase('sv-SE');

export function findDevice(devices: RawDevice[], name: string): RawDevice | null {
  return devices.find((d) => sameName(d.name, name) && !!d.id) ?? null;
}

function cachedDeviceId(name: string): string | null {
  try {
    const c = JSON.parse(localStorage.getItem(DEVICE_KEY) || 'null');
    return c && sameName(c.name, name) && typeof c.id === 'string' ? c.id : null;
  } catch { return null; }
}

export const speakerMissing = (name: string) =>
  `${name} syns inte för Spotify just nu. Välj högtalaren en gång i Spotify-appen på telefonen, sedan fungerar knapparna.`;

/**
 * Start a playlist on the named Spotify Connect / Cast speaker. Cast speakers often drop out of
 * /me/player/devices when idle, so a previously seen device id is tried once before giving up.
 */
export async function playPlaylistOn(playlistId: string, speaker: string, activeDeviceId: string | null = null): Promise<void> {
  return playOn({ context_uri: `spotify:playlist:${playlistId}` }, speaker, activeDeviceId);
}

export async function playTileOn(t: PlaylistTile, speaker: string, activeDeviceId: string | null = null): Promise<void> {
  return playOn({ context_uri: tileUri(t) }, speaker, activeDeviceId);
}

type PlayBody = { context_uri: string; offset?: { uri: string }; position_ms?: number } | { uris: string[] };

async function playOn(body: PlayBody, speaker: string, activeDeviceId: string | null): Promise<void> {
  if (activeDeviceId) {
    // Something is already playing: switch the music on that device instead of hunting for the speaker.
    const r = await startPlayback(body, activeDeviceId);
    if (r.ok || r.status === 204) return;
    if (r.status !== 404) throw new HttpError(r.status, 'Kunde inte starta musiken');
  }
  const res = await api('/me/player/devices');
  if (!res.ok) throw new HttpError(res.status, 'Kunde inte hämta Spotify-enheter');
  const devices = ((await res.json()) as { devices?: RawDevice[] }).devices ?? [];
  const dev = findDevice(devices, speaker);
  if (dev?.is_restricted) throw new FatalError(`${speaker} kan inte styras via Spotify Web API`);
  const id = dev?.id ?? cachedDeviceId(speaker);
  if (!id) throw new FatalError(speakerMissing(speaker));
  const play = await startPlayback(body, id);
  if (play.status === 404) {
    try { localStorage.removeItem(DEVICE_KEY); } catch { /* ignore */ }
    throw new FatalError(speakerMissing(speaker));
  }
  if (!play.ok && play.status !== 204) throw new HttpError(play.status, 'Kunde inte starta musiken');
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify({ name: speaker, id })); } catch { /* ignore */ }
}

/** Id of the tile that stands for the user's Liked Songs (not a real playlist id). */
export const LIKED_ID = 'liked-songs';

/**
 * Plays Liked Songs. Spotify's collection context (spotify:user:<id>:collection) is tried first, which gives the
 * whole list; if Spotify refuses it, the 50 most recently liked tracks are played instead (needs user-library-read).
 */
export async function playLikedOn(speaker: string, activeDeviceId: string | null = null): Promise<void> {
  const me = await api('/me');
  const uid = me.ok ? String(((await me.json()) as { id?: unknown }).id ?? '') : '';
  if (uid && /^[\w.-]+$/.test(uid)) {
    try { return await playOn({ context_uri: `spotify:user:${uid}:collection` }, speaker, activeDeviceId); } catch (e) {
      if (e instanceof FatalError) throw e; // speaker missing etc.: a different body won't help
    }
  }
  const res = await api('/me/tracks?limit=50');
  if (res.status === 401 || res.status === 403) throw new FatalError(RECONNECT_MSG);
  if (!res.ok) throw new HttpError(res.status, 'Kunde inte hämta Gillade låtar');
  const items = ((await res.json()) as { items?: { track?: { uri?: unknown } | null }[] }).items ?? [];
  const uris = items.map((i) => i?.track?.uri).filter((u): u is string => typeof u === 'string' && u.startsWith('spotify:track:'));
  if (!uris.length) throw new FatalError('Du har inga gillade låtar ännu');
  return playOn({ uris }, speaker, activeDeviceId);
}

function startPlayback(body: PlayBody, deviceId: string): Promise<Response> {
  return api(`/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export interface SearchQuery { q: string; type?: 'playlist' | 'album' }

/**
 * Runs each query once (dev/personal apps get at most 10 results per call since Feb 2026) and interleaves the
 * results, so a category mixes all its themes instead of being dominated by the first query.
 */
export async function searchPlaylists(queries: string | SearchQuery[], signal?: AbortSignal): Promise<PlaylistTile[]> {
  const qs: SearchQuery[] = typeof queries === 'string' ? [{ q: queries }] : queries;
  const pages: PlaylistTile[][] = [];
  for (const sq of qs) {
    const type = sq.type ?? 'playlist';
    const q = new URLSearchParams({ q: sq.q, type, limit: '10' });
    // No market=from_token: it needs the user's country, which Spotify withholds from personal-tier apps (403 "Insufficient client scope").
    const res = await api('/search?' + q.toString(), {}, signal);
    if (res.status === 401 || res.status === 403) throw new FatalError(RECONNECT_MSG);
    if (!res.ok) throw new HttpError(res.status, `Spotify HTTP ${res.status}`, parseRetryAfter(res.headers.get('Retry-After')));
    const j = (await res.json()) as { playlists?: unknown; albums?: unknown };
    const page = normalizePlaylists((type === 'album' ? j.albums : j.playlists) ?? { items: [] });
    pages.push(type === 'album' ? page.map((t) => ({ ...t, kind: 'album' as const })) : page);
  }
  const out: PlaylistTile[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < 10; i++) {
    for (const page of pages) {
      const t = page[i];
      if (t && !seen.has(t.id)) { seen.add(t.id); out.push(t); }
    }
  }
  return out.slice(0, 32);
}

export interface SpeakerOption { name: string; type: string; active: boolean; restricted: boolean }

/** Devices Spotify can see right now (for the default-speaker picker). */
export async function listDevices(): Promise<SpeakerOption[]> {
  const res = await api('/me/player/devices');
  if (!res.ok) throw new HttpError(res.status, 'Kunde inte hämta Spotify-enheter');
  const raw = ((await res.json()) as { devices?: (RawDevice & { type?: string; is_active?: boolean })[] }).devices ?? [];
  return raw.filter((d) => typeof d.name === 'string' && d.name.trim())
    .map((d) => ({ name: d.name!.trim(), type: d.type ?? '', active: d.is_active === true, restricted: d.is_restricted === true }));
}

/**
 * "Radio" for the current song. Spotify's own song radio and /recommendations aren't available to personal-tier
 * apps, so this finds a playlist other listeners built around the song (or artist) and starts it from the current
 * song at the current position, so the music doesn't jump. If the song isn't in that playlist, the playlist starts
 * from the top, shuffled.
 */
export function rankRadio(list: PlaylistTile[], title: string, artist: string): PlaylistTile | null {
  const t = title.toLocaleLowerCase('sv-SE').replace(/\s*[([].*$/, '').trim(); // "Song (Remastered)" -> "song"
  const a = artist.toLocaleLowerCase('sv-SE');
  let best: PlaylistTile | null = null;
  let bestScore = 0;
  for (const p of list) {
    const n = p.name.toLocaleLowerCase('sv-SE');
    const score = (t && n.includes(t) ? 3 : 0) + (a && n.includes(a) ? 2 : 0) + (/radio|mix|inspired|similar|like/.test(n) ? 1 : 0);
    if (score > bestScore) { best = p; bestScore = score; }
  }
  return best ?? list[0] ?? null;
}

export async function startRadio(trackId: string, title: string, artist: string, deviceId: string, positionMs: number): Promise<PlaylistTile> {
  const short = title.replace(/\s*[([].*$/, '').trim() || title;
  const found = await searchPlaylists([{ q: `${short} ${artist} radio` }, { q: `${short} ${artist}` }, { q: `${artist} radio` }]);
  const pick = rankRadio(found, short, artist);
  if (!pick) throw new FatalError('Hittade ingen radio för låten');
  const ctx = tileUri(pick);
  const fromSong = await startPlayback({ context_uri: ctx, offset: { uri: `spotify:track:${trackId}` }, position_ms: Math.max(0, Math.round(positionMs)) } as PlayBody, deviceId);
  if (fromSong.ok || fromSong.status === 204) return pick;
  const plain = await startPlayback({ context_uri: ctx }, deviceId);
  if (!plain.ok && plain.status !== 204) {
    if (plain.status === 404) throw new HttpError(404, 'Ingen aktiv Spotify-enhet');
    throw new HttpError(plain.status, 'Kunde inte starta radion');
  }
  try { await api('/me/player/shuffle?state=true', { method: 'PUT' }); } catch { /* not essential */ }
  return pick;
}
