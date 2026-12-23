import { device } from './api.js';
import { serverTime, wall } from './format.js';

/**
 * Changes made on this device that may not have reached the server, each with its moment. They are shown on top of what
 * the server last said, and sent until an answer comes. Which of two devices was later is decided by the server alone
 * (src/changes.js): a device cannot know what the other one did.
 */
export function unsentChanges(key) {
  let memory = {}; // used when the browser does not let the app store anything
  let stored = true;
  // Read every time: an earlier copy of the same form can still be finishing a request.
  const all = () => (stored ? device.read(key) || {} : memory);
  const put = changes => {
    memory = changes;
    if (Object.keys(changes).length) stored = device.write(key, changes); else device.drop(key);
  };
  return {
    any: () => Object.keys(all()).length > 0,
    set(id, value) { put({ ...all(), [id]: { value: value || null, at: wall() } }); },
    /** The request body. Keep it for `arrived`. */
    toSend: () => Object.fromEntries(Object.entries(all()).map(([id, { value, at }]) => [id, { value, at: serverTime(at), key: at }])),
    /** These were answered. A choice made since then stays. */
    arrived(sent) { put(Object.fromEntries(Object.entries(all()).filter(([id, change]) => sent[id]?.key !== change.at))); },
    clear() { put({}); },
    over: values => ({ ...values, ...Object.fromEntries(Object.entries(all()).map(([id, change]) => [id, change.value || ''])) })
  };
}
