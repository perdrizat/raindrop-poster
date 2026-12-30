# Security

What matters in this app, what could go wrong, and what we do about it. It says what must hold, not that every part was checked.

## Report a problem

Privately, through [GitHub's form](https://github.com/perdrizat/raindrop-poster/security/advisories/new), never in a public issue. Say how to
reproduce it. This is a one-person project, so there is no guaranteed response time. Only the current `main` is supported.

## What we protect

| What | Who may use it | Worst case |
|---|---|---|
| The user's name on social networks | The user, by pressing a button | A post they didn't want is public |
| Venice credits and the Buffer quota | The user | A large bill, or no more posts that day |
| Other devices on the network | Nobody, through this app | The app is used to attack them |
| Keys for Raindrop, Venice, Buffer and R2, in SQLite in the data folder | The server | Someone else posts, spends or reads with them |
| Bookmarks, highlights and notes, stored at Raindrop | The user | They are read by others, changed or lost |

## Who and what we trust

- **Whoever can reach the app.** There is no login, so the network decides who gets in, see D1.
- **The services, with what they need:** Raindrop (bookmarks), Venice (article text and tone), Buffer (finished posts) and Cloudflare R2
  (images). Archive sites and vxTwitter get the address of an article when they are needed to read or capture it.
- **Never trusted:** article pages and their HTML, everything the AI returns, and other websites that are open in the user's browser.

## Threats

Worst first.

| | Threat | Our answer |
|---|---|---|
| **T1** | A post goes out that the user didn't want, or goes out twice: through an error, a repeated try, the AI or a test | Prevent: P1, P2 |
| **T2** | Costs run away, through an error, a loop or misuse of the API | Limit: P3 |
| **T3** | An article page uses the app's browser to attack other devices on the network. The app opens any web page in a real browser inside that network, so this matters more here than in most small apps | Prevent: P4, P5, D2 |
| **T4** | Another website in the user's browser uses the app behind their back, to publish or replace keys | Prevent: P6 |
| **T5** | Keys leak through the page, the log or an error message | Prevent: P7 |
| **T6** | The app damages bookmarks | Limit: it changes only the tags of the bookmark that was just posted |

## What we don't defend against

- **Someone who is already on the network or VPN.** They can use everything in the app.
- **Someone with access to the server or its data folder.** The keys are stored there unencrypted.
- **A service that is hacked or misbehaves:** Raindrop, Venice, Buffer or Cloudflare.
- **Post images being seen.** They have to be public so that Buffer can fetch them. Their addresses are random.

## Principles

Never renumbered; new ones go at the end.

- **P1: Nothing is published unless the user pressed a button for exactly that post.** If the publishing mode is missing or unknown, it becomes
  a draft. Tests and agents never use "Now", and no test post reaches a network.
- **P2: One press creates at most one post per channel.** If it isn't clear whether a try worked, the app says so and doesn't repeat it.
- **P3: Everything that costs credits or quota has an upper limit,** also for repeated tries.
- **P4: The server and its browser reach only public internet addresses,** whatever a page, a redirect or a name leads to.
- **P5: Text from articles and the AI is data.** It is shown as text, never run in the app, and sent only after the user saw it.
- **P6: Only the app's own page can use its API.**
- **P7: A key goes only to the service it belongs to,** never to the browser, the log or an error message.

## Decisions

- **D1: No login** (2026-06). One user on a trusted network, and a VPN or a proxy with a sign-in does this better, see the
  [README](../README.md). Don't add checks to single routes; a login would be one check in front of the whole API. Look at it again if the app
  should be reachable from the internet, or get a second user.
- **D2: A firewall inside the container keeps the app off the local network** (2026-12). It sees where a connection really goes. Checking
  addresses or blocking scripts would always miss a case and make screenshots worse, so don't add either; `assertPublicHttpUrl` is only there for
  a clear error message. The app runs without the right to change the firewall, and doesn't start without it. Details are in
  `docker/entrypoint.sh`, the proof is in `scripts/test-container.sh`. Look at it again if the app has to reach something on the local network.
