// Every race dresses the app in the colours of its flag. One colour per country is written here,
// all others are worked out from it, so text stays readable in light and in dark (test/web/theme.test.js).
import { svg } from './dom.js';

const WHITE = '#ffffff';
const star = (cx, cy, r, points = 5) => ({ cx, cy, r, points });

/**
 * `edge` is how the band ends, taken from the flag:
 * teeth (count, colour), bars (stripes lying down), blocks (stripes standing up, colour and width), slant, diamonds, sun.
 * `emblem` is drawn in the band. A flag with a sacred text or a coat of arms is shown by its colours only.
 */
const FLAGS = {
  ae: { main: '#00732f', edge: { bars: [WHITE, '#111111'], hoist: '#e4002b' } },
  at: { main: '#c8102e', edge: { bars: [WHITE, '#c8102e'] } },
  au: { main: '#012169', emblem: { stars: [star(50, 84, 12, 7), star(18, 46, 10, 7), star(50, 14, 10, 7), star(80, 36, 10, 7), star(62, 56, 5)] } },
  az: { main: '#00b5e2', edge: { bars: ['#ef3340', '#509e2f'] }, emblem: { moon: true, stars: [star(80, 50, 14, 8)] } },
  be: { main: '#fdda24', edge: { blocks: [['#111111', 1], ['#fdda24', 1], ['#c8102e', 1]] } },
  bh: { main: '#c8102e', edge: { teeth: 5 } },
  br: { main: '#007a33', edge: { teeth: 3, color: '#ffdf00' } },
  ca: { main: '#c8102e', edge: { blocks: [['#c8102e', 1], [WHITE, 2], ['#c8102e', 1]] } },
  cn: { main: '#d3230c', emblem: { color: '#ffde00', stars: [star(32, 50, 26), star(68, 14, 9), star(86, 34, 9), star(86, 62, 9), star(68, 84, 9)] } },
  es: { main: '#aa151b', edge: { bars: ['#f1bf00', '#f1bf00', '#aa151b'] } },
  gb: { main: '#012169', edge: { slant: [WHITE, '#c8102e'] } },
  hu: { main: '#ce2939', edge: { bars: [WHITE, '#477050'] } },
  it: { main: '#007a3d', edge: { blocks: [['#007a3d', 1], [WHITE, 1], ['#cd212a', 1]] } },
  jp: { main: '#bc002d', edge: { sun: true } },
  mc: { main: '#ce1126', edge: { diamonds: 9 } },
  mx: { main: '#006341', edge: { blocks: [['#006341', 1], [WHITE, 1], ['#c8102e', 1]] } },
  nl: { main: '#ae1c28', edge: { bars: [WHITE, '#21468b'] } },
  pt: { main: '#00602b', edge: { blocks: [['#00602b', 2], ['#da291c', 3]] } },
  qa: { main: '#8a1538', edge: { teeth: 9 } },
  sa: { main: '#006c35' },
  sg: { main: '#c8102e', emblem: { moon: true, stars: [star(74, 26, 7), star(92, 40, 7), star(85, 62, 7), star(63, 62, 7), star(56, 40, 7)] } },
  tr: { main: '#c8102e', emblem: { moon: true, stars: [star(82, 50, 15)] } },
  us: { main: '#0a3161', edge: { bars: ['#b31942', WHITE, '#b31942', WHITE, '#b31942'] } }
};
const BRAND = { main: '#d00500' };
export const COUNTRIES = Object.keys(FLAGS);
export const flagOf = code => FLAGS[String(code || '').toLowerCase()] || BRAND;

const parts = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, share) => `#${parts(a).map((v, i) => Math.round(v * share + parts(b)[i] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
const light = hex => parts(hex).map(v => v / 255).map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
export function contrast(a, b) {
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
/** The colour itself where it can be read, otherwise the nearest one towards `target` that can. */
function readable(color, on, target, least = 4.6) {
  for (let share = 1; share > 0; share -= 0.04) { const c = mix(color, target, share); if (contrast(c, on) >= least) return c; }
  return target;
}

/** Of the band alone: a result card can be about another race than the one the app is dressed for. */
export const bandColours = code => { const { main } = flagOf(code); return { '--race': main, '--race-ink': contrast(main, WHITE) >= 4.5 ? WHITE : '#141414' }; };

export function palette(code, dark) {
  const { main } = flagOf(code);
  const base = bandColours(code);
  if (dark) {
    const top = mix(main, '#17171b', 0.2);
    return { ...base, '--bg': mix(main, '#0c0c0f', 0.1), '--surface': mix(main, '#141418', 0.15), '--surface-2': top,
      '--text': mix(main, WHITE, 0.04), '--muted': readable(mix(main, '#c6c6cf', 0.2), top, WHITE), '--line': mix(main, '#3a3a42', 0.3), '--line-strong': readable(mix(main, '#8c8c98', 0.25), top, WHITE, 3.1),
      '--accent': readable(main, top, WHITE), '--btn': WHITE, '--btn-ink': mix(main, '#111111', 0.35) };
  }
  const top = mix(main, WHITE, 0.11);
  return { ...base, '--bg': WHITE, '--surface': mix(main, WHITE, 0.055), '--surface-2': top,
    '--text': mix(main, '#101014', 0.14), '--muted': readable(mix(main, '#55555f', 0.2), top, '#000000'), '--line': mix(main, '#e2e2e6', 0.13), '--line-strong': readable(mix(main, '#80808c', 0.2), top, '#000000', 3.1),
    '--accent': readable(main, top, '#000000'), '--btn': mix(main, '#101014', 0.2), '--btn-ink': WHITE };
}

const REMEMBERED = 'league:race-colours';
const APPEARANCE = 'appearance'; // not removed by signing out: it belongs to the device
/** 'auto' follows the device. js/mode.js turns the choice into light or dark. */
export function appearance() {
  try { return ['light', 'dark'].find(mode => mode === localStorage.getItem(APPEARANCE)) || 'auto'; } catch { return 'auto'; }
}
export function setAppearance(choice) {
  try { if (choice === 'auto') localStorage.removeItem(APPEARANCE); else localStorage.setItem(APPEARANCE, choice); } catch { /* storage is off */ }
  dispatchEvent(new Event('appearance'));
}
let current = null;

function paint() {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(palette(current, root.dataset.mode === 'dark'))) root.style.setProperty(name, value);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', flagOf(current).main);
}

/** Dresses the app for the next race. The last colours are remembered, so the app does not open in others. */
export function dressFor(race) {
  const code = String(race?.countryCode || '').toLowerCase();
  if (code === current) return;
  current = code;
  try { localStorage.setItem(REMEMBERED, code); } catch { /* storage is off */ }
  paint();
}
export const dressedFor = () => current;
export function startTheme() {
  try { current = localStorage.getItem(REMEMBERED) || ''; } catch { current = ''; }
  paint();
  addEventListener('mode', paint);
}

function starPath({ cx, cy, r, points }) {
  const at = i => { const a = (Math.PI * i) / points - Math.PI / 2; const d = i % 2 ? r * 0.42 : r; return `${(cx + d * Math.cos(a)).toFixed(1)} ${(cy + d * Math.sin(a)).toFixed(1)}`; };
  return `M${Array.from({ length: points * 2 }, (_, i) => at(i)).join('L')}Z`;
}

export function emblem(code) {
  const { emblem: e, main } = flagOf(code);
  if (!e) return null;
  const color = e.color || WHITE;
  return svg('svg', { viewBox: '0 0 100 100', class: 'emblem', 'aria-hidden': 'true' },
    e.moon && [svg('circle', { cx: 34, cy: 50, r: 30, fill: color }), svg('circle', { cx: 44, cy: 50, r: 25, fill: main })],
    e.stars.map(s => svg('path', { d: starPath(s), fill: color })));
}

/** What the band ends with. Drawn 100 units wide and stretched to the screen, except the sun, which stays round. */
export function edge(code) {
  const { main, edge: e } = flagOf(code);
  if (!e) return null;
  const draw = (kind, height, shapes, keep) => svg('svg', { viewBox: `0 0 100 ${height}`, preserveAspectRatio: keep ? 'xMidYMin meet' : 'none', class: `edge edge-${kind}`, 'aria-hidden': 'true' }, shapes);
  const box = (x, y, width, height, fill) => svg('rect', { x, y, width, height, fill });
  if (e.teeth) {
    const w = 100 / e.teeth;
    return draw('teeth', 10, svg('path', { fill: e.color || main, d: `M0 0${Array.from({ length: e.teeth }, (_, i) => `L${(i + 0.5) * w} 10L${(i + 1) * w} 0`).join('')}Z` }));
  }
  if (e.diamonds) {
    const w = 100 / e.diamonds;
    return draw('diamonds', 10, svg('path', { fill: main, d: Array.from({ length: e.diamonds }, (_, i) => `M${(i + 0.5) * w} 0L${(i + 1) * w} 5L${(i + 0.5) * w} 10L${i * w} 5Z`).join('') }));
  }
  if (e.bars) return draw('bars', e.bars.length, [e.bars.map((fill, i) => box(0, i, 100, 1.02, fill)), e.hoist && box(0, 0, 25, e.bars.length, e.hoist)]);
  if (e.blocks) {
    const all = e.blocks.reduce((sum, [, share]) => sum + share, 0);
    let x = 0;
    return draw('blocks', 1, e.blocks.map(([fill, share]) => { const w = (share / all) * 100; x += w; return box(x - w, 0, w, 1, fill); }));
  }
  if (e.slant) return draw('slant', 10, Array.from({ length: 11 }, (_, i) => svg('path', { fill: e.slant[i % 2], d: `M${i * 10} 0h10l-5 10h-10Z` })));
  return draw('sun', 50, svg('path', { fill: main, d: 'M0 0H100A50 50 0 0 1 0 0Z' }), true);
}
