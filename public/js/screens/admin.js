import { h } from '../dom.js';
import { download, get, post } from '../api.js';
import { state } from '../state.js';
import { dateTime, properName, signed } from '../format.js';
import { busy, card, emptyState, load, pageHead } from '../ui.js';
import { confirmDialog, openDialog } from '../dialog.js';
import { toast } from '../toast.js';

const input = (label, props, hint) => h('label', { class: 'form-field' }, h('span', {}, label), h('input', props), hint && h('small', { class: 'muted' }, hint));
const select = (label, name, options) => h('label', { class: 'form-field' }, h('span', {}, label), h('select', { name, required: true }, h('option', { value: '' }, 'Choose'), options.map(o => h('option', { value: o.value ?? o }, o.label ?? o))));

/** Confirms if asked, runs the request once, and reports the server's own answer. */
async function run(button, request, { ask, done = 'Done.', after } = {}) {
  if (ask && !(await confirmDialog(ask))) return;
  await busy(button, async () => {
    try {
      const result = await request();
      if (result?.success === false) throw new Error(result.message || 'The server refused the request.');
      toast(typeof done === 'function' ? done(result) : result?.message || done, { kind: 'success' });
      after?.(result);
    } catch (error) { toast(error.message, { kind: 'error' }); }
  });
}
const action = (label, handler, kind = 'secondary') => h('button', { class: `btn btn-${kind}`, type: 'button', on: { click: e => handler(e.currentTarget) } }, label);
const form = (handler, ...children) => h('form', { class: 'form', on: { submit: e => { e.preventDefault(); handler(Object.fromEntries(new FormData(e.currentTarget)), e.submitter, e.currentTarget); } } }, children);

export default {
  title: 'Administration',
  render(root, { signal }) {
    const races = h('div'); const requests = h('div'); const players = h('div');
    const reloadRaces = () => load(races, signal, () => get('/api/admin/races', { signal }), rows => raceList(rows, () => { reloadRaces(); reload(); }));
    const reload = () => load(players, signal, () => get('/api/admin/users', { signal }), rows => playerList(rows, reload));
    const reloadRequests = () => load(requests, signal, () => get('/api/admin/link-requests', { signal }), rows => linkRequests(rows, () => { reloadRequests(); reload(); }), { rows: 2 });
    root.append(pageHead('Administration', 'Changes here affect every player.'),
      card('Rounds', h('p', { class: 'muted' }, 'Rounds score automatically once results are final. Step in only when one needs you.'),
        h('div', { class: 'button-row' }, action('Score every waiting round', b => run(b, () => post('/api/finalize'), { after: () => { reloadRaces(); reload(); }, done: settled, ask: { title: 'Score every waiting round?', message: 'Scores are calculated for every player and posted to Discord.', confirm: 'Score rounds' } }), 'primary')), races),
      h('div', { class: 'admin-grid' }, card('Account requests', requests), invitation(), importPicks(() => { reloadRaces(); reload(); }), backups(), recordings(signal), discordTest(), seasonClose()),
      card('Players', players));
    reloadRaces(); reload(); reloadRequests();
  }
};

const settled = result => {
  const problems = (result.results || []).filter(r => !['completed', 'skipped', 'dismissed'].includes(r.status));
  return problems.length ? problems.map(r => `Round ${r.round}: ${r.message}`).join(' ') : result.message || 'Done.';
};
const STATUS = { open: ['Open', 'green'], locked: ['Locked', 'gold'], pending: ['Waiting to score', 'gold'], completed: ['Scored', ''], skipped: ['No picks', ''], dismissed: ['Not counted', ''], failed: ['Failed', 'red'], needs_review: ['Needs you', 'red'] };

function raceList(rows, after) {
  if (!rows.length) return emptyState('No rounds yet');
  const wants = ['needs_review', 'failed', 'pending'];
  const urgent = rows.filter(r => wants.includes(r.status));
  const rest = rows.filter(r => !wants.includes(r.status));
  const actions = r => {
    const enter = () => action('Enter results', () => enterResults(r, after));
    if (['open', 'locked'].includes(r.status)) return r.canReopen ? [action('Open picks again', b => run(b, () => post('/api/admin/reopen-picks', { round: r.round }), { done: res => res.message, after, ask: { title: `Open picks for ${r.name} again?`, message: 'F1 moved the session that locks them. Players have already seen each other\u2019s picks and can change theirs until the new lock.', confirm: 'Open again', danger: true } }))] : [];
    if (r.status === 'completed') return [
      action('Score again', b => run(b, () => post('/api/rescore', { round: r.round }), { done: res => res.message || 'Scored again.', after: res => { after(); showChanges(r, res.changes); }, ask: { title: `Score round ${r.round} again?`, message: 'Totals change only if the result or the scoring changed.', confirm: 'Score again' } })),
      action('Resend to Discord', b => run(b, () => post('/api/resend-discord', { round: r.round }), { done: 'Sent to Discord.' })), enter()];
    return [
      action('Score', b => run(b, () => post('/api/finalize', { round: r.round }), { done: settled, after, ask: { title: `Score round ${r.round}, ${r.name}?`, message: 'Scores are calculated for every player and posted to Discord.', confirm: 'Score round' } }), ['skipped', 'dismissed'].includes(r.status) ? 'secondary' : 'primary'),
      r.status !== 'dismissed' && action('Do not count', b => run(b, () => post('/api/admin/dismiss-race', { round: r.round }), { done: 'Round marked as not counting.', after, ask: { title: `Leave out round ${r.round}, ${r.name}?`, message: r.picks > 0 ? `${r.picks} submitted picks will not earn points. You can still score the round later.` : 'Nobody gains or loses points for this round. You can still score it later.', confirm: 'Do not count', danger: r.picks > 0 } })),
      enter()];
  };
  const table = list => h('div', { class: 'table-wrap' }, h('table', { class: 'table table-races' },
    h('thead', {}, h('tr', {}, h('th', { class: 'num' }, 'Round'), h('th', {}, 'Race'), h('th', {}, 'Status'), h('th', { class: 'num wide-only' }, 'Picks'))),
    h('tbody', {}, list.map(r => {
      const [label, tone] = STATUS[r.status] || [r.status, ''];
      const buttons = actions(r);
      return h('tr', {}, h('td', { class: 'num' }, r.round),
        h('td', {}, h('strong', {}, r.name), r.detail && h('span', { class: 'fine' }, r.detail), buttons.length > 0 && h('div', { class: 'button-row race-actions' }, buttons)),
        h('td', {}, h('span', { class: ['tag', tone && `tag-${tone}`] }, label)), h('td', { class: 'num wide-only' }, r.picks ?? '\u00b7'));
    }))));
  return [urgent.length ? table(urgent) : h('p', { class: 'notice' }, 'Nothing needs you right now.'), rest.length > 0 && h('details', { class: 'all-rounds' }, h('summary', {}, 'All other rounds'), table(rest))];
}

function showChanges(race, changes = []) {
  if (!changes?.length) return;
  openDialog({ title: `Round ${race.round} changes`, size: 'small', content: h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Player'), h('th', { class: 'num' }, 'Before'), h('th', { class: 'num' }, 'After'))),
    h('tbody', {}, changes.map(c => h('tr', {}, h('td', {}, properName(c.name)), h('td', { class: 'num' }, signed(c.before)), h('td', { class: 'num strong' }, signed(c.after)))))) });
}

function enterResults(race, after) {
  const drivers = state.config.teams.flatMap(t => t.drivers.map(d => ({ name: d.name, team: t.name })));
  const table = (key, title) => h('fieldset', { class: 'result-entry' }, h('legend', {}, title), h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, h('th', {}, 'Driver'), h('th', {}, 'Grid'), h('th', {}, 'Finish'), h('th', {}, 'Retired'))),
    h('tbody', {}, drivers.map((d, i) => h('tr', {}, h('th', { scope: 'row' }, h('input', { name: `${key}.${i}.driver`, value: d.name, required: true, 'aria-label': `Driver in the ${d.team} seat of ${d.name}, ${title}` }), h('small', { class: 'muted' }, d.team)),
      [['grid', 0], ['position', 1]].map(([f, min]) => h('td', {}, h('input', { name: `${key}.${i}.${f}`, type: 'number', min, max: drivers.length, 'aria-label': `${d.name} ${title} ${f === 'grid' ? 'grid' : 'finish'}` }))),
      h('td', {}, h('input', { name: `${key}.${i}.retired`, type: 'checkbox', 'aria-label': `${d.name} retired from ${title}` }))))))));
  const collect = (v, key) => {
    const rows = drivers.map((d, i) => ({ position: v[`${key}.${i}.position`], driver: v[`${key}.${i}.driver`].trim(), team: d.team, grid: v[`${key}.${i}.grid`], retired: v[`${key}.${i}.retired`] === 'on' }));
    if (rows.some(r => !r.position || r.grid === '')) throw new Error('Every driver needs a grid and a finish.');
    if (new Set(rows.map(r => r.position)).size !== rows.length) throw new Error('Two drivers have the same finish.');
    return rows.map(r => ({ ...r, position: Number(r.position), grid: Number(r.grid) })).sort((a, b) => a.position - b.position);
  };
  const sprint = h('div');
  openDialog({ title: `Results: ${race.name}`, size: 'wide', content: dialog => form((v, button) => {
    let results; let second = null;
    try { results = collect(v, 'race'); if (v.hasSprint) second = collect(v, 'sprint'); } catch (error) { return toast(error.message, { kind: 'error' }); }
    return run(button, () => post('/api/admin/race-result', { round: race.round, results, sprint: second }), { done: 'Results saved. You can score the round now.', after: () => { dialog.close(); after(); } });
  }, h('p', { class: 'muted' }, 'Use this only when the official feed did not provide results. Enter 0 as the grid for a pit lane start. Retired drivers still need a finish, in classification order. Type over a name when a substitute drove.'), table('race', 'Race'),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'hasSprint', on: { change: e => sprint.replaceChildren(...(e.target.checked ? [table('sprint', 'Sprint')] : [])) } }), 'This weekend had a Sprint'), sprint,
  h('div', { class: 'button-row end' }, h('button', { class: 'btn btn-primary' }, 'Save results'))) });
}

function importPicks(after) {
  const read = text => {
    let rows;
    try { rows = JSON.parse(text); } catch { throw new Error('That is not valid JSON.'); }
    if (!Array.isArray(rows) || !rows.length) throw new Error('Paste a list with at least one submission.');
    return rows;
  };
  return card('Import and restore picks', form((v, button) => {
    let submissions;
    try { submissions = read(v.json); } catch (error) { return toast(error.message, { kind: 'error' }); }
    const clear = v.clear === 'on';
    if (button.value === 'finalize' && !v.round) return toast('Enter the round to score.', { kind: 'error' });
    if (button.value === 'finalize') return run(button, () => post('/api/admin/manual-finalize', { round: Number(v.round), submissions }), { after, ask: { title: `Score round ${v.round} with these picks?`, message: 'Picks already made for the next round are not touched.', confirm: 'Import and score' } });
    return run(button, () => post('/api/admin/import-predictions', { submissions, clearExisting: clear, confirmClearExisting: clear }), { done: r => `Imported ${r.imported} submissions.`, ask: clear && { title: 'Replace this round\u2019s picks?', message: 'All current picks for this round are replaced. Copies stay in the archive.', confirm: 'Replace picks', danger: true } });
  }, h('label', { class: 'form-field' }, h('span', {}, 'Submissions (JSON list)'), h('textarea', { name: 'json', rows: 5, required: true, spellcheck: 'false', placeholder: '[{"user_name":"...","p1":"...","p2":"..."}]' })),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'clear' }), 'Replace existing picks for this round'),
  input('Round to score', { name: 'round', type: 'number', min: 1 }, 'Only needed for Import and score.'),
  h('div', { class: 'button-row' }, h('button', { class: 'btn btn-secondary', value: 'import' }, 'Import'), h('button', { class: 'btn btn-secondary', value: 'finalize' }, 'Import and score'))),
  form((v, button) => run(button, () => post('/api/admin/restore-predictions-from-archive', { round: Number(v.round) }), { done: r => `Restored ${r.restored} submissions.`, ask: { title: `Restore round ${v.round} picks?`, message: 'The latest archived copy of each player\u2019s picks is restored.', confirm: 'Restore' } }),
    input('Restore a round from the archive', { name: 'round', type: 'number', min: 1, required: true }), h('div', { class: 'button-row' }, h('button', { class: 'btn btn-secondary' }, 'Restore'))));
}

const backups = () => card('Backups', h('p', { class: 'muted' }, 'A full copy of players, picks, scores and settings.'), h('div', { class: 'button-row' },
  action('Download database', b => run(b, () => download('/api/admin/export', 'league-backup.json'), { done: 'Backup downloaded.' })),
  action('Save independent copy', b => run(b, () => post('/api/admin/run-backup'), { done: 'Independent copy saved.' })),
  action('Download independent copy', b => run(b, () => download('/api/admin/download-independent-backup', 'league-independent-backup.json'), { done: 'Backup downloaded.' }))));

function invitation() {
  const codes = h('div'); const room = h('p', { class: 'fine' });
  const share = async ({ link, places }) => {
    const text = places === 1 ? 'Your invitation to our F1 prediction league. It works for one person:' : 'Join our F1 prediction league:';
    if (navigator.share) return navigator.share({ title: 'F1 Strategy League', text, url: link }).catch(() => {});
    try { await navigator.clipboard.writeText(link); toast('Link copied.', { kind: 'success' }); } catch { toast(link, { seconds: 20 }); }
  };
  const draw = ({ invitations, watchers, watcherLimit }) => {
    room.textContent = `Only watching: ${watchers} of ${watcherLimit}. Remove some in Players to make room.`;
    codes.replaceChildren(invitations.length ? h('ul', { class: 'feed' }, invitations.map(row => {
      const full = row.used >= row.places;
      return h('li', { class: 'feed-item' },
        h('div', { class: 'invite-head' }, h('strong', { class: 'invite-code' }, row.code), h('span', { class: ['tag', full ? '' : 'tag-green'] }, full ? 'Closed, everybody is in' : `${row.used} of ${row.places} joined`)),
        row.people && h('p', { class: 'fine' }, row.people),
        h('div', { class: 'button-row' }, !full && action('Share', () => share(row), 'primary'),
          action('Delete', b => run(b, () => post('/api/admin/delete-invite', { id: row.id }), { after: reload, ask: { title: `Delete code ${row.code}?`, message: 'Nobody new can join with it. Everybody who joined stays.', confirm: 'Delete code' } }))));
    })) : h('p', { class: 'muted' }, 'No codes yet. Make one below.'));
  };
  const reload = () => get('/api/admin/invites').then(draw, error => codes.replaceChildren(h('p', { class: 'muted' }, error.message)));
  reload();
  return card('Invitations', h('p', { class: 'muted' }, 'Anyone can sign in and watch. A code lets people into the league. It closes by itself when everybody it was for has joined, and you are told about each one.'), codes,
    form((v, button, element) => run(button, () => post('/api/admin/invites', { places: Number(v.places) }), { after: () => { element.reset(); reload(); } }),
      input('New code: for how many people?', { name: 'places', type: 'number', min: 1, max: 200, step: 1, required: true, inputmode: 'numeric' }), h('div', { class: 'button-row' }, h('button', { class: 'btn btn-secondary' }, 'Make code'))), room);
}

function recordings(signal) {
  const body = h('div');
  load(body, signal, () => get('/api/admin/recordings', { signal }), ({ recordings: rows }) => rows.length ? h('ul', { class: 'feed' }, rows.map(r => h('li', { class: 'feed-item feed-row' },
    h('span', {}, r.session.replaceAll('_', ' '), h('small', { class: 'muted' }, ` ${Math.max(1, Math.round(r.bytes / 1024))} KB`)),
    action('Download', b => run(b, () => download(`/api/admin/recordings/${encodeURIComponent(r.session)}`, `${r.session}.ndjson.gz`), { done: 'Recording downloaded.' }))))) : h('p', { class: 'muted' }, 'Nothing recorded yet. The next session is recorded automatically.'), { rows: 2 });
  return card('Session recordings', h('p', { class: 'muted' }, 'What Formula 1 really sent, for finding faults and for tests.'), body);
}

const discordTest = () => card('Discord', h('p', { class: 'muted' }, 'Reminders and scores are posted to the league\u2019s Discord channel. Send a test after changing the webhook.'), h('div', { class: 'button-row' },
  action('Send test message', b => run(b, () => post('/api/admin/test-discord'), { ask: { title: 'Send a test message?', message: 'Everyone in the Discord channel will see it.', confirm: 'Send message' } }))));

function seasonClose() {
  const { teams, season, rules } = state.config;
  return card('Close the season', h('p', { class: 'muted' }, `Awards the champion bonuses once: ${signed(rules.driverChampion)} and ${signed(rules.constructorChampion)}. Every round must be scored or marked as not counting first.`),
    form((v, button) => run(button, () => post('/api/admin/season-close', { season: Number(v.season), driverChampion: v.driver, constructorChampion: v.team }), { done: 'Season closed and bonuses awarded.', ask: { title: `Close the ${v.season} season?`, message: `${v.driver} and ${v.team} are recorded as champions and bonuses are added to the final standings.`, confirm: 'Close season', danger: true } }),
      input('Season', { name: 'season', type: 'number', value: season, required: true }),
      select('Drivers\u2019 champion', 'driver', teams.flatMap(t => t.drivers.map(d => d.name)).sort()), select('Constructors\u2019 champion', 'team', teams.map(t => t.name).sort()),
      h('div', { class: 'button-row' }, h('button', { class: 'btn btn-secondary' }, 'Close season'))));
}

const linkRequests = (rows, after) => rows.length ? h('ul', { class: 'feed' }, rows.map(r => h('li', { class: 'feed-item' },
  h('p', {}, h('strong', {}, r.google_name), ` (${r.google_email}) wants to use the player record `, h('strong', {}, r.player_name), '.'), h('small', { class: 'muted' }, dateTime(r.requested_at)),
  h('div', { class: 'button-row' }, [[true, 'Approve', 'primary'], [false, 'Reject', 'secondary']].map(([approve, label, kind]) =>
    action(label, b => run(b, () => post(`/api/admin/link-requests/${encodeURIComponent(r.id)}`, { approve }), { done: approve ? 'Account linked.' : 'Request rejected.', after, ask: approve && { title: 'Link this account?', message: `${r.google_email} will control ${r.player_name}\u2019s picks and scores. Check with them first.`, confirm: 'Link account' } }), kind)))))) : h('p', { class: 'muted' }, 'No requests waiting.');

function playerList(rows, after) {
  if (!rows.length) return emptyState('No players yet');
  const adjust = row => openDialog({ title: `Adjust ${properName(row.name)}`, size: 'small', content: dialog => form((v, button) => run(button, () => post('/api/admin/adjust-score', { playerId: row.id, points: Number(v.points), reason: v.reason }), { done: 'Score adjusted.', after: () => { dialog.close(); after(); } }),
    h('p', { class: 'muted' }, `Current total: ${signed(row.total_score)}. The adjustment and reason are shown in their round history.`),
    input('Points to add (use minus to remove)', { name: 'points', type: 'number', step: 1, required: true }), input('Reason', { name: 'reason', required: true, maxlength: 120 }), h('div', { class: 'button-row end' }, h('button', { class: 'btn btn-primary' }, 'Save adjustment'))) });
  const others = rows.map(r => ({ value: r.id, label: properName(r.name) }));
  return [h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Player'), h('th', {}, 'Account'), h('th', { class: 'num' }, 'Points'), h('th', {}, h('span', { class: 'sr-only' }, 'Actions')))),
    h('tbody', {}, rows.map(r => h('tr', {}, h('td', { class: 'strong' }, properName(r.name), r.is_vip ? h('span', { class: 'tag tag-gold' }, 'VIP') : null), h('td', { class: 'muted' }, !r.linked ? 'Not linked' : r.entered ? 'Playing' : r.member ? 'Invited' : 'Watching'), h('td', { class: 'num' }, signed(r.total_score)),
      h('td', {}, h('div', { class: 'button-row end' }, action(r.is_vip ? 'Remove VIP' : 'Make VIP', b => run(b, () => post('/api/admin/toggle-vip', { playerId: r.id, vipStatus: !r.is_vip }), { done: 'VIP status changed.', after })), action('Adjust', () => adjust(r)), !r.admin && action('Remove', b => run(b, () => post('/api/admin/remove-player', { playerId: r.id }), { after, ask: { title: `Remove ${properName(r.name)}?`, message: 'Their sign-in, email, notifications and everything in the current season are deleted. This cannot be undone. Past seasons keep the name and scores. To play again they need an invitation and start as a new player.', confirm: 'Remove player', danger: true } }))))))))),
  h('h3', {}, 'Merge a duplicate player'), form((v, button) => v.source === v.target ? toast('Choose two different players.', { kind: 'error' }) : run(button, () => post('/api/admin/merge-driver', { sourceId: Number(v.source), targetId: Number(v.target) }), { done: 'Players merged.', after, ask: { title: 'Merge these players?', message: 'The duplicate\u2019s history moves to the player you keep, and the duplicate is removed. This cannot be undone.', confirm: 'Merge', danger: true } }),
    h('div', { class: 'form-row' }, select('Duplicate to remove', 'source', others), select('Player to keep', 'target', others)), h('div', { class: 'button-row' }, h('button', { class: 'btn btn-secondary' }, 'Merge players')))];
}
