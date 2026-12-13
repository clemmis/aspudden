import { defineConfig, loadEnv } from 'vite';
import preact from '@preact/preset-vite';
import pkg from './package.json' with { type: 'json' };

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const base = env.VITE_BASE || '/home-dashboard/';
  const proxy = env.VITE_PROXY_ORIGIN ? ' ' + env.VITE_PROXY_ORIGIN : '';
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: https://i.scdn.co https://*.spotifycdn.com https://*.scdn.co",
    `connect-src 'self' https://api.open-meteo.com https://transport.integration.sl.se https://deviations.integration.sl.se https://accounts.spotify.com https://api.spotify.com${proxy}`,
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  return {
    base,
    plugins: [
      preact(),
      {
        name: 'csp',
        transformIndexHtml: (html: string) => html.replace('%CSP%', mode === 'development' ? csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") + " ws:" : csp),
      },
    ],
    define: { __APP_VERSION__: JSON.stringify(`${pkg.version}+${stamp}`) },
    build: {
      // Conservative target for older Android System WebView; raise once the device's version is known.
      target: ['es2018', 'chrome64'],
      cssTarget: 'chrome64',
      assetsInlineLimit: 0,
      sourcemap: false,
    },
    server: { host: true },
  };
});
