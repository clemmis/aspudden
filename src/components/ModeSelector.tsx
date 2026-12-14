import { useEffect, useRef, useState } from 'preact/hooks';
import type { ModeChoice } from '../types';
import { MODE_LABEL } from '../config/defaults';
import { useStore } from '../state/store';
import { chooseMode, mode, modeChoice, offline, view } from '../state/app';
import { I, Icon } from './Icons';

const ICON: Record<ModeChoice, keyof typeof I> = { auto: 'clock', morning: 'sunrise', day: 'sun', evening: 'sunset', night: 'moon' };
const CHOICES: ModeChoice[] = ['auto', 'morning', 'day', 'evening', 'night'];

/**
 * Collapsed: a quiet pill "Auto · Dag" as in the reference. Tap → expands in place to a segmented control
 * (five modes + settings). Collapses after a choice or 8 s without interaction. Same height either way,
 * so it never overlaps the weather card.
 */
export function ModeSelector() {
  const m = useStore(mode);
  const c = useStore(modeChoice);
  const off = useStore(offline);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const arm = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(false), 8000);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const label = c === 'auto' ? `Auto · ${MODE_LABEL[m]}` : MODE_LABEL[m];

  return (
    <div class="area-mode" onPointerDown={(e) => e.stopPropagation()}>
      {off && <div class="offline-pill"><Icon node={I.offline} /> Offline</div>}
      <div class={'modesel' + (open ? ' open' : '')}>
        {!open ? (
          <button class="modesel-pill" aria-label={`Visningsläge: ${label}. Tryck för att byta`} aria-expanded="false"
            onClick={(e) => { e.stopPropagation(); setOpen(true); arm(); }}>
            <Icon node={I[ICON[c === 'auto' ? 'auto' : m]]} />
            <span>{label}</span>
          </button>
        ) : (
          <div class="modesel-seg" role="radiogroup" aria-label="Visningsläge">
            {CHOICES.map((k) => (
              <button key={k} role="radio" aria-checked={c === k ? 'true' : 'false'} aria-label={MODE_LABEL[k]}
                onClick={(e) => { e.stopPropagation(); chooseMode(k); setOpen(false); }}>
                <Icon node={I[ICON[k]]} />
                <span>{MODE_LABEL[k]}</span>
              </button>
            ))}
            <span class="sep" />
            <button aria-label="Inställningar" onClick={(e) => { e.stopPropagation(); setOpen(false); view.set('settings'); }}>
              <Icon node={I.settings} />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
