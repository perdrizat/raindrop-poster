/**
 * Loaded into the app under test with `node --import`. Stops requests that a verify run must never make,
 * whatever the app or the test does, and ends the app when the runner is gone.
 */
import axios from 'axios';
import { blockReason } from './rules.js';

const bookmarkIds = (process.env.VERIFY_BOOKMARK_IDS || '').split(',').filter(Boolean);

const check = (request) => {
    const reason = blockReason(request, { bookmarkIds });
    if (!reason) return;
    console.error(`[verify guard] BLOCKED ${request.method || 'get'} ${new URL(request.url).hostname}: ${reason}`);
    throw new Error(`Blocked by the verify guard: ${reason}`);
};

axios.interceptors.request.use((config) => {
    check({ method: config.method, url: axios.getUri(config), data: config.data });
    return config;
});

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
    check({ method: init.method || input.method, url: String(input.url || input), data: init.body });
    return realFetch(input, init);
};

// The runner holds the other end of stdin. If it dies, no further post may be created.
process.stdin.resume();
process.stdin.on('close', () => process.exit(1));
console.log('[verify guard] active');
