'use strict';

/**
 * Refresh src/data/driver-careers.json from the driver pages of formula1.com for
 * every driver of a season. Run it once before a season starts:
 *
 *   node scripts/update-careers.js 2027
 */
const fs = require('fs');
const path = require('path');
const { loadSeasonFile } = require('../src/config');
const { normalizeName } = require('../src/rules');

const FILE = path.join(__dirname, '..', 'src', 'data', 'driver-careers.json');
const text = html => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, '\n').split('\n').map(line => line.trim()).filter(Boolean);

function parseCareer(html) {
    const lines = text(html);
    const start = lines.indexOf('Career Stats');
    if (start < 0) throw new Error('no career statistics on the page');
    const after = label => {
        const index = lines.findIndex((line, position) => position > start && line.toLowerCase() === label);
        return index < 0 ? null : lines[index + 1];
    };
    const count = label => { const value = Number(after(label)); return Number.isInteger(value) ? value : null; };
    const best = after('highest race finish') || '';
    const born = after('date of birth')?.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    const facts = {
        dob: born ? `${born[3]}-${born[2]}-${born[1]}` : null,
        championships: count('world championships'), wins: best.startsWith('1 ') ? Number(best.match(/x\s*(\d+)/)?.[1] || 1) : 0,
        podiums: count('podiums'), poles: count('pole positions'), races: count('grands prix entered')
    };
    const missing = Object.entries(facts).filter(([, value]) => value === null).map(([name]) => name);
    if (missing.length) throw new Error(`could not read ${missing.join(', ')}`);
    return facts;
}

async function main() {
    const season = Number(process.argv[2]);
    const { teams } = loadSeasonFile(season);
    const { drivers: known } = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const drivers = { ...known }; // drivers of earlier seasons stay available for old results
    for (const { name } of teams.flatMap(team => team.drivers)) {
        const response = await fetch(`https://www.formula1.com/en/drivers/${normalizeName(name).replace(/ /g, '-')}`, { signal: AbortSignal.timeout(20_000) });
        if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
        try {
            const facts = parseCareer(await response.text());
            const { nationality = null, debut = null } = known[name] || {};
            drivers[name] = { nationality, debut: debut || (facts.races ? null : season), ...facts, rookie: facts.races === 0 };
        } catch (error) {
            throw new Error(`${name}: ${error.message}`);
        }
    }
    fs.writeFileSync(FILE, `${JSON.stringify({ as_of: new Date().toISOString().slice(0, 7), source: 'https://www.formula1.com/en/drivers', drivers }, null, 1)}\n`);
    console.log(`Updated the drivers of ${season}. Check nationality and debut of new ones.`);
}

if (require.main === module) main().catch(error => { console.error(`Nothing was changed. ${error.message}`); process.exitCode = 1; });

module.exports = { parseCareer };
