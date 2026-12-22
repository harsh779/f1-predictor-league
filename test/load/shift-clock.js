'use strict';

/** Moves the clock of a process to race time. Unlike test/weekend/clock.js it does not speed anything up. */
const RealDate = Date;
const offset = Number(require('fs').readFileSync(process.env.TEST_CLOCK_FILE, 'utf8'));
global.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
    static now() { return RealDate.now() + offset; }
};
