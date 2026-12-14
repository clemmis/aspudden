import type { Departure, Disruption, Mode, TrafficStatus } from '../types';
import { useStore } from '../state/store';
import { prefs } from '../state/prefs';
import { departuresP, deviationsP, view } from '../state/app';
import { minute } from '../utils/clock';
import { formatTime } from '../utils/time';
import { countdown, firstCatchable } from '../services/transport';
import { STATUS_TEXT, trafficStatus } from '../services/deviations';
import { STALE, stationProfile } from '../config/defaults';
import { I, Icon } from './Icons';

export function useMetro() {
  const dep = useStore(departuresP.state);
  const dev = useStore(deviationsP.state);
  const t = useStore(minute);
  const status = trafficStatus(dev.data, dev.updatedAt, t);
  const active = (dev.data ?? []).filter((d) => d.active && d.affectsTraffic);
  const depStale = dep.updatedAt === null || t - dep.updatedAt > STALE.departures;
  return { dep, dev, t, status, active, depStale };
}

export function StatusLabel({ status }: { status: TrafficStatus }) {
  const icon = status === 'normal' ? I.ok : status === 'unknown' ? I.info : status === 'suspended' ? I.stop : I.alert;
  return (
    <span class={'status s-' + status} role="status">
      <Icon node={icon} />
      {STATUS_TEXT[status]}
    </span>
  );
}

export function DepartureRow({ d, now, first, catchable }: { d: Departure; now: number; first: boolean; catchable: boolean }) {
  const cd = countdown(d.time, now);
  const delayedMin = Math.round((d.time - d.scheduled) / 60_000);
  const cls = ['dep', first && 'first', !d.realtime && 'sched', d.kind !== 'normal' && 'cancelled', catchable && 'catch'].filter(Boolean).join(' ');
  return (
    <div class={cls} role="listitem"
      aria-label={`Linje ${d.line} mot ${d.destination}, ${d.kind === 'cancelled' ? 'inställd' : d.kind === 'skipped' ? 'stannar ej' : cd.text}, avgår ${formatTime(d.time)}${d.realtime ? '' : ' enligt tidtabell'}`}>
      <span class={`line-badge num ${stationProfile(prefs.get().transport.station).badge}`}>{d.line}</span>
      <span class="dep-cd num">{d.kind === 'cancelled' ? 'Inställd' : d.kind === 'skipped' ? 'Stannar ej' : cd.text}</span>
      <span class="dep-dest">
        {d.destination}
        {!d.realtime && d.kind === 'normal' && <small>tidtabell</small>}
        {d.realtime && delayedMin >= 2 && d.kind === 'normal' && <small>+{delayedMin} min</small>}
        {catchable && <span class="catch-tag"><Icon node={I.footprints} />Hinner med</span>}
      </span>
      <span class="dep-time num">{formatTime(d.time)}</span>
    </div>
  );
}

export function DepartureList({ list, now, max, stale }: { list: Departure[]; now: number; max: number; stale: boolean }) {
  const p = prefs.get().transport;
  const shown = list.filter((d) => d.time >= now - 30_000).slice(0, max);
  const catchIdx = stale ? -1 : firstCatchable(shown, now, p.walkMin, p.marginMin);
  return (
    <div class={'deps' + (stale ? ' stale' : '')} role="list">
      {shown.map((d, i) => <DepartureRow key={d.id} d={d} now={now} first={i === 0} catchable={i === catchIdx && i > 0} />)}
    </div>
  );
}

export function AlertBanner({ d, onClick }: { d: Disruption; onClick: () => void }) {
  return (
    <button class={'alert sev-' + d.severity} onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={`Störning: ${d.header}. Visa hela meddelandet`}>
      <Icon node={I.alert} />
      <div style={{ minWidth: 0 }}>
        <div class="alert-h">{d.header}</div>
        {d.details && <div class="alert-d">{d.details}</div>}
      </div>
    </button>
  );
}

export function Metro({ mode }: { mode: Mode }) {
  const { dep, t, status, active, depStale } = useMetro();
  const p = useStore(prefs).transport;
  const max = mode === 'evening' || mode === 'night' ? Math.min(2, p.count) : p.count;
  const list = dep.data?.list ?? [];
  const upcoming = list.filter((d) => d.time >= t - 30_000);
  const top = active[0];

  let body;
  if (!dep.data) {
    body = <div class="empty">{dep.error ? 'Avgångar ej tillgängliga' : 'Hämtar avgångar …'}{dep.error && <small>{dep.error}</small>}</div>;
  } else if (upcoming.length === 0 && !depStale) {
    body = <div class="empty">Inga kommande avgångar</div>;
  } else if (upcoming.length === 0) {
    body = (
      <div class="empty">
        Avgångar ej tillgängliga
        <small>{dep.error ? dep.error + ' · ' : ''}senast hämtat {dep.updatedAt ? formatTime(dep.updatedAt) : '–'}</small>
      </div>
    );
  } else {
    body = <DepartureList list={list} now={t} max={max} stale={depStale} />;
  }

  return (
    <div class="card metro tappable" role="button" tabIndex={0} onClick={() => view.set('metro')}
      onKeyDown={(e) => { if (e.key === 'Enter') view.set('metro'); }} aria-label="Tunnelbana, visa fler avgångar">
      <div class="card-head">
        <div>
          <div class="card-title">Tunnelbana</div>
          <div class="card-sub">{stationProfile(p.station).name} → T-Centralen</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          <StatusLabel status={status} />
          {dep.data && depStale && (
            <div class="stale-tag" style={{ marginTop: '0.375rem', justifyContent: 'flex-end', display: 'flex' }}>
              Ej uppdaterad {dep.updatedAt ? formatTime(dep.updatedAt) : ''}
            </div>
          )}
        </div>
      </div>
      {top && <AlertBanner d={top} onClick={() => view.set('metro')} />}
      {body}
    </div>
  );
}
