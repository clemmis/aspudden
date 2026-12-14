import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Mode, Playback } from '../types';
import { useStore } from '../state/store';
import { loadPlaylists, nudgeVolume, pendingVolume, playbackP, playRandom, radioBusy, randomBusy, shownVolume, startRadioNow, startedFrom, playlists, quickBusy, quickPlay, quickTiles, spotifyCommand, view } from '../state/app';
import { MUSIC_CATEGORIES } from '../config/defaults';
import { prefs } from '../state/prefs';
import { spotifyConn, spotifyError, progressAt, tileUri } from '../services/spotify';
import { now } from '../utils/clock';
import { CAT_ICON, Glyph, I, Icon } from './Icons';

const LOGO = import.meta.env.BASE_URL + 'icons/spotify-icon.svg';

export function SpotifyLogo() {
  return <img class="sp-logo" src={LOGO} alt="Spotify" width={28} height={28} />;
}

/**
 * Progress without per-second JS: we set the current fraction, then let a CSS transform transition run
 * linearly to the end of the track. Re-synced whenever a new playback sample arrives.
 */
export function Progress({ p }: { p: Playback }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !p.durationMs) return;
    const pos = progressAt(p, now());
    const frac = Math.min(1, pos / p.durationMs);
    el.style.transition = 'none';
    el.style.transform = `scaleX(${frac})`;
    if (!p.isPlaying) return;
    const remaining = Math.max(0, p.durationMs - pos);
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = `transform ${remaining}ms linear`;
      el.style.transform = 'scaleX(1)';
    }));
    return () => cancelAnimationFrame(raf);
  }, [p.sampledAt, p.isPlaying, p.progressMs, p.durationMs, p.trackId]);
  return (
    <div class="progress" role="progressbar" aria-label="Uppspelning" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={p.durationMs ? Math.round((progressAt(p, now()) / p.durationMs) * 100) : 0}>
      <div class="progress-fill" ref={ref} />
    </div>
  );
}

export function Controls({ p, extended }: { p: Playback; extended: boolean }) {
  const d = p.disallows;
  const stop = (fn: () => void) => (e: Event) => { e.stopPropagation(); fn(); };
  const nextRepeat = p.repeat === 'off' ? 'context' : p.repeat === 'context' ? 'track' : 'off';
  return (
    <div class="controls" onClick={(e) => e.stopPropagation()}>
      {extended && !d.toggling_shuffle && (
        <button class={'ctl small' + (p.shuffle ? ' on' : '')} aria-pressed={p.shuffle}
          aria-label={p.shuffle ? 'Blanda: på' : 'Blanda: av'} onClick={stop(() => spotifyCommand('shuffle', !p.shuffle))}>
          <Icon node={I.shuffle} />
        </button>
      )}
      {!d.skipping_prev && (
        <button class="ctl" aria-label="Föregående" onClick={stop(() => spotifyCommand('previous'))}><Glyph.prev /></button>
      )}
      <button class="ctl play" aria-label={p.isPlaying ? 'Pausa' : 'Spela'}
        onClick={stop(() => spotifyCommand(p.isPlaying ? 'pause' : 'play'))}>
        {p.isPlaying ? <Glyph.pause /> : <Glyph.play />}
      </button>
      {!d.skipping_next && (
        <button class="ctl" aria-label="Nästa låt" onClick={stop(() => spotifyCommand('next'))}><Glyph.next /></button>
      )}
      {extended && !d.toggling_repeat_context && (
        <button class={'ctl small' + (p.repeat !== 'off' ? ' on' : '')}
          aria-label={p.repeat === 'off' ? 'Upprepa: av' : p.repeat === 'context' ? 'Upprepa: alla' : 'Upprepa: låt'}
          onClick={stop(() => spotifyCommand('repeat', nextRepeat))}>
          <Icon node={p.repeat === 'track' ? I.repeat1 : I.repeat} />
        </button>
      )}
      {p.trackId && p.artists && <RadioButton />}
    </div>
  );
}

function RadioButton() {
  const busy = useStore(radioBusy);
  return (
    <button class={'ctl small radio' + (busy ? ' busy' : '')} disabled={busy} aria-label="Starta radio utifrån låten" title="Starta radio"
      onClick={(e) => { e.stopPropagation(); void startRadioNow(); }}>
      <Icon node={I.radio} />
    </button>
  );
}

/** Category icons on the home card; each starts a random playlist from that category. The full list is in the Spotify view. */
export function CategoryStrip({ active }: { active?: string | null }) {
  const busy = useStore(randomBusy);
  return (
    <div class="cat-strip" onClick={(e) => e.stopPropagation()}>
      {MUSIC_CATEGORIES.filter((c) => c.query).map((c) => (
        <button key={c.key} class={'cat-ico' + (busy === c.key ? ' busy' : '') + (active === c.key ? ' on' : '')} disabled={!!busy}
          aria-pressed={active === c.key}
          aria-label={`Spela något ${c.key === 'taylor' ? 'med' : 'från'} ${c.label}`} title={c.label} onClick={() => playRandom(c.key)}>
          <Icon node={CAT_ICON[c.key]} />
        </button>
      ))}
    </div>
  );
}

/** Compact − / + volume on the home card (10 % steps). */
function HomeVolume({ p }: { p: Playback }) {
  const v = shownVolume(p, useStore(pendingVolume)) ?? 0;
  const step = (d: number) => (e: Event) => { e.stopPropagation(); nudgeVolume(d); };
  if (!p.supportsVolume) return <div class="sp-device"><Icon node={volIcon(v)} />{v} %</div>;
  return (
    <div class="sp-vol" onClick={(e) => e.stopPropagation()}>
      <button class="vol-btn" aria-label="Sänk volymen" disabled={v <= 0} onClick={step(-5)}><Icon node={I.minus} /></button>
      <span class="sp-vol-val num" aria-label={`Volym ${v} procent`}><Icon node={volIcon(v)} />{v} %</span>
      <button class="vol-btn" aria-label="Höj volymen" disabled={v >= 100} onClick={step(5)}><Icon node={I.plus} /></button>
    </div>
  );
}

export function volIcon(v: number | null) {
  return v === 0 ? I.vol0 : v !== null && v < 50 ? I.vol1 : I.vol2;
}

/** Brief "now playing" card after a category icon started something, so it's clear what was picked. */
function StartedToast() {
  const sf = useStore(startedFrom);
  const [, tick] = useState(0);
  const visible = !!sf && Date.now() - sf.at < 5000;
  useEffect(() => {
    if (!visible) return;
    const id = setTimeout(() => tick((x) => x + 1), 5000 - (Date.now() - sf!.at) + 50);
    return () => clearTimeout(id);
  }, [sf?.at]);
  if (!visible) return null;
  const radio = sf!.category === 'radio';
  const icon = sf!.category === 'radio' ? I.radio : CAT_ICON[sf!.category];
  const label = radio ? `Radio · utifrån ${sf!.basedOn ?? 'låten'}` : `${MUSIC_CATEGORIES.find((c) => c.key === sf!.category)!.label} · slumpad spellista`;
  return (
    <div class="sp-toast" role="status" aria-live="polite" key={sf!.at}>
      {sf!.tile.image ? <img src={sf!.tile.image} alt="" width={96} height={96} /> : <span class="sp-toast-ph"><Icon node={icon} /></span>}
      <div class="sp-toast-text">
        <div class="sp-toast-k"><Icon node={icon} />{label}</div>
        <div class="sp-toast-name">{sf!.tile.name}</div>
        <div class="sp-toast-sub">{radio ? 'Fortsätter från låten som spelas' : `Startar på ${prefs.get().spotify.speaker}`}</div>
      </div>
    </div>
  );
}

/** Up to four playlist buttons that start playback on the configured speaker. */
export function QuickPlaylists() {
  const st = useStore(playlists);
  const sp = useStore(prefs).spotify;
  const busy = useStore(quickBusy);
  const err = useStore(spotifyError);
  useEffect(() => { void loadPlaylists(); }, []);
  const tiles = quickTiles(st, sp.favorites);
  if (!tiles.length) return st.error ? <small>{st.error}</small> : null;
  return (
    <div class="quick" onClick={(e) => e.stopPropagation()}>
      <div class="quick-head"><Icon node={I.speaker} />Spela på {sp.speaker}</div>
      <div class="quick-grid">
        {tiles.map((t) => (
          <button key={t.id} class={'quick-tile' + (busy === t.id ? ' busy' : '')} disabled={!!busy}
            aria-label={`Spela ${t.name} på ${sp.speaker}`} onClick={() => quickPlay(t)}>
            {t.image ? <img src={t.image} alt="" width={64} height={64} decoding="async" /> : <span class="quick-ph"><Glyph.play /></span>}
            <span class="quick-name">{t.name}</span>
          </button>
        ))}
      </div>
      {err && <div class="sp-error">{err}</div>}
    </div>
  );
}

export function SpotifyQuiet({ p, tiles = true }: { p: Playback | null; tiles?: boolean }) {
  const conn = useStore(spotifyConn);
  if (conn !== 'connected') {
    return (
      <div class="sp-quiet">
        {conn === 'expired' ? 'Spotify behöver anslutas igen' : conn === 'unconfigured' ? 'Spotify är inte konfigurerat' : 'Spotify är inte anslutet'}
        <span class="btn">Anslut i inställningar</span>
      </div>
    );
  }
  if (!p || !p.hasDevice) {
    return (
      <div class="sp-quiet">
        Ingen musik spelas
        {tiles && <QuickPlaylists />}
      </div>
    );
  }
  return (
    <div class="sp-quiet">
      Ingen musik spelas
      {!p.disallows.resuming && p.trackId && (
        <button class="btn" onClick={(e) => { e.stopPropagation(); spotifyCommand('play'); }}>
          <Glyph.play /> Fortsätt
        </button>
      )}
      {tiles && <QuickPlaylists />}
    </div>
  );
}

export function Spotify({ mode }: { mode: Mode }) {
  const st = useStore(playbackP.state);
  const conn = useStore(spotifyConn);
  const err = useStore(spotifyError);
  const p = st.data;
  const hasTrack = conn === 'connected' && p && p.hasDevice && p.title;
  const sf = useStore(startedFrom);
  const from = sf && p?.contextUri === tileUri(sf.tile) ? sf : null;
  const extended = mode === 'evening' || mode === 'night' || mode === 'day';

  return (
    <div class="card spotify tappable" role="button" tabIndex={0}
      onClick={() => view.set(conn === 'connected' ? 'spotify' : 'settings')}
      onKeyDown={(e) => { if (e.key === 'Enter') view.set(conn === 'connected' ? 'spotify' : 'settings'); }}
      aria-label="Spotify, visa större spelare">
      <div class="sp-head">
        <div class="card-title">Spotify</div>
        <div class="sp-head-r">
          {hasTrack && p!.volume !== null && <HomeVolume p={p!} />}
          <SpotifyLogo />
        </div>
      </div>
      {hasTrack ? (
        <>
          <div class="sp-body">
            {p!.artSmall && <img class="sp-art" src={p!.artSmall} alt={`Omslag: ${p!.album ?? ''}`} width={300} height={300} decoding="async" />}
            <div class="sp-meta">
              <div class="sp-title">{p!.title}</div>
              <div class="sp-artist">{p!.artists}</div>
              {from ? (
                <div class="sp-device sp-from"><Icon node={from.category === 'radio' ? I.radio : CAT_ICON[from.category]} />{from.tile.name}</div>
              ) : mode !== 'morning' && p!.deviceName && (
                <div class="sp-device"><Icon node={I.speaker} />{p!.deviceName}</div>
              )}
            </div>
          </div>
          <div class="sp-foot">
            <Progress p={p!} />
            <Controls p={p!} extended={extended && mode !== 'day'} />
            {err && <div class="sp-error">{err}</div>}
          </div>
        </>
      ) : (
        <>
          <SpotifyQuiet p={p} />
        </>
      )}
      <StartedToast />
    </div>
  );
}

/** The category icons as their own slim card under the Spotify card. */
export function MusicStrip() {
  const conn = useStore(spotifyConn);
  const p = useStore(playbackP.state).data;
  const sf = useStore(startedFrom);
  if (conn !== 'connected') return null;
  const from = sf && sf.category !== 'radio' && p?.contextUri === tileUri(sf.tile) ? sf.category : null;
  return (
    <div class="card music-strip" aria-label="Spellistor">
      <CategoryStrip active={from} />
    </div>
  );
}
