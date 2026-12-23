import { h } from './dom.js';
import { get } from './api.js';
import { openDialog } from './dialog.js';
import { emptyState, load, tyre } from './ui.js';
import { dateTime, properName } from './format.js';
import { safeColor } from './state.js';

const audio = new Audio();

export const radioItem = (message, showDriver = true) => h('li', { class: 'feed-item' },
  h('div', {}, h('strong', {}, showDriver ? message.acronym || message.name || 'Radio' : 'Radio message'),
    h('span', { class: 'muted' }, ` ${dateTime(message.timestamp)}`)),
  message.text && h('p', {}, message.text),
  /^(\/api\/|https:\/\/)/.test(message.audio_url || '') && h('button', {
    class: 'btn btn-secondary btn-small', type: 'button',
    on: { click: () => { audio.src = message.audio_url; audio.play().catch(() => {}); } }
  }, 'Play'));

/** Live view for one driver. The stream closes with the dialog. */
export function openLiveDriver(row, board) {
  const number = String(row.driver_number);
  const num = (label, unit) => { const b = h('b', {}, '0'); return { b, el: h('div', { class: 'gauge' }, h('span', {}, label), b, h('small', {}, unit)) }; };
  const speed = num('Speed', 'km/h'); const gear = num('Gear', ''); const rpm = num('Revs', 'rpm');
  const bar = label => { const m = h('meter', { min: 0, max: 100, 'aria-label': label }); return { m, el: h('div', { class: 'pedal' }, h('span', {}, label), m) }; };
  const throttle = bar('Throttle'); const brake = bar('Brake');
  const note = h('p', { class: 'fine', role: 'status' }, 'Connecting to telemetry');

  const update = t => {
    if (!t) return;
    speed.b.textContent = t.speed ?? 0;
    gear.b.textContent = t.gear || 'N';
    rpm.b.textContent = Math.round((t.rpm || 0) / 100) * 100;
    throttle.m.value = Math.min(100, t.throttle || 0);
    brake.m.value = t.brake > 0 ? Math.max(t.brake, 100) : 0;
    note.textContent = 'Live telemetry';
  };
  const stream = new EventSource(`/api/live/telemetry/stream/${encodeURIComponent(number)}`);
  const receive = event => { try { const d = JSON.parse(event.data); update(d.telemetry || d); } catch { /* skip a broken frame */ } };
  stream.addEventListener('message', receive);
  stream.addEventListener('snapshot', receive);
  stream.addEventListener('error', () => { note.textContent = 'Telemetry is not available right now.'; if (stream.readyState === EventSource.CLOSED) stream.close(); });

  const pits = (board.pits?.drivers || []).find(d => String(d.driver_number) === number);
  const radio = (board.teamRadio?.messages || []).filter(m => String(m.driver_number) === number);
  openDialog({
    title: properName(row.name || row.acronym), onClose: () => stream.close(),
    content: [
      h('div', { class: 'gauges' }, speed.el, gear.el, rpm.el), throttle.el, brake.el, note,
      h('h3', {}, 'Lap times'),
      h('dl', { class: 'stat-grid' },
        [['Last lap', row.last_lap_time], ['Best lap', row.best_lap_time], ['Laps', row.laps_completed],
          ...(row.sectors || []).map((s, i) => [`Sector ${i + 1}`, s?.value])]
          .map(([label, value]) => h('div', {}, h('dt', {}, label), h('dd', {}, value || 'n/a')))),
      h('h3', {}, 'Pit stops'),
      pits?.pit_stops?.length ? h('ul', { class: 'feed' }, pits.pit_stops.map(p => h('li', { class: 'feed-item' }, tyre(p.compound), ` Stop ${p.stop_number}${p.lap ? `, lap ${p.lap}` : ''}`)))
        : h('p', { class: 'muted' }, 'No stops yet.'),
      radio.length > 0 && [h('h3', {}, 'Team radio'), h('ul', { class: 'feed' }, radio.slice(0, 10).map(m => radioItem(m, false)))]
    ]
  });
}

export function openTelemetryChart({ filename, number, name, color, bestLap }) {
  const abort = new AbortController();
  const dialog = openDialog({ title: `${name} telemetry`, size: 'wide', onClose: () => abort.abort() });
  load(dialog.body, abort.signal,
    () => get(`/api/live/telemetry/archive/${encodeURIComponent(filename)}/${encodeURIComponent(number)}`, { signal: abort.signal }),
    data => {
      if (!data.samples?.length) return emptyState('No telemetry', 'Formula 1 has no telemetry for this driver in this session.');
      const canvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': `Speed, revs, throttle and brake for ${name}` });
      const lap = data.fastest_lap?.time || bestLap;
      requestAnimationFrame(() => draw(canvas, data.samples, safeColor(color)));
      return [
        h('p', { class: 'muted' }, [data.session?.meeting, data.session?.session_name, lap && `best lap ${lap}`].filter(Boolean).join(' \u00b7 ')),
        canvas,
        h('ul', { class: 'legend', vars: { '--speed': safeColor(color) } }, ['speed', 'revs', 'throttle', 'brake'].map(k => h('li', { class: `key-${k}` }, k[0].toUpperCase() + k.slice(1))))
      ];
    });
}

function draw(canvas, samples, color) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth; const height = canvas.clientHeight;
  canvas.width = width * ratio; canvas.height = height * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const css = getComputedStyle(document.documentElement);
  const [grid, text, green, red] = ['--line', '--muted', '--green', '--red'].map(name => css.getPropertyValue(name).trim());
  const step = Math.max(1, Math.floor(samples.length / 3000));
  const points = samples.filter((_, i) => i % step === 0);
  const useDistance = points.some(p => p.d > 0);
  const xs = points.map((p, i) => (useDistance ? p.d ?? 0 : i));
  const left = 44; const right = width - 8;
  const span = (xs.at(-1) - xs[0]) || 1;
  const x = i => left + ((xs[i] - xs[0]) / span) * (right - left);
  const panels = [
    { label: 'km/h', top: 8, h: height * 0.48, min: 0, max: Math.max(300, ...points.map(p => p.v ?? 0)), lines: [['v', color, 1.6]] },
    { label: 'rpm', top: height * 0.55, h: height * 0.17, min: 4000, max: 14000, lines: [['rpm', text, 1]] },
    { label: '%', top: height * 0.78, h: height * 0.18, min: 0, max: 100, lines: [['thr', green, 1.2], ['brk', red, 1.2]] }
  ];
  ctx.font = '12px "Bricolage Grotesque", sans-serif';
  for (const panel of panels) {
    const y = v => panel.top + panel.h * (1 - Math.min(1, Math.max(0, (v - panel.min) / (panel.max - panel.min))));
    ctx.strokeStyle = grid; ctx.lineWidth = 1; ctx.fillStyle = text; ctx.textAlign = 'right';
    for (const v of [panel.min, panel.max]) {
      ctx.beginPath(); ctx.moveTo(left, y(v)); ctx.lineTo(right, y(v)); ctx.stroke();
      ctx.fillText(v >= 4000 ? `${Math.round(v / 1000)}k` : Math.round(v), left - 6, y(v) + 4);
    }
    ctx.textAlign = 'left'; ctx.fillText(panel.label, left + 4, panel.top + 12);
    for (const [key, stroke, lineWidth] of panel.lines) {
      ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.beginPath();
      points.forEach((p, i) => {
        const v = key === 'brk' ? (p.brk > 0 ? 100 : 0) : p[key];
        if (v != null) ctx.lineTo(x(i), y(v));
      });
      ctx.stroke();
    }
  }
}
