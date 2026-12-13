import type { Mode, ModeChoice } from '../types';
import { fromZoned, hhmmToMin, minutesOfDay, zoned } from '../utils/time';
import type { OverrideDuration, Prefs } from './prefs';

export interface ScheduleEntry { mode: Mode; start: number } // minutes after local midnight

export function scheduleEntries(schedule: Record<Mode, string>, sunsetMin: number | null = null): ScheduleEntry[] {
  const entries: ScheduleEntry[] = (Object.keys(schedule) as Mode[]).map((mode) => ({
    mode,
    start: hhmmToMin(schedule[mode]) ?? 0,
  }));
  if (sunsetMin !== null) {
    // Sunset-based evening: start evening at sunset, clamped to at least 1 h after daytime starts and before night.
    const day = entries.find((e) => e.mode === 'day')!;
    const night = entries.find((e) => e.mode === 'night')!;
    const ev = entries.find((e) => e.mode === 'evening')!;
    const lo = day.start + 60; // keep at least one hour of daytime
    const hi = night.start > day.start ? night.start - 1 : 24 * 60 - 1;
    ev.start = Math.min(Math.max(sunsetMin, lo), hi);
  }
  return entries.sort((a, b) => a.start - b.start);
}

/**
 * Mode active at a given minute-of-day. The mode whose start is the latest one not after `m` wins;
 * before the earliest start we are still in the last mode of the previous day (handles midnight crossing).
 */
export function modeAtMinute(entries: ScheduleEntry[], m: number): Mode {
  let current = entries[entries.length - 1].mode;
  for (const e of entries) if (e.start <= m) current = e.mode;
  return current;
}

export function scheduledMode(prefs: Pick<Prefs, 'schedule'>, now: number, sunsetMin: number | null = null): Mode {
  return modeAtMinute(scheduleEntries(prefs.schedule, sunsetMin), minutesOfDay(now));
}

/** Epoch ms of the next scheduled transition after `now`, computed in Stockholm wall time (DST-safe). */
export function nextTransition(prefs: Pick<Prefs, 'schedule'>, now: number, sunsetMin: number | null = null): number {
  const entries = scheduleEntries(prefs.schedule, sunsetMin);
  const m = minutesOfDay(now);
  const p = zoned(now);
  const later = entries.find((e) => e.start > m);
  if (later) return fromZoned(p.y, p.mo, p.d, Math.floor(later.start / 60), later.start % 60);
  const first = entries[0];
  // tomorrow: build from tomorrow's date (add 26h then read the date to survive DST days)
  const t = zoned(now + 26 * 3600_000 - (p.h * 3600_000));
  return fromZoned(t.y, t.mo, t.d, Math.floor(first.start / 60), first.start % 60);
}

export function overrideExpiry(dur: OverrideDuration, prefs: Pick<Prefs, 'schedule'>, now: number, sunsetMin: number | null = null): number | null {
  switch (dur) {
    case '30': return now + 30 * 60_000;
    case '60': return now + 60 * 60_000;
    case 'next': return nextTransition(prefs, now, sunsetMin);
    default: return null;
  }
}

export interface ActiveMode { mode: Mode; choice: ModeChoice; expired: boolean }

/** Effective mode given the stored choice. `expired` signals the caller to reset the choice to auto. */
export function activeMode(prefs: Pick<Prefs, 'schedule' | 'mode' | 'overrideUntil'>, now: number, sunsetMin: number | null = null): ActiveMode {
  if (prefs.mode !== 'auto') {
    if (prefs.overrideUntil !== null && now >= prefs.overrideUntil) {
      return { mode: scheduledMode(prefs, now, sunsetMin), choice: 'auto', expired: true };
    }
    return { mode: prefs.mode, choice: prefs.mode, expired: false };
  }
  return { mode: scheduledMode(prefs, now, sunsetMin), choice: 'auto', expired: false };
}
