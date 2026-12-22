'use strict';

/**
 * Loaded with `node -r` into both services so a whole season can pass in a minute.
 * The time offset lives in a file that the test changes. Waits of thirty seconds
 * or more (the background jobs) run sixty times faster. Nothing else is altered.
 */
const fs = require('fs');

const FILE = process.env.TEST_CLOCK_FILE;
const RealDate = Date;
let offset = 0;
let readAt = -Infinity;

function now() {
    const real = RealDate.now();
    if (real - readAt > 20) {
        readAt = real;
        offset = Number(fs.readFileSync(FILE, 'utf8')) || offset;
    }
    return real + offset;
}

global.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now()])); }
    static now() { return now(); }
};

for (const name of ['setTimeout', 'setInterval']) {
    const original = global[name];
    global[name] = Object.assign((work, ms, ...args) => original(work, ms >= 30_000 ? ms / 60 : ms, ...args), original);
}
