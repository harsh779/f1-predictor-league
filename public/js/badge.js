import { h } from './dom.js';
import { contrast } from './theme.js';

const initials = name => String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => [...part][0]).join('').toUpperCase();

/** The player's own sign: a number, or the first letters, on their colour. */
export function playerBadge({ name, color, number }, size = '') {
  const own = /^#[0-9a-f]{6}$/i.test(color || '') ? { '--badge': color, '--badge-ink': contrast(color, '#ffffff') >= 4.5 ? '#ffffff' : '#141414' } : {};
  return h('span', { class: ['player-badge', size], vars: own, 'aria-hidden': 'true' }, number || initials(name));
}

/** A player in a list, leading to their profile. */
export const playerLink = (player, linked = true) => h(linked ? 'a' : 'span', { class: 'player-link', href: linked ? `#/profile/${player.player_id}` : null }, playerBadge(player), h('span', {}, player.name));
