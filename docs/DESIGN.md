# Design

A plain work tool: one column, one task at a time, light and dark. It is built with Tailwind's standard classes, without a component
library. There are no design tokens of our own, so "the blue" is Tailwind's `blue-600`.

## Colors

| Use | Light | Dark |
|---|---|---|
| Page | `gray-50` | `black` (true black, for OLED screens) |
| Card | `white`, border `gray-200` | `gray-900`, border `gray-800` |
| Inner box | `gray-50`, border `gray-200` | `gray-800/50`, border `gray-700` |
| Text, secondary text | `gray-900`, `gray-500` | `white`, `gray-400` |
| Main action, links, focus, selection | `blue-600`, links and focus also `blue-500` | the same, links `blue-400` |
| **Publishes at once** | `red-600` | the same |
| Post editor box, warnings | `amber-50` to `amber-100` | `amber-900` with transparency |
| Success, error messages | `green-100`, `red-100` | `green-900/30`, `red-900/30` |

**A solid red button means "this goes public now".** Don't use it for anything else. The amber box holds the post text and the buttons that
send it, and nothing else.

Dark mode follows the `dark` class that `ThemeToggle` sets, not the system setting directly. Every color needs its `dark:` partner.

## Type and spacing

- System font. Text is `text-sm`; labels are `text-xs font-semibold uppercase tracking-wider`; page headings are `text-2xl font-bold`.
- Cards are `rounded-xl` with `p-6`, buttons and fields `rounded-md`. Content is at most `max-w-4xl` wide.

## Building blocks

Use these before you add new ones.

| What | Where |
|---|---|
| Queue navigation, message after publishing, service status, quota warning, theme switch | `client/src/components/` |
| Post editor that marks text over the limit, image card, empty page | `HighlightedPostEditor`, `ImageCard`, `EmptyState` in `client/src/pages/PostPage.jsx` |
| Buttons | No component. Copy the classes of the publish buttons in `PostPage.jsx` |

## Layout and behavior

- **Phone and desktop:** everything works at 390 pixels without scrolling sideways. Stacked parts move side by side from `sm:` (640
  pixels) up; the four image cards stay two by two.
- **The post comes first.** Text and publish buttons are above the quote, proposals and images.
- **Loading:** only the part that loads shows a spinner. The rest stays usable.
- **Errors:** next to what failed, in words, with **Retry** where trying again can help.
- **Empty:** says what is missing and offers the next step, as `EmptyState` does.
- **After publishing:** a message stays until it is dismissed. It lists the channels that failed.
- **Publish buttons are disabled** while something is being sent, while the chosen image loads, without text, and over a limit.

## Accessibility

What new parts have to meet:

- Text contrast of at least 4.5 to 1, in both themes.
- Every field has a connected label, every icon button an `aria-label`.
- Everything works with the keyboard, and the focus is visible.
- Color is never the only signal: messages also carry a sign or words.

## Words

- English, short and direct. Buttons are verbs or Buffer's own terms: Now, Prioritize, Next Available, Drafts.
- Say "bookmark" for the Raindrop entry, "post" for what goes out, "quote" for the highlighted text, "channel" for a Buffer channel.
- An error says what didn't work and what to do next, without codes. Details go to the server log.
- Signs are `✓` (OK), `~` (warning) and `x` (failed). The emoji buttons next to the editor are content for posts, not decoration.

## Known gaps

- The image cards can't be reached with the keyboard, and the preview only appears with a mouse.
- Most fields on the Setup page have labels that aren't connected to them.
- Placeholders, hints and the green "Configured" are too pale in the light theme, some hints and the counter also in the dark one.
- The error message after publishing uses a warning sign instead of `x`.
- `index.html` loads the font Inter from Google, but nothing uses it.
- If Raindrop can't be reached, the page says "Empty Queue" instead of showing an error.

## Open questions

- May the look change freely, or are there parts that should stay?
