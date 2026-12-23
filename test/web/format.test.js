'use strict';

process.env.TZ = 'Europe/London';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

test('a time zone is named for the date it belongs to', async () => {
  const { zone } = await import(pathToFileURL(path.join(__dirname, '../../public/js/format.js')).href);
  assert.notEqual(zone('2027-01-15T12:00:00Z'), zone('2027-07-15T12:00:00Z'));
});

test('the clock of the phone is changed while the app is open', async t => {
  const { now, setServerTime } = await import('../../public/js/format.js?clock');
  const real = Date.now; t.after(() => { Date.now = real; }); let phone = 1_800_000_000_000; Date.now = () => phone;
  const server = phone + 5000; setServerTime(new Date(server)); assert.equal(now(), server);
  phone -= 600_000; assert.equal(now(), server, 'set back: time does not run backwards');
  setServerTime(new Date(server)); assert.equal(now(), server);
  // Forward and back again by less than a big jump: the next answer puts it right.
  phone += 20_000; now(); phone -= 20_000; now(); setServerTime(new Date(server)); assert.equal(now(), server);
  // A late answer never moves the time back.
  phone += 3000; setServerTime(new Date(server + 1000)); assert.equal(now(), server + 3000);
});
