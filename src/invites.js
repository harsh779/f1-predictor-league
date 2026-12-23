'use strict';

const crypto = require('crypto');
const { idOf } = require('./ids');
const { AppError } = require('./errors');

const MOST_PLACES = 200;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without letters and digits that look alike
const newCode = () => Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
const clean = code => (typeof code === 'string' ? code : '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);

/**
 * An administrator makes a code and says for how many people it is. When they are in, the code is closed,
 * so passing it on has no effect. Administrators are told about everybody who joins.
 */
function createInvites({ db, config, push, now = Date.now, log = console }) {
    const PROBLEMS = {
        wrong: () => new AppError(403, 'INVITE_WRONG', 'That invitation code does not work. Check it, or ask the league for a new one.'),
        full: () => new AppError(403, 'INVITE_FULL', 'Everybody this invitation was for has joined already. Ask the league for a new one.')
    };
    /** With the people who came in through it. Somebody who was removed frees the place. */
    const LIST = `SELECT i.id, i.code, i.places, i.created_at, COUNT(p.id) AS used, GROUP_CONCAT(p.name, ', ') AS people
                  FROM invitations i LEFT JOIN players p ON p.invitation_id = i.id AND p.member = 1 AND p.former = 0`;
    const find = (code, executor = db) => (clean(code) ? executor.get(`${LIST} WHERE i.code = ? GROUP BY i.id`, [clean(code)]) : null);

    /** Who was removed cannot come back with the same code. Only a fingerprint is kept, until the code is deleted. */
    const fingerprint = (id, authId) => `invite_removed_${id}_${crypto.createHmac('sha256', config.jwtSecret).update(`${id}:${authId}`).digest('hex').slice(0, 32)}`;

    /** 'open', 'full' or 'wrong'. */
    async function state(code, authId = null, executor = db) {
        const invitation = await find(code, executor);
        if (!invitation) return 'wrong';
        if (authId && await executor.get('SELECT 1 AS yes FROM f1_meta WHERE key = ?', [fingerprint(invitation.id, authId)])) return 'wrong';
        return invitation.used < invitation.places ? 'open' : 'full';
    }

    async function tellAdmins(name, { code, used, places }) {
        await push.sendTo(await push.adminDevices(), {
            title: `${name} joined the league`, url: '/#/admin', tag: `joined-${code}-${used}`,
            body: `${used} of ${places} used on code ${code}${used < places ? '' : ', which is closed now'}. Not somebody you know? Remove them in Administration.`
        });
    }

    return {
        clean, state,
        list: () => db.all(`${LIST} GROUP BY i.id ORDER BY i.id DESC`),
        async check(code) {
            const which = await state(code);
            if (which !== 'open') throw PROBLEMS[which]();
        },
        /** Checked and written in one transaction, so two people can never share the last place. */
        async redeem(code, player) {
            const invitation = await db.transaction(async tx => {
                const which = await state(code, player.auth_id, tx);
                if (which !== 'open') throw PROBLEMS[which]();
                await tx.run('UPDATE players SET member = 1, invitation_id = (SELECT id FROM invitations WHERE code = ?) WHERE id = ?', [clean(code), player.id]);
                return find(code, tx);
            });
            tellAdmins(player.name, invitation).catch(error => log.warn(`[INVITE] Administrators were not notified: ${error.message}`));
        },
        async create(people) {
            const places = Number(people);
            if (!Number.isInteger(places) || places < 1 || places > MOST_PLACES) throw new AppError(400, 'INVALID_PLACES', `Enter for how many people the code is, from 1 to ${MOST_PLACES}.`);
            const code = newCode();
            await db.run('INSERT INTO invitations (code, places, created_at) VALUES (?, ?, ?)', [code, places, new Date(now()).toISOString()]);
            return { code, places };
        },
        /** Nobody new comes in with it. Everybody who joined stays. */
        async remove(id) {
            const { rowsAffected } = await db.run('DELETE FROM invitations WHERE id = ?', [idOf(id)]);
            if (!rowsAffected) throw new AppError(404, 'NOT_FOUND', 'That code does not exist any more.');
            await db.run("DELETE FROM f1_meta WHERE key LIKE ? ESCAPE '\\'", [`invite\\_removed\\_${idOf(id)}\\_%`]);
        },
        async keepOut({ authId, invitationId }) {
            if (authId && invitationId) await db.run('INSERT INTO f1_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING', [fingerprint(invitationId, authId), '1']);
        }
    };
}

module.exports = { createInvites };
