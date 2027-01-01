'use strict';

/**
 * Looks at the live app from outside (.github/workflows/monitor.yml).
 *
 * What the app reports about itself counts at once: it has already waited before saying so.
 * No good answer counts only when a second machine, some minutes later, gets none either,
 * because one machine can be turned away while everybody else gets through.
 * Who answered is kept, so that a refusal can be traced.
 */
const ATTEMPTS = 4;
const PAUSE_MS = 45_000;
const TIMEOUT_MS = 60_000;
const TELLING = ['server', 'content-type', 'retry-after', 'cf-ray', 'cf-mitigated', 'rndr-id', 'x-render-origin-server', 'x-render-routing'];

function healthOf(body) {
    try { return JSON.parse(body); } catch { return null; }
}

function classify({ status, body }) {
    const health = healthOf(body);
    if (status === 200 && health?.ok === true) return 'ok';
    if (status === 503 && health?.problems?.length) return 'problem';
    return 'unreachable';
}

async function probe(app, fetch) {
    try {
        const response = await fetch(`${app}/api/health`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        const body = await response.text();
        const headers = TELLING.filter(name => response.headers.get(name)).map(name => `${name}: ${response.headers.get(name)}`);
        return { status: response.status, body, evidence: [`HTTP ${response.status}`, ...headers, body.slice(0, 300)].join('\n') };
    } catch (error) {
        const reason = error.cause?.code || error.name;
        return { status: 0, body: '', reason, evidence: `${reason}: ${error.message}` };
    }
}

async function look(app, { fetch = globalThis.fetch, wait = ms => new Promise(done => setTimeout(done, ms)) } = {}) {
    let last;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
        last = await probe(app, fetch);
        const state = classify(last);
        if (state === 'ok') return { state, problem: '' };
        if (state === 'problem') return { state, problem: healthOf(last.body).problems.join(', '), evidence: last.evidence };
        if (attempt < ATTEMPTS) await wait(PAUSE_MS);
    }
    const what = last.status ? `HTTP ${last.status}` : last.reason;
    return { state: 'unreachable', problem: `no answer (${what})`, evidence: last.evidence, attempts: ATTEMPTS };
}

/** What to tell the owner. An empty problem means that the app works. */
function verdict(first, second) {
    if (first.state !== 'unreachable') return { problem: first.problem || '', evidence: first.evidence || '' };
    if (!second?.state) throw new Error('No second look, so nothing can be said about the app.');
    return { problem: second.problem || '', evidence: second.state === 'ok' ? '' : `${first.evidence}\n\nSecond machine:\n${second.evidence}` };
}

module.exports = { classify, look, verdict };

// node scripts/monitor.js look | verdict. Results go to the workflow through GITHUB_OUTPUT.
if (require.main === module) {
    const fs = require('fs');
    const output = (name, value) => fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
    (async () => {
        if (process.argv[2] === 'verdict') {
            const { problem, evidence } = verdict(JSON.parse(process.env.FIRST || '{}'), JSON.parse(process.env.SECOND || 'null'));
            console.log(`Verdict: ${problem || 'everything works'}`);
            if (evidence) console.log(evidence);
            // The issue body goes through a file: what a server answers must never reach a shell.
            fs.writeFileSync('issue.md', `Reported problem: ${problem}. What each one means: docs/OPERATIONS.md, When something breaks. This issue closes by itself.\n\n\`\`\`\n${evidence.replaceAll('```', "'''")}\n\`\`\`\n`);
            output('problem', problem.replace(/\s+/g, ' '));
        } else {
            const seen = await look(process.env.APP);
            console.log(`Seen: ${seen.problem || 'everything works'}`);
            if (seen.evidence) console.log(seen.evidence);
            output('state', seen.state);
            output('seen', JSON.stringify(seen));
        }
    })().catch(error => { console.error(error); process.exitCode = 1; });
}
