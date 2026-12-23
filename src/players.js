'use strict';

const { idOf } = require('./ids');
const { AppError } = require('./errors');
const { normalizeName } = require('./rules');
const { forgetLegacyAccount } = require('./migrations/001-season-model');

const { COLORS } = require('./profile');

const PLAYER = 'SELECT id, name, auth_id, email, is_admin, is_vip, member, invitation_id, own_name, color, number FROM players';
const NAME_LENGTH = { least: 2, most: 24 };
/** Free hosting has a monthly data limit, and reaching it would stop the app for the players too. */
const WATCHER_LIMIT = 100;

/** Some Google accounts write a name in capitals. A name somebody chose here stays as it is. */
const tidy = name => name.split(' ').map(part => (part.length > 1 && part === part.toUpperCase() ? part[0] + part.slice(1).toLowerCase() : part)).join(' ');

/** For comparing names: without accents, spaces, signs and capital letters. */
const lookAlike = name => normalizeName(name).replace(/[^\p{L}\p{N}]/gu, '');

/** People may share a name. Wherever that happens, show the player number too. */
function withDistinctName(row, _index, rows) {
    const same = rows.filter(other => normalizeName(other.name) === normalizeName(row.name)).length > 1;
    return same ? { ...row, name: `${row.name} #${row.id ?? row.player_id}` } : row;
}

/** Player identity. A player is their id; the name is only a label. */
function createPlayers({ db, config, now = () => new Date().toISOString() }) {
    const byAuthId = authId => (authId ? db.get(`${PLAYER} WHERE auth_id = ?`, [authId]) : null);
    /** Who is asking, for every request of a signed-in person. */
    const bySession = authId => (authId ? db.cached.get(`${PLAYER} WHERE auth_id = ?`, [authId]) : null);
    const byId = id => db.get(`${PLAYER} WHERE id = ?`, [idOf(id)]);
    const known = new Map(); // signed-in account → checked until
    const isAdmin = player => Boolean(player.is_admin) || config.adminAuthIds.has(player.auth_id);

    const isMember = player => Boolean(player.member) || isAdmin(player);
    const watchers = async () => (await db.get('SELECT COUNT(*) AS n FROM players WHERE member = 0 AND former = 0')).n;

    async function requireById(id) {
        const player = await byId(id);
        if (!player) throw new AppError(404, 'PLAYER_NOT_FOUND', 'That player does not exist.');
        return player;
    }

    async function create({ name, authId = null, email = null, member = true }, executor = db) {
        const { lastInsertRowid } = await executor.run(
            'INSERT INTO players (name, auth_id, email, member, created_at) VALUES (?, ?, ?, ?, ?)', [name, authId, email, member ? 1 : 0, now()]);
        return Number(lastInsertRowid);
    }

    /**
     * Sign in with a verified Google identity. A name match alone never hands over
     * an existing record: an administrator has to approve that link.
     * A new person can only watch until the invitation is redeemed. `invited` only means that there is always room to come in.
     */
    async function signIn({ authId, name, email, invited = false, member = false }) {
        const label = tidy(String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80)) || 'Player';
        const known = await byAuthId(authId);
        if (known) {
            const kept = known.own_name ? known.name : label; // a name the player chose is not replaced by Google's
            await db.run('UPDATE players SET name = ?, email = ? WHERE id = ?', [kept, email || null, known.id]);
            return { player: { ...known, name: kept } };
        }
        const request = await db.get('SELECT status FROM link_requests WHERE auth_id = ?', [authId]);
        if (request?.status === 'pending') return { pending: true };
        if (!request) {
            const unlinked = await db.all(`${PLAYER} WHERE auth_id IS NULL AND former = 0`);
            const match = unlinked.find(player => normalizeName(player.name) === normalizeName(label));
            if (match) {
                await db.run('INSERT INTO link_requests (auth_id, google_name, google_email, player_id, requested_at) VALUES (?, ?, ?, ?, ?)',
                    [authId, label, email || null, match.id, now()]);
                return { pending: true };
            }
        }
        if (!invited && await watchers() >= WATCHER_LIMIT) return { full: true };
        return { player: await byId(await create({ name: label, authId, email, member })) };
    }

    return {
        byAuthId, bySession, byId, requireById, create, signIn, isAdmin, isMember, watchers, WATCHER_LIMIT,

        linkRequests: () => db.all(`SELECT r.id, r.google_name, r.google_email, r.player_id, p.name AS player_name, r.requested_at
                                    FROM link_requests r JOIN players p ON p.id = r.player_id
                                    WHERE r.status = 'pending' ORDER BY r.id`),

        decideLink: (id, approve) => db.transaction(async tx => {
            const request = await tx.get("SELECT * FROM link_requests WHERE id = ? AND status = 'pending'", [idOf(id)]);
            if (!request) throw new AppError(404, 'REQUEST_NOT_FOUND', 'That request was already handled.');
            if (approve) {
                const { rowsAffected } = await tx.run('UPDATE players SET auth_id = ?, email = ?, member = 1 WHERE id = ? AND auth_id IS NULL',
                    [request.auth_id, request.google_email, request.player_id]);
                if (!rowsAffected) throw new AppError(409, 'ALREADY_LINKED', 'That player is already linked to a Google account.');
            }
            await tx.run('UPDATE link_requests SET status = ? WHERE id = ?', [approve ? 'approved' : 'rejected', request.id]);
        }),

        async list(season) {
            return (await db.all(`SELECT p.id, p.name, p.is_vip, p.is_admin, p.member, p.auth_id, p.auth_id IS NOT NULL AS linked, e.player_id IS NOT NULL AS entered,
                                         COALESCE((SELECT SUM(score) FROM score_entries s WHERE s.player_id = p.id AND s.season = ?), 0) AS total_score
                                  FROM players p LEFT JOIN entrants e ON e.player_id = p.id AND e.season = ?
                                  WHERE p.former = 0 ORDER BY p.name COLLATE NOCASE`, [season, season]))
                .map(withDistinctName).map(({ is_admin, auth_id, ...row }) => ({ ...row, admin: isAdmin({ is_admin, auth_id }), member: isMember({ is_admin, auth_id, member: row.member }), is_vip: Boolean(row.is_vip), linked: Boolean(row.linked), entered: Boolean(row.entered) }));
        },

        /** Whether an account still has a player. Remembered for ten minutes, because the Live screen asks every five seconds. */
        async isKnown(authId) {
            if (known.get(authId) > Date.now()) return true;
            if (!await byAuthId(authId)) return false;
            known.set(authId, Date.now() + 10 * 60_000);
            return true;
        },

        /**
         * Remove an account for good: sign-in, email, devices, and everything in seasons that are still open.
         * Closed seasons keep the name and scores. Someone who is in none of them disappears completely.
         */
        async remove(id) {
            const player = await requireById(id);
            if (isAdmin(player)) throw new AppError(409, 'IS_ADMIN', 'An administrator cannot be removed.');
            const kept = await db.transaction(async tx => {
                for (const table of ['push_subscriptions', 'drafts', 'link_requests']) await tx.run(`DELETE FROM ${table} WHERE player_id = ?`, [player.id]);
                if (player.auth_id) await tx.run('DELETE FROM link_requests WHERE auth_id = ?', [player.auth_id]);
                for (const table of ['predictions', 'prediction_log', 'season_picks', 'score_entries', 'entrants']) {
                    await tx.run(`DELETE FROM ${table} WHERE player_id = ? AND season IN (SELECT season FROM seasons WHERE status = 'open')`, [player.id]);
                }
                await forgetLegacyAccount(tx, player.auth_id);
                const history = await tx.get(`SELECT 1 AS yes WHERE EXISTS (SELECT 1 FROM entrants WHERE player_id = ?) OR EXISTS (SELECT 1 FROM score_entries WHERE player_id = ?)
                                              OR EXISTS (SELECT 1 FROM seasons WHERE winner_id = ?)`, [player.id, player.id, player.id]);
                if (history) {
                    await tx.run('UPDATE players SET auth_id = NULL, email = NULL, invitation_id = NULL, color = NULL, number = NULL, former = 1 WHERE id = ?', [player.id]);
                    return true;
                }
                for (const table of ['predictions', 'prediction_log', 'season_picks']) await tx.run(`DELETE FROM ${table} WHERE player_id = ?`, [player.id]);
                await tx.run('DELETE FROM players WHERE id = ?', [player.id]);
                return false;
            });
            known.delete(player.auth_id);
            return { name: player.name, kept, authId: player.auth_id, invitationId: player.invitation_id };
        },

        /** What players choose for themselves: the name the league sees, and the colour and number of their badge. */
        async saveProfile(id, { name, color, number } = {}) {
            const player = await requireById(id);
            // A name that was not touched stays exactly as it is, also when it would not be allowed today.
            const wanted = name === player.name ? name : String(name ?? '').normalize('NFC').replace(/[\p{C}\s]+/gu, ' ').trim();
            const renamed = wanted !== player.name;
            if (renamed) {
                if ([...wanted].length < NAME_LENGTH.least || [...wanted].length > NAME_LENGTH.most || !/[\p{L}\p{N}]/u.test(wanted)) {
                    throw new AppError(400, 'INVALID_NAME', `A name has ${NAME_LENGTH.least} to ${NAME_LENGTH.most} letters.`);
                }
                // Nobody can pass as somebody else, also not as somebody from an earlier season.
                const others = await db.all('SELECT name FROM players WHERE id <> ?', [player.id]);
                if (others.some(other => lookAlike(other.name) === lookAlike(wanted))) throw new AppError(409, 'NAME_TAKEN', 'Somebody in the league has that name already.');
            }
            const badge = color || null;
            if (badge && !COLORS.includes(badge)) throw new AppError(400, 'INVALID_COLOR', 'Choose one of the colours.');
            const digits = number === null || number === undefined || number === '' ? null : Number(number);
            if (digits !== null && (!Number.isInteger(digits) || digits < 1 || digits > 99)) throw new AppError(400, 'INVALID_NUMBER', 'A number is between 1 and 99.');
            const holder = digits === null ? null : await db.get('SELECT name FROM players WHERE number = ? AND id <> ?', [digits, player.id]);
            const taken = new AppError(409, 'NUMBER_TAKEN', `Number ${digits} belongs to ${holder?.name || 'somebody else'}.`);
            if (holder) throw taken;
            try {
                await db.run('UPDATE players SET name = ?, own_name = ?, color = ?, number = ? WHERE id = ?', [wanted, renamed || player.own_name ? 1 : 0, badge, digits, player.id]);
            } catch (error) {
                if (/UNIQUE/i.test(error.message)) throw taken; // two people chose it at the same moment
                throw error;
            }
            return { name: wanted, color: badge, number: digits };
        },

        makeAdmin: id => db.run('UPDATE players SET is_admin = 1 WHERE id = ?', [id]),

        async setVip(id, vip) {
            const player = await requireById(id);
            await db.run('UPDATE players SET is_vip = ? WHERE id = ?', [vip ? 1 : 0, player.id]);
        },

        /** Find the player of every imported submission, adding unlinked players for new names. */
        async resolveForImport(submissions) {
            const existing = await db.all(`${PLAYER} WHERE former = 0`);
            const ids = new Set(existing.map(player => player.id));
            const byName = new Map();
            existing.forEach(player => byName.set(normalizeName(player.name), [...(byName.get(normalizeName(player.name)) || []), player.id]));
            const added = new Map();
            const wanted = submissions.map(submission => {
                if (submission.player_id) {
                    const id = idOf(submission.player_id);
                    if (!ids.has(id)) throw new AppError(400, 'INVALID_IMPORT', `No player has id ${submission.player_id}.`);
                    return { id };
                }
                const name = String(submission.user_name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
                if (!name) throw new AppError(400, 'INVALID_IMPORT', 'Every submission needs a user_name or player_id.');
                const matches = byName.get(normalizeName(name)) || [];
                if (matches.length > 1) throw new AppError(400, 'INVALID_IMPORT', `More than one player is called "${name}". Use player_id.`);
                if (!matches.length && !added.has(normalizeName(name))) added.set(normalizeName(name), name);
                return { id: matches[0], key: normalizeName(name) };
            });
            const keys = [...added.keys()];
            const created = await db.batch(keys.map(key => ({ sql: 'INSERT INTO players (name, member, created_at) VALUES (?, 1, ?)', args: [added.get(key), now()] })));
            const newIds = new Map(keys.map((key, index) => [key, Number(created[index].lastInsertRowid)]));
            const resolved = wanted.map(item => item.id || newIds.get(item.key));
            if (new Set(resolved).size !== resolved.length) throw new AppError(400, 'INVALID_IMPORT', 'The same player appears twice.');
            return resolved;
        },

        /** Move everything from a duplicate onto the real player, then remove the duplicate. */
        merge: (sourceId, targetId) => db.transaction(async tx => {
            const [source, target] = [idOf(sourceId), idOf(targetId)];
            const found = await tx.all('SELECT id, name, own_name, color, number, auth_id, member, invitation_id FROM players WHERE id IN (?, ?)', [source, target]);
            if (source === target || found.length !== 2) throw new AppError(400, 'INVALID_MERGE', 'Choose two different existing players.');
            const clash = await tx.get(`SELECT a.race_name FROM score_entries a JOIN score_entries b
                                        ON a.season = b.season AND a.race_slug = b.race_slug
                                        WHERE a.player_id = ? AND b.player_id = ? AND a.kind IN ('prediction', 'imported') AND b.kind IN ('prediction', 'imported')`, [source, target]);
            if (clash) throw new AppError(409, 'MERGE_CONFLICT', `Both players have a scored entry for ${clash.race_name}.`);
            // A real score replaces the other record's missed-round penalty for the same race. Of two such penalties one stays:
            // the late joiner penalty carries the same race, but it is not a result.
            const dropPenalties = (from, keep) => tx.run(`DELETE FROM score_entries WHERE player_id = ? AND kind = 'no_submission'
                AND EXISTS (SELECT 1 FROM score_entries k WHERE k.player_id = ? AND k.season = score_entries.season AND k.race_slug = score_entries.race_slug
                    AND k.kind IN ('prediction', 'imported', 'no_submission'))`, [from, keep]);
            await dropPenalties(target, source);
            await dropPenalties(source, target);
            // Of two late joiner penalties in one season only the earlier one can be right.
            await tx.run(`DELETE FROM score_entries WHERE kind = 'new_joiner' AND player_id IN (?, ?) AND EXISTS (SELECT 1 FROM score_entries other
                WHERE other.kind = 'new_joiner' AND other.player_id IN (?, ?) AND other.season = score_entries.season
                  AND (other.round < score_entries.round OR (other.round = score_entries.round AND other.id < score_entries.id)))`, [source, target, source, target]);
            // Season awards move too, unless the kept player already has the same award for that season.
            await tx.run('UPDATE OR IGNORE score_entries SET player_id = ? WHERE player_id = ?', [target, source]);
            await tx.run('DELETE FROM score_entries WHERE player_id = ?', [source]);
            await tx.run('UPDATE seasons SET winner_id = ? WHERE winner_id = ?', [target, source]);
            // Someone who already raced before their "late joiner" penalty was never a late joiner.
            await tx.run(`DELETE FROM score_entries WHERE player_id = ? AND kind = 'new_joiner' AND EXISTS (SELECT 1 FROM score_entries earlier
                WHERE earlier.player_id = score_entries.player_id AND earlier.season = score_entries.season
                  AND earlier.kind IN ('prediction', 'imported', 'no_submission') AND earlier.round < score_entries.round)`, [target]);
            await tx.run('UPDATE prediction_log SET player_id = ? WHERE player_id = ?', [target, source]);
            for (const table of ['predictions', 'drafts', 'season_picks', 'entrants', 'push_subscriptions']) {
                await tx.run(`UPDATE OR IGNORE ${table} SET player_id = ? WHERE player_id = ?`, [target, source]);
                await tx.run(`DELETE FROM ${table} WHERE player_id = ?`, [source]);
            }
            await tx.run('DELETE FROM link_requests WHERE player_id = ?', [source]);
            const sourceAuth = found.find(player => player.id === source).auth_id;
            await tx.run('DELETE FROM players WHERE id = ?', [source]);
            if (found.some(player => player.member)) await tx.run('UPDATE players SET member = 1 WHERE id = ?', [target]);
            // What the person chose for themselves comes along, unless the kept player has a choice of their own.
            const [gone, kept] = [source, target].map(id => found.find(player => player.id === id));
            await tx.run('UPDATE players SET color = COALESCE(color, ?), number = COALESCE(number, ?) WHERE id = ?', [gone.color, gone.number, target]);
            if (gone.own_name && !kept.own_name) await tx.run('UPDATE players SET name = ?, own_name = 1 WHERE id = ?', [gone.name, target]);
            const from = gone.invitation_id;
            if (from) await tx.run('UPDATE players SET invitation_id = COALESCE(invitation_id, ?) WHERE id = ?', [from, target]);
            if (sourceAuth) await tx.run('UPDATE players SET auth_id = ? WHERE id = ? AND auth_id IS NULL', [sourceAuth, target]);
        })
    };
}

module.exports = { createPlayers, withDistinctName, tidy };
