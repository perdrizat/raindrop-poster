# Contributing to Raindrop Poster

<!-- For people. Short and specific to this repo: how to set up, how to propose a change, how it gets merged. -->

## Set up

You need [fnm](https://github.com/Schniz/fnm) (or another way to get the Node version in `.node-version`) and [pnpm](https://pnpm.io).

```bash
fnm use --install-if-missing
pnpm install
pnpm dev             # http://localhost:5173
```

fnm keeps global tools separately for each Node version. If `pnpm` isn't found after `fnm use`, run `npm install -g pnpm@12.30.1`.

Enter your API keys on the Setup page. No `.env` file is needed.

Outside Docker, Chrome needs two system libraries for screenshots: `sudo apt-get install -y libnss3 libasound2t64`
(`libasound2` before Ubuntu 24.04).

## Propose a change

1. Create a branch and make your change, with tests. The conventions in [AGENTS.md](AGENTS.md) apply to people too.
2. Run `pnpm check`.
3. Run `pnpm verify` if you can (see below).
4. Open a pull request that says what changed, how you tested it and what you didn't test. The maintainer merges.

Found a security problem? Report it privately, see [docs/SECURITY.md](docs/SECURITY.md#report-a-problem).

This is one person's tool: [docs/PRODUCT.md](docs/PRODUCT.md) says what fits.

## Verify against the real services

`pnpm verify` runs the app against real Raindrop, Venice, Cloudflare R2 and Buffer accounts. It creates its own bookmarks and posts,
deletes them again, and never uses "Now".

**The remaining risk:** for a few seconds, test posts sit in your Buffer queue. They are only created if no channel has a posting slot
in the next 10 minutes, and a second process deletes them if the run is killed. If your computer loses power or its connection at that
moment, delete posts containing `raindrop-poster-verify` in Buffer yourself, or run `pnpm verify --cleanup`.

Set it up once with `pnpm verify --setup` and follow the steps it prints. The credentials go into a separate profile in
`~/.local/state/raindrop-poster-verify/`, not into your development database.

## Run and deploy

```bash
docker compose up --build -d     # local, on port 80
pnpm release                     # new version
pnpm build                       # image with version and latest tags
scripts/test-container.sh        # test the image: firewall, user rights, data folder
pnpm deploy:remote               # send it to the server in .env (DEPLOY_TARGET) and restart the app
```

The app on the server needs the `NET_ADMIN` permission, see [README](README.md#docker-deployment-production). Add it before the first deployment
of a version with the firewall. If the restart fails, open the app in TrueNAS, choose Edit, then Save.
