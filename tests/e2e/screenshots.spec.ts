import { test, expect, type Page } from '@playwright/test';

const shots: [string, string, ((p: Page) => Promise<void>)?][] = [
  ['01-morgon', '?demo=true&mode=morning'],
  ['02-dag', '?demo=true&mode=day'],
  ['03-kvall', '?demo=true&mode=evening'],
  ['04-natt-vila', '?demo=true&mode=night'],
  ['05-natt-expanderad', '?demo=true&mode=night&scenario=nightexpanded'],
  ['06-storning', '?demo=true&mode=day&scenario=major'],
  ['07-lagesvaljare', '?demo=true&mode=day', async (p) => { await p.getByRole('button', { name: /Visningsläge/ }).click(); }],
  ['08-vader-detalj', '?demo=true&mode=day', async (p) => { await p.getByRole('button', { name: /^Väder/ }).click(); }],
  ['09-tunnelbana-detalj', '?demo=true&mode=morning&scenario=minor', async (p) => { await p.getByRole('button', { name: /Tunnelbana, visa/ }).click(); }],
  ['10-spotify-detalj', '?demo=true&mode=evening', async (p) => { await p.getByRole('button', { name: /Spotify, visa/ }).click({ position: { x: 20, y: 20 } }); }],
  ['11-installd-avgang', '?demo=true&mode=morning&scenario=cancelled,walk'],
  ['12-inga-avgangar', '?demo=true&mode=day&scenario=nodepartures,paused'],
  ['13-gammal-data', '?demo=true&mode=day&scenario=stalemetro,nodevice'],
  ['14-offline', '?demo=true&mode=day&scenario=offline'],
  ['15-vaderfel-ej-ansluten', '?demo=true&mode=evening&scenario=weatherfail,disconnected'],
  ['16-trafik-installd', '?demo=true&mode=evening&scenario=suspended'],
  ['17-installningar', '?demo=true&mode=day', async (p) => { await p.getByRole('button', { name: /Visningsläge/ }).click(); await p.getByRole('button', { name: 'Inställningar' }).click(); }],
  ['18-snabbknappar-dag', '?demo=true&mode=day&scenario=nodevice'],
  ['19-snabbknappar-morgon', '?demo=true&mode=morning&scenario=nodevice'],
  ['20-snabbknappar-kvall', '?demo=true&mode=evening&scenario=nodevice'],
  ['21-spotify-kategorier', '?demo=true&mode=day', async (p) => { await p.getByRole('button', { name: /Spotify, visa/ }).click({ position: { x: 20, y: 20 } }); await p.getByRole('tab', { name: 'Mysigt' }).click(); }],
  ['22-spotify-kategorier-kvall', '?demo=true&mode=evening', async (p) => { await p.getByRole('button', { name: /Spotify, visa/ }).click({ position: { x: 20, y: 20 } }); await p.getByRole('tab', { name: 'Rock' }).click(); }],
  ['23-lang-titel-dag', '?demo=true&mode=day&scenario=longtitle'],
  ['24-lang-titel-kvall', '?demo=true&mode=evening&scenario=longtitle'],
  ['25-lang-titel-morgon', '?demo=true&mode=morning&scenario=longtitle'],
  ['26-slumpad-spellista', '?demo=true&mode=day', async (p) => { await p.getByRole('button', { name: 'Spela något från Mysigt' }).click(); await p.waitForTimeout(400); }],
  ['27-liked-songs', '?demo=true&mode=day', async (p) => { await p.getByRole('button', { name: /Spotify, visa/ }).click({ position: { x: 20, y: 20 } }); await p.getByRole('tab', { name: 'Taylor Swift' }).click(); await p.getByRole('button', { name: 'Lägg till Taylor Swift 2 i favoriter' }).click(); await p.getByRole('tab', { name: 'Liked Songs' }).click(); }],
  ['28-radio', '?demo=true&mode=evening', async (p) => { await p.getByRole('button', { name: 'Starta radio utifrån låten' }).click(); await p.waitForTimeout(400); }],
];

for (const [name, query, act] of shots) {
  test(`screenshot ${name}`, async ({ page }) => {
    await page.goto(query);
    await page.waitForSelector('.app');
    await page.evaluate(() => document.fonts.ready);
    if (act) await act(page);
    await page.waitForTimeout(400);
    // never scrolls
    const scroll = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
    expect(scroll[0]).toBeLessThanOrEqual(1280);
    expect(scroll[1]).toBeLessThanOrEqual(800);
    await page.screenshot({ path: `docs/screenshots/${name}.png` });
  });
}
