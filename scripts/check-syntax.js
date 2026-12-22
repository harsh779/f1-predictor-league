'use strict';

/** Parse every JavaScript file, so a broken file fails the build. */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = ['server.js', 'src', 'scripts', 'test', 'public'].flatMap(entry => {
    const full = path.join(root, entry);
    if (!fs.existsSync(full)) return [];
    return fs.statSync(full).isDirectory() ? fs.readdirSync(full, { recursive: true }).map(name => path.join(full, name)) : [full];
}).filter(file => /\.m?js$/.test(file));

let failed = 0;
for (const file of files) {
    const browserModule = file.includes(`${path.sep}public${path.sep}js${path.sep}`);
    try {
        if (browserModule) execFileSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(file), stdio: ['pipe', 'ignore', 'pipe'] });
        else execFileSync(process.execPath, ['--check', file], { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
        failed += 1;
        console.error(`${path.relative(root, file)}\n${error.stderr}`);
    }
}
console.log(`Checked ${files.length} files, ${failed} with errors`);
process.exitCode = failed ? 1 : 0;
