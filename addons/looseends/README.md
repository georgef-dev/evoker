# Loose ends

An add-on for Evoker. It reads each finished report once, keeps what the report itself says is unfinished, untested,
left to the person or decided for them, and shows that as one short list by project.

- `program.mjs` reads: it picks the reports, starts a batch, keeps to the daily limit, and checks what the agent hands in.
- `asks.mjs` is what the agent that reads is told. `shared.js` has what the program and the pages must see the same way,
  and what a fix is told.
- `pages/`, `cards/`, `data.js`, `ui.js`, `ui.css`, `markdown.js` are the screens.

What the person chooses (`Choice`, `Focus`, `Settings`) is only written by the pages, all else only by the program, so
neither can undo the other. `put` replaces a whole thing.

An add-on can read what Projects stores but cannot give it work. So a fix is started here, with what was decided in the
project written into it, and with the same reviewer and the same "show me first".

## Trying it

`evoker try .` opens it, empty. `node try/check.mjs` runs all checks side by side in throwaway Evokers, in half a minute;
`node try/check.mjs filter` runs one part. `node try/look.mjs <folder>` makes pictures. As `evoker try` holds one add-on,
these run a copy in which stores of its own stand in for those of Projects (see `try/start.mjs`). No real agent is used.
