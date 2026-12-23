import { events, getSaved, getWithAge } from './api.js';
import { clockKnown, now, setServerTime } from './format.js';
import { dressFor } from './theme.js';

/** `me.member`: was invited and sees the league. `me.playing`: confirmed to play this season. Everybody else only watches. */
export const state = { config: null, me: null };

export async function membershipChanged() {
  state.me = await getSaved('/api/me');
  events.dispatchEvent(new Event('membership'));
}

// The time of the answer is not part of the race: without it two equal answers are equal.
const withoutClock = ({ serverTime, ...race }) => race;
let asking = null; // the app and the screen it opens with ask at the same time, but the server only once
export async function nextRace(signal, { saved = false } = {}) {
  if (saved) {
    const { data } = await getWithAge('/api/next-race', { saved });
    if (data.status === 'open' && new Date(data.lockTime) <= now()) throw new Error('The saved race is over.');
    dressFor(data);
    return withoutClock(data);
  }
  asking ||= getWithAge('/api/next-race').finally(() => { asking = null; });
  const { data, isStale } = await asking;
  signal?.throwIfAborted();
  if (!isStale) setServerTime(data.serverTime);
  dressFor(data);
  return withoutClock(data);
}

/**
 * The player's submitted picks and draft for one race. `unknown` means the server
 * could not be asked and there is no copy for exactly this race, so nobody may be
 * told that they have, or have not, submitted.
 */
export async function myPicks(race, signal, asked = askForPicks(signal)) {
  const [submitted, draft] = await asked;
  const own = data => (data && data.season === race.season && data.race_slug === race.slug ? data : null);
  const read = ({ data, isStale, failed }) => ({ value: own(data), unknown: failed || (!own(data) && (isStale || data !== null)) });
  // `stale`: something is not the server's word, or its clock is not known, so nothing may be built or sent on it.
  return { submitted: read(submitted).value, draft: read(draft).value, unknown: read(submitted).unknown, stale: !clockKnown() || [submitted, draft].some(answer => answer.failed || answer.isStale) };
}

/** Asked at the same time as the race, so that a screen waits once and not twice. */
export function askForPicks(signal, { saved = false } = {}) {
  const ask = path => getWithAge(path, { signal, saved }).then(answer => (saved ? { ...answer, isStale: false } : answer), error => {
    if (saved || error.status === 401 || error.name === 'AbortError') throw error;
    return { data: null, failed: true };
  });
  const asked = Promise.all([ask('/api/my-prediction'), ask('/api/draft-picks')]);
  asked.catch(() => {}); // reported to whoever waits for it
  return asked;
}

export const leaderboardPath = (season = state.config.season) => `/api/season-leaderboard?season=${season}`;
export const profilePath = id => `/api/players/${id}/profile`;
export const progressPath = (season = state.config.season) => `/api/season-progress?season=${season}`;

export const teamByName = name => {
  const key = simplify(name);
  return state.config?.teams.find(team => simplify(team.name) === key)
    || state.config?.teams.find(team => key && (key.includes(simplify(team.name)) || simplify(team.name).includes(key)));
};

export const driverByName = name => {
  const key = simplify(name);
  for (const team of state.config?.teams || []) {
    const driver = team.drivers.find(d => simplify(d.name) === key);
    if (driver) return { ...driver, team: team.name, color: team.color };
  }
  return null;
};

export function simplify(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Accepts "#1868DB" or "1868DB"; anything else becomes a neutral grey. */
export function safeColor(value) {
  const hex = String(value ?? '').replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : '#8a8a99';
}
