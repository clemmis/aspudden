import { useLayoutEffect, useRef } from 'preact/hooks';
import type { Mode, Playback } from '../types';
import { useStore } from '../state/store';
import { playbackP, spotifyCommand, view } from '../state/app';
import { spotifyConn, spotifyError, progressAt } from '../services/spotify';
import { now } from '../utils/clock';
import { Glyph, I, Icon } from './Icons';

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
    </div>
  );
}

export function SpotifyQuiet({ p }: { p: Playback | null }) {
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
        Ingen aktiv Spotify-enhet
        <small>Starta Spotify på telefonen, datorn eller högtalaren.</small>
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
    </div>
  );
}

export function Spotify({ mode }: { mode: Mode }) {
  const st = useStore(playbackP.state);
  const conn = useStore(spotifyConn);
  const err = useStore(spotifyError);
  const p = st.data;
  const hasTrack = conn === 'connected' && p && p.hasDevice && p.title;
  const extended = mode === 'evening' || mode === 'night' || mode === 'day';

  return (
    <div class="card spotify tappable" role="button" tabIndex={0}
      onClick={() => view.set(conn === 'connected' ? 'spotify' : 'settings')}
      onKeyDown={(e) => { if (e.key === 'Enter') view.set(conn === 'connected' ? 'spotify' : 'settings'); }}
      aria-label="Spotify, visa större spelare">
      <div class="sp-head">
        <div class="card-title">Spotify</div>
        <SpotifyLogo />
      </div>
      {hasTrack ? (
        <>
          <div class="sp-body">
            {p!.artSmall && <img class="sp-art" src={p!.artSmall} alt={`Omslag: ${p!.album ?? ''}`} width={300} height={300} decoding="async" />}
            <div class="sp-meta">
              <div class="sp-title">{p!.title}</div>
              <div class="sp-artist">{p!.artists}</div>
              {mode !== 'morning' && p!.deviceName && (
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
        <SpotifyQuiet p={p} />
      )}
    </div>
  );
}
