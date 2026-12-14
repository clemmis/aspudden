import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureSpotify, findDevice, normalizePlayback, normalizePlaylists, playLikedOn, playPlaylistOn, searchPlaylists, tileUri } from '../../src/services/spotify';
import { validatePrefs } from '../../src/state/prefs';

const PL = '37i9dQZF1DXcBWIGoYBM5M';

describe('playlists', () => {
  it('normalizes /me/playlists, drops malformed items and non-https images', () => {
    const out = normalizePlaylists({ items: [
      { id: PL, name: 'Hits', images: [{ url: 'https://i.scdn.co/a', width: 640 }, { url: 'https://i.scdn.co/b', width: 300 }] },
      { id: 'bad id!', name: 'x' }, null, { id: '1234567890ab', name: 'Utan bild', images: null },
      { id: '1234567890cd', name: 'Http', images: [{ url: 'http://x/y', width: 300 }] },
    ] });
    expect(out).toEqual([
      { id: PL, name: 'Hits', image: 'https://i.scdn.co/b' },
      { id: '1234567890ab', name: 'Utan bild', image: null },
      { id: '1234567890cd', name: 'Http', image: null },
    ]);
    expect(() => normalizePlaylists({})).toThrow();
  });
  it('finds the speaker by name, ignoring case and spaces', () => {
    const devs = [{ id: 'a', name: 'Telefon' }, { id: 'b', name: 'Living Room Speaker ' }];
    expect(findDevice(devs, 'living room speaker')?.id).toBe('b');
    expect(findDevice(devs, 'Kök')).toBeNull();
  });
  it('validates speaker name and favourites in prefs', () => {
    const p = validatePrefs({ v: 1, spotify: { speaker: '', favorites: [PL, PL, 'x', 5, '1234567890ab', '1234567890cd', '1234567890ef', '1234567890gh'] } });
    expect(p.spotify.speaker).toBe('Living Room speaker');
    // v1 bare ids migrate to objects (names filled in from the library later); duplicates and junk dropped
    expect(p.spotify.favorites.map((f) => f.id)).toEqual([PL, '1234567890ab', '1234567890cd', '1234567890ef', '1234567890gh']);
    expect(p.spotify.favorites[0]).toEqual({ id: PL, name: '', image: null });
    const q = validatePrefs({ v: 2, spotify: { favorites: [{ id: PL, name: 'Mysigt', image: 'https://i.scdn.co/x' }, { id: '1234567890ab', name: 'x', image: 'javascript:alert(1)' }] } });
    expect(q.spotify.favorites).toEqual([{ id: PL, name: 'Mysigt', image: 'https://i.scdn.co/x' }, { id: '1234567890ab', name: 'x', image: null }]);
    const many = Array.from({ length: 20 }, (_, i) => `fav${String(i).padStart(9, '0')}`);
    expect(validatePrefs({ v: 2, spotify: { favorites: many } }).spotify.favorites).toHaveLength(12);
  });
});

describe('start a playlist on the speaker', () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  let devices: unknown[] = [];
  let playStatus = 204;
  beforeEach(() => {
    calls.length = 0; playStatus = 204;
    localStorage.clear();
    localStorage.setItem('hemma.spotify.tokens', JSON.stringify({ access: 'A', refresh: 'R', expiresAt: Date.now() + 3600_000, scope: '' }));
    configureSpotify('abcdefghijklmnopqrstuvwxyz123456');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/me/player/devices')) return new Response(JSON.stringify({ devices }), { status: 200 });
      return new Response(null, { status: playStatus });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('plays the playlist context on the named device', async () => {
    devices = [{ id: 'phone', name: 'iPhone' }, { id: 'lr', name: 'Living Room speaker' }];
    await playPlaylistOn(PL, 'Living Room speaker');
    const play = calls[1];
    expect(play.url).toBe('https://api.spotify.com/v1/me/player/play?device_id=lr');
    expect(play.init?.method).toBe('PUT');
    expect(JSON.parse(String(play.init?.body))).toEqual({ context_uri: `spotify:playlist:${PL}` });
  });
  it('never falls back to another device; explains how to wake the speaker', async () => {
    devices = [{ id: 'phone', name: 'iPhone' }];
    await expect(playPlaylistOn(PL, 'Living Room speaker')).rejects.toThrow(/syns inte för Spotify/);
    expect(calls).toHaveLength(1);
  });
  it('tries the last known id once when the idle speaker is missing from the list', async () => {
    devices = [{ id: 'lr', name: 'Living Room speaker' }];
    await playPlaylistOn(PL, 'Living Room speaker');
    devices = [];
    calls.length = 0;
    await playPlaylistOn(PL, 'Living Room speaker');
    expect(calls[1].url).toContain('device_id=lr');
    playStatus = 404;
    await expect(playPlaylistOn(PL, 'Living Room speaker')).rejects.toThrow(/syns inte/);
    calls.length = 0;
    await expect(playPlaylistOn(PL, 'Living Room speaker')).rejects.toThrow(/syns inte/);
    expect(calls).toHaveLength(1); // stale id was forgotten
  });
});

describe('volume and search', () => {
  it('reads volume only when the device reports it', () => {
    const p = normalizePlayback({ device: { id: 'lr', name: 'Living Room speaker', volume_percent: 37.6, supports_volume: true } }, 0);
    expect([p.deviceId, p.volume, p.supportsVolume]).toEqual(['lr', 38, true]);
    const q = normalizePlayback({ device: { id: 'tv', name: 'TV', volume_percent: null, supports_volume: false } }, 0);
    expect([q.volume, q.supportsVolume]).toEqual([null, false]);
  });
  it('runs each category query once (10-result cap), interleaves themes, skips nulls and duplicates, plays albums as albums', async () => {
    localStorage.setItem('hemma.spotify.tokens', JSON.stringify({ access: 'A', refresh: 'R', expiresAt: Date.now() + 3600_000, scope: '' }));
    configureSpotify('abcdefghijklmnopqrstuvwxyz123456');
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      urls.push(url);
      const sp = new URL(url).searchParams;
      if (sp.get('type') === 'album') return new Response(JSON.stringify({ albums: { items: [{ id: 'folklore0001', name: 'folklore', images: [] }] } }), { status: 200 });
      const tag = sp.get('q') === 'cafe music' ? 'a' : 'b';
      const items = [{ id: `${tag}00000000001`, name: `${tag}1`, images: [] }, null, { id: `${tag}00000000002`, name: `${tag}2`, images: [] }, { id: 'a00000000001', name: 'dup', images: [] }];
      return new Response(JSON.stringify({ playlists: { items } }), { status: 200 });
    }));
    const out = await searchPlaylists([{ q: 'cafe music' }, { q: 'fireplace' }, { q: 'album:folklore', type: 'album' }]);
    vi.unstubAllGlobals();
    expect(urls).toHaveLength(3);
    expect(new URL(urls[0]).searchParams.get('limit')).toBe('10');
    expect(new URL(urls[0]).searchParams.has('market')).toBe(false); // from_token 403s on personal-tier apps
    expect(out.map((t) => t.name)).toEqual(['a1', 'b1', 'folklore', 'a2', 'b2']);
    expect(tileUri(out[2])).toBe('spotify:album:folklore0001');
    expect(tileUri(out[0])).toBe('spotify:playlist:a00000000001');
  });

});

describe('switching music while something plays', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('starts the playlist on the active device without looking up the speaker', async () => {
    localStorage.setItem('hemma.spotify.tokens', JSON.stringify({ access: 'A', refresh: 'R', expiresAt: Date.now() + 3600_000, scope: '' }));
    configureSpotify('abcdefghijklmnopqrstuvwxyz123456');
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(url); return new Response(null, { status: 204 }); }));
    await playPlaylistOn(PL, 'Living Room speaker', 'kitchen');
    expect(urls).toEqual(['https://api.spotify.com/v1/me/player/play?device_id=kitchen']);
  });
});

describe('logins from before the playlist scopes', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('detects missing scopes and turns "Insufficient client scope" into a reconnect hint', async () => {
    const { missingScopes, RECONNECT_MSG } = await import('../../src/services/spotify');
    localStorage.setItem('hemma.spotify.tokens', JSON.stringify({ access: 'A', refresh: 'R', expiresAt: Date.now() + 3600_000,
      scope: 'user-read-playback-state user-read-currently-playing user-modify-playback-state' }));
    configureSpotify('abcdefghijklmnopqrstuvwxyz123456');
    expect(missingScopes()).toBe(true);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { status: 403, message: 'Insufficient client scope' } }), { status: 403 })));
    await expect(searchPlaylists('cozy')).rejects.toThrow(RECONNECT_MSG);
  });
});

describe('Liked Songs', () => {
  afterEach(() => vi.unstubAllGlobals());
  const login = () => {
    localStorage.setItem('hemma.spotify.tokens', JSON.stringify({ access: 'A', refresh: 'R', expiresAt: Date.now() + 3600_000, scope: '' }));
    configureSpotify('abcdefghijklmnopqrstuvwxyz123456');
  };
  it('plays the collection context on the active device', async () => {
    login();
    const calls: { url: string; body?: string }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body as string | undefined });
      if (url.endsWith('/me')) return new Response(JSON.stringify({ id: 'stines' }), { status: 200 });
      return new Response(null, { status: 204 });
    }));
    await playLikedOn('Living Room speaker', 'lr');
    expect(JSON.parse(calls[1].body!)).toEqual({ context_uri: 'spotify:user:stines:collection' });
  });
  it('falls back to the latest liked tracks when Spotify refuses the collection context', async () => {
    login();
    const bodies: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/me')) return new Response(JSON.stringify({ id: 'stines' }), { status: 200 });
      if (url.includes('/me/tracks')) return new Response(JSON.stringify({ items: [{ track: { uri: 'spotify:track:a' } }, { track: null }, { track: { uri: 'spotify:track:b' } }] }), { status: 200 });
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      return new Response(null, { status: 'context_uri' in body ? 400 : 204 });
    }));
    await playLikedOn('Living Room speaker', 'lr');
    expect(bodies.at(-1)).toEqual({ uris: ['spotify:track:a', 'spotify:track:b'] });
  });
});

describe('song radio (approximation)', () => {
  it('prefers a playlist named after the song, then the artist, then radio/mix wording', async () => {
    const { rankRadio } = await import('../../src/services/spotify');
    const t = (name: string) => ({ id: name.replace(/\W/g, '').padEnd(12, 'x'), name, image: null });
    const list = [t('Chill vibes'), t('Bon Iver radio'), t('Holocene Radio'), t('Indie mix')];
    expect(rankRadio(list, 'Holocene (Remastered)', 'Bon Iver')?.name).toBe('Holocene Radio');
    expect(rankRadio([t('Chill vibes'), t('Bon Iver radio')], 'Holocene', 'Bon Iver')?.name).toBe('Bon Iver radio');
    expect(rankRadio([t('Chill vibes')], 'Holocene', 'Bon Iver')?.name).toBe('Chill vibes');
    expect(rankRadio([], 'Holocene', 'Bon Iver')).toBeNull();
  });
});
