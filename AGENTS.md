# Raindrop Poster

<!-- For agents. Short and specific to this repo: only what the code doesn't show. Setup for people is in CONTRIBUTING.md. -->

React client (`client/`) and Express server (`server/`) that turn Raindrop bookmarks into Buffer posts. pnpm workspace; `shared/` holds
code both sides import. It runs as one Docker container, which the user deploys.

Read these before you change what they cover, and update them in the same pull request:

- [docs/PRODUCT.md](docs/PRODUCT.md): who it's for, the workflow, what we don't build, principles for unclear cases
- [docs/DESIGN.md](docs/DESIGN.md): colors, building blocks, behavior, accessibility, wording
- [docs/SECURITY.md](docs/SECURITY.md): what could go wrong, what we accept, numbered principles and decisions

## Commands

- Check (run before every commit): `pnpm check` (lint, unit tests, dependency audit)
- Run: `pnpm dev` (client on :5173, server on :3001)
- Verify a change in the real thing: `.claude/skills/verify/SKILL.md`
- Screenshot suite against real websites: `pnpm test:e2e`

## Never

- **Never publish with "Now"** in a test or by hand, and never let a test post reach a social network.
- Never delete anything in `server/scripts/screenshots/`. The user compares captures across runs.
- Never use `npm install` or `npx`: they bypass the 7-day rule in `pnpm-workspace.yaml`.

## Conventions

- **API contracts:** `fixtures/apiContracts.js` is shared by server tests and client mocks. Change a response shape and its fixture
  together. Add a fixture when another endpoint drifts.
- **Coverage floors** are in the vitest configs. Add tests; don't lower a floor.
- **Screenshots:** every URL that fails in production becomes a `TEST_CASES` entry in `server/services/screenshot-e2e.test.js`. That is
  the only screenshot suite; don't start another.
- **Credentials** are entered in the Setup page and stored in SQLite. Read them with `getConfig` (environment first, then SQLite).
- **Dates** travel as ISO strings. Locale formats are ambiguous.
- **Character limits** (`shared/platformLimits.js`) count the post, two line breaks and the URL, which counts as 23 characters where the
  network shortens links. The quote and author appear only in the image and don't count.
- **Images** stay local until publishing, then go to R2, and are deleted there once Buffer has sent the post.
- **No login, on purpose.** Don't add one to single routes, see [docs/SECURITY.md](docs/SECURITY.md#decisions).
- **New routes:** what costs credits or opens a page goes behind `expensiveRouteLimiter`. An address from outside goes through
  `assertPublicHttpUrl` first. What changes something is never a `GET`. Errors are logged; the browser gets a general message.

## Watch out for

- **Node:** stay on 24, the major version in the Puppeteer image, so that development, CI and production match. Move all of them together
  when that image does. Node 26 itself works (checked 2026-12-30 with 26.15.1).
- **Puppeteer:** the image tag in the `Dockerfile` and the `puppeteer` package must be the same version, or Chrome isn't found.
- **Container start:** `docker/entrypoint.sh` sets the firewall as root, then runs the app as `pptruser` without any rights. If the app has to
  reach something new on the local network, or write outside `/app/data`, it fails there but not with `pnpm dev`. After changes to the
  `Dockerfile` or the script, run `scripts/test-container.sh`.
- **`sqlite3` stays on 5.x:** 6.x needs glibc 2.38, which the Puppeteer image doesn't have (last checked with 26.3.0). It passes every
  test on the host and crashes in the container. CI's `container` job is the check that counts for native packages.
- **`overrides` in `pnpm-workspace.yaml`** each say why they exist and when they can go. Check them on every dependency update.

## Releases (only when the user asks)

- At most one version bump a day: `pnpm release`, then `pnpm build`. Later fixes that day keep the version.
- Only the root `package.json` has a version. The tag `v<version>` marks the commit that was deployed, so it moves with same-day fixes.
- `CHANGELOG.md` is written at release time, from the commit messages.
- The user deploys, with `pnpm deploy:remote`.
