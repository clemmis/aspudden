import type { Playback } from '../types';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { useStore } from '../state/store';
import { MAX_FAVORITES, prefs } from '../state/prefs';
import { categoryLists, favoriteTiles, LIKED_TILE, loadCategory, musicCategory, toggleFavorite, pendingVolume, setVolume, shownVolume, settingsFocus, playbackP, playlists, quickBusy, quickPlay, spotifyCommand, view } from '../state/app';
import { minute, now } from '../utils/clock';
import { formatTime, sameLocalDay, weekdayShort, zoned } from '../utils/time';
import { fmtTemp, weatherIcon, weatherText } from '../services/weather';
import { fmtMs, progressAt, spotifyConn, spotifyError, type PlaylistTile } from '../services/spotify';
import { weatherP } from '../state/app';
import { DepartureList, StatusLabel, useMetro } from './Metro';
import { Controls, Progress, SpotifyQuiet, volIcon } from './Spotify';
import { CAT_ICON, I, Icon, WxIcon } from './Icons';
import { MUSIC_CATEGORIES, stationProfile } from '../config/defaults';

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
              <DepartureList list={dep.data.list} now={t} max={7} stale={depStale} />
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
      <button class="btn" onClick={() => { settingsFocus.set('spotify'); view.set('settings'); }}>
        <Icon node={I.settings} />Spotify-inställningar
      </button>
    </div>
  );

  const playing = p && p.hasDevice && p.title && conn === 'connected';
  const pos = playing ? progressAt(p, now()) : 0;
  return (
    <Overlay title="Spotify" meta={playing && p.deviceName ? `Spelar på ${p.deviceName}` : undefined} scroll={false}>
      <div class="sv2">
        <div class="sv2-player">
          {playing ? (
            <>
              <div class="sv2-now">
                {p.artLarge && <img class="sv2-art" src={p.artLarge} alt={`Omslag: ${p.album ?? ''}`} width={640} height={640} decoding="async" />}
                <div class="sv2-meta">
                  <div class="sv-title">{p.title}</div>
                  <div class="sv-artist">{p.artists}</div>
                  {p.album && <div class="sv-album">{p.album}</div>}
                </div>
              </div>
              <div class="sv-seek" role="slider" tabIndex={0} aria-label="Spola" aria-valuemin={0} aria-valuemax={Math.round(p.durationMs / 1000)}
                aria-valuenow={Math.round(pos / 1000)} onClick={seek}>
                <Progress p={p} />
                <div class="sv-times num"><span>{fmtMs(pos)}</span><span>{fmtMs(p.durationMs)}</span></div>
              </div>
              <Controls p={p} extended />
              <VolumeControl p={p} />
            </>
          ) : (
            <SpotifyQuiet p={p} tiles={false} />
          )}
          {err && <div class="sp-error">{err}</div>}
          {actions}
        </div>
        {conn === 'connected' && <MusicBrowser />}
      </div>
    </Overlay>
  );
}

function VolumeControl({ p }: { p: Playback }) {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = shownVolume(p, useStore(pendingVolume));
  if (shown === null || !p.supportsVolume) {
    return <div class="sv-vol note">Volymen går inte att styra på {p.deviceName ?? 'den här enheten'}.</div>;
  }
  const v = draft ?? shown;
  const commit = (x: number) => { setDraft(null); setVolume(x); };
  return (
    <div class="sv-vol">
      <button class="ctl small" aria-label="Sänk volymen" onClick={() => commit(v - 5)}><Icon node={I.minus} /></button>
      <Icon node={volIcon(v)} class="sv-vol-ico" />
      <input type="range" min={0} max={100} step={5} value={v} aria-label="Volym"
        onInput={(e) => setDraft(Number((e.currentTarget as HTMLInputElement).value))}
        onChange={(e) => commit(Number((e.currentTarget as HTMLInputElement).value))} />
      <span class="sv-vol-val num">{v} %</span>
      <button class="ctl small" aria-label="Höj volymen" onClick={() => commit(v + 5)}><Icon node={I.plus} /></button>
    </div>
  );
}

function MusicBrowser() {
  const cat = useStore(musicCategory);
  const lists = useStore(categoryLists);
  const mine = useStore(playlists);
  const fav = useStore(prefs).spotify.favorites;
  const busy = useStore(quickBusy);
  const [full, setFull] = useState(false);
  useEffect(() => { if (cat === 'favorites' && !fav.length) musicCategory.set('mine'); }, []);
  useEffect(() => { void loadCategory(cat); }, [cat]);
  const st = cat === 'favorites'
    ? { list: favoriteTiles(mine, fav), error: null, loading: false }
    : cat === 'mine'
      ? { list: mine.list ? [LIKED_TILE, ...mine.list] : null, error: mine.error, loading: false }
      : lists[cat] ?? { list: null, error: null, loading: true };
  const star = (t: PlaylistTile) => (e: Event) => {
    e.stopPropagation();
    setFull(!toggleFavorite(t));
  };
  return (
    <div class="mb">
      <div class="mb-cats" role="tablist" aria-label="Kategorier">
        {MUSIC_CATEGORIES.map((c) => (
          <button key={c.key} role="tab" aria-selected={c.key === cat} class={'mb-cat' + (c.key === cat ? ' on' : '')} onClick={() => { setFull(false); musicCategory.set(c.key); }}>
            <Icon node={CAT_ICON[c.key]} />{c.label}{c.key === 'favorites' && fav.length ? ` (${fav.length})` : ''}
          </button>
        ))}
      </div>
      {full && <div class="note mb-full">Favoriter rymmer {MAX_FAVORITES} spellistor. Ta bort en först.</div>}
      <div class="mb-grid">
        {st.list?.map((t) => {
          const liked = t.id === LIKED_TILE.id;
          const on = fav.some((f) => f.id === t.id);
          return (
            <div key={t.id} class="mb-item">
              <button class={'mb-tile' + (busy === t.id ? ' busy' : '')} disabled={!!busy} aria-label={`Spela ${t.name}`} onClick={() => quickPlay(t)}>
                <span class={'mb-cover' + (liked ? ' liked' : '')}>
                  {t.image && <img src={t.image} alt="" width={160} height={160} loading="lazy" decoding="async" />}
                  {liked && <Icon node={I.heart} />}
                </span>
                <span class="mb-name">{t.name}</span>
              </button>
              {!liked && (
                <button class={'mb-star' + (on ? ' on' : '')} aria-pressed={on} aria-label={on ? `Ta bort ${t.name} från favoriter` : `Lägg till ${t.name} i favoriter`} onClick={star(t)}>
                  <Icon node={I.star} />
                </button>
              )}
            </div>
          );
        })}
        {!st.list?.length && (
          <div class="note">{cat === 'favorites' ? 'Inga favoriter ännu. Tryck på stjärnan på en spellista för att lägga till den här.' : st.error ?? (st.loading ? 'Hämtar spellistor …' : 'Inga spellistor hittades.')}</div>
        )}
      </div>
    </div>
  );
}
