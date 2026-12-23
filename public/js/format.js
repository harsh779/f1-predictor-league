const valid = value => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
// The countdown follows the server's clock, because the server decides the lock.
let offset = 0; let known = false; let last = 0; let guessed = false;
/** The phone's clock. When somebody sets it back while the app is open, the offset takes up the difference: time never runs backwards. */
export function wall() {
  const at = Date.now();
  if (at < last - 1000) { offset += last - at; guessed = true; } // until the server's next answer
  last = at;
  return at;
}
export function setServerTime(value) { const d = valid(value); if (!d) return;
  // Every answer is late by its journey, so the largest offset is the best one. Were it to shrink on a slow line, a
  // choice made after pressing Submit could look older than the submission. A big drop means the phone's clock was changed.
  const next = d.getTime() - wall();
  offset = known && !guessed && next > offset - 30_000 ? Math.max(offset, next) : next;
  known = true; guessed = false;
}
/**
 * An answer was written at `value`, so it is at least that late now. The first estimate is late by the time its answer
 * travelled, and a choice made right after a submission must not look older than it.
 */
export function notBefore(value) { const d = valid(value); if (d) { const next = d.getTime() - wall(); offset = Math.max(offset, next); } }
/** Without the server's clock the moment of a choice means nothing to the server. */
export const clockKnown = () => known;
export const now = () => { const at = wall(); return at + offset; };
/** A moment of this device's clock on the server's clock. */
export const serverTime = at => { wall(); return at + offset; };

const make = options => new Intl.DateTimeFormat(undefined, options);
const dayTime = make({ weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const day = make({ day: 'numeric', month: 'short' });
const clock = make({ hour: 'numeric', minute: '2-digit' });

export const dateTime = value => { const d = valid(value); return d ? dayTime.format(d) : 'To be confirmed'; };
export const shortDate = value => { const d = valid(value); return d ? day.format(d) : ''; };
export const time = value => { const d = valid(value); return d ? clock.format(d) : ''; };
/** The zone name at that moment. It differs between summer and winter. */
export const zone = value => make({ timeZoneName: 'short' }).formatToParts(valid(value) || new Date()).find(p => p.type === 'timeZoneName')?.value || '';

export function dateRange(sessions = {}) {
  const dates = Object.values(sessions || {}).map(valid).filter(Boolean).sort((a, b) => a - b);
  if (!dates.length) return 'Dates to be confirmed';
  return day.formatRange(dates[0], dates[dates.length - 1]);
}

export function countdown(target) {
  const total = Math.max(0, Math.floor((new Date(target) - now()) / 1000));
  return [
    { label: 'days', value: Math.floor(total / 86400) },
    { label: 'hours', value: Math.floor(total / 3600) % 24 },
    { label: 'min', value: Math.floor(total / 60) % 60 },
    { label: 'sec', value: total % 60 }
  ];
}

/** "2026-03" becomes "March 2026". */
export function monthYear(value) {
  const [year, month] = String(value).split('-').map(Number);
  return month ? make({ month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1)) : String(value);
}

export const signed = value => (Number(value) > 0 ? `+${value}` : String(value).replace('-', '\u2212'));
export const surname = name => String(name || '').trim().split(/\s+/).slice(1).join(' ') || String(name || '');
export const shortRace = name => String(name || '').replace(/ Grand Prix$/i, ' GP');
/** 1 becomes 1st. */
export function ordinal(n) {
  const tail = n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return `${n}${tail}`;
}
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function properName(value) {
  return String(value ?? '').trim().split(/\s+/).map(part =>
    part.length > 1 && part === part.toUpperCase() ? part[0] + part.slice(1).toLowerCase() : part).join(' ');
}

const SESSION_LABELS = [
  ['fp1', 'Practice 1'], ['fp2', 'Practice 2'], ['fp3', 'Practice 3'],
  ['sprintQuali', 'Sprint Qualifying'], ['sprint', 'Sprint'], ['quali', 'Qualifying'], ['race', 'Race']
];
export function sessionList(sessions = {}) {
  return SESSION_LABELS.filter(([key]) => sessions?.[key])
    .map(([key, label]) => ({ key, label, time: sessions[key] }))
    .sort((a, b) => new Date(a.time) - new Date(b.time));
}
