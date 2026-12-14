// Internal, normalised data models. External API shapes never leak past services/.

export type Mode = 'morning' | 'day' | 'evening' | 'night';
export type ModeChoice = 'auto' | Mode;

export interface FetchState<T> {
  data: T | null;
  /** epoch ms of last successful fetch */
  updatedAt: number | null;
  /** last error message, cleared on success */
  error: string | null;
  loading: boolean;
}

// ---------- Weather ----------
export interface WeatherNow {
  temp: number;
  feelsLike: number;
  code: number;
  isDay: boolean;
  wind: number; // m/s
}
export interface WeatherHour {
  time: number; // epoch ms
  temp: number;
  feelsLike: number;
  precipProb: number | null;
  code: number;
  isDay: boolean;
  wind: number;
}
export interface WeatherDay {
  date: number; // epoch ms (local midnight)
  code: number;
  min: number;
  max: number;
  precipProb: number | null;
  sunrise: number;
  sunset: number;
}
export interface Weather {
  now: WeatherNow;
  hours: WeatherHour[];
  days: WeatherDay[];
  unit: 'C' | 'F';
}

// ---------- Metro ----------
export type DepartureKind = 'normal' | 'cancelled' | 'skipped';
export interface Departure {
  id: string;
  line: string;
  destination: string;
  /** best known departure time, epoch ms */
  time: number;
  scheduled: number;
  /** true when expected time is real-time, false when only timetable */
  realtime: boolean;
  kind: DepartureKind;
  /** short SL deviation texts attached to this departure */
  notes: string[];
}
export interface Departures {
  siteId: number;
  stationName: string;
  list: Departure[];
  /** departures in the right direction that turn before the target (excluded from list) */
  shortTurns: number;
}

export type Severity = 'info' | 'minor' | 'major' | 'suspended';
export interface Disruption {
  id: string;
  header: string;
  details: string;
  severity: Severity;
  /** affects train traffic (vs elevators etc) */
  affectsTraffic: boolean;
  active: boolean;
  from: number | null;
  until: number | null;
}
export type TrafficStatus = 'normal' | 'minor' | 'major' | 'suspended' | 'unknown';

// ---------- Spotify ----------
export interface Playback {
  hasDevice: boolean;
  deviceName: string | null;
  deviceId: string | null;
  /** 0–100, null when the device doesn't report it */
  volume: number | null;
  supportsVolume: boolean;
  /** spotify:playlist:… etc. when playing from a context */
  contextUri: string | null;
  isPlaying: boolean;
  trackId: string | null;
  title: string | null;
  artists: string | null;
  album: string | null;
  artSmall: string | null;
  artLarge: string | null;
  progressMs: number;
  durationMs: number;
  shuffle: boolean;
  repeat: 'off' | 'context' | 'track';
  /** actions Spotify says are disallowed right now */
  disallows: Record<string, boolean>;
  /** epoch ms when progressMs was sampled */
  sampledAt: number;
}
export type SpotifyConnection = 'unconfigured' | 'disconnected' | 'connected' | 'expired';
