'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..', 'public');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
const files = walk(ROOT).map(f => '/' + path.relative(ROOT, f)).filter(f => !f.endsWith('.DS_Store'));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('the offline shell lists every page file exactly once', () => {
  const shell = [...read('/sw.js').match(/const SHELL = \[([\s\S]*?)\]/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual([...shell].sort(), files.filter(f => !['/sw.js', '/js/package.json', '/fonts/OFL.txt'].includes(f) && !/^\/google\w+\.html$/.test(f)).sort()); // Google's proof of ownership is not a page
});
test('the first visit asks for every script at once, and for nothing from other servers', () => {
  const html = read('/index.html');
  assert.deepEqual([...html.matchAll(/modulepreload" href="([^"]+)"/g)].map(m => m[1]).sort(), files.filter(f => f.startsWith('/js/') && f.endsWith('.js') && f !== '/js/mode.js').sort());
  for (const page of ['/index.html', '/privacy.html', '/css/base.css', '/css/components.css', '/css/screens.css']) assert.doesNotMatch(read(page), /(?:src|href)="https?:[^"]*"[^>]*(?:stylesheet|script)|stylesheet" href="http|url\(http/, page);
});
test('pages never build markup from strings', () => {
  for (const f of files.filter(f => f.endsWith('.js'))) assert.doesNotMatch(read(f), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, f);
});
test('the shell has no inline scripts, handlers or styles, and allows zoom', () => {
  const html = read('/index.html');
  assert.doesNotMatch(html, /\son\w+=|\sstyle=|<style|user-scalable|maximum-scale/i);
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/i);
});
test('no season year is written into the page', () => {
  for (const f of files.filter(f => /\.(js|html|css|json)$/.test(f) && f !== '/js/format.js')) assert.doesNotMatch(read(f).replace(/unicode-range:[^;]+/g, '').replace(/Last changed on \d+ \w+ \d{4}/, ''), /\b202\d\b/, f);
});
test('every module import resolves to a real export', () => {
  for (const f of files.filter(f => f.startsWith('/js/') && f.endsWith('.js'))) {
    for (const [, names, from] of read(f).matchAll(/import \{([^}]+)\} from '([^']+)'/g)) {
      const target = read(path.posix.join(path.posix.dirname(f), from));
      for (const name of names.split(',').map(n => n.trim())) {
        assert.match(target, new RegExp(`export (?:async )?(?:const|function|class) ${name}\\b`), `${f} imports ${name}`);
        assert.ok(read(f).split(new RegExp(`\\b${name}\\b`)).length > 2, `${f} does not use ${name}`);
      }
    }
  }
});
