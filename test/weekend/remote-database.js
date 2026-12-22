'use strict';

/**
 * Real libSQL servers (sqld, the server behind Turso) reached over HTTP, each
 * through a connection with a realistic delay. Install: brew install libsql/sqld/sqld
 */
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const DELAY_MS = Number(process.env.WEEKEND_REMOTE_DELAY || 25); // each way
const children = [];
let port = 4720;

function delayed(target) {
    const listen = port++;
    net.createServer(client => {
        const server = net.connect(target, '127.0.0.1');
        const relay = (from, to) => {
            from.on('data', chunk => setTimeout(() => to.writable && to.write(chunk), DELAY_MS));
            from.on('close', () => setTimeout(() => to.destroy(), DELAY_MS * 2));
            from.on('error', () => to.destroy());
        };
        relay(client, server);
        relay(server, client);
    }).listen(listen, '127.0.0.1').unref();
    return `http://127.0.0.1:${listen}`;
}

async function start() {
    const http = port++;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'f1-sqld-'));
    const child = spawn('sqld', ['--db-path', dir, '--http-listen-addr', `127.0.0.1:${http}`], { stdio: 'ignore' });
    children.push(child);
    for (let i = 0; i < 100; i += 1) {
        const ok = await fetch(`http://127.0.0.1:${http}/health`).then(response => response.ok, () => false);
        if (ok) return delayed(http);
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('sqld did not start');
}

const stop = () => children.splice(0).forEach(child => child.kill('SIGKILL'));
process.on('exit', stop);

module.exports = { start, stop, fresh: async () => ({ api: await start(), app: await start() }) };
