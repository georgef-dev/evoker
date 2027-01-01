# The add-on `numbers`

An add-on for Evoker that shows how things stand and how they went: cards that the person fills with charts, each chart
with its own projects and days, and a page with the charts in full. It starts no agent and has no program. All it stores
is what is on each card.

**Cards.** There is one card, which the person can place as often as they like (`many`). Evoker gives each an id,
`evoker.card`, and what is set for it is stored under that id, in `slot`. A card holds up to six charts and scrolls when
they do not fit. The window that sets one up is a page of the
add-on, `/setup/<id>`, which Evoker shows over the screen (`openWindow`).

Versions before 0.5.0 had numbered cards and one for each chart. `was` in `evoker.json` names them, so that those already
placed stay, with their old name as their id. Leave those names there.

**Its name.** The person sees the name that is in `evoker.json` (`title`, and the `title` of the page) and in the
`<title>` of `page.html`. To give it another, change it there. `name` stays `numbers` and the first card stays `now`:
by these Evoker knows the add-on and where its card is.

- `figures.js` does all the counting, and says beside each figure what is counted. Nothing else counts.
- `sums.js` sorts the time of each piece of work into kinds, for the chart Time spent. That was an add-on of its own, whose
  card `top` this one stands for once it is gone.
- `data.js` reads Evoker, and keeps what was read current. Projects and Loose ends may be missing.
- `settings.js` is what is on each card, `setup.js` the window that sets one up, `card.js` starts a card.
- `charts.js` draws, `views.js` has what each chart says on its card and on the page, `charts.css` what Evoker's own
  style sheet does not have.

What Evoker says a piece of work cost has its parts in it. Seen in real records: the works of one agent, less their
reviews by another, came to exactly what Evoker says that agent spent.

## Trying it

- `node --test try/figures.test.mjs try/sums.test.mjs`: the counting by itself.
- `node try/check.mjs`: in throwaway Evokers, updates from 0.1.1 (in `try/before`), and with `BEFORE` from two versions that were never published,
  and uses cards filled in different ways.
- `node try/look.mjs <folder>`: makes pictures, with made-up work.

Projects and Loose ends are stood in for by `try/stand-ins`, with the same stores and nothing else.
