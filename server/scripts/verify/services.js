/**
 * The runner's own access to the real services: prepares test data, inspects it and deletes it.
 * Import only after DATA_DIR points at the verify profile.
 */
import axios from 'axios';
import { getConfig, getUncleanedImages, removePostImage } from '../../services/db.js';
import { withTokenRefresh } from '../../services/raindropAuth.js';
import { bufferGraphql } from '../../services/bufferService.js';
import { deleteImage } from '../../services/imageHostService.js';
import { MARKER, isTestPost, r2KeysIn, remainingQuota } from './rules.js';

let quota = null;
axios.interceptors.response.use((response) => {
    if (response.config.url.includes('buffer.com')) quota = remainingQuota(response.headers) ?? quota;
    return response;
});
export const bufferQuota = () => quota;

// --- Buffer ---

async function buffer(query, variables) {
    const body = await bufferGraphql(await getConfig('BUFFER_ACCESS_TOKEN'), query, variables);
    if (body.errors) throw new Error(`Buffer: ${body.errors[0].message}`);
    return body.data;
}

export async function getChannels() {
    const data = await buffer(`query Channels($input: ChannelsInput!) { channels(input: $input) {
        id service name timezone isDisconnected isLocked isQueuePaused postingSchedule { day paused times }
    } }`, { input: { organizationId: await getConfig('BUFFER_PROFILE_ID') } });
    return data.channels;
}

/** All posts with one of these statuses, optionally only those created or due since `startDate`. */
export async function getPosts(status, startDate) {
    const organizationId = await getConfig('BUFFER_PROFILE_ID');
    const posts = [];
    let after = null;
    do {
        const { posts: page } = await buffer(`query Posts($input: PostsInput!, $after: String) {
            posts(first: 50, after: $after, input: $input) {
                edges { node { id text status dueAt } } pageInfo { hasNextPage endCursor }
            } }`, { after, input: { organizationId, filter: { status, ...(startDate && { startDate }) } } });
        posts.push(...(page.edges || []).map((e) => e.node));
        after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after);
    return posts;
}

/** One request for all ids, to save quota. */
export async function getPostsById(ids) {
    const data = await buffer(
        `query ById(${ids.map((_, i) => `$i${i}: PostInput!`).join(', ')}) { ${ids.map((_, i) =>
            `p${i}: post(input: $i${i}) { id text status shareMode dueAt channelId assets { __typename } }`).join(' ')} }`,
        Object.fromEntries(ids.map((id, i) => [`i${i}`, { id }])));
    return Object.values(data);
}

/** Deletes posts in one request; returns the messages of those that failed. */
export async function deletePosts(ids) {
    if (!ids.length) return [];
    const data = await buffer(
        `mutation Delete(${ids.map((_, i) => `$i${i}: DeletePostInput!`).join(', ')}) { ${ids.map((_, i) =>
            `d${i}: deletePost(input: $i${i}) { __typename ... on MutationError { message } }`).join(' ')} }`,
        Object.fromEntries(ids.map((id, i) => [`i${i}`, { id }])));
    return Object.values(data).filter((r) => r.__typename !== 'DeletePostSuccess').map((r) => r.message || r.__typename);
}

// --- Raindrop ---

const raindrop = (method, path, data) => withTokenRefresh(async (token) => (await axios({
    method, url: `https://api.raindrop.io/rest/v1${path}`, data, timeout: 15000,
    headers: { Authorization: `Bearer ${token}` },
})).data, null);

export const createBookmarks = async (items) => (await raindrop('post', '/raindrops', { items })).items;
export const getBookmark = async (id) => (await raindrop('get', `/raindrop/${id}`)).item;
export const findByTag = async (tag) =>
    (await raindrop('get', `/raindrops/0?search=${encodeURIComponent(JSON.stringify([{ key: 'tag', val: tag }]))}`)).items;

const TRASH = -99;
async function deleteBookmarks(ids) {
    const search = `/raindrops/%C?perpage=50&search=${encodeURIComponent(MARKER)}`;
    const marked = async (collection) => (await raindrop('get', search.replace('%C', collection))).items
        .filter((b) => b.title?.startsWith(MARKER)).map((b) => String(b._id));
    const gone = (error) => { if (error.response?.status !== 404) throw error; };
    // The first delete moves a bookmark to the trash, the second one removes it for good
    for (const id of new Set([...ids, ...await marked(0)])) await raindrop('delete', `/raindrop/${id}`).catch(gone);
    for (const id of new Set([...ids, ...await marked(TRASH)])) await raindrop('delete', `/raindrop/${id}`).catch(gone);
    for (const id of ids) {
        const left = await getBookmark(id).catch(gone);
        if (left && left.collection?.$id !== TRASH) throw new Error(`bookmark ${id} still exists`);
    }
}

// --- Clean-up ---

/**
 * Deletes everything test runs left behind, found by marker as well as by id. Safe to repeat.
 * Buffer comes first and doesn't depend on the rest. Returns the problems that remain.
 */
export async function sweep({ postIds = [], bookmarkIds = [], log = '', startedAt } = {}) {
    const problems = [];
    const attempt = async (what, fn) => {
        try { await fn(); } catch (error) { problems.push(`${what}: ${error.response?.status || ''} ${error.message}`.trim()); }
    };
    const pending = ['draft', 'needs_approval', 'scheduled', 'sending', 'error'];

    await attempt('Buffer clean-up', async () => {
        const leftovers = (await getPosts(pending)).filter(isTestPost).map((p) => p.id);
        const ids = [...new Set([...postIds, ...leftovers])];
        // If the batch is refused as a whole, one bad id must not protect the others
        await deletePosts(ids).catch(async () => {
            for (const id of ids) await deletePosts([id]).catch(() => { });
        });
        const left = (await getPosts(pending)).filter((p) => isTestPost(p) || postIds.includes(p.id));
        if (left.length) throw new Error(`${left.length} test post(s) still in Buffer: ${left.map((p) => p.id).join(', ')}`);
    });
    if (startedAt) {
        await attempt('Check for published posts', async () => {
            const sent = (await getPosts(['sent'], startedAt)).filter(isTestPost);
            if (sent.length) throw new Error(`TEST POSTS WERE PUBLISHED, delete them on the network: ${sent.map((p) => p.id).join(', ')}`);
        });
    }
    await attempt('Raindrop clean-up', () => deleteBookmarks(bookmarkIds.map(String)));
    await attempt('R2 clean-up', async () => {
        const tracked = await getUncleanedImages();
        for (const key of new Set([...r2KeysIn(log), ...tracked.map((i) => i.r2_key)])) await deleteImage(key);
        for (const image of tracked) await removePostImage(image.post_id);
    });
    return problems;
}
