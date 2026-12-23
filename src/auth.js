'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const { Router } = require('express');
const { AppError } = require('./errors');

const SESSION = 'f1_session';
const STATE = 'f1_oauth_state';
const INVITE = 'f1_invite';
const SESSION_SECONDS = 30 * 24 * 60 * 60;

function readCookies(req) {
    return Object.fromEntries(String(req.headers.cookie || '').split(';').map(part => {
        const at = part.indexOf('=');
        if (at < 0) return ['', ''];
        const value = part.slice(at + 1).trim();
        try { return [part.slice(0, at).trim(), decodeURIComponent(value)]; } catch { return [part.slice(0, at).trim(), '']; }
    }));
}

function createAuth({ config, players, invites, limiter, http = axios, log = console }) {
    const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.appUrl.startsWith('https://'), path: '/' };
    const redirectUri = `${config.appUrl}/auth/google/callback`;
    const startSession = (res, player) => res.cookie(SESSION,
        jwt.sign({ auth_id: player.auth_id }, config.jwtSecret, { expiresIn: SESSION_SECONDS }), { ...cookieOptions, maxAge: SESSION_SECONDS * 1000 });

    const sessionOf = req => {
        try { return jwt.verify(readCookies(req)[SESSION] || '', config.jwtSecret, { algorithms: ['HS256'] }).auth_id; } catch { return null; }
    };

    /** Signed in with an account that still exists. Costs nearly nothing, see players.isKnown. */
    async function requireSession(req, _res, next) {
        const authId = sessionOf(req);
        if (!authId || !await players.isKnown(authId)) throw new AppError(401, 'AUTH_REQUIRED', 'Please sign in.');
        req.authId = authId;
        next();
    }

    async function requirePlayer(req, _res, next) {
        const denied = new AppError(401, 'AUTH_REQUIRED', 'Please sign in.');
        const authId = sessionOf(req);
        if (!authId) throw denied;
        const player = await players.bySession(authId);
        if (!player) throw denied;
        req.player = { id: player.id, name: player.name, isAdmin: players.isAdmin(player), member: players.isMember(player), color: player.color || null, number: player.number || null };
        next();
    }

    function requireAdmin(req, _res, next) {
        if (!req.player?.isAdmin) throw new AppError(403, 'FORBIDDEN', 'Only an administrator can do that.');
        next();
    }

    /** The league itself: names, scores and picks. Comes after requirePlayer. */
    function requireMember(req, _res, next) {
        if (!req.player?.member) throw new AppError(403, 'MEMBERS_ONLY', 'This part is for the league. You need an invitation.');
        next();
    }

    const router = Router();
    router.get('/google', limiter, (req, res) => {
        if (!config.google.clientId) return res.redirect('/?error=oauth_failed');
        // The state is tied to this browser, so nobody can finish a sign-in someone else started.
        const state = crypto.randomBytes(24).toString('base64url');
        res.cookie(STATE, state, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
        const invite = invites.clean(req.query.invite);
        if (invite) res.cookie(INVITE, invite, { ...cookieOptions, maxAge: 10 * 60 * 1000 });
        else res.clearCookie(INVITE, cookieOptions);
        const query = new URLSearchParams({ client_id: config.google.clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid profile email', prompt: 'select_account', state });
        res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
    });

    router.get('/google/callback', limiter, async (req, res) => {
        const { [STATE]: expected, [INVITE]: invite } = readCookies(req);
        res.clearCookie(STATE, cookieOptions);
        res.clearCookie(INVITE, cookieOptions);
        try {
            if (!expected || typeof req.query.state !== 'string' || req.query.state !== expected) throw new Error('sign-in state did not match');
            const { data: token } = await http.post('https://oauth2.googleapis.com/token', {
                client_id: config.google.clientId, client_secret: config.google.clientSecret, code: req.query.code, grant_type: 'authorization_code', redirect_uri: redirectUri
            }, { timeout: 10_000 });
            const { data: user } = await http.get('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: `Bearer ${token.access_token}` }, timeout: 10_000 });
            if (!user.id) throw new Error('Google returned no account id');
            const authId = `google_${user.id}`;
            const known = await players.byAuthId(authId);
            // Members can open the link again without any effect.
            const code = known && players.isMember(known) ? null : invite;
            const invitation = code ? await invites.state(code, authId) : null;
            // A code that does not work is never ignored: the person expects to join the league.
            if (code && invitation !== 'open') return res.redirect(`/?error=${invitation === 'full' ? 'invite_full' : 'invite_wrong'}`);
            const { player, pending, full } = await players.signIn({ authId, name: user.name, email: user.verified_email === false ? null : user.email, invited: Boolean(code) });
            if (full) return res.redirect('/?error=watchers_full');
            if (pending) return res.redirect('/?error=name_pending');
            if (code) {
                try { await invites.redeem(code, player); } catch (error) {
                    if (error.code !== 'INVITE_FULL') throw error;
                    return res.redirect('/?error=invite_full'); // the last place went to somebody else this very moment
                }
            }
            startSession(res, player);
            res.redirect('/');
        } catch (error) {
            log.warn('[AUTH] Google sign-in failed:', error.message);
            res.redirect('/?error=oauth_failed');
        }
    });

    router.post('/logout', (_req, res) => {
        res.clearCookie(SESSION, cookieOptions);
        res.json({ success: true });
    });

    if (config.devLogin) {
        // Local testing only: /auth/local-dev?as=admin or any other name.
        router.get('/local-dev', async (req, res) => {
            if (!['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)) throw new AppError(404, 'NOT_FOUND', 'Not found.');
            const name = String(req.query.as || 'admin').replace(/[^\w ]/g, '').slice(0, 40) || 'admin';
            const authId = `dev_${name.toLowerCase().replace(/ /g, '_')}`;
            const { player } = await players.signIn({ authId, name: `Dev ${name}`, email: null, invited: true, member: true });
            if (name === 'admin') await players.makeAdmin(player.id);
            startSession(res, player);
            res.redirect('/');
        });
    }

    return { router, requireSession, requirePlayer, requireMember, requireAdmin };
}

module.exports = { createAuth };
