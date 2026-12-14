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
export const DEFAULT_LAT = 59.3057;
export const DEFAULT_LON = 18.0022;

export type StationKey = 'aspudden' | 'blackeberg';

export interface StationProfile {
  key: StationKey;
  name: string;
  /** SL site id, verified against GET /v1/sites and /v1/sites/{id}/departures (see README). */
  siteId: number;
  /** Metro lines serving the station that run to T-Centralen. */
  lines: number[];
  lineLabel: string;
  /** Badge colour class (muted red / muted green), themed in layout.css. */
  badge: 'red' | 'green';
  /**
   * Destinations that prove a city-bound train passes T-Centralen. Anything else in the city-bound direction
   * (short-turns) is excluded and counted, never presented as serving T-Centralen.
   */
  serves: string[];
  /** Stations from home up to T-Centralen, used to judge disruption relevance. */
  segment: string[];
  /**
   * Destinations in the other direction (beyond home, away from the city). A message about trains "mot" one of
   * these, or "mot" a station on the segment, concerns outbound traffic only (e.g. "Försenad avgång mot Alvik").
   */
  away: string[];
}

const GREEN_SOUTH = [
  'T-Centralen', 'Gamla stan', 'Slussen', 'Medborgarplatsen', 'Skanstull', 'Gullmarsplan',
  'Skärmarbrink', 'Hammarbyhöjden', 'Björkhagen', 'Kärrtorp', 'Bagarmossen', 'Skarpnäck',
  'Blåsut', 'Sandsborg', 'Skogskyrkogården', 'Tallkrogen', 'Gubbängen', 'Hökarängen', 'Farsta', 'Farsta strand',
  'Globen', 'Enskede gård', 'Sockenplan', 'Svedmyra', 'Stureby', 'Bandhagen', 'Högdalen', 'Rågsved', 'Hagsätra',
];

export const STATIONS: Record<StationKey, StationProfile> = {
  // Verified 2026-12-14: {"id":9293,"name":"Aspudden","abbreviation":"ASU"}; line 13 METRO, Ropsten = direction 1.
  aspudden: {
    key: 'aspudden', name: 'Aspudden', siteId: 9293, lines: [13], lineLabel: 'Röda linjen', badge: 'red',
    serves: ['T-Centralen', 'Östermalmstorg', 'Karlaplan', 'Gärdet', 'Ropsten'],
    segment: ['Aspudden', 'Liljeholmen', 'Hornstull', 'Zinkensdamm', 'Mariatorget', 'Slussen', 'Gamla stan', 'T-Centralen'],
    away: ['Norsborg', 'Fruängen', 'Axelsberg', 'Örnsberg', 'Mälarhöjden', 'Bredäng', 'Sätra', 'Skärholmen', 'Vårberg', 'Vårby gård',
      'Masmo', 'Fittja', 'Alby', 'Hallunda', 'Midsommarkransen', 'Telefonplan', 'Hägerstensåsen', 'Västertorp'],
  },
  // Verified 2026-12-14: {"id":9105,"name":"Blackeberg","abbreviation":"BLB"}; lines 17/18/19 METRO,
  // city-bound (Skarpnäck, Hagsätra, Farsta strand) = direction 2.
  blackeberg: {
    key: 'blackeberg', name: 'Blackeberg', siteId: 9105, lines: [17, 18, 19], lineLabel: 'Gröna linjen', badge: 'green',
    serves: GREEN_SOUTH,
    segment: ['Blackeberg', 'Islandstorget', 'Ängbyplan', 'Åkeshov', 'Brommaplan', 'Abrahamsberg', 'Stora mossen', 'Alvik',
      'Kristineberg', 'Thorildsplan', 'Fridhemsplan', 'S:t Eriksplan', 'Odenplan', 'Rådmansgatan', 'Hötorget', 'T-Centralen'],
    away: ['Hässelby strand', 'Hässelby gård', 'Hässelby', 'Johannelund', 'Vällingby', 'Råcksta'],
  },
};
export const DEFAULT_STATION: StationKey = 'aspudden';
export function stationProfile(key: string): StationProfile {
  return STATIONS[key as StationKey] ?? STATIONS[DEFAULT_STATION];
}

export const ENDPOINTS = {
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
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
];

/**
 * Playlist categories in the Spotify view. Each query runs once (Spotify gives personal apps 10 results per search)
 * and the results are interleaved. Tuned 2026-12-14 to the household's own descriptions.
 */
export type CategoryKey = 'favorites' | 'mine' | 'cozy' | 'dinner' | 'taylor' | 'swedish' | 'emo' | 'dance' | 'folk' | 'rock' | 'country' | 'work';
export interface CategoryQuery { q: string; type?: 'playlist' | 'album' }
export interface MusicCategory { key: CategoryKey; label: string; query: CategoryQuery[] | null }
const pl = (...qs: string[]): CategoryQuery[] => qs.map((q) => ({ q }));
export const MUSIC_CATEGORIES: MusicCategory[] = [
  { key: 'favorites', label: 'Favoriter', query: null }, // starred playlists (prefs.spotify.favorites)
  { key: 'mine', label: 'Liked Songs', query: null }, // Liked Songs + the user's own and followed playlists (as in Spotify's library)
  // café, fireplace, calm acoustic (Ed Sheeran, Bon Iver), "blue hour"
  { key: 'cozy', label: 'Mysigt', query: pl('cafe music', 'fireplace acoustic', 'ed sheeran bon iver chill', 'blue hour calm songs') },
  // the same feel, a bit more upbeat: dinner with friends
  { key: 'dinner', label: 'Middag', query: pl('dinner with friends', 'dinner party', 'upbeat acoustic dinner', 'feel good acoustic') },
  // folklore and The Tortured Poets Department as albums, plus greatest hits and mixes
  { key: 'taylor', label: 'Taylor Swift', query: [
    { q: 'album:folklore artist:"Taylor Swift"', type: 'album' },
    { q: 'album:"THE TORTURED POETS DEPARTMENT" artist:"Taylor Swift"', type: 'album' },
    { q: 'Taylor Swift greatest hits' }, { q: 'Taylor Swift mix' },
  ] },
  // modern Swedish radio hits + summer on a sailing boat
  { key: 'swedish', label: 'Svenskt', query: pl('svenska radiohits', 'svenska hits 2026', 'svensk sommar', 'sommar i skärgården') },
  { key: 'emo', label: 'Emo', query: pl('green day panic at the disco', 'emo hits 2000s', 'pop punk 2000s') },
  // clubbing around 2010: Swedish House Mafia, Kygo, Avicii
  { key: 'dance', label: 'Dans (EDM)', query: pl('swedish house mafia', 'kygo avicii', 'club hits 2010', 'edm 2010s') },
  { key: 'folk', label: 'Folk', query: pl('noah kahan', 'carter faith', 'indie folk', 'folk pop') },
  { key: 'rock', label: 'Rock', query: pl('red hot chili peppers foo fighters', 'alternative rock classics', '90s 00s rock') },
  { key: 'country', label: 'Country', query: pl('american country hits', 'country hits', 'modern country') },
  // background for working: white noise, ambience, elevator music, soft office
  { key: 'work', label: 'Jobb', query: pl('white noise', 'ambient work', 'elevator music', 'soft office music') },
];
