import { h } from 'preact';
import {
  Clock as LClock, Sunrise, Sun, Sunset, Moon, Settings as LSettings, Shuffle, Repeat, Repeat1, ChevronLeft,
  TriangleAlert, CircleCheck, CircleAlert, CircleSlash, Wind, Droplets, Cloud, CloudSun, CloudMoon, CloudRain,
  CloudSnow, CloudFog, CloudLightning, CloudDrizzle, CloudHail, Footprints, Speaker, WifiOff, Thermometer,
  Heart, Star, Coffee, UtensilsCrossed, Sparkles, Crown, HeartCrack, Disc3, Leaf, Guitar, Tractor, Briefcase, Radio, Volume1, Volume2, VolumeX, Minus, Plus,
} from 'lucide';
import type { CategoryKey } from '../config/defaults';
import type { WeatherIconKind } from '../services/weather';

type IconNode = [string, Record<string, string | number>][];

/** Renders a Lucide icon node (ISC licence) as inline SVG; only the icons imported above are bundled. */
export function Icon({ node, class: cls, label }: { node: IconNode; class?: string; label?: string }) {
  return h(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      'stroke-width': 1.75, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: cls,
      'aria-hidden': label ? undefined : 'true', role: label ? 'img' : undefined, 'aria-label': label,
    },
    node.map(([tag, attrs], i) => h(tag, { key: i, ...attrs })),
  );
}

const n = (x: unknown) => x as IconNode;
export const I = {
  clock: n(LClock), sunrise: n(Sunrise), sun: n(Sun), sunset: n(Sunset), moon: n(Moon), settings: n(LSettings),
  shuffle: n(Shuffle), repeat: n(Repeat), repeat1: n(Repeat1), back: n(ChevronLeft),
  alert: n(TriangleAlert), ok: n(CircleCheck), info: n(CircleAlert), stop: n(CircleSlash),
  wind: n(Wind), drops: n(Droplets), footprints: n(Footprints), speaker: n(Speaker), offline: n(WifiOff), thermo: n(Thermometer),
  star: n(Star), heart: n(Heart), radio: n(Radio), vol0: n(VolumeX), vol1: n(Volume1), vol2: n(Volume2), minus: n(Minus), plus: n(Plus),
};

export const CAT_ICON: Record<CategoryKey, IconNode> = {
  favorites: n(Star), mine: n(Heart), cozy: n(Coffee), dinner: n(UtensilsCrossed), taylor: n(Sparkles), swedish: n(Crown),
  emo: n(HeartCrack), dance: n(Disc3), folk: n(Leaf), rock: n(Guitar), country: n(Tractor), work: n(Briefcase),
};

const WX: Record<WeatherIconKind, IconNode> = {
  sun: n(Sun), moon: n(Moon), 'partly-day': n(CloudSun), 'partly-night': n(CloudMoon), cloud: n(Cloud), fog: n(CloudFog),
  drizzle: n(CloudDrizzle), rain: n(CloudRain), sleet: n(CloudHail), snow: n(CloudSnow), thunder: n(CloudLightning), unknown: n(Cloud),
};
export function WxIcon({ kind, label }: { kind: WeatherIconKind; label?: string }) {
  return <Icon node={WX[kind]} class={'wx-icon k-' + kind} label={label} />;
}

/* Filled transport glyphs (simple geometry, matching the mockup's solid triangles). */
export const Glyph = {
  play: () => (<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>),
  pause: () => (<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" fill="currentColor" /></svg>),
  prev: () => (<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 4.5v15L6 12z" fill="currentColor" /></svg>),
  next: () => (<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5v15L18 12z" fill="currentColor" /></svg>),
};
