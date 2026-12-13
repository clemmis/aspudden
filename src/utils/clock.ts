import { createStore } from '../state/store';
import { nextMinute } from './time';

/**
 * Single time source. In demo mode time is frozen to a fixed instant so screenshots are deterministic.
 * The clock never calls a network API: it trusts the device clock (enable automatic network time on Android).
 */
let frozen: number | null = null;
export function freezeTime(t: number | null): void { frozen = t; minute.set(now()); }
export function now(): number { return frozen ?? Date.now(); }
export function isFrozen(): boolean { return frozen !== null; }

/** Updates exactly at each minute boundary. Components that show minutes subscribe to this. */
export const minute = createStore<number>(Math.floor(Date.now() / 60000) * 60000);

let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;
export function startMinuteTicker(): void {
  const tick = () => {
    const t = now();
    minute.set(Math.floor(t / 60000) * 60000);
    if (frozen !== null) return;
    // +50ms so we land just after the boundary even with timer jitter
    timer = setTimeout(tick, nextMinute(t) - t + 50);
  };
  if (timer) clearTimeout(timer);
  tick();
  // Timers are throttled/suspended when the WebView sleeps; resync on resume.
  if (!listening) {
    listening = true;
    document.addEventListener('visibilitychange', () => { if (!document.hidden) startMinuteTicker(); });
  }
}
