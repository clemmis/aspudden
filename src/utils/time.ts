// All wall-clock reasoning happens in Europe/Stockholm, independent of the device's TZ setting.
export const TZ = 'Europe/Stockholm';

let partsFmt: Intl.DateTimeFormat | null = null;
function fmt(): Intl.DateTimeFormat {
  if (!partsFmt) {
    partsFmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: TZ,
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
      hourCycle: 'h23',
    });
  }
  return partsFmt;
}

export interface ZonedParts { y: number; mo: number; d: number; h: number; mi: number; s: number; }

export function zoned(epoch: number): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of fmt().formatToParts(new Date(epoch))) {
    if (p.type !== 'literal') out[p.type] = parseInt(p.value, 10);
  }
  // Older Chromium may emit 24 for midnight despite h23.
  const h = out.hour === 24 ? 0 : out.hour;
  return { y: out.year, mo: out.month, d: out.day, h, mi: out.minute, s: out.second };
}

/** offset of Stockholm from UTC at the given instant, in minutes (60 or 120) */
export function tzOffsetMin(epoch: number): number {
  const p = zoned(epoch);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(epoch / 1000) * 1000) / 60000);
}

/** Convert Stockholm wall time to epoch ms. Ambiguous times (DST fall-back) resolve to the first occurrence. */
export function fromZoned(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let off = tzOffsetMin(guess - 60 * 60000);
  let t = guess - off * 60000;
  const off2 = tzOffsetMin(t);
  if (off2 !== off) { off = off2; t = guess - off * 60000; }
  return t;
}

/** Parse "2026-12-13T19:04:00" (no offset) as Stockholm local time. Strings with an offset/Z are parsed natively. */
export function parseLocalIso(s: string | null | undefined): number | null {
  if (!s || typeof s !== 'string') return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) {
    const t = Date.parse(s);
    return isNaN(t) ? null : t;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!m) return null;
  return fromZoned(+m[1], +m[2], +m[3], +m[4], +m[5], m[6] ? +m[6] : 0);
}

export function minutesOfDay(epoch: number): number {
  const p = zoned(epoch);
  return p.h * 60 + p.mi;
}

export function hhmmToMin(s: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return null;
  return h * 60 + mi;
}

const pad = (n: number) => (n < 10 ? '0' : '') + n;

export function formatTime(epoch: number): string {
  const p = zoned(epoch);
  return pad(p.h) + ':' + pad(p.mi);
}

const WEEKDAYS = ['söndag', 'måndag', 'tisdag', 'onsdag', 'torsdag', 'fredag', 'lördag'];
const WEEKDAYS_SHORT = ['Sön', 'Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör'];
const MONTHS = ['januari', 'februari', 'mars', 'april', 'maj', 'juni', 'juli', 'augusti', 'september', 'oktober', 'november', 'december'];

function weekdayIdx(epoch: number): number {
  const p = zoned(epoch);
  return new Date(Date.UTC(p.y, p.mo - 1, p.d)).getUTCDay();
}

/** "Söndag 13 december". Hand-rolled instead of Intl month names so old WebViews with trimmed ICU still render Swedish. */
export function formatLongDate(epoch: number): string {
  const p = zoned(epoch);
  const wd = WEEKDAYS[weekdayIdx(epoch)];
  return wd.charAt(0).toUpperCase() + wd.slice(1) + ' ' + p.d + ' ' + MONTHS[p.mo - 1];
}

export function weekdayShort(epoch: number): string {
  return WEEKDAYS_SHORT[weekdayIdx(epoch)];
}

export function sameLocalDay(a: number, b: number): boolean {
  const x = zoned(a), y = zoned(b);
  return x.y === y.y && x.mo === y.mo && x.d === y.d;
}

/** epoch of next Stockholm wall-clock minute boundary after `epoch` */
export function nextMinute(epoch: number): number {
  return Math.floor(epoch / 60000) * 60000 + 60000;
}
