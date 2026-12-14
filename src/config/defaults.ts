import type { Mode } from '../types';

export const APP_VERSION = __APP_VERSION__;

export const MODES: Mode[] = ['morning', 'day', 'evening', 'night'];

export const MODE_LABEL: Record<Mode | 'auto', string> = {
  auto: 'Auto',
  morning: 'Morgon',
  day: 'Dag',
  evening: 'Kväll',
  night: 'Natt',
};

/**
 * Aspudden metro station. The SL site ID is deliberately NOT hardcoded: it is resolved at
 * runtime from /v1/sites and cached in preferences (see services/transport.ts).
 * Coordinates: Aspudden T-bana entrance, approx. (WGS84). Verify in settings if needed.
 */
export const DEFAULT_STATION = 'Aspudden';
/**
 * Verified 2026-12-14 against GET /v1/sites: {"id":9293,"name":"Aspudden","abbreviation":"ASU",
 * "lat":59.30569,"lon":18.00219,"stop_areas":[2611,13071]}; /v1/sites/9293/departures returns line 13 METRO.
 * Used as the default so the frame never has to download the 1.3–1.6 MB site list. A different station name in
 * Settings still triggers a runtime lookup.
 */
export const DEFAULT_SITE_ID = 9293;
export const DEFAULT_LAT = 59.3057;
export const DEFAULT_LON = 18.0022;

/**
 * Stations on line 13 beyond (and including) T-Centralen in the Ropsten direction.
 * A city-bound departure is shown only if its destination is in this set, which proves it serves T-Centralen.
 * Short-turners (Liljeholmen, Slussen, Gamla stan, ...) are excluded and counted separately.
 */
export const SERVES_TCENTRALEN = [
  'T-Centralen', 'Östermalmstorg', 'Karlaplan', 'Gärdet', 'Ropsten',
];

/** Stations from Aspudden up to T-Centralen; used to judge disruption relevance. */
export const ROUTE_SEGMENT = [
  'Aspudden', 'Liljeholmen', 'Hornstull', 'Zinkensdamm', 'Mariatorget', 'Slussen', 'Gamla stan', 'T-Centralen',
];

export const METRO_LINE = 13;

export const ENDPOINTS = {
  sites: 'https://transport.integration.sl.se/v1/sites',
  departures: (siteId: number) => `https://transport.integration.sl.se/v1/sites/${siteId}/departures`,
  deviations: 'https://deviations.integration.sl.se/v1/messages',
  weather: 'https://api.open-meteo.com/v1/forecast',
  spotifyAuth: 'https://accounts.spotify.com/authorize',
  spotifyToken: 'https://accounts.spotify.com/api/token',
  spotifyApi: 'https://api.spotify.com/v1',
  slJourneyPlanner: 'https://sl.se/',
};

/** Stale thresholds (ms). */
export const STALE = {
  departures: 2 * 60_000,
  deviations: 3 * 60_000,
  weather: 60 * 60_000,
  playback: 60_000,
};

/** Poll intervals (ms). */
export const POLL = {
  departures: 60_000,
  deviations: 60_000, // SL fair use: max one request per minute
  weatherMin: 15,
  spotifyPlaying: 12_000,
  spotifyPaused: 45_000,
  spotifyIdle: 90_000,
};

export const SPOTIFY_SCOPES = [
  'user-read-playback-state',
  'user-read-currently-playing',
  'user-modify-playback-state',
];
