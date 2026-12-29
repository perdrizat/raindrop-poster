# Security

What has to be protected, and the rules that follow. **The requirements say what must hold. They are not a claim that every one was
checked.** This repo is public: report gaps privately, and never describe an open one here, in an issue or in a commit.

## Report a problem

Privately, through [GitHub's form](https://github.com/perdrizat/raindrop-poster/security/advisories/new). You need a GitHub account. Say how
to reproduce it. This is a one-person project, so there is no guaranteed response time. Only the current `main` is supported.

## Who is trusted

**The app has no login, on purpose.** Whoever can reach it can use everything: read bookmarks, publish, spend credits, replace keys. So the
network decides who gets in: a trusted home network, a VPN, or a proxy that asks for a sign-in. The [README](../README.md) says how. Don't
add checks to single routes. If the app gets its own login, it is one check in front of all of `/api`.

Never trusted, even though they pass through the app: article pages, their HTML, everything the AI returns, and web pages that are open in the
user's browser.

## What would hurt most

1. **An unwanted post goes public** under the user's name.
2. **Costs run away:** AI credits or the Buffer quota.
3. **The app is used to attack other machines** on its network. It opens arbitrary web pages in a real browser from inside that network, so
   this matters more here than in most small apps.

After that: stolen keys, and changed or lost bookmarks.

## Requirements

Numbers stay the same forever; new ones go at the end.

| | Requirement |
|---|---|
| **R1** | Nothing is published unless the user pressed a button for exactly that post |
| **R2** | A missing or unknown publishing mode creates a draft, never a post |
| **R3** | No test, script or agent uses "Now", and no test post reaches a network |
| **R4** | One press creates at most one post per channel. The app doesn't repeat it if it can't tell whether the first try worked |
| **R5** | Everything that costs credits or quota has an upper limit, also for repeated tries and also if someone misuses the API |
| **R6** | The server and its browser open only public web addresses. That covers redirects, page content, and addresses that change after the check |
| **R7** | Content from web pages can't control the server, other pages in the app, or other machines |
| **R8** | Text from articles and the AI is only ever shown as text and sent only after the user saw it |
| **R9** | Web pages in the user's browser can't use the app's API |
| **R10** | Keys and tokens never reach the browser, the log or an error message |
| **R11** | In Raindrop, the app changes only the tags of the bookmark that was just posted |

**How R6 is enforced:** by a firewall inside the container (`docker/entrypoint.sh`), because it sees where a connection really goes,
whatever the address looked like. It blocks private and other special IPv4 ranges, all of IPv6, and the app's own API. The only exception is DNS, at the
servers that Docker was given. Then the app starts as a normal user who can't change the rules. If they can't be set, the app doesn't
start. `scripts/test-container.sh` proves this in CI. `pnpm dev` runs without the firewall.

## What we protect

| Data | Where | Who can read it |
|---|---|---|
| Keys for Raindrop, Venice, Buffer and R2, Raindrop tokens, session secret | SQLite in the data folder, not encrypted | Whoever can read that folder. The app only reports whether they are set |
| Bookmarks, highlights, notes | Raindrop; the app keeps no copy | Whoever can reach the app |
| Post images | R2 | Anyone with the address, which is random. They have to be public so that Buffer can fetch them |
| Settings such as the tag and tone | SQLite, and the browser's local storage | Whoever can reach the app |

## Entry points

All of them are open to whoever can reach the app.

| Route | What it can do |
|---|---|
| `GET /api/health` | Says that the server runs |
| `GET /api/system/status`, `/buffer-quota` | Reads settings, without secrets, and the last known Buffer quota |
| `POST /api/system/configure` | **Replaces keys and settings** |
| `GET /api/auth/status`, `/buffer/test`, `/r2/test`; `/api/raindropio/test`; `/api/venice/test` | Checks the connections to the services |
| `GET /api/auth/raindropio`, `/raindropio/callback` | Signs in to Raindrop, protected by a random `state` value |
| `GET /api/raindropio/tags`, `/raindrops/0` | Reads bookmarks |
| `PUT /api/raindropio/bookmark/:id` | Changes a bookmark's tags |
| `POST /api/scrape`, `/api/screenshot` | **Opens a web page in the server's browser.** Rate limited |
| `POST /api/venice/generate`, `/generate-image` | **Costs credits.** Rate limited |
| `POST /api/publish` | **Creates posts,** also public ones with the mode `now` |
| `GET /api/cleanup/trigger` | Deletes R2 images of posts that were sent, at most every 6 hours |

## Rules for code

- A new route goes into the table above. If it opens an address, it uses `assertPublicHttpUrl` (`server/services/urlGuard.js`), which
  gives a clear error early. The firewall is what protects, so don't add more address checks or block scripts. If it costs
  something, it goes behind `expensiveRouteLimiter`.
- An address from a request, an article or the AI is never opened or used as part of a host name without that check.
- Calls to other services have a time limit and a limited number of tries.
- A new route that changes something is never a `GET`, and takes only JSON.
- Errors from services are logged on the server; the browser gets a general message.
- Render text with React, never as HTML.

## Who receives what

| Service | Gets |
|---|---|
| Raindrop | Requests for bookmarks, changed tags |
| Venice | Article text, title, address, quote, tone settings, image descriptions |
| Buffer | The finished post and the address of its image |
| Cloudflare R2 | Post images |
| archive.ph, the Wayback Machine, Freedium, vxTwitter | The article's address, when a page can't be captured directly, or for posts on X |
| Google Fonts | The IP address of whoever opens the app |

## Keep and delete

- An image is deleted from R2 after Buffer has sent its post. Images of drafts, and of posts deleted in Buffer, stay until they are deleted
  in R2 by hand.
- Browser sessions end after 24 hours. Keys stay until they are replaced.
- To remove everything: revoke the keys at the services, delete the Docker volume `raindrop-data`, and empty the `screenshots/` folder in R2.

## If something goes wrong

These steps were written from the code and have not been rehearsed.

- **An unwanted post:** delete it at the network itself, because deleting it in Buffer may not remove it there. If more could follow, pause
  the queue in Buffer or revoke the app's Buffer token.
- **Runaway costs:** stop the container (`docker compose stop`), then revoke the Venice key.
- **Leaked keys, or someone got in:** stop the container, and revoke the keys at Raindrop, Venice, Buffer and Cloudflare. Create new ones, and enter
  them on the Setup page only after the way in is closed.
- **Lost data:** the volume `raindrop-data` holds only keys, settings and the list of images to delete. Without a backup, enter the keys
  again.
