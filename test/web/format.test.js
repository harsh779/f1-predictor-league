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
