import { test, expect } from '@playwright/test';
import { stubApis } from './fixtures';

test.describe('demo behaviour', () => {
  test('manual mode switching without reload, then back to Auto', async ({ page }) => {
    await page.goto('?demo=true&mode=day');
    await page.evaluate(() => { (window as unknown as { marker: number }).marker = 1; });
    await page.getByRole('button', { name: /Visningsläge/ }).click();
    await page.getByRole('radio', { name: 'Kväll' }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-mode', 'evening');
    await expect(page.getByRole('button', { name: /Visningsläge: Kväll/ })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { marker: number }).marker)).toBe(1); // no reload
    await page.getByRole('button', { name: /Visningsläge/ }).click();
    await page.getByRole('radio', { name: 'Auto' }).click();
    await expect(page.locator('.app')).toHaveAttribute('data-mode', 'day');
  });

  test('night: tap wakes the dashboard, inactivity returns to idle', async ({ page }) => {
    await page.goto('?demo=true&mode=night&idle=2');
    await expect(page.locator('.night-idle')).toBeVisible();
    await page.locator('.night-clock').click();
    await expect(page.locator('.dash')).toBeVisible();
    await expect(page.locator('.area-metro')).toContainText('Ropsten');
    await expect(page.locator('.night-idle')).toBeVisible({ timeout: 8000 });
  });

  test('expanded views open and close', async ({ page }) => {
    await page.goto('?demo=true&mode=day');
    await page.getByRole('button', { name: /^Väder/ }).click();
    await expect(page.getByRole('dialog', { name: /Väder/ })).toContainText('Open-Meteo');
    await page.getByRole('button', { name: /Tillbaka/ }).click();
    await page.getByRole('button', { name: /Tunnelbana, visa/ }).click();
    await expect(page.getByRole('dialog')).toContainText('Pågående störningar');
    await page.getByRole('button', { name: /Tillbaka/ }).click();
    await page.getByRole('button', { name: /Spotify, visa/ }).click({ position: { x: 20, y: 20 } });
    await expect(page.getByRole('dialog', { name: 'Spotify' })).toContainText('Holocene');
    await page.getByRole('button', { name: 'Pausa' }).click();
    await expect(page.getByRole('button', { name: 'Spela', exact: true })).toBeVisible();
  });

  test('disruption: short status on the home card, details only in the metro view, never with Normal trafik', async ({ page }) => {
    await page.goto('?demo=true&mode=day&scenario=major');
    await expect(page.locator('.area-metro .status')).not.toContainText('Normal trafik');
    await expect(page.locator('.area-metro .alert')).toHaveCount(0);
    await expect(page.getByText('Normal trafik')).toHaveCount(0);
    await page.getByRole('button', { name: /Tunnelbana, visa/ }).click();
    await expect(page.getByRole('dialog')).toContainText('Begränsad trafik');
  });

  test('no Nästa/Därefter labels and line 13 is terracotta', async ({ page }) => {
    await page.goto('?demo=true&mode=morning');
    await expect(page.locator('body')).not.toContainText('Nästa');
    await expect(page.locator('body')).not.toContainText('Därefter');
    const bg = await page.locator('.line-badge').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).toBe('rgb(185, 81, 60)');
    await expect(page.locator('.dep')).toHaveCount(4);
    await expect(page.locator('.area-metro')).not.toContainText('Norsborg');
    await expect(page.locator('.area-metro')).not.toContainText('Liljeholmen');
  });

  test('fits smaller CSS viewports without scrolling', async ({ page }) => {
    for (const [w, h] of [[1024, 600], [962, 601], [1280, 752]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto('?demo=true&mode=day&scenario=major');
      const s = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
      expect(s[0]).toBeLessThanOrEqual(w);
      expect(s[1]).toBeLessThanOrEqual(h);
      const clipped = await page.evaluate(() => [...document.querySelectorAll('.card')].some((c) => c.scrollHeight > c.clientHeight + 2));
      expect(clipped).toBe(false);
    }
  });

  test('fonts and assets load from the repository subpath', async ({ page }) => {
    const bad: string[] = [];
    page.on('response', (r) => { if (r.status() >= 400) bad.push(r.url()); });
    await page.goto('?demo=true&mode=day');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('300 100px Jost'))).toBe(true);
    expect(await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family))).toEqual(expect.arrayContaining(['Jost', 'DM Sans']));
    expect(bad).toEqual([]);
  });
});

test('playlist quick buttons start playback on the living room speaker (demo)', async ({ page }) => {
  await page.goto('?demo=true&mode=day&scenario=nodevice');
  const card = page.locator('.area-spotify');
  await expect(card).toContainText('Spela på Living Room speaker');
  await expect(card.locator('.quick-tile')).toHaveCount(4);
  await card.getByRole('button', { name: 'Spela Middag på Living Room speaker' }).click();
  await expect(card.locator('.sp-title')).toHaveText('Middag');
  await expect(page.getByRole('dialog')).toHaveCount(0); // tapping a tile must not open the big player
});

test.describe('production path with stubbed providers', () => {
  // Pin Dag so these tests don't depend on the wall clock (after 22:30 the app is in night idle).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { if (!localStorage.getItem('hemma.prefs')) localStorage.setItem('hemma.prefs', JSON.stringify({ v: 1, mode: 'day' })); });
  });
  test('uses the verified site id, shows city-bound departures and normal status', async ({ page }) => {
    const urls: string[] = [];
    page.on('request', (r) => urls.push(r.url()));
    await stubApis(page);
    await page.goto('');
    await expect(page.locator('.area-metro .dep').first()).toBeVisible();
    await expect(page.locator('.area-metro')).not.toContainText('Norsborg');
    await expect(page.locator('.area-metro')).not.toContainText('Axelsberg');
    await expect(page.locator('.status')).toContainText('Normal trafik');
    await expect(page.locator('.area-weather')).toContainText('3°');
    expect(urls.some((u) => u.includes('/v1/sites/9293/departures'))).toBe(true);
    expect(urls.some((u) => /\/v1\/sites(\?|$)/.test(u))).toBe(false); // no 1.6 MB site-list download
  });

  test('switching station to Blackeberg pulls its city-bound green-line trains', async ({ page }) => {
    const urls: string[] = [];
    page.on('request', (r) => urls.push(r.url()));
    await stubApis(page);
    await page.goto('');
    await expect(page.locator('.area-metro')).toContainText('Aspudden → T-Centralen');
    await page.getByRole('button', { name: /Visningsläge/ }).click();
    await page.getByRole('button', { name: 'Inställningar' }).click();
    await page.locator('#s-st').selectOption('blackeberg');
    await expect(page.locator('#s-site')).toContainText('9105');
    await page.getByRole('button', { name: /Tillbaka/ }).click();
    const metro = page.locator('.area-metro');
    await expect(metro).toContainText('Blackeberg → T-Centralen');
    await expect(metro).toContainText('Skarpnäck');
    await expect(metro).not.toContainText('Hässelby');
    await expect(metro).not.toContainText('Vällingby');
    await expect(metro.locator('.line-badge.green').first()).toBeVisible();
    expect(urls.some((u) => u.includes('/v1/sites/9105/departures'))).toBe(true);
    await page.reload();
    await expect(page.locator('.area-metro')).toContainText('Blackeberg → T-Centralen');
  });

  test('settings persist across reloads', async ({ page }) => {
    await stubApis(page);
    await page.goto('');
    await page.getByRole('button', { name: /Visningsläge/ }).click();
    await page.getByRole('radio', { name: 'Morgon' }).click();
    await page.reload();
    await expect(page.locator('.app')).toHaveAttribute('data-mode', 'morning');
    await expect(page.getByRole('button', { name: /Visningsläge: Morgon/ })).toBeVisible();
  });

  test('failed disruption check shows unknown status, not normal', async ({ page }) => {
    await stubApis(page, { deviations: 'fail' });
    await page.goto('');
    await expect(page.locator('.area-metro .dep').first()).toBeVisible();
    await expect(page.locator('.status')).toContainText('Trafikstatus ej tillgänglig');
  });

  test('all providers down: honest error states, clock still runs', async ({ page }) => {
    await page.route((u) => u.protocol === 'https:', (r) => r.abort());
    await page.goto('');
    await expect(page.locator('.area-weather')).toContainText('Väderdata ej tillgänglig');
    await expect(page.locator('.area-metro')).toContainText('Avgångar ej tillgängliga');
    await expect(page.locator('.status')).toContainText('Trafikstatus ej tillgänglig');
    await expect(page.locator('.clock-time')).toHaveText(/^\d\d:\d\d$/);
  });

  test('recovers when the network comes back', async ({ page, context }) => {
    const block = (u: URL) => u.protocol === 'https:';
    await page.route(block, (r) => r.abort());
    await page.goto('');
    await expect(page.locator('.area-weather')).toContainText('Väderdata ej tillgänglig');
    await page.unroute(block);
    await stubApis(page);
    await context.setOffline(true);
    await context.setOffline(false); // fires 'online' → pollers retry immediately
    await expect(page.locator('.area-weather')).toContainText('3°', { timeout: 10_000 });
    await expect(page.locator('.area-metro .dep').first()).toBeVisible();
  });
});

test.describe('settings fields', () => {
  test('typing survives background re-renders (Spotify Client ID bug)', async ({ page }) => {
    await page.goto('?demo=true&mode=day');
    await page.getByRole('button', { name: /Visningsläge/ }).click();
    await page.getByRole('button', { name: 'Inställningar' }).click();
    const field = page.locator('#s-cid');
    await field.click();
    await page.keyboard.type('a1B2c3D4e5F6');
    // force a Settings re-render while the field is focused, like a poll result arriving
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.locator('.set-row .val', { hasText: 'Offline' })).toBeVisible();
    await page.keyboard.type('g7H8i9J0k1L2m3N4o5P6');
    await expect(field).toHaveValue('a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6');
    await page.keyboard.press('Enter');
    await expect(field).toHaveValue('a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6');
    await expect(field).toHaveAttribute('autocapitalize', 'off');
  });

  test('one-time ?sp_client= link stores the Client ID and is stripped from the URL', async ({ page }) => {
    await page.goto('?sp_client=0123456789abcdef0123456789abcdef');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('hemma.prefs') || '{}').spotify?.clientId)).toBe('0123456789abcdef0123456789abcdef');
    expect(page.url()).not.toContain('sp_client');
  });
});

test('recovers from a stale page whose script 404s (old deploy cached), never white', async ({ page }) => {
  test.setTimeout(40_000);
  let failed = 0;
  await page.route(/\/assets\/index-.*\.js$/, (r) => (failed++ === 0 ? r.fulfill({ status: 404, body: '' }) : r.continue()));
  await page.goto('?demo=true&mode=day');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(17, 27, 21)');
  await expect(page.locator('.dash')).toBeVisible({ timeout: 20_000 });
  expect(page.url()).not.toContain('_r=');
});

test('category icons start a random playlist; the card opens the full browser; home volume buttons (demo)', async ({ page }) => {
  await page.goto('?demo=true&mode=day');
  const card = page.locator('.area-spotify');
  const strip = page.locator('.area-strip');
  await expect(strip.locator('.cat-ico')).toHaveCount(10);
  await expect(card.locator('.sp-vol-val')).toHaveText('40 %');
  const up = card.getByRole('button', { name: 'Höj volymen' });
  await up.click(); await up.click(); await up.click();
  await expect(card.locator('.sp-vol-val')).toHaveText('55 %'); // rapid taps accumulate, never jump back
  await card.getByRole('button', { name: 'Sänk volymen' }).click();
  await expect(card.locator('.sp-vol-val')).toHaveText('50 %');
  await strip.getByRole('button', { name: 'Spela något från Emo' }).click();
  await expect(card.locator('.sp-title')).toHaveText(/^Emo \d+$/);
  await expect(card.locator('.sp-toast')).toContainText('Emo · slumpad spellista');
  await expect(strip.getByRole('button', { name: 'Spela något från Emo' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const first = await card.locator('.sp-title').textContent();
  await strip.getByRole('button', { name: 'Spela något från Emo' }).click();
  await expect(card.locator('.sp-title')).not.toHaveText(first!); // never the same one twice in a row
  await card.click({ position: { x: 20, y: 20 } });
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('tab', { name: 'Middag' }).click();
  await dlg.getByRole('button', { name: 'Spela Middag 2' }).click();
  await expect(dlg.locator('.sv-title')).toHaveText('Middag 2');
  await expect(dlg).toContainText('Spelar på Living Room speaker');
  await dlg.getByRole('button', { name: /Spotify-inställningar/ }).click();
  await expect(page.locator('#set-spotify')).toBeInViewport();
});

test('settings: default speaker from Spotify devices; Wi-Fi button only inside Fully Kiosk (demo)', async ({ page }) => {
  await page.goto('?demo=true&mode=day');
  await page.getByRole('button', { name: /Visningsläge/ }).click();
  await page.getByRole('button', { name: 'Inställningar' }).click();
  await expect(page.locator('#s-spk')).toHaveValue('Living Room speaker');
  await page.locator('#s-spk').selectOption('Köket');
  await expect(page.locator('#s-spk')).toHaveValue('Köket');
  await expect(page.getByRole('button', { name: 'Byt Wi-Fi-nätverk' })).toHaveCount(0);

  await page.addInitScript(() => {
    (window as unknown as { fully: unknown; wifiOpened: number }).wifiOpened = 0;
    (window as unknown as { fully: unknown }).fully = {
      openWifiSettings: () => { (window as unknown as { wifiOpened: number }).wifiOpened++; },
      getWifiSsid: () => '"Hemma-5G"',
    };
  });
  await page.reload();
  await page.getByRole('button', { name: /Visningsläge/ }).click();
  await page.getByRole('button', { name: 'Inställningar' }).click();
  await expect(page.getByText('Online · Hemma-5G')).toBeVisible();
  await page.getByRole('button', { name: 'Byt Wi-Fi-nätverk' }).click();
  expect(await page.evaluate(() => (window as unknown as { wifiOpened: number }).wifiOpened)).toBe(1);
});

test('stars add playlists to Favoriter; Liked Songs tab has a playable Liked Songs tile (demo)', async ({ page }) => {
  await page.goto('?demo=true&mode=day');
  await page.getByRole('button', { name: /Spotify, visa/ }).click({ position: { x: 20, y: 20 } });
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByRole('tab', { name: 'Liked Songs' })).toHaveAttribute('aria-selected', 'true');
  await expect(dlg.getByRole('tab', { name: 'Mina' })).toHaveCount(0);
  await dlg.getByRole('tab', { name: 'Rock' }).click();
  await dlg.getByRole('button', { name: 'Lägg till Rock 3 i favoriter' }).click();
  await expect(dlg.getByRole('button', { name: 'Ta bort Rock 3 från favoriter' })).toHaveAttribute('aria-pressed', 'true');
  await dlg.getByRole('tab', { name: /Favoriter/ }).click();
  await expect(dlg.getByRole('tab', { name: 'Favoriter (1)' })).toBeVisible();
  await expect(dlg.locator('.mb-name')).toHaveText(['Rock 3']);
  await dlg.getByRole('tab', { name: 'Liked Songs' }).click();
  await dlg.getByRole('button', { name: 'Spela Liked Songs' }).click();
  await expect(dlg.locator('.sv-title')).toHaveText('Liked Songs');
  // the starred playlist is now the first quick button on the home card
  await page.getByRole('button', { name: /Tillbaka/ }).click();
});

test('Starta radio continues from the current song and says so; volume sits in the header (demo)', async ({ page }) => {
  await page.goto('?demo=true&mode=day');
  const card = page.locator('.area-spotify');
  await expect(card.locator('.sp-head .sp-vol')).toBeVisible();
  await card.getByRole('button', { name: 'Starta radio utifrån låten' }).click();
  await expect(card.locator('.sp-toast')).toContainText('Radio · utifrån Holocene');
  await expect(card.locator('.sp-from')).toContainText('Holocene Radio');
  await expect(card.locator('.sp-title')).toHaveText('Holocene');
});
