// The league table after every round, worked out from the scores of each round (/api/season-progress).
const sum = (values, end) => values.slice(0, end).reduce((total, value) => total + (value ?? 0), 0);

/** Same order as the table: who raced first, then points, exact calls and name. Equal points and exact calls share a place. */
function tableAfter(progress, names, end) {
  const rows = Object.entries(progress.players).map(([id, p]) => ({ id: Number(id), raced: p.scores.slice(0, end).some(v => v !== null), total: sum(p.scores, end) + sum(p.adjusted || [], end) + (end === progress.rounds.length ? p.extra : 0), exact: sum(p.exact, end) }))
    .filter(row => row.raced && names.has(row.id))
    .sort((a, b) => b.total - a.total || b.exact - a.exact || names.get(a.id).localeCompare(names.get(b.id)));
  let place = 0;
  return new Map(rows.map((row, i) => { const before = rows[i - 1]; if (!i || row.total !== before.total || row.exact !== before.exact) place = i + 1; return [row.id, { order: i + 1, place, total: row.total }]; }));
}

/** `lines`: the position of every player after each round. `moved`: places won or lost in the last round. */
export function seasonStory(progress, players) {
  const names = new Map(players.map(p => [p.player_id, p.name]));
  const tables = (progress?.rounds || []).map((_, i) => tableAfter(progress, names, i + 1));
  const now = tables.at(-1); const before = tables.at(-2);
  return {
    rounds: progress?.rounds || [],
    lines: players.filter(p => now?.has(p.player_id)).map(p => ({ id: p.player_id, name: p.name, place: now.get(p.player_id).place, orders: tables.map(t => t.get(p.player_id)?.order ?? null) })),
    moved: id => (before?.has(id) && now.has(id) ? before.get(id).place - now.get(id).place : 0)
  };
}

/** The last round a player has a score for. */
export function latestRound(progress, id) {
  const mine = progress?.players?.[id];
  const i = mine ? mine.scores.findLastIndex(score => score !== null) : -1;
  return i < 0 ? null : { ...progress.rounds[i], score: mine.scores[i], exact: mine.exact[i] };
}
