import { useStore } from '../state/store';
import { wakeNight, weatherP } from '../state/app';
import { minute } from '../utils/clock';
import { formatLongDate, formatTime } from '../utils/time';
import { fmtTemp, weatherIcon, weatherText } from '../services/weather';
import { tomorrowOf } from './Weather';
import { ModeSelector } from './ModeSelector';
import { WxIcon } from './Icons';

/** Minimal night view. Any tap outside the mode selector reveals the full night dashboard. */
export function NightScreen() {
  const t = useStore(minute);
  const w = useStore(weatherP.state).data;
  const tm = w ? tomorrowOf(w, t) : null;
  return (
    <div class="night-idle" role="button" tabIndex={0} aria-label="Visa hela instrumentpanelen"
      onClick={wakeNight} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') wakeNight(); }}>
      <ModeSelector />
      <div class="night-clock num">{formatTime(t)}</div>
      <div class="night-date">{formatLongDate(t)}</div>
      {tm && (
        <div class="night-wx num" aria-label={`I morgon ${weatherText(tm.code)}, ${fmtTemp(tm.max)} till ${fmtTemp(tm.min)}`}>
          <WxIcon kind={weatherIcon(tm.code)} />
          <span>I morgon&nbsp; {fmtTemp(tm.max)} / {fmtTemp(tm.min)}</span>
        </div>
      )}
      <div class="night-hint">Tryck för mer information</div>
    </div>
  );
}
