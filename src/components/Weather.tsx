import type { Mode, Weather as W } from '../types';
import { useStore } from '../state/store';
import { prefs } from '../state/prefs';
import { view, weatherP } from '../state/app';
import { minute } from '../utils/clock';
import { formatTime, sameLocalDay, weekdayShort, zoned } from '../utils/time';
import { fmtTemp, weatherIcon, weatherText } from '../services/weather';
import { STALE } from '../config/defaults';
import { WxIcon } from './Icons';

export function tomorrowOf(w: W, now: number) {
  return w.days.find((d) => d.date > now && !sameLocalDay(d.date, now)) ?? null;
}

export function Weather({ mode }: { mode: Mode }) {
  const st = useStore(weatherP.state);
  const t = useStore(minute);
  const p = useStore(prefs);
  const w = st.data;
  const stale = st.updatedAt !== null && t - st.updatedAt > STALE.weather;

  if (!w) {
    return (
      <button class="card weather tappable" onClick={() => view.set('weather')} aria-label="Väder">
        <div class="empty">Väderdata ej tillgänglig{st.loading && !st.error ? <small>Hämtar …</small> : null}</div>
      </button>
    );
  }

  const nowBlock = (label: string) => (
    <div class="wx-now">
      <div class="wx-label">
        {label}
        {stale && <span class="stale-tag" style={{ marginLeft: '0.75rem' }}>Ej uppdaterad</span>}
      </div>
      <div class="wx-temp num">{fmtTemp(w.now.temp)}</div>
      <div class="wx-cond">{weatherText(w.now.code, w.now.isDay)}</div>
    </div>
  );

  let right;
  if (mode === 'morning') {
    // Next four whole hours with precipitation probability
    const hours = w.hours.filter((h) => h.time > t).slice(0, 4);
    right = (
      <div class="wx-cols">
        {hours.map((h) => (
          <div class="wx-col" key={h.time}>
            <div class="wx-col-label num">{String(zoned(h.time).h).padStart(2, '0')}</div>
            <WxIcon kind={weatherIcon(h.code, h.isDay)} label={weatherText(h.code, h.isDay)} />
            <div style={{ textAlign: 'center' }}>
              <div class="wx-col-temp num">{fmtTemp(h.temp)}</div>
              <div class="wx-col-sub num">{h.precipProb !== null ? `${h.precipProb} %` : '–'}</div>
            </div>
          </div>
        ))}
      </div>
    );
  } else if (mode === 'day') {
    const days = w.days.filter((d) => d.date + 86400_000 > t).slice(0, 4);
    right = (
      <div class="wx-cols">
        {days.map((d, i) => (
          <div class="wx-col" key={d.date}>
            <div class="wx-col-label">{i === 0 && sameLocalDay(d.date, t) ? 'Idag' : weekdayShort(d.date)}</div>
            <WxIcon kind={weatherIcon(d.code)} label={weatherText(d.code)} />
            <div style={{ textAlign: 'center' }}>
              <div class="wx-col-temp num">{fmtTemp(d.max)}</div>
              <div class="wx-col-sub num">{fmtTemp(d.min)}</div>
            </div>
          </div>
        ))}
      </div>
    );
  } else {
    const tm = tomorrowOf(w, t);
    right = tm ? (
      <div class="wx-tomorrow">
        <div class="wx-tomorrow-head">
          <WxIcon kind={weatherIcon(tm.code)} />
          <span>I morgon · {weatherText(tm.code)}</span>
        </div>
        <div class="wx-minmax">
          <div><span>Min</span><span class="num">{fmtTemp(tm.min)}</span></div>
          <div><span>Max</span><span class="num">{fmtTemp(tm.max)}</span></div>
          {tm.precipProb !== null && <div><span>Nederbörd</span><span class="num">{tm.precipProb} %</span></div>}
        </div>
      </div>
    ) : null;
  }

  return (
    <button class="card weather tappable" onClick={() => view.set('weather')}
      aria-label={`Väder ${p.weather.name}, ${fmtTemp(w.now.temp)}, ${weatherText(w.now.code, w.now.isDay)}. Visa detaljer`}
      title={st.updatedAt ? `Uppdaterad ${formatTime(st.updatedAt)}` : undefined}>
      {nowBlock(p.weather.name)}
      {right}
    </button>
  );
}
