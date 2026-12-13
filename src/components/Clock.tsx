import { useStore } from '../state/store';
import { minute } from '../utils/clock';
import { formatLongDate, formatTime } from '../utils/time';

export function Clock() {
  const t = useStore(minute);
  return (
    <div class="clock">
      <div class="clock-time num" role="timer" aria-live="off">{formatTime(t)}</div>
      <div class="clock-date">{formatLongDate(t)}</div>
    </div>
  );
}
