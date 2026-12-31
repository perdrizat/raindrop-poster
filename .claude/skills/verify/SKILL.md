---
name: verify
description: Prove that a change to Raindrop Poster works by running the built app in Chrome against the real Raindrop, Venice, R2 and Buffer accounts, with test data that is deleted again. Use after every change except docs-only ones, before pushing.
---

# Verify Raindrop Poster

**Never publish.** No test may use "Now" (`shareNow`), by any route: not in the UI, the API, a script or by hand. Nothing may reach
LinkedIn, Bluesky or any other network. Don't weaken `server/scripts/verify/guard.js` or `rules.js` to get a run through.

1. `pnpm check` must pass.
2. `pnpm verify` builds the client and drives the real app. It creates three bookmarks under a tag of its own, takes each through
   proposals, quote screenshot and publishing (Drafts, Next Available, Prioritize) on all connected Buffer channels, checks the posts
   in Buffer, deletes them at once, and checks the retagging and that Dismiss moves on. At the end it removes all test data and
   checks that no key leaked and that the user's own scheduled posts kept their times.
3. Look at the images it lists under `.tmp/verify/`: the page before and after publishing, and each quote screenshot.
4. Then try to break your change. `pnpm verify` covers the standard path only, so exercise what you changed. If the case is worth
   keeping, add it to `server/scripts/verify/run.js`.

Depending on the change, also:

| Changed | Run |
|---|---|
| `screenshotService.js`, `highlighter.js`, `scraperService.js` | `pnpm test:e2e`, then look at every new image in `server/scripts/screenshots/`: quote fully highlighted, no popups, full page width, correct attribution |
| AI images (`venice.js`) | `pnpm verify --ai-image` (costs credits) |
| `Dockerfile`, `docker/`, native packages, Puppeteer | `pnpm build`, then `scripts/test-container.sh` (it also loads `sqlite3`); passing on the host proves nothing |

## What proves the principles

P1 to P7 and T6 are in `docs/SECURITY.md`. If your change touches one that the run doesn't cover, show in another way that it still holds.

| | Covered by |
|---|---|
| **P1** only on a press | The run: no post request before the press. Unit tests: an unclear mode becomes a draft |
| **P2** one post per press | The run: one request per channel. Not a second press, or an unclear answer from Buffer |
| **P3** limits on costs | Unit tests for the rate limit. Not the run |
| **P4** public addresses only | `scripts/test-container.sh`. Not the run, which starts the app without the container |
| **P5** outside text is data | Not the run. Try a title, quote and proposal with HTML in them |
| **P6** only the app's own page | Not the run. Try the request from a page on another address |
| **P7** keys stay on the server | The run: searches the server log and everything the browser received |
| **T6** only tags change | The run: compares title, link and notes. The guard blocks other changes |

## When it stops

- **Profile incomplete:** the user runs `pnpm verify --setup` once and enters the credentials. Never ask for them or read them.
- **A slot is too close, or the Buffer quota is low:** wait as told. Don't lower the limits.
- **Clean-up failed:** the most urgent case, because a queued test post would be published at its slot. Run `pnpm verify --cleanup`
  until it passes. If it doesn't, tell the user at once to delete posts containing `raindrop-poster-verify` in Buffer.
- **A key is in the log or reached the browser:** the check names it, never its value. Don't open or copy the log. Tell the user, who
  decides whether to replace the key.
- **The user's scheduled posts changed times:** tell the user which ones. Don't move them yourself.

Report what you ran, what it showed and what it can't cover: "Now" is only covered by unit tests, and real publishing by nobody.
