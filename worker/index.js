/**
 * Hemma SL proxy: ONLY needed if SL's APIs turn out not to send CORS headers for the GitHub Pages origin.
 * Not an open proxy: fixed upstream hosts, fixed paths, validated query parameters, origin allow-list,
 * edge caching, per-IP rate limit. SL's APIs need no key, so no secrets are involved. Nothing is logged.
 *
 * Env vars (wrangler.toml [vars]): ALLOWED_ORIGINS = "https://USERNAME.github.io"
 */
const ROUTES = [
  {
    // /sl/transport/sites  → full site list (large, changes rarely)
    re: /^\/sl\/transport\/sites$/,
    upstream: () => 'https://transport.integration.sl.se/v1/sites',
    params: { expand: /^(true|false)$/ },
    ttl: 86400,
  },
  {
    re: /^\/sl\/transport\/sites\/(\d{1,8})\/departures$/,
    upstream: (m) => `https://transport.integration.sl.se/v1/sites/${m[1]}/departures`,
    params: { transport: /^[A-Z]{3,5}$/, forecast: /^\d{1,4}$/, direction: /^[12]$/, line: /^\d{1,4}$/ },
    ttl: 20,
  },
  {
    re: /^\/sl\/deviations\/messages$/,
    upstream: () => 'https://deviations.integration.sl.se/v1/messages',
    params: { future: /^(true|false)$/, site: /^\d{4,7}$/, line: /^\d{1,4}$/, transport_mode: /^[A-Z]{3,5}$/, transport_authority: /^\d{1,4}$/ },
    ttl: 55,
  },
];

const hits = new Map(); // per-isolate, best effort
function limited(ip) {
  const now = Date.now();
  const w = hits.get(ip) || { t: now, n: 0 };
  if (now - w.t > 60_000) { w.t = now; w.n = 0; }
  w.n++;
  hits.set(ip, w);
  if (hits.size > 5000) hits.clear();
  return w.n > 30; // one dashboard needs ~3/min
}

function cors(origin) {
  return { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET', 'Vary': 'Origin', 'Access-Control-Max-Age': '86400' };
}

export default {
  async fetch(req, env, ctx) {
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const origin = req.headers.get('Origin') || '';
    if (!allowed.includes(origin)) return new Response('Forbidden', { status: 403 });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (req.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors(origin) });
    if (limited(req.headers.get('CF-Connecting-IP') || 'x')) return new Response('Too many requests', { status: 429, headers: { ...cors(origin), 'Retry-After': '60' } });

    const url = new URL(req.url);
    for (const r of ROUTES) {
      const m = url.pathname.match(r.re);
      if (!m) continue;
      const q = new URLSearchParams();
      for (const [k, v] of url.searchParams) {
        if (!r.params[k] || !r.params[k].test(v)) return new Response('Bad parameter', { status: 400, headers: cors(origin) });
        q.append(k, v);
      }
      const target = r.upstream(m) + (q.toString() ? '?' + q : '');
      const cacheKey = new Request(target, { method: 'GET' });
      const cache = caches.default;
      let res = await cache.match(cacheKey);
      if (!res) {
        const up = await fetch(target, { headers: { Accept: 'application/json' }, cf: { cacheTtl: r.ttl } });
        res = new Response(up.body, { status: up.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${r.ttl}` } });
        if (up.ok) ctx.waitUntil(cache.put(cacheKey, res.clone()));
      }
      const out = new Response(res.body, res);
      Object.entries(cors(origin)).forEach(([k, v]) => out.headers.set(k, v));
      return out;
    }
    return new Response('Not found', { status: 404, headers: cors(origin) });
  },
};
