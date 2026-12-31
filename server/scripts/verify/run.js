/**
 * Live verification: drives the built app in Chrome against the real Raindrop, Venice, R2 and Buffer
 * accounts, with bookmarks and posts it creates and deletes itself. Never uses "Now".
 * How and when to use it: .claude/skills/verify/SKILL.md
 *
 *   run.js              full run
 *   run.js --ai-image   also generates an AI image (costs credits)
 *   run.js --setup      starts the app with the verify profile, to enter credentials once
 *   run.js --cleanup    only deletes leftovers of earlier runs
 */
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKER, createPostsIn, leakedSecrets, minutesToNextSlot, movedPosts } from './rules.js';
import { CHAR_LIMITS } from '../../../shared/platformLimits.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.resolve(HERE, '../..');
const ROOT = path.resolve(SERVER, '..');
const PROFILE = process.env.VERIFY_HOME
    || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local/state'), 'raindrop-poster-verify');
const JOURNAL = path.join(PROFILE, 'run.json');   // exists only while a run has something to clean up
const LOG = path.join(PROFILE, 'server.log');
const PORT = Number(process.env.VERIFY_PORT || 3002);
const APP = `http://localhost:${PORT}`;

/** No queued test post is created if a channel could publish within this time. */
const SLOT_MARGIN_MIN = 10;
const QUOTA_RESERVE = 60;
const MODES = [
    { mode: 'draft', button: 'Drafts', status: 'draft' },
    { mode: 'next', button: 'Next Available', status: 'scheduled', shareMode: 'addToQueue' },
    { mode: 'prioritize', button: 'Prioritize', status: 'scheduled', shareMode: 'shareNext' },
];
// A fixed revision, so the quote always exists
const ARTICLE = 'https://en.wikipedia.org/w/index.php?title=Drop_(liquid)&oldid=1392822943';
const QUOTE = 'A drop may form when liquid accumulates at the end of a tube or other surface boundary, producing a hanging drop called a pendant drop.';
const REQUIRED = ['RAINDROPIO_CLIENT_ID', 'RAINDROPIO_ACCESS_TOKEN', 'VENICE_API_KEY', 'BUFFER_ACCESS_TOKEN', 'BUFFER_PROFILE_ID',
    'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_PUBLIC_URL'];

const say = (text) => process.stdout.write(`${text}\n`);
// The shared services log every request; here only the checks matter
console.log = console.warn = console.error = () => { };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const args = process.argv.slice(2);

fs.mkdirSync(PROFILE, { recursive: true, mode: 0o700 });
// Only the profile's credentials count, not ones that happen to be exported in the shell
for (const key of [...REQUIRED, 'RAINDROPIO_CLIENT_SECRET']) delete process.env[key];
process.env.DATA_DIR = PROFILE;
const services = await import('./services.js');
const { getConfig, getSetting, closeDb } = await import('../../services/db.js');

let failures = 0;
const ok = (text) => say(`✓ ${text}`);
const warn = (text) => say(`~ ${text}`);
const fail = (text) => { failures++; say(`x ${text}`); };
const check = (condition, text, detail = '') => (condition ? ok(text) : fail(`${text}${detail && ` — ${detail}`}`));

const readLog = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '');

/** Keys and tokens that must stay on the server. Read again after the run, because Raindrop's tokens get renewed. */
const SECRETS = ['RAINDROPIO_CLIENT_SECRET', 'RAINDROPIO_ACCESS_TOKEN', 'RAINDROPIO_REFRESH_TOKEN', 'VENICE_API_KEY',
    'BUFFER_ACCESS_TOKEN', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'SESSION_SECRET'];
const readSecrets = async () => Object.fromEntries(await Promise.all(SECRETS.map(async (key) => [key, await getSetting(key)])));

const readJournal = () => { try { return JSON.parse(fs.readFileSync(JOURNAL, 'utf8')); } catch { return null; } };
const writeJournal = (run) => fs.writeFileSync(JOURNAL, JSON.stringify(run), { mode: 0o600 });

/** Deletes everything, retrying for a while: a leftover queued post would eventually be published. */
async function cleanUp(run, tries = 4) {
    let problems = [];
    for (let i = 0; i < tries; i++) {
        if (i) await sleep(5000 * i);
        problems = await services.sweep({ ...run, log: readLog() });
        if (!problems.length) break;
    }
    if (!problems.length) { fs.rmSync(JOURNAL, { force: true }); fs.rmSync(LOG, { force: true }); }
    return problems;
}

async function startApp(bookmarkIds = []) {
    if (await fetch(`${APP}/api/health`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`);
    const log = fs.openSync(LOG, 'a', 0o600);
    const app = spawn(process.execPath, ['--import', path.join(HERE, 'guard.js'), 'index.js'], {
        cwd: SERVER, stdio: ['pipe', log, log],
        env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), VERIFY_BOOKMARK_IDS: bookmarkIds.join(',') },
    });
    for (let i = 0; i < 60; i++) {
        await sleep(250);
        if (app.exitCode !== null) break;
        if (await fetch(`${APP}/api/health`).then((r) => r.ok, () => false)) {
            if (!fs.readFileSync(LOG, 'utf8').includes('[verify guard] active')) break;
            return app;
        }
    }
    app.kill('SIGKILL');
    throw new Error(`the app did not start with its guard, see ${LOG}`);
}

const stopApp = (app) => new Promise((resolve) => {
    if (!app || app.exitCode !== null || app.signalCode) return resolve();
    app.once('exit', resolve);
    app.stdin.end();   // the guard exits at once, so nothing more can be created
    setTimeout(() => app.kill('SIGKILL'), 3000).unref();
});

/** A separate process that cleans up if this one is killed. It learns that by losing the pipe. */
function startWatchdog() {
    const log = fs.openSync(path.join(PROFILE, 'watchdog.log'), 'w', 0o600);
    const dog = spawn(process.execPath, [fileURLToPath(import.meta.url), '--watchdog'], { detached: true, stdio: ['pipe', log, log] });
    dog.unref();
    return dog;
}

async function watchdog() {
    let message = '';
    for await (const chunk of process.stdin) message += chunk;
    const run = readJournal();
    if (message.includes('done') || !run) return;
    say(`${new Date().toISOString()} the runner died, cleaning up`);
    await sleep(3000);
    const problems = await cleanUp(run, 10);
    await sleep(20000);   // a request that was under way may have created a post since
    problems.push(...await services.sweep(run));
    say(problems.length ? `x ${problems.join('\nx ')}` : '✓ cleaned up');
}

async function assertNoSlotSoon() {
    const channels = (await services.getChannels()).filter((c) => !c.isDisconnected && !c.isLocked);
    const minutes = Math.min(...channels.map((c) => minutesToNextSlot(c)));
    if (minutes < SLOT_MARGIN_MIN) {
        throw new Error(`a channel can publish in ${minutes} min; run again in ${minutes + 1} min so that no test post can go out`);
    }
}

const until = async (what, fn, timeoutMs, everyMs = 1000) => {
    for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(everyMs)) {
        const value = await fn();
        if (value) return value;
    }
    throw new Error(`timed out after ${timeoutMs / 1000}s: ${what}`);
};

async function drive(page, run, shots, channelIds, limited) {
    const title = () => page.$eval('main h2', (h) => h.textContent.trim()).catch(() => null);
    const bodyHas = (text) => page.evaluate((t) => document.body.innerText.includes(t), text);

    await page.goto(`${APP}/queue`, { waitUntil: 'domcontentloaded' });
    await until('the queue to show the test bookmarks', async () => (await title())?.startsWith(MARKER), 30000);
    check(await bodyHas(`1 of ${MODES.length}`), 'the queue lists the test bookmarks');

    // Requests the app must refuse. They carry the marker and are drafts, in case it doesn't.
    const post = (text) => fetch(`${APP}/api/publish`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, targetChannels: channelIds, bufferMode: 'draft' }),
    });
    check((await post('')).status === 400, 'an empty post is refused');
    if (limited) check((await post(`${run.tag} ${'x'.repeat(600)}`)).status === 400, 'a post over the character limit is refused');

    const seen = new Set();
    for (const { mode, button, status, shareMode } of MODES) {
        const current = await title();
        const bookmark = run.titles[current];
        if (!bookmark || seen.has(current)) throw new Error(`expected a new test bookmark, but the page shows "${current}"`);
        seen.add(current);
        say(`\n${button}`);

        await page.waitForSelector('[aria-label="Select this proposal"]', { timeout: 120000 });
        ok('Venice wrote proposals');
        await page.click('[aria-label="Select this proposal"]');
        await page.waitForSelector('[data-testid="image-option-screenshot"] img', { timeout: 150000 });
        const image = await page.$eval('[data-testid="image-option-screenshot"] img', (i) => i.src);
        fs.writeFileSync(path.join(shots, `${mode}-capture.png`), Buffer.from(image.split(',')[1], 'base64'));
        ok('the quote screenshot was captured');

        if (args.includes('--ai-image') && seen.size === 1) {
            await page.click('[data-testid="image-option-ai"]');
            await page.waitForSelector('[data-testid="image-option-ai"] img', { timeout: 240000 });
            ok('Venice generated an image');
        }

        const text = `Automated test, please ignore. ${run.tag}-${mode}`;
        await page.focus('#post-editor');
        await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
        await page.keyboard.type(text);
        await page.screenshot({ path: path.join(shots, `${mode}-before.png`), fullPage: true });

        const original = await services.getBookmark(bookmark);
        const sentBefore = createPostsIn(readLog()).length;
        check(sentBefore === (seen.size - 1) * channelIds.length, 'nothing was sent before the button was pressed', `${sentBefore} post requests`);
        if (status === 'scheduled') await assertNoSlotSoon();
        const [response] = await Promise.all([
            page.waitForResponse((r) => r.url() === `${APP}/api/publish`, { timeout: 180000 }),
            page.evaluate((label) => [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === label).click(), button),
        ]);
        const result = await response.json();
        const ids = result.postedIds || [];
        run.postIds.push(...ids); writeJournal(run);

        // Look at the posts, then delete them before anything else happens
        const posts = await (ids.length ? services.getPostsById(ids) : Promise.resolve([])).catch((error) => {
            fail(`could not read the posts back: ${error.message}`);
            return [];
        });
        const undeleted = await services.deletePosts(ids);
        if (undeleted.length) throw new Error(`Buffer did not delete ${undeleted.length} post(s): ${undeleted[0]}`);
        run.postIds = run.postIds.filter((id) => !ids.includes(id)); writeJournal(run);
        check(ids.length === channelIds.length, `posts created on all ${channelIds.length} channel(s), then deleted`,
            result.error || result.partialErrors?.join('; ') || `${ids.length} created`);
        const sent = createPostsIn(readLog()).slice(sentBefore);
        check(sent.sort().join() === [...channelIds].sort().join(), 'one press sent one post per channel', `sent to ${sent.join(', ')}`);
        check(posts.every((p) => p.status === status), `Buffer has them as "${status}"`, posts.map((p) => p.status).join(', '));
        if (shareMode) check(posts.every((p) => p.shareMode === shareMode), `share mode is ${shareMode}`, posts.map((p) => p.shareMode).join(', '));
        check(posts.every((p) => p.text.includes(text)), 'the text arrived unchanged');
        check(posts.every((p) => p.assets.length === 1), 'each post has its image');

        await until('the result message', () => bodyHas('Dismiss'), 30000, 250);
        await page.screenshot({ path: path.join(shots, `${mode}-after.png`) });
        check(await bodyHas('Post published!') && !await bodyHas('Could not update tags'), 'the app reports success');
        const { tags, ...rest } = await services.getBookmark(bookmark);
        check(tags.includes(`${run.tag}_posted`) && !tags.includes(run.tag), 'the bookmark was retagged as posted', tags.join(', '));
        const changed = ['title', 'link', 'note', 'excerpt'].filter((field) => rest[field] !== original[field]);
        check(!changed.length, 'nothing else about the bookmark changed', changed.join(', '));

        await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Dismiss').click());
        const last = seen.size === MODES.length;
        const moved = await until('', async () => {
            const now = await title();
            return last ? bodyHas('Empty Queue') : now?.startsWith(MARKER) && !seen.has(now);
        }, 20000, 250).catch(() => false);
        check(moved, last ? 'Dismiss leaves an empty queue' : 'Dismiss moves on to the next bookmark', `still shows "${await title()}"`);
        if (!moved && !last) {   // keep testing the other modes
            await until('the next bookmark after a reload', async () => {
                await page.reload({ waitUntil: 'domcontentloaded' }); await sleep(3000);
                const now = await title();
                return now?.startsWith(MARKER) && !seen.has(now);
            }, 60000);
        }
    }
}

async function main() {
    const missing = [];
    for (const key of REQUIRED) if (!await getConfig(key)) missing.push(key);
    if (missing.length) throw new Error(`the verify profile is incomplete, run "pnpm verify --setup" first. Missing: ${missing.join(', ')}`);

    const old = readJournal();
    if (old && old.pid !== process.pid) {
        let alive = true;
        try { process.kill(old.pid, 0); } catch { alive = false; }
        if (alive) throw new Error(`another verify run is active (pid ${old.pid})`);
    }

    // --- Preparation ---
    const id = crypto.randomBytes(4).toString('hex');
    const run = { id, tag: `${MARKER}-${id}`, pid: process.pid, startedAt: new Date().toISOString(), postIds: old?.postIds || [], bookmarkIds: old?.bookmarkIds || [], titles: {} };
    const leftovers = await cleanUp(run);
    if (leftovers.length) throw new Error(`leftovers of an earlier run can't be removed: ${leftovers.join('; ')}`);
    run.postIds = []; run.bookmarkIds = [];

    const all = await services.getChannels();
    const channels = all.filter((c) => !c.isDisconnected && !c.isLocked);
    if (!channels.length) throw new Error('Buffer has no usable channel');
    if (channels.length < all.length) warn(`${all.length - channels.length} disconnected or locked channel(s) skipped`);
    await assertNoSlotSoon();
    const quota = services.bufferQuota();
    if (quota === null) warn('Buffer did not report its remaining quota');
    else if (quota < QUOTA_RESERVE) throw new Error(`only ${quota} Buffer requests left; ${QUOTA_RESERVE} are needed to be sure that clean-up works`);
    const queueBefore = await services.getPosts(['scheduled']);

    const shots = path.join(ROOT, '.tmp/verify', `${run.startedAt.slice(0, 16).replace(/[-:]/g, '')}-${id}`);
    fs.mkdirSync(shots, { recursive: true });
    fs.rmSync(LOG, { force: true });
    writeJournal(run);
    const dog = startWatchdog();
    let app, browser, interrupted;
    const secrets = [await readSecrets()];
    const answers = [];   // everything the app sent to the browser
    const stop = new Promise((_, reject) => {
        interrupted = () => reject(new Error('interrupted'));
        for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, interrupted);
    });

    // --- Run ---
    try {
        await Promise.race([stop, (async () => {
            const created = await services.createBookmarks(MODES.map(({ mode }, i) => ({
                link: `${ARTICLE}#${run.tag}-${i}`, title: `${run.tag} ${mode}`, note: QUOTE, tags: [run.tag],
            })));
            run.bookmarkIds = created.map((b) => String(b._id));
            run.titles = Object.fromEntries(created.map((b) => [b.title, String(b._id)]));
            writeJournal(run);
            await until('Raindrop to index the test bookmarks', async () => (await services.findByTag(run.tag)).length === MODES.length, 90000, 3000);

            app = await startApp(run.bookmarkIds);
            const saved = await fetch(`${APP}/api/system/configure`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ selectedTag: run.tag, bufferChannels: channels.map(({ id, service, name }) => ({ id, service, name })) }),
            });
            if (!saved.ok) throw new Error('could not configure the app');

            const { default: puppeteer } = await import('puppeteer');
            browser = await puppeteer.launch({ args: ['--no-sandbox'] });
            const page = await browser.newPage();
            await page.setViewport({ width: 1100, height: 1000 });
            page.on('response', (r) => { if (r.url().startsWith(APP)) answers.push(r.text().catch(() => '')); });
            page.on('pageerror', (error) => fail(`error in the page: ${error.message}`));
            await drive(page, run, shots, channels.map((c) => c.id), channels.some((c) => CHAR_LIMITS[c.service])).catch(async (error) => {
                await page.screenshot({ path: path.join(shots, 'failure.png'), fullPage: true }).catch(() => { });
                throw error;
            });
        })()]);
    } catch (error) {
        fail(error.message);
    } finally {
        // --- Clean-up ---
        await stopApp(app);
        const log = readLog();
        const blocked = log.match(/^\[verify guard\] BLOCKED.*$/gm);
        if (blocked) fail(`the app tried something forbidden: ${blocked.join('; ')}`);
        secrets.push(await readSecrets());
        const leaks = (text) => [...new Set(secrets.flatMap((s) => leakedSecrets(text, s)))];
        const inLog = leaks(log);
        const inBrowser = leaks((await Promise.all(answers)).join('\n'));
        check(!inLog.length, 'no key is in the server log', inLog.join(', '));
        check(!inBrowser.length, 'no key reached the browser', inBrowser.join(', '));
        if (failures && log && !inLog.length) fs.writeFileSync(path.join(shots, 'server.log'), log);
        say('\nClean-up');
        const problems = await cleanUp(run);
        problems.forEach(fail);
        if (!problems.length) {
            ok('no test posts, bookmarks or images are left');
            const moved = await services.getPosts(['scheduled']).then((after) => movedPosts(queueBefore, after), (e) => { fail(e.message); return []; });
            check(!moved.length, `your ${queueBefore.length} scheduled post(s) kept their times`, `changed: ${moved.map((p) => `${p.id} (was ${p.dueAt})`).join(', ')}`);
            dog.stdin.end('done');
        }
        // With problems left, the watchdog is not told "done", so it keeps trying after this process ends
        await browser?.close().catch(() => { });
    }
    say(`\n${failures ? `x ${failures} check(s) failed` : '✓ all checks passed'} — screenshots: ${path.relative(ROOT, shots)}`);
    if (services.bufferQuota() !== null) say(`Buffer requests left: ${services.bufferQuota()}`);
}

async function setup() {
    const app = await startApp();
    say(`The app runs with the verify profile (${PROFILE}). Nothing can be published from it.

1. In your Raindrop app settings (https://app.raindrop.io/settings/integrations), add this redirect URI:
   ${APP}/api/auth/raindropio/callback
2. Open ${APP}/setup, enter the credentials, save, then connect Raindrop.
3. Press Ctrl+C here.`);
    await new Promise((resolve) => { process.on('SIGINT', resolve); app.on('exit', resolve); });
    await stopApp(app);
}

try {
    if (args.includes('--watchdog')) await watchdog();
    else if (args.includes('--setup')) await setup();
    else if (args.includes('--cleanup')) {
        const problems = await cleanUp({ ...readJournal() });
        problems.forEach(fail);
        if (!problems.length) ok('no test posts, bookmarks or images are left');
    } else await main();
} catch (error) {
    fail(error.message);
}
await closeDb().catch(() => { });
process.exit(failures ? 1 : 0);
