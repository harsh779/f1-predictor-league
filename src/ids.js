'use strict';

/** The id somebody sent, as a number. Anything that is not a plain positive number becomes 0, which belongs to nobody. */
function idOf(value) {
    const id = typeof value === 'number' ? value : typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : 0;
    return Number.isSafeInteger(id) && id > 0 ? id : 0;
}

module.exports = { idOf };
