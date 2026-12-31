/** Safety rules of the live verify run. Pure functions, unit-tested in rules.test.js. */

/** Every test post, bookmark and tag carries this; clean-up deletes what matches it and nothing else. */
export const MARKER = 'raindrop-poster-verify';

/** Buffer modes a test may use. shareNow is deliberately absent: test posts must never be published. */
const ALLOWED_MODES = ['addToQueue', 'shareNext'];

export const isTestPost = (post) => !!post?.text?.includes(MARKER);

/**
 * Why a request of the app under test must not be sent, or null if it may.
 * @param {{method?: string, url: string, data?: any}} request
 * @param {{bookmarkIds?: string[]}} [run] the bookmarks this run created
 */
export function blockReason({ method = 'get', url, data }, { bookmarkIds = [] } = {}) {
    const { hostname, pathname } = new URL(url);

    if (hostname.endsWith('buffer.com')) {
        let body = data;
        try { if (typeof body === 'string') body = JSON.parse(body); } catch { /* refused below */ }
        if (typeof body?.query !== 'string') return 'unreadable Buffer request';
        if (!/\bmutation\b/.test(body.query)) return null;
        // Only the app's own shape: a single createPost whose input is passed as a variable
        const calls = body.query.match(/\w+\s*\(\s*input\s*:[^)]*/g) || [];
        if (calls.length !== 1 || !/^createPost\s*\(\s*input\s*:\s*\$input\s*$/.test(calls[0])) {
            return 'only the createPost mutation is allowed';
        }
        const input = body.variables?.input || {};
        if (!ALLOWED_MODES.includes(input.mode)) return `Buffer mode ${input.mode} is never allowed`;
        if (input.dueAt) return 'a test post must not set a due date';
        if (!isTestPost(input)) return 'post without the test marker';
        return null;
    }

    if (hostname === 'api.raindrop.io' && method.toLowerCase() !== 'get') {
        const id = pathname.match(/^\/rest\/v1\/raindrop\/(\d+)$/)?.[1];
        if (!id || !bookmarkIds.includes(id)) return 'write to a bookmark that is not part of this run';
        let body = data;
        try { if (typeof body === 'string') body = JSON.parse(body); } catch { /* refused below */ }
        const onlyTags = method.toLowerCase() === 'put' && Object.keys(body || {}).join() === 'tags';
        return onlyTags ? null : 'only the tags of a bookmark may change';
    }
    return null;
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** Minutes until Buffer could next publish from this channel's queue; Infinity if it can't. */
export function minutesToNextSlot({ timezone, isQueuePaused, postingSchedule }, now = new Date()) {
    if (isQueuePaused) return Infinity;
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map((p) => [p.type, p.value]));
    const nowMinutes = DAYS.indexOf(parts.weekday.toLowerCase()) * 1440 + Number(parts.hour) * 60 + Number(parts.minute);

    let next = Infinity;
    for (const { day, paused, times } of postingSchedule || []) {
        if (paused) continue;
        for (const time of times) {
            const [hour, minute] = time.split(':').map(Number);
            const slot = DAYS.indexOf(day) * 1440 + hour * 60 + minute;
            next = Math.min(next, (slot - nowMinutes + 7 * 1440) % (7 * 1440));
        }
    }
    return next;
}

/** Requests left in Buffer's tightest rate-limit window, or null if the headers don't say. */
export function remainingQuota(headers) {
    const windows = [...String(headers.ratelimit || '').matchAll(/\br=(\d+)/g)].map((m) => Number(m[1]));
    if (windows.length) return Math.min(...windows);
    const old = headers['x-ratelimit-remaining'];
    return old === undefined ? null : Number(old);
}

/** Real scheduled posts whose time changed, or that vanished although they weren't due yet. */
export function movedPosts(before, after, now = new Date()) {
    const times = new Map(after.map((p) => [p.id, Date.parse(p.dueAt)]));
    return before.filter((p) => Date.parse(p.dueAt) > now && times.get(p.id) !== Date.parse(p.dueAt));
}

/** Images the app uploaded, read from its log so that uploads of failed posts are found too. */
export const r2KeysIn = (log) =>
    [...new Set([...log.matchAll(/R2 → PUT (screenshots\/[0-9a-f-]+\.png)/g)].map((m) => m[1]))];

/** The channel of every post request the app sent, read from its log. */
export const createPostsIn = (log) => [...log.matchAll(/Buffer API → createPost channel=(\S+)/g)].map((m) => m[1]);

/** Names of the secrets whose value appears in the text. Never returns or prints a value. */
export const leakedSecrets = (text, secrets) => Object.entries(secrets)
    .filter(([, value]) => value?.length >= 8 && [value, encodeURIComponent(value)].some((v) => text.includes(v)))
    .map(([name]) => name);
