'use strict';

/**
 * Lays single changes over stored values. For every field the choice that was made last counts, not the request that
 * came last: a phone without a connection may send an old choice long after the laptop made a newer one.
 * `floor` is when the stored values were chosen as a whole. A clock that runs ahead cannot win over the present.
 */
function applyChanges({ values, times = {}, floor = 0, changes, now }) {
    // Every stored value gets its moment, so that the first single change does not leave the others without one.
    const next = { values: { ...values }, times: Object.fromEntries(Object.keys(values).map(field => [field, times[field] ?? floor])), applied: false };
    for (const [field, change] of Object.entries(changes)) {
        const at = Math.min(Number.isFinite(change?.at) ? change.at : now, now);
        if (at < (next.times[field] ?? floor)) continue;
        next.applied ||= next.values[field] !== change?.value || next.times[field] !== at;
        next.values[field] = change?.value;
        next.times[field] = at;
    }
    return next;
}

/** One after the other for the same key, so that two requests never both start from the old state. */
function inOrder() {
    const last = new Map();
    return (key, work) => {
        const turn = (last.get(key) || Promise.resolve()).then(work, work);
        last.set(key, turn);
        const clear = () => { if (last.get(key) === turn) last.delete(key); };
        turn.then(clear, clear);
        return turn;
    };
}

module.exports = { applyChanges, inOrder };
