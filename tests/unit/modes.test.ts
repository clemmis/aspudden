import { describe, expect, it } from 'vitest';
import { activeMode, modeAtMinute, nextTransition, overrideExpiry, scheduleEntries, scheduledMode } from '../../src/state/modes';
import { fromZoned, formatTime, formatLongDate, parseLocalIso, tzOffsetMin, zoned } from '../../src/utils/time';

const schedule = { morning: '06:00', day: '09:30', evening: '17:00', night: '22:30' };
const at = (h: number, m: number, d = 13, mo = 12, y = 2026) => fromZoned(y, mo, d, h, m);

describe('schedule', () => {
  it.each([
    [5, 59, 'night'], [6, 0, 'morning'], [9, 29, 'morning'], [9, 30, 'day'], [16, 59, 'day'],
    [17, 0, 'evening'], [22, 29, 'evening'], [22, 30, 'night'], [23, 59, 'night'], [0, 0, 'night'], [3, 15, 'night'],
  ])('%i:%i → %s', (h, m, expected) => {
    expect(scheduledMode({ schedule }, at(h, m))).toBe(expected);
  });

  it('handles a night start after midnight', () => {
    const s = { morning: '06:00', day: '09:30', evening: '17:00', night: '00:30' };
    expect(scheduledMode({ schedule: s }, at(0, 15))).toBe('evening');
    expect(scheduledMode({ schedule: s }, at(0, 45))).toBe('night');
    expect(scheduledMode({ schedule: s }, at(23, 0))).toBe('evening');
  });

  it('sunset-based evening clamps between day and night', () => {
    expect(modeAtMinute(scheduleEntries(schedule, 14 * 60 + 48), 15 * 60)).toBe('evening');
    expect(modeAtMinute(scheduleEntries(schedule, 8 * 60), 9 * 60 + 45)).toBe('day'); // clamped to after day start
    expect(modeAtMinute(scheduleEntries(schedule, 23 * 60), 22 * 60 + 35)).toBe('night'); // clamped before night
  });
});

describe('Swedish DST', () => {
  it('offset is +1 in winter and +2 in summer', () => {
    expect(tzOffsetMin(Date.UTC(2026, 0, 15, 12))).toBe(60);
    expect(tzOffsetMin(Date.UTC(2026, 6, 15, 12))).toBe(120);
  });
  it('spring forward 29 March 2026: 01:59 UTC is 03:59 local → morning not yet', () => {
    expect(formatTime(Date.UTC(2026, 2, 29, 0, 59))).toBe('01:59');
    expect(formatTime(Date.UTC(2026, 2, 29, 1, 0))).toBe('03:00');
    expect(scheduledMode({ schedule }, Date.UTC(2026, 2, 29, 4, 0))).toBe('morning'); // 06:00 CEST
    expect(scheduledMode({ schedule }, Date.UTC(2026, 2, 29, 3, 59))).toBe('night');
  });
  it('fall back 25 October 2026: schedule still keyed on wall clock', () => {
    expect(scheduledMode({ schedule }, Date.UTC(2026, 9, 25, 5, 0))).toBe('morning'); // 06:00 CET
    expect(scheduledMode({ schedule }, Date.UTC(2026, 9, 25, 4, 59))).toBe('night');
  });
  it('nextTransition across midnight and DST', () => {
    const t = nextTransition({ schedule }, at(23, 0));
    expect(zoned(t)).toMatchObject({ d: 14, h: 6, mi: 0 });
    const s = nextTransition({ schedule }, Date.UTC(2026, 2, 28, 22, 0)); // 23:00 CET the night before DST
    expect(formatTime(s)).toBe('06:00');
    expect(zoned(s).d).toBe(29);
  });
  it('parses SL local times (no offset) in both seasons', () => {
    expect(parseLocalIso('2026-12-13T12:04:00')).toBe(Date.UTC(2026, 11, 13, 11, 4));
    expect(parseLocalIso('2026-07-01T12:04:00')).toBe(Date.UTC(2026, 6, 1, 10, 4));
    expect(parseLocalIso('2026-07-01T12:04:00+02:00')).toBe(Date.UTC(2026, 6, 1, 10, 4));
    expect(parseLocalIso('garbage')).toBeNull();
  });
});

describe('date formatting', () => {
  it('Swedish long date with capitalised weekday', () => {
    expect(formatLongDate(at(11, 45))).toBe('Söndag 13 december');
    expect(formatLongDate(at(0, 5, 1, 6))).toBe('Måndag 1 juni');
  });
  it('24-hour time without seconds, midnight as 00', () => {
    expect(formatTime(at(0, 5))).toBe('00:05');
    expect(formatTime(at(23, 59))).toBe('23:59');
  });
});

describe('manual override', () => {
  it('manual choice wins over schedule', () => {
    expect(activeMode({ schedule, mode: 'night', overrideUntil: null }, at(12, 0))).toMatchObject({ mode: 'night', choice: 'night', expired: false });
  });
  it('expires back to auto', () => {
    const t = at(12, 0);
    const until = overrideExpiry('30', { schedule }, t)!;
    expect(activeMode({ schedule, mode: 'evening', overrideUntil: until }, t + 29 * 60_000).mode).toBe('evening');
    expect(activeMode({ schedule, mode: 'evening', overrideUntil: until }, t + 31 * 60_000)).toMatchObject({ mode: 'day', choice: 'auto', expired: true });
  });
  it("'next' expires at next scheduled transition", () => {
    expect(formatTime(overrideExpiry('next', { schedule }, at(12, 0))!)).toBe('17:00');
    expect(overrideExpiry('none', { schedule }, at(12, 0))).toBeNull();
  });
});
