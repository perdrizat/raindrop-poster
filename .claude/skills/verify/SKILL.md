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
   checks that the user's own scheduled posts kept their times.
3. Look at the images it lists under `.tmp/verify/`: the page before and after publishing, and each quote screenshot.
4. Then try to break your change. `pnpm verify` covers the standard path only, so exercise what you changed. If the case is worth
   keeping, add it to `server/scripts/verify/run.js`.

Depending on the change, also:

| Changed | Run |
|---|---|
| `screenshotService.js`, `highlighter.js`, `scraperService.js` | `pnpm test:e2e`, then look at every new image in `server/scripts/screenshots/`: quote fully highlighted, no popups, full page width, correct attribution |
| AI images (`venice.js`) | `pnpm verify --ai-image` (costs credits) |
| `Dockerfile`, native packages, Puppeteer | `pnpm build`, then `scripts/test-container.sh` (it also loads `sqlite3`); passing on the host proves nothing |

## When it stops

- **Profile incomplete:** the user runs `pnpm verify --setup` once and enters the credentials. Never ask for them or read them.
- **A slot is too close, or the Buffer quota is low:** wait as told. Don't lower the limits.
- **Clean-up failed:** the most urgent case, because a queued test post would be published at its slot. Run `pnpm verify --cleanup`
  until it passes. If it doesn't, tell the user at once to delete posts containing `raindrop-poster-verify` in Buffer.
- **The user's scheduled posts changed times:** tell the user which ones. Don't move them yourself.

Report what you ran, what it showed and what it can't cover: "Now" is only covered by unit tests, and real publishing by nobody.
