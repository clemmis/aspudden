import type { FetchState } from '../types';
import { createStore, type Store } from '../state/store';
import { FatalError, HttpError } from './http';
import { now } from '../utils/clock';

export interface PollerOptions<T> {
  name: string;
  fetch: (signal: AbortSignal) => Promise<T>;
  /** interval after success (may depend on the data, e.g. Spotify playing vs paused) */
  interval: (data: T | null) => number;
  staleMs: number;
  /** first retry delay; doubles each failure up to maxBackoffMs */
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  initial?: FetchState<T>;
  onSuccess?: (data: T) => void;
}

export interface Poller<T> {
  state: Store<FetchState<T>>;
  start(): void;
  stop(): void;
  /** pause scheduling (e.g. night idle); data is kept */
  pause(): void;
  resume(): void;
  /** fetch now unless a request is already in flight */
  refresh(): void;
  /** fetch now if data is older than staleMs */
  refreshIfStale(): void;
  isStale(at?: number): boolean;
  failures(): number;
  fatal(): boolean;
}

export const emptyState = <T>(): FetchState<T> => ({ data: null, updatedAt: null, error: null, loading: false });

export function backoffDelay(failures: number, base: number, max: number): number {
  return Math.min(max, base * Math.pow(2, Math.max(0, failures - 1)));
}

/**
 * Independent polling loop per data source: one request at a time, timeout via fetch(),
 * exponential backoff, Retry-After honoured, recovery on 'online' and on visibility return.
 */
export function createPoller<T>(o: PollerOptions<T>): Poller<T> {
  const state = createStore<FetchState<T>>(o.initial ?? emptyState<T>());
  const base = o.baseBackoffMs ?? 15_000;
  const max = o.maxBackoffMs ?? 5 * 60_000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inflight: AbortController | null = null;
  let running = false;
  let paused = false;
  let fails = 0;
  let isFatal = false;
  let rerun = false; // a refresh was requested while a request was in flight

  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const schedule = (ms: number) => {
    clear();
    if (!running || paused || isFatal) return;
    timer = setTimeout(run, ms);
  };

  async function run() {
    if (isFatal) return;
    if (inflight) { rerun = true; return; }
    clear();
    const ctrl = new AbortController();
    inflight = ctrl;
    state.set({ ...state.get(), loading: true });
    try {
      const data = await o.fetch(ctrl.signal);
      if (ctrl.signal.aborted) return;
      fails = 0;
      state.set({ data, updatedAt: now(), error: null, loading: false });
      o.onSuccess?.(data);
      schedule(o.interval(data));
    } catch (e) {
      if (ctrl.signal.aborted && !running) return;
      fails++;
      const msg = e instanceof Error ? e.message : String(e);
      state.set({ ...state.get(), error: msg, loading: false });
      if (e instanceof FatalError) { isFatal = true; clear(); return; }
      let delay = backoffDelay(fails, base, max);
      if (e instanceof HttpError && e.retryAfterMs !== null) delay = Math.max(delay, e.retryAfterMs);
      schedule(delay);
    } finally {
      if (inflight === ctrl) inflight = null;
      if (rerun && running && !paused) { rerun = false; clear(); run(); }
    }
  }

  const onOnline = () => { if (fails > 0 || api.isStale()) { fails = 0; run(); } };
  const onVisible = () => { if (!document.hidden) api.refreshIfStale(); };

  const api: Poller<T> = {
    state,
    start() {
      if (running) return;
      running = true;
      window.addEventListener('online', onOnline);
      document.addEventListener('visibilitychange', onVisible);
      run();
    },
    stop() {
      running = false;
      clear();
      inflight?.abort();
      inflight = null;
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    },
    pause() { paused = true; clear(); },
    resume() {
      if (!paused) return;
      paused = false;
      if (api.isStale()) run(); else schedule(o.interval(state.get().data));
    },
    refresh() { isFatal = false; run(); },
    refreshIfStale() { if (!paused && api.isStale()) run(); },
    isStale(at = now()) {
      const u = state.get().updatedAt;
      return u === null || at - u > o.staleMs;
    },
    failures: () => fails,
    fatal: () => isFatal,
  };
  return api;
}
