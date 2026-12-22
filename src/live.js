'use strict';

const axios = require('axios');
const { StringDecoder } = require('string_decoder');
const { leanSections, createBoardEncoder } = require('./live-board');
const { createSharedCache } = require('./shared-cache');
const { nextSessionOf } = require('./calendar');
const { normalizeName } = require('./rules');

const STATIC_BASE = 'https://livetiming.formula1.com/static/';
const MINUTE = 60_000;
const QUIET_SECONDS = 15;
/** How soon a viewer asks again. The more people watch, the longer, so that the free data of the busiest month is enough. */
const PACE = [[30, 2000], [60, 3000], [Infinity, 5000]];

const number = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

function proxiedAudio(url) {
    return typeof url === 'string' && url.startsWith(STATIC_BASE) ? `/api/live/radio-audio?path=${encodeURIComponent(url.slice(STATIC_BASE.length))}` : null;
}

function normalizeRadio(payload) {
    return (Array.isArray(payload?.messages) ? payload.messages : []).filter(Boolean)
        .map(message => ({ ...message, audio_url: proxiedAudio(message.audio_url) })).slice(0, 60);
}

/** F1 reports wind in metres per second. */
function normalizeLiveWeather(raw, observedAt) {
    const airTemp = number(raw?.AirTemp);
    if (airTemp === null) return null;
    const wind = number(raw.WindSpeed);
    return {
        source: 'live', airTemp, trackTemp: number(raw.TrackTemp), humidity: number(raw.Humidity),
        windKmh: wind === null ? null : Math.round(wind * 3.6 * 10) / 10, raining: number(raw.Rainfall) > 0, observedAt: observedAt || null
    };
}

const decode = text => String(text).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const httpsUrl = value => (/^https:\/\//i.test(value || '') ? value : null);

function parseNews(xml) {
    return [...String(xml).matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].slice(0, 6).map(([, item]) => {
        const tag = name => decode(item.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i'))?.[1] || '');
        const image = decode(item.match(/<(?:media:thumbnail|media:content|enclosure)\b[^>]*\burl="([^"]+)"/i)?.[1] || '');
        return { title: tag('title'), link: httpsUrl(tag('link')), pubDate: tag('pubDate'), thumbnail: httpsUrl(image) };
    }).filter(item => item.title && item.link);
}

/** Only what the driver view shows, once per update: speed, gear, revs and pedals. */
function leanTelemetry(send) {
    const decoder = new StringDecoder('utf8');
    let rest = '';
    return chunk => {
        const events = (rest + decoder.write(chunk)).split('\n\n');
        rest = events.pop();
        for (const event of events) {
            const line = event.split('\n').find(text => text.startsWith('data:'));
            if (!line) continue;
            try {
                const { telemetry } = JSON.parse(line.slice(5));
                if (!telemetry) continue;
                const { speed, gear, rpm, throttle, brake } = telemetry;
                send(`data: ${JSON.stringify({ speed, gear, rpm, throttle, brake })}\n\n`);
            } catch { /* skip a broken update */ }
        }
    };
}

/** One upstream telemetry stream per driver, shared by everyone watching that driver. */
function createStreamHub(api) {
    const channels = new Map();

    function close(key) {
        const channel = channels.get(key);
        channels.delete(key);
        channel?.abort.abort();
        channel?.listeners.forEach(res => res.end());
    }

    return function subscribe(driver, req, res) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write(': connected\n\n');
        let channel = channels.get(driver);
        if (!channel) {
            channel = { abort: new AbortController(), listeners: new Set() };
            channels.set(driver, channel);
            const isCurrent = () => channels.get(driver) === channel;
            api.openStream(`/telemetry/stream/${driver}`, channel.abort.signal).then(stream => {
                stream.on('data', leanTelemetry(text => channel.listeners.forEach(listener => listener.write(text))));
                stream.on('end', () => isCurrent() && close(driver));
                stream.on('error', () => isCurrent() && close(driver));
            }).catch(() => isCurrent() && close(driver));
        }
        channel.listeners.add(res);
        req.on('close', () => {
            channel.listeners.delete(res);
            if (!channel.listeners.size && channels.get(driver) === channel) close(driver);
        });
    };
}

function createLive({ api, calendar, careers, http = axios, now = Date.now }) {
    const cache = createSharedCache({ now });

    async function forecast(race) {
        if (race.lat === null || race.lon === null) return null;
        const { value } = await cache.get(`forecast:${race.slug}`, { ttlMs: 15 * MINUTE, staleMs: 60 * MINUTE }, () =>
            http.get('https://api.open-meteo.com/v1/forecast', {
                params: { latitude: race.lat, longitude: race.lon, current: 'temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation' }, timeout: 8000
            }).then(response => response.data.current));
        return {
            source: 'forecast', airTemp: number(value.temperature_2m), trackTemp: null, humidity: number(value.relative_humidity_2m),
            windKmh: number(value.wind_speed_10m), raining: number(value.precipitation) > 0, observedAt: `${value.time}Z`
        };
    }

    const seen = new Map(); // account → last asked
    function pace(live, race) {
        const at = now();
        if (!live) {
            // Around a session everybody waits for the start.
            const soon = Object.values(race?.sessions || {}).filter(Boolean).some(time => at > Date.parse(time) - 10 * MINUTE && at < Date.parse(time) + 150 * MINUTE);
            return soon ? 10_000 : MINUTE;
        }
        for (const [account, last] of seen) if (at - last > 30_000) seen.delete(account);
        return PACE.find(([most]) => seen.size <= most)[1];
    }

    async function buildBoard() {
        // One failed request must not hold the board back, so the next one tries again at once.
        const quick = { staleMs: 2 * MINUTE, restMs: 1000, timeout: 3000 };
        let late = false; // an older copy had to be used
        const read = (path, ttlMs) => api.read(path, { ttlMs, ...quick }).then(answer => { late ||= answer.stale && path === '/timing'; return answer.value; }, () => { late ||= path === '/timing'; return null; });
        const [status, { race, seasonComplete }] = await Promise.all([api.read('/status', { ttlMs: 1000, ...quick }).then(answer => { late ||= answer.stale; return answer.value; }), calendar.current()]);
        const live = Boolean(status.live);
        // Between sessions nothing changes, so the slower parts are not requested at all.
        const [timing, raceControl, pits, radio, weather] = live
            ? await Promise.all([read('/timing', 1000), read('/race-control', 8000), read('/pits', 8000), read('/team-radio', 15_000), read('/weather', 30_000)])
            : [];
        const silent = live ? Math.floor((now() - Date.parse(status.last_update)) / 1000) : 0;
        const next = seasonComplete ? null : nextSessionOf(race, now());
        return {
            live, stale: Boolean(status.stale) || late, nextMs: pace(live, race), silentSeconds: silent >= QUIET_SECONDS ? silent - (silent % 5) : null, fetchedAt: new Date(now()).toISOString(), nextSession: next,
            status: { session: status.session || null, track_status: status.track_status || null, lap_count: status.lap_count || null },
            ...leanSections({ timing, raceControl, pits, radio: normalizeRadio(radio) }),
            weather: normalizeLiveWeather(weather, status.last_update)
        };
    }

    let delayed = {};
    return {
        encodeBoard: createBoardEncoder(),
        watching: account => { if (account) seen.set(account, now()); },
        /** Everything the Live screen needs, built once for all viewers. */
        async board() {
            const answer = await cache.get('board', { ttlMs: 1000, staleMs: 2 * MINUTE, restMs: 1000 }, buildBoard);
            if (!answer.stale) return answer.value;
            if (delayed.from !== answer.value) delayed = { from: answer.value, board: { ...answer.value, stale: true } };
            return delayed.board;
        },
        async weather() {
            const status = await api.read('/status', { ttlMs: 30_000 }).then(answer => answer.value, () => null);
            if (status?.live) {
                const live = normalizeLiveWeather(await api.read('/weather', { ttlMs: 30_000 }).then(answer => answer.value, () => null), status.last_update);
                if (live) return live;
            }
            return forecast((await calendar.current()).race);
        },
        news: () => cache.get('news', { ttlMs: 10 * MINUTE, staleMs: 24 * 60 * MINUTE }, async () => {
            const { data } = await http.get('https://www.motorsport.com/rss/f1/news/', { timeout: 10_000, responseType: 'text' });
            const items = parseNews(data);
            if (!items.length) throw new Error('news feed was empty');
            return items;
        }).then(answer => answer.value),
        async driverStats(name) {
            const wanted = normalizeName(name);
            const career = Object.entries(careers.drivers).find(([driver]) => normalizeName(driver) === wanted);
            const drivers = await api.read('/drivers', { ttlMs: 60 * MINUTE, staleMs: 24 * 60 * MINUTE }).then(answer => answer.value, () => []);
            const info = (Array.isArray(drivers) ? drivers : []).find(driver => normalizeName(driver.name) === wanted);
            if (!career && !info) return null;
            const facts = career?.[1] || {};
            return {
                name: career?.[0] || info.name, number: info?.driver_number || null, team: info?.team || null, teamColour: info?.team_colour || null,
                headshot: httpsUrl(info?.headshot_url), nationality: facts.nationality || null, dateOfBirth: facts.dob || null,
                championships: facts.championships ?? null, wins: facts.wins ?? null, podiums: facts.podiums ?? null, poles: facts.poles ?? null,
                totalRaces: facts.races ?? null, debut: facts.debut ?? null, rookie: Boolean(facts.rookie), asOf: career ? careers.as_of : null
            };
        },
        openAudio: path => http.get(STATIC_BASE + path, { responseType: 'stream', timeout: 15_000 }),
        subscribe: createStreamHub(api)
    };
}

module.exports = { createLive, parseNews, normalizeLiveWeather };
