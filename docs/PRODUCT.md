# Product

## What it does

Raindrop Poster turns bookmarks saved in Raindrop.io into social media posts. For each bookmark it proposes post texts, makes an image of
the quote, and sends the result to Buffer, all on one page. That replaces switching between Raindrop, an AI chat, a screenshot tool and
Buffer.

## Who it's for

One person who collects articles and posts about them: the maintainer. Others are welcome to run their own copy, without a promise of
support. The maintainer's needs decide what gets built.

One installation has one set of accounts. There are no roles: whoever can open the app can do everything in it, see
[SECURITY.md](SECURITY.md).

## What people do

1. **Set up once:** enter their own API keys, connect Raindrop, choose the tag that marks bookmarks to post, choose the Buffer channels,
   and describe the tone they want.
2. **Open the queue:** the app shows one bookmark at a time and prepares three proposals and a screenshot of the quote.
3. **Edit:** choose a proposal, change the text, the quote and its source.
4. **Choose an image:** the article's cover, the quote screenshot, an AI image or their own.
5. **Send to Buffer,** to all chosen channels at once:

   | Button | What happens |
   |---|---|
   | Now | Buffer publishes at once. This can't be taken back in the app |
   | Prioritize | Goes to the front of the Buffer queue |
   | Next Available | Goes to the end of the Buffer queue |
   | Drafts | Is saved as a draft in Buffer and not scheduled |

6. The bookmark's tag changes from `<tag>` to `<tag>_posted`, so it leaves the queue.

## Limits and costs

| What | Limit |
|---|---|
| Post length | The strictest chosen channel, see `shared/platformLimits.js` |
| Article text for the AI | The first 50,000 characters |
| Quote | The first highlight in Raindrop, or else the note |
| Own images | Scaled down to 1024 pixels on the longer side |
| Screenshot | The app stops trying further sources after about 2 minutes |
| Buffer | Each post costs one request per channel, and Buffer limits requests per day |

**What costs money:** every bookmark that is opened asks Venice for proposals, with a second request if one is too long. AI images are
only made on a click, but a blank result is repeated up to 5 times.

## What we don't build

- **Posting without Buffer.** No direct connections to LinkedIn, Bluesky, X or other networks. Buffer handles their sign-ins, queues and
  rules.

## Principles

They decide unclear cases, the first one first.

1. **When in doubt, don't publish.** An unwanted post is the worst thing this app can do. A draft too many is harmless.
2. **When in doubt, don't spend.** Anything that costs credits or quota has an upper limit, also when it goes wrong.
3. **The AI proposes, the user decides.** Every text and image can be changed or replaced before it goes out.
4. **A failing part doesn't block the rest.** Without a screenshot there is still the cover; without proposals there is still the editor.

## Open questions

- Should the app ever post without a review of each post? Today it can't.
- Should it support several users or sets of accounts?
- Should it get its own login? Today that is the deployment's job.
