import { describe, it, expect } from 'vitest';
import {
    MARKER, blockReason, minutesToNextSlot, remainingQuota, movedPosts, isTestPost, r2KeysIn, createPostsIn, leakedSecrets,
} from './rules.js';

const BUFFER = 'https://api.buffer.com/';
const CREATE = 'mutation CreatePost($input: CreatePostInput!) { createPost(input: $input) { __typename } }';
const create = (input) => ({
    method: 'post', url: BUFFER,
    data: { query: CREATE, variables: { input: { channelId: 'c', text: `${MARKER}-1 hello`, schedulingType: 'automatic', ...input } } },
});

describe('blockReason — what the app under test may send', () => {
    it.each(['addToQueue', 'shareNext'])('allows a marked test post with mode %s', (mode) => {
        expect(blockReason(create({ mode }))).toBeNull();
        expect(blockReason(create({ mode, saveToDraft: true }))).toBeNull();
    });

    it.each(['shareNow', 'customScheduled', 'recommendedTime', undefined])('blocks mode %s', (mode) => {
        expect(blockReason(create({ mode }))).toMatch(/mode/);
    });

    it('blocks shareNow even as a draft, or as a serialized body', () => {
        expect(blockReason(create({ mode: 'shareNow', saveToDraft: true }))).toMatch(/mode/);
        const req = create({ mode: 'shareNow' });
        expect(blockReason({ ...req, data: JSON.stringify(req.data) })).toMatch(/mode/);
    });

    it('blocks a post without the test marker, or with its own due date', () => {
        expect(blockReason(create({ mode: 'addToQueue', text: 'a real post' }))).toMatch(/marker/);
        expect(blockReason(create({ mode: 'addToQueue', dueAt: '2030-01-01T00:00:00Z' }))).toMatch(/due/);
    });

    it('blocks every other Buffer mutation, inline arguments and unreadable bodies', () => {
        const post = (query) => ({ method: 'post', url: BUFFER, data: { query, variables: {} } });
        expect(blockReason(post('mutation { editPost(input: {}) { __typename } }'))).toMatch(/mutation/);
        expect(blockReason(post('mutation { createPost(input: {mode: shareNow}) { __typename } }'))).toBeTruthy();
        const two = create({ mode: 'addToQueue' });
        two.data.query = CREATE.replace('createPost', 'a: createPost(input: {mode: shareNow}) { __typename } createPost');
        expect(blockReason(two)).toBeTruthy();
        expect(blockReason({ method: 'post', url: BUFFER, data: 'nonsense' })).toBeTruthy();
    });

    it('allows Buffer reads', () => {
        expect(blockReason({ method: 'post', url: BUFFER, data: { query: 'query GetChannels { channels { id } }' } })).toBeNull();
    });

    it('allows Raindrop writes only to this run\'s bookmarks', () => {
        const put = (id) => ({ method: 'put', url: `https://api.raindrop.io/rest/v1/raindrop/${id}`, data: { tags: [] } });
        expect(blockReason(put(12), { bookmarkIds: ['12'] })).toBeNull();
        expect(blockReason(put(13), { bookmarkIds: ['12'] })).toMatch(/bookmark/);
        expect(blockReason(put(12))).toMatch(/bookmark/);
        expect(blockReason({ method: 'delete', url: 'https://api.raindrop.io/rest/v1/raindrops/0' }, { bookmarkIds: ['12'] })).toMatch(/bookmark/);
        expect(blockReason({ url: 'https://api.raindrop.io/rest/v1/tags' })).toBeNull();
    });

    it('allows only a bookmark\'s tags to be changed', () => {
        const send = (method, data) => blockReason({ method, url: 'https://api.raindrop.io/rest/v1/raindrop/12', data }, { bookmarkIds: ['12'] });
        expect(send('put', { tags: ['a'] })).toBeNull();
        expect(send('put', JSON.stringify({ tags: ['a'] }))).toBeNull();
        expect(send('put', { tags: ['a'], title: 'x' })).toMatch(/tags/);
        expect(send('put', { note: '' })).toMatch(/tags/);
        expect(send('put', undefined)).toMatch(/tags/);
        expect(send('delete')).toMatch(/tags/);
    });

    it('leaves other services alone', () => {
        expect(blockReason({ method: 'post', url: 'https://api.venice.ai/api/v1/chat/completions', data: {} })).toBeNull();
        expect(blockReason({ method: 'post', url: 'https://raindrop.io/oauth/access_token', data: {} })).toBeNull();
    });
});

describe('minutesToNextSlot', () => {
    // 2026-12-28 is a Monday; 09:50 in Zurich
    const now = new Date('2026-12-28T08:50:00Z');
    const channel = (extra) => ({
        timezone: 'Europe/Zurich', isQueuePaused: false,
        postingSchedule: [{ day: 'mon', paused: false, times: ['09:00', '10:00'] }], ...extra,
    });

    it('uses the channel\'s own timezone', () => {
        expect(minutesToNextSlot(channel(), now)).toBe(10);
        expect(minutesToNextSlot(channel({ timezone: 'UTC' }), now)).toBe(10); // 08:50 → 09:00
    });
    it('treats a slot in the current minute as due now', () => {
        expect(minutesToNextSlot(channel({ postingSchedule: [{ day: 'mon', paused: false, times: ['09:50'] }] }), now)).toBe(0);
    });
    it('looks ahead to later days and to the same day next week', () => {
        expect(minutesToNextSlot(channel({ postingSchedule: [{ day: 'tue', paused: false, times: ['09:50'] }] }), now)).toBe(1440);
        expect(minutesToNextSlot(channel({ postingSchedule: [{ day: 'mon', paused: false, times: ['09:49'] }] }), now)).toBe(7 * 1440 - 1);
    });
    it('is infinite for a paused queue, paused days or no slots', () => {
        expect(minutesToNextSlot(channel({ isQueuePaused: true }), now)).toBe(Infinity);
        expect(minutesToNextSlot(channel({ postingSchedule: [{ day: 'mon', paused: true, times: ['10:00'] }] }), now)).toBe(Infinity);
        expect(minutesToNextSlot(channel({ postingSchedule: [] }), now)).toBe(Infinity);
    });
});

describe('remainingQuota', () => {
    it('takes the tightest window from the RateLimit header', () => {
        expect(remainingQuota({ ratelimit: '"15m"; r=98; t=897, "24h"; r=41; t=86397, "30d"; r=2969; t=69' })).toBe(41);
    });
    it('falls back to the older header, else unknown', () => {
        expect(remainingQuota({ 'x-ratelimit-remaining': '7' })).toBe(7);
        expect(remainingQuota({})).toBeNull();
    });
});

it('movedPosts reports real posts whose time changed or that vanished before they were due', () => {
    const now = new Date('2026-01-01T12:00:00Z');
    const before = [{ id: 'a', dueAt: '2026-01-02T00:00:00Z' }, { id: 'b', dueAt: '2026-01-03T00:00:00Z' },
        { id: 'c', dueAt: '2026-01-04T00:00:00Z' }, { id: 'sent', dueAt: '2026-01-01T11:59:00Z' }];
    const after = [{ id: 'a', dueAt: '2026-01-02T00:00:00.000Z' }, { id: 'b', dueAt: '2026-01-05T00:00:00Z' }];
    expect(movedPosts(before, after, now).map((p) => p.id)).toEqual(['b', 'c']);
});

it('isTestPost only matches the marker', () => {
    expect(isTestPost({ text: `x ${MARKER}-abc y` })).toBe(true);
    expect(isTestPost({ text: 'Raindrop poster is nice' })).toBe(false);
    expect(isTestPost({})).toBe(false);
});

it('r2KeysIn finds uploads in the server log', () => {
    const k = 'screenshots/123e4567-e89b-42d3-a456-426614174000.png';
    expect(r2KeysIn(`x\nR2 → PUT ${k} (12KB)\nR2 → PUT ${k} (12KB)\nR2 → PUT other/file.png (1KB)`)).toEqual([k]);
});

describe('createPostsIn', () => {
    it('lists the channel of every post request in the log, repeated ones too', () => {
        const line = (c) => `Buffer API → createPost channel=${c} mode=addToQueue scheduling=automatic draft=true +image\n`;
        expect(createPostsIn(`started\n${line('a')}Buffer API ✓ channel=a postId=1\n${line('b')}${line('a')}`)).toEqual(['a', 'b', 'a']);
        expect(createPostsIn('')).toEqual([]);
    });
});

describe('leakedSecrets', () => {
    const secrets = { VENICE_API_KEY: 'aaaa/aaaa+aaaa', BUFFER_ACCESS_TOKEN: 'bbbbbbbbbbbb', EMPTY: null, SHORT: 'x' };
    it('names the keys that appear, but never their value', () => {
        expect(leakedSecrets('Bearer bbbbbbbbbbbb', secrets)).toEqual(['BUFFER_ACCESS_TOKEN']);
        expect(leakedSecrets('?key=aaaa%2Faaaa%2Baaaa', secrets)).toEqual(['VENICE_API_KEY']);
    });
    it('ignores missing values and ones too short to tell', () => {
        expect(leakedSecrets('x null undefined', secrets)).toEqual([]);
    });
});
