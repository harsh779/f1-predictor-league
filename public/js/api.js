// One place for requests, errors and last-known data.
const STORE = 'league:last:';
const TIMEOUT_MS = 20000;

export class ApiError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
  get offline() { return this.status === 0; }
}

/** What this device keeps. Storage can be switched off, broken or full, and nothing on a screen may stop because of that. */
export const device = {
  read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  write(key, value) {
    const put = () => localStorage.setItem(key, JSON.stringify(value));
    try { put(); return true; } catch { /* full, or switched off */ }
    device.clear(STORE); // copies of answers can be fetched again, so they make room
    try { put(); return true; } catch { return false; }
  },
  drop(key) { try { localStorage.removeItem(key); } catch { /* storage is off */ } },
  clear(start) { try { Object.keys(localStorage).filter(key => key.startsWith(start)).forEach(key => localStorage.removeItem(key)); } catch { /* storage is off */ } }
};

export const events = new EventTarget();

// Which answers on the current screen are old copies, and how old.
const stale = new Map();

function announceStale() {
  events.dispatchEvent(new CustomEvent('connection', { detail: { ok: stale.size === 0, since: stale.size ? Math.min(...stale.values()) : null } }));
}

/** A new screen starts without old copies. */
export function forgetStale() {
  if (!stale.size) return;
  stale.clear();
  announceStale();
}

async function request(path, { method = 'GET', body, signal, keepalive, timeoutMs = TIMEOUT_MS } = {}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  let response;
  try {
    response = await fetch(path, {
      method, keepalive,
      credentials: 'same-origin',
      headers: body === undefined ? { Accept: 'application/json' }
        : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('You appear to be offline, or the server cannot be reached.', { code: 'NETWORK' });
  }

  const isJson = (response.headers.get('content-type') || '').includes('application/json');
  const payload = isJson ? await response.json().catch(() => null) : null;
  if (response.ok && isJson) return payload;
  if (response.status === 401) events.dispatchEvent(new Event('signed-out'));
  throw new ApiError(
    payload?.message || payload?.error || 'The server had a problem. Please try again.',
    { status: response.status || 500, code: payload?.code || null }
  );
}

export const post = (path, body = {}, options = {}) => request(path, { ...options, method: 'POST', body });

/** Plain GET. Use for data that is only useful when fresh. */
export async function get(path, options = {}) {
  const data = await request(path, options);
  if (stale.delete(path)) announceStale();
  return data;
}

/**
 * GET that remembers its last answer and falls back to it when the server is
 * unreachable. `isStale` tells the caller that the answer is an old copy.
 */
export async function getWithAge(path, { saved = false, ...options } = {}) {
  if (saved) { // only what this device has, without asking the server
    const copy = readSaved(path);
    if (!copy) throw new ApiError('Nothing saved yet.', { code: 'NOT_SAVED' });
    return { data: copy.data, isStale: true };
  }
  try {
    const data = await get(path, options);
    remember(path, data);
    return { data, isStale: false };
  } catch (error) {
    if (!(error instanceof ApiError) || (error.status > 0 && error.status < 500)) throw error;
    const saved = readSaved(path);
    if (!saved) throw error;
    stale.set(path, saved.at);
    announceStale();
    return { data: saved.data, isStale: true };
  }
}

export const getSaved = async (path, options) => (await getWithAge(path, options)).data;

export function remember(path, data) {
  device.write(STORE + path, { at: Date.now(), data });
}

export function readSaved(path) {
  return device.read(STORE + path);
}

/** Clears saved answers. Unsent drafts are kept unless the player signs out on purpose. */
export function forgetSaved({ drafts = false } = {}) {
  device.clear(drafts ? 'league:' : STORE);
}

export async function download(path, fallbackName) {
  const response = await fetch(path, { credentials: 'same-origin' });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(payload?.message || payload?.error || 'Download failed.', { status: response.status });
  }
  const name = /filename="?([^";]+)"?/i.exec(response.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
