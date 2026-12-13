import { useEffect, useRef, useState } from 'preact/hooks';
import { useStore } from '../state/store';
import { prefs } from '../state/prefs';
import { DEMO, deviationsP, mode, nightAwake, view } from '../state/app';
import { Clock } from './Clock';
import { ModeSelector } from './ModeSelector';
import { Weather } from './Weather';
import { Metro } from './Metro';
import { Spotify } from './Spotify';
import { NightScreen } from './NightScreen';
import { MetroView, SpotifyView, WeatherView } from './Views';
import { Settings } from './Settings';
import { minute } from '../utils/clock';
import { trafficStatus } from '../services/deviations';

export function Dashboard() {
  const m = useStore(mode);
  const awake = useStore(nightAwake);
  const v = useStore(view);
  const p = useStore(prefs);
  const dev = useStore(deviationsP.state);
  const t = useStore(minute);
  const status = trafficStatus(dev.data, dev.updatedAt, t);
  const hasAlert = status !== 'normal' && status !== 'unknown' && (dev.data ?? []).some((d) => d.active && d.affectsTraffic);

  // brief fade on mode change only (no gradient animation)
  const [fadeKey, setFadeKey] = useState(0);
  const prev = useRef(m);
  useEffect(() => { if (prev.current !== m) { prev.current = m; setFadeKey((k) => k + 1); } }, [m]);

  useEffect(() => { document.documentElement.dataset.softdim = p.softwareDim ? 'on' : 'off'; }, [p.softwareDim]);

  const idle = m === 'night' && !awake;

  return (
    <div class="app" data-mode={m}>
      <div class={fadeKey ? 'fade-in' : ''} key={fadeKey} style={{ height: '100%' }}>
        {idle && !v ? (
          <NightScreen />
        ) : (
          <main class={'dash' + (hasAlert ? ' has-alert' : '')} data-mode={m} aria-hidden={v ? 'true' : undefined}
            style={v ? { visibility: 'hidden' } : undefined}>
            <div class="area-clock"><Clock /></div>
            <ModeSelector />
            <div class="area-weather"><Weather mode={m} /></div>
            <div class="area-spotify"><Spotify mode={m} /></div>
            <div class="area-metro"><Metro mode={m} /></div>
          </main>
        )}
        {v === 'weather' && <WeatherView />}
        {v === 'metro' && <MetroView />}
        {v === 'spotify' && <SpotifyView />}
        {v === 'settings' && <Settings />}
      </div>
      <div class="dim-layer" />
      {DEMO && <div class="demo-tag">DEMO · fiktiv data</div>}
    </div>
  );
}
