// Read-only check of the public SL and Open-Meteo APIs, run on GitHub's runners (the dev sandbox can't reach them).
// Prints status, CORS header, size and timing, the Aspudden site entries and a few departures. No keys or secrets.
const ORIGIN = 'https://clemmis.github.io';
async function get(url) {
  const t = Date.now();
  const r = await fetch(url, { headers: { Origin: ORIGIN, Accept: 'application/json' } });
  const body = await r.text();
  console.log(`\nGET ${url}\n  status ${r.status}, ${body.length} bytes, ${Date.now() - t} ms, ACAO=${r.headers.get('access-control-allow-origin')}`);
  try { return JSON.parse(body); } catch { console.log('  ' + body.slice(0, 200)); return null; }
}
for (const q of ['']) {
  const sites = await get('https://transport.integration.sl.se/v1/sites' + q);
  if (Array.isArray(sites)) {
    console.log('  entries', sites.length, 'keys', Object.keys(sites[0] || {}).join(','));
    console.log('  matches:', JSON.stringify(sites.filter((s) => /aspudden|blackeberg/i.test(String(s.name)))).slice(0, 2000));
  }
}
const sites = await get('https://transport.integration.sl.se/v1/sites?expand=false');
const WANT = (process.env.STATIONS || 'Aspudden').split(',').map((x) => x.trim().toLowerCase());
for (const s of (sites || []).filter((x) => WANT.includes(String(x.name).toLowerCase()))) {
  console.log('\n== site', JSON.stringify(s));
  for (const q of ['?transport=METRO&forecast=60']) {
    const d = await get(`https://transport.integration.sl.se/v1/sites/${s.id}/departures${q}`);
    for (const x of (d?.departures || []).slice(0, 30)) {
      console.log('  ', [x.line?.designation, x.line?.transport_mode, 'dir=' + x.direction_code, x.destination, x.state, x.scheduled, x.expected].join(' | '));
    }
  }
}
