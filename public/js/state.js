import { getSaved } from './api.js';

export const state = { config: null, me: null };

export const nextRace = signal => getSaved('/api/next-race', { signal });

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
