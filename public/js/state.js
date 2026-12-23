import { events, getSaved, getWithAge } from './api.js';
import { setServerTime } from './format.js';
import { dressFor } from './theme.js';

/** `me.member`: was invited and sees the league. `me.playing`: confirmed to play this season. Everybody else only watches. */
export const state = { config: null, me: null };

export async function membershipChanged() {
  state.me = await getSaved('/api/me');
  events.dispatchEvent(new Event('membership'));
}

let asking = null; // the app and the screen it opens with ask at the same time, but the server only once
export async function nextRace(signal) {
  asking ||= getWithAge('/api/next-race').finally(() => { asking = null; });
  const { data, isStale } = await asking;
  signal?.throwIfAborted();
  if (!isStale) setServerTime(data.serverTime);
  dressFor(data);
  return data;
}

/**
 * The player's submitted picks and draft for one race. `unknown` means the server
 * could not be asked and there is no copy for exactly this race, so nobody may be
 * told that they have, or have not, submitted.
 */
export async function myPicks(race, signal) {
  const own = data => (data && data.season === race.season && data.race_slug === race.slug ? data : null);
  const read = path => getWithAge(path, { signal }).then(({ data, isStale }) => ({ value: own(data), unknown: !own(data) && (isStale || data !== null) }), error => {
    if (error.status === 401 || error.name === 'AbortError') throw error;
    return { value: null, unknown: true };
  });
  const [submitted, draft] = await Promise.all([read('/api/my-prediction'), read('/api/draft-picks')]);
  return { submitted: submitted.value, draft: draft.value, unknown: submitted.unknown };
}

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
