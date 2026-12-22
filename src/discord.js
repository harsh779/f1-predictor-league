'use strict';

const axios = require('axios');

const LIMIT = 1900;

/** Split on line ends and keep code blocks closed inside every part. */
function splitMessage(text, limit = LIMIT) {
    const parts = [];
    let part = '';
    let fenced = false;
    for (const line of text.split('\n')) {
        if (part && part.length + line.length + 5 > limit) {
            parts.push(fenced ? `${part}\`\`\`` : part);
            part = fenced ? '```\n' : '';
        }
        part += `${line.slice(0, limit - 10)}\n`;
        if (line.startsWith('```')) fenced = !fenced;
    }
    if (part.trim()) parts.push(part);
    return parts;
}

/** Player names are free text, so markdown in them must stay plain. */
const plainText = value => String(value).replace(/[`*_~|>@#\\\n]/g, '').trim();

function createDiscord({ webhook, http = axios, log = console, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
    async function sendPart(content, attempt = 1) {
        try {
            await http.post(webhook, { content, allowed_mentions: { parse: [] } }, { timeout: 10_000 });
        } catch (error) {
            const retryAfter = Number(error.response?.data?.retry_after);
            if (error.response?.status !== 429 || attempt >= 5 || !(retryAfter <= 30)) throw error;
            await sleep(retryAfter * 1000 + 100);
            await sendPart(content, attempt + 1);
        }
    }
    return {
        configured: Boolean(webhook),
        /** Returns true only when every part was delivered. */
        async send(text) {
            if (!webhook) return false;
            try {
                for (const part of splitMessage(text)) await sendPart(part);
                return true;
            } catch (error) {
                log.error(`[DISCORD] Not delivered: HTTP ${error.response?.status || 'no response'}`);
                return false;
            }
        }
    };
}

module.exports = { createDiscord, splitMessage, plainText };
