import type { Page } from '@playwright/test';

/** Stubs for the production code path (no demo flag). Shapes follow the documented provider schemas. */
export const SITE_ID = 4242; // fixture value, not a real SL id

function local(epoch: number) {
  const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return f.format(new Date(epoch)).replace(' ', 'T');
}

export async function stubApis(page: Page, opts: { deviations?: 'ok' | 'fail' | 'major'; weather?: 'ok' | 'fail' } = {}) {
  const now = Date.now();
  await page.route((u) => u.host === 'transport.integration.sl.se', (r) => {
    const url = new URL(r.request().url());
    if (url.pathname.endsWith('/departures')) {
      const mk = (min: number, dest: string, dir: number, line = 13) => ({
        destination: dest, direction_code: dir, state: 'EXPECTED', scheduled: local(now + min * 60_000), expected: local(now + min * 60_000),
        journey: { id: min, state: 'EXPECTED' }, line: { id: line, designation: String(line), transport_mode: 'METRO' }, deviations: [],
      });
      if (url.pathname.includes('/sites/9105/')) { // Blackeberg: city-bound green line = direction 2
        return r.fulfill({ json: { departures: [mk(2, 'Hässelby strand', 1, 19), mk(4, 'Skarpnäck', 2, 17), mk(7, 'Vällingby', 1, 18), mk(9, 'Hagsätra', 2, 19), mk(14, 'Farsta strand', 2, 18)], stop_deviations: [] } });
      }
      return r.fulfill({ json: { departures: [mk(5, 'Ropsten', 1), mk(3, 'Norsborg', 2), mk(4, 'Axelsberg', 2), mk(13, 'Ropsten', 1), mk(21, 'Ropsten', 1)], stop_deviations: [] } });
    }
    return r.fulfill({ json: [{ id: 1, name: 'Aspö' }, { id: SITE_ID, name: 'Aspudden', stop_areas: [{ type: 'METROSTN' }] }, { id: 7, name: 'Aspuddens skola' }] });
  });
  await page.route((u) => u.host === 'deviations.integration.sl.se', (r) => {
    if (opts.deviations === 'fail') return r.abort();
    if (opts.deviations === 'major') {
      return r.fulfill({ json: [{ deviation_case_id: 9, version: 1, publish: { from: local(now - 600_000), upto: local(now + 3600_000) },
        message_variants: [{ header: 'Begränsad trafik på linje 13', details: 'Färre tåg mot city.', language: 'sv' }], scope: { lines: [{ id: 13, designation: '13', transport_mode: 'METRO' }] } }] });
    }
    return r.fulfill({ json: [] });
  });
  await page.route((u) => u.host === 'api.open-meteo.com', async (r) => {
    if (opts.weather === 'fail') return r.abort();
    const h0 = Math.floor(now / 3600_000) * 3600;
    const hours = Array.from({ length: 48 }, (_, i) => h0 + i * 3600);
    const d0 = Math.floor(now / 86400_000) * 86400;
    const days = Array.from({ length: 8 }, (_, i) => d0 + i * 86400);
    return r.fulfill({ json: {
      current: { temperature_2m: 3.4, apparent_temperature: 0.2, weather_code: 3, is_day: 1, wind_speed_10m: 5 },
      hourly: { time: hours, temperature_2m: hours.map(() => 3), apparent_temperature: hours.map(() => 0), precipitation_probability: hours.map(() => 20), weather_code: hours.map(() => 3), is_day: hours.map(() => 1), wind_speed_10m: hours.map(() => 4) },
      daily: { time: days, weather_code: days.map(() => 2), temperature_2m_max: days.map(() => 4), temperature_2m_min: days.map(() => -1), precipitation_probability_max: days.map(() => 10), sunrise: days.map((d) => d + 30000), sunset: days.map((d) => d + 50000) },
    } });
  });
}
