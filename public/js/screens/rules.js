import { h } from '../dom.js';
import { state } from '../state.js';
import { signed } from '../format.js';
import { card, pageHead } from '../ui.js';

export const missedRoundText = rules => `If you do not submit picks, you score ${Math.abs(rules.missedRoundPenalty)} points less than the lowest score of that round.`;

export default {
  title: 'Rules',
  render(root) {
    const { rules: r, season } = state.config;
    const items = (...lines) => h('ul', { class: 'rules' }, lines.filter(Boolean).map(line => h('li', {}, line)));
    root.append(pageHead('Rules', `How the ${season} league is scored.`), h('div', { class: 'rule-grid' },
      card('Deadline', items(`Picks lock ${r.lockMinutes} minute${r.lockMinutes === 1 ? '' : 's'} before Qualifying, or before Sprint Qualifying on a Sprint weekend.`, 'You can change your picks as often as you like before the lock.', 'Every pick must be filled in before you can submit.')),
      card('Drivers', items(`An exact position scores ${signed(r.exact)}.`, `Every place you miss by scores ${signed(-Math.abs(r.missPerPosition))}.`, 'A driver who retires or does not take part counts as P22.')),
      card('Constructors', items('Teams are ranked by adding both cars\u2019 finishing positions. The lowest total is first.', 'Tied teams share the places between them, and any of those places counts as exact.', `Exact and missed places score the same as for drivers.`)),
      card('Wildcards', items(`Each correct wildcard scores ${signed(r.wildcard)}.`, 'The race loser is the driver who drops the most places from the starting grid. If drivers tie, each of them counts.', 'Sprint weekends add a biggest gainer and a biggest loser for the Sprint.', r.uniqueWildcards ? 'Each wildcard must be a different driver.' : 'You can use the same driver in more than one wildcard.')),
      card('Missing a round or joining late', items(missedRoundText(r), `If you join after the first scored round, you start ${Math.abs(r.newJoinerPenalty)} points below the lowest total in the table.`)),
      card('Season champions', items(`Correct drivers\u2019 champion: ${signed(r.driverChampion)}.`, `Correct constructors\u2019 champion: ${signed(r.constructorChampion)}.`, 'Both picks lock with the first round of the season.')),
      card('Winning the league', items('The highest total after the last race and the champion bonuses wins.', 'With equal points, the player with more exact calls wins: exact places and correct wildcards.', 'If that is equal too, they share the title and the prize.', state.me.prizeText))));
  }
};
