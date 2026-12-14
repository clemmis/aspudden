import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useStore } from '../state/store';
import { prefs } from '../state/prefs';
import { playbackP, spotifyCommand, view } from '../state/app';
import { minute, now } from '../utils/clock';
import { formatTime, sameLocalDay, weekdayShort, zoned } from '../utils/time';
import { fmtTemp, weatherIcon, weatherText } from '../services/weather';
import { disconnect, fmtMs, progressAt, spotifyConn, spotifyError, beginLogin } from '../services/spotify';
import { weatherP } from '../state/app';
import { DepartureList, StatusLabel, useMetro } from './Metro';
import { Controls, Progress, SpotifyLogo, SpotifyQuiet } from './Spotify';
import { I, Icon, WxIcon } from './Icons';
import { stationProfile } from '../config/defaults';

export function Overlay({ title, meta, children, scroll = true }: { title: string; meta?: ComponentChildren; children: ComponentChildren; scroll?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') view.set(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <section class="overlay fade-in" role="dialog" aria-modal="true" aria-label={title}>
      <div class="overlay-head">
        <button class="back" onClick={() => view.set(null)} aria-label="Tillbaka till översikten">
          <Icon node={I.back} /> Tillbaka
        </button>
        <h2 class="overlay-title" style={{ margin: 0 }}>{title}</h2>
        {meta && <div class="overlay-meta">{meta}</div>}
      </div>
      <div class={'overlay-body' + (scroll ? '' : ' no-scroll')}>{children}</div>
    </section>
  );
}

// ---------------- Weather ----------------
export function WeatherView() {
  const st = useStore(weatherP.state);
  const t = useStore(minute);
  const p = useStore(prefs);
  const w = st.data;
  const meta = st.updatedAt ? `Uppdaterad ${formatTime(st.updatedAt)}` : undefined;
  if (!w) return <Overlay title="Väder" meta={meta}><div class="empty">Väderdata ej tillgänglig{st.error && <small>{st.error}</small>}</div></Overlay>;
  const today = w.days.find((d) => sameLocalDay(d.date, t));
  const hours = w.hours.filter((h) => h.time > t).slice(0, 12);
  const days = w.days.filter((d) => d.date + 86400_000 > t).slice(0, 7);
  return (
    <Overlay title={`Väder · ${p.weather.name}`} meta={meta}>
      <div class="wv">
        <div class="wv-sum">
          <div class="card"><WxIcon kind={weatherIcon(w.now.code, w.now.isDay)} /><div><div class="wv-k">{weatherText(w.now.code, w.now.isDay)}</div><div class="wv-v num">{fmtTemp(w.now.temp)}</div></div></div>
          <div class="card"><Icon node={I.thermo} /><div><div class="wv-k">Känns som</div><div class="wv-v num">{fmtTemp(w.now.feelsLike)}</div></div></div>
          <div class="card"><Icon node={I.wind} /><div><div class="wv-k">Vind</div><div class="wv-v num">{Math.round(w.now.wind)} m/s</div></div></div>
          {today && today.sunrise > 0 && <div class="card"><Icon node={I.sunrise} /><div><div class="wv-k">Soluppgång</div><div class="wv-v num">{formatTime(today.sunrise)}</div></div></div>}
          {today && today.sunset > 0 && <div class="card"><Icon node={I.sunset} /><div><div class="wv-k">Solnedgång</div><div class="wv-v num">{formatTime(today.sunset)}</div></div></div>}
        </div>
        <div class="card wv-hours" aria-label="Kommande timmar">
          {hours.map((h) => (
            <div class="wv-h" key={h.time}>
              <span class="t num">{String(zoned(h.time).h).padStart(2, '0')}</span>
              <WxIcon kind={weatherIcon(h.code, h.isDay)} label={weatherText(h.code, h.isDay)} />
              <span class="v num">{fmtTemp(h.temp)}</span>
              <span class="p num"><Icon node={I.drops} />{h.precipProb ?? '–'}%</span>
              <span class="t num" style={{ fontSize: '0.9375rem' }}>{Math.round(h.wind)} m/s</span>
            </div>
          ))}
        </div>
        <div class="card wv-days" aria-label="Sju dagar">
          {days.map((d, i) => (
            <div class="wv-d" key={d.date}>
              <span class="t">{i === 0 && sameLocalDay(d.date, t) ? 'Idag' : weekdayShort(d.date)}</span>
              <WxIcon kind={weatherIcon(d.code)} />
              <span class="c">{weatherText(d.code)}</span>
              <span class="v num">{fmtTemp(d.max)} <span>{fmtTemp(d.min)}</span></span>
              <span class="p num" style={{ fontSize: '1rem', color: 'var(--weather-rain)' }}>{d.precipProb ?? '–'}%</span>
            </div>
          ))}
        </div>
        <div class="attrib">Väderdata: Open-Meteo.com (CC BY 4.0)</div>
      </div>
    </Overlay>
  );
}

// ---------------- Metro ----------------
export function MetroView() {
  const { dep, dev, t, status, depStale } = useMetro();
  const p = useStore(prefs).transport;
  const prof = stationProfile(p.station);
  const all = dev.data ?? [];
  const active = all.filter((d) => d.active);
  const planned = all.filter((d) => !d.active && d.from !== null && d.from > t);
  const [open, setOpen] = useState<string | null>(null);
  const meta = (
    <span>
      Avgångar {dep.updatedAt ? formatTime(dep.updatedAt) : '–'} · Störningar {dev.updatedAt ? formatTime(dev.updatedAt) : '–'}
    </span>
  );
  return (
    <Overlay title={`Tunnelbana · ${prof.name} → T-Centralen`} meta={meta} scroll={false}>
      <div class="mv">
        <div class="mv-col">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <StatusLabel status={status} />
            {depStale && dep.data && <span class="stale-tag">Ej uppdaterad</span>}
          </div>
          {dep.data ? (
            dep.data.list.filter((d) => d.time >= t - 30_000).length ? (
              <DepartureList list={dep.data.list} now={t} max={8} stale={depStale} />
            ) : (
              <div class="empty">{depStale ? 'Avgångar ej tillgängliga' : 'Inga kommande avgångar'}</div>
            )
          ) : (
            <div class="empty">Avgångar ej tillgängliga{dep.error && <small>{dep.error}</small>}</div>
          )}
          {dep.data && dep.data.shortTurns > 0 && (
            <div class="note">{dep.data.shortTurns} tåg i samma riktning vänder före T-Centralen och visas inte.</div>
          )}
        </div>
        <div class="mv-col">
          <div class="mv-section">
            <h3>Pågående störningar</h3>
            {dev.data === null ? (
              <div class="note">Trafikstatus ej tillgänglig{dev.error ? ` (${dev.error})` : ''}.</div>
            ) : active.length === 0 ? (
              <div class="note">Inga aktuella störningar för {prof.lineLabel.toLowerCase()} mellan {prof.name} och T-Centralen.</div>
            ) : (
              active.map((d) => (
                <div class="msg" key={d.id}>
                  <div class="msg-h"><Icon node={d.affectsTraffic ? I.alert : I.info} />{d.header}</div>
                  {d.details && <div class="msg-d">{d.details}</div>}
                </div>
              ))
            )}
          </div>
          {planned.length > 0 && (
            <div class="mv-section">
              <h3>Planerade arbeten</h3>
              {planned.map((d) => (
                <div class="msg" key={d.id} role="button" tabIndex={0} onClick={() => setOpen(open === d.id ? null : d.id)}>
                  <div class="msg-h" style={{ fontWeight: 400 }}><Icon node={I.info} />{d.header}</div>
                  {d.from && <div class="msg-when">Från {new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(d.from)}</div>}
                  {open === d.id && d.details && <div class="msg-d">{d.details}</div>}
                </div>
              ))}
            </div>
          )}
          <div class="note">Reseplanerare: sl.se · Data: SL via Trafiklab</div>
        </div>
      </div>
    </Overlay>
  );
}

// ---------------- Spotify ----------------
export function SpotifyView() {
  const st = useStore(playbackP.state);
  const conn = useStore(spotifyConn);
  const err = useStore(spotifyError);
  const p = st.data;
  const [, force] = useState(0);
  // Only the expanded view ticks every second (time labels); the dashboard card does not.
  useEffect(() => {
    if (!p?.isPlaying) return;
    const id = setInterval(() => force((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [p?.isPlaying, p?.sampledAt]);

  const seek = (e: MouseEvent) => {
    if (!p || !p.durationMs || p.disallows.seeking) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    spotifyCommand('seek', Math.round(frac * p.durationMs));
  };

  const actions = (
    <div class="sv-actions">
      {conn === 'connected' && <button class="btn" onClick={() => playbackP.refresh()}>Uppdatera</button>}
      {conn === 'connected' && <button class="btn" onClick={() => beginLogin().catch(() => undefined)}>Anslut igen</button>}
      <SpotifyLogo />
    </div>
  );

  if (!p || !p.hasDevice || !p.title || conn !== 'connected') {
    return <Overlay title="Spotify"><div class="sv"><div class="sv-main"><SpotifyQuiet p={p} />{actions}</div></div></Overlay>;
  }
  const pos = progressAt(p, now());
  return (
    <Overlay title="Spotify" meta={p.deviceName ? `Spelar på ${p.deviceName}` : undefined} scroll={false}>
      <div class="sv">
        {p.artLarge && <img class="sv-art" src={p.artLarge} alt={`Omslag: ${p.album ?? ''}`} width={640} height={640} decoding="async" />}
        <div class="sv-main">
          <div class="sv-title">{p.title}</div>
          <div class="sv-artist">{p.artists}</div>
          {p.album && <div class="sv-album">{p.album}</div>}
          <div class="sv-seek" role="slider" tabIndex={0} aria-label="Spola" aria-valuemin={0} aria-valuemax={Math.round(p.durationMs / 1000)}
            aria-valuenow={Math.round(pos / 1000)} onClick={seek}>
            <Progress p={p} />
            <div class="sv-times num"><span>{fmtMs(pos)}</span><span>{fmtMs(p.durationMs)}</span></div>
          </div>
          <Controls p={p} extended />
          {err && <div class="sp-error">{err}</div>}
          {actions}
          <div class="note" style={{ marginTop: '0.75rem' }}>
            Fjärrkontroll för en befintlig Spotify-enhet. Ingen musik spelas på ramen.
            {' '}<button class="btn" style={{ minHeight: '2.5rem', marginLeft: '0.5rem' }} onClick={() => disconnect()}>Koppla från</button>
          </div>
        </div>
      </div>
    </Overlay>
  );
}
