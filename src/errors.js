'use strict';

/** An error that is safe to show to the person who made the request. */
class AppError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

module.exports = { AppError };
