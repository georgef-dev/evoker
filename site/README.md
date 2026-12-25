# Evoker's website

Plain files, no packages. `node build.mjs` writes the pages into `public/`, which is all that is served.

- `src/`: the pages. `public/site.css`, `site.js` and `look.js` are written by hand; `themes.css` and the pages are made.
- The API page is made from `schema.json` and the words in `words.mjs`. After a change to the API, run
  `node build.mjs --schema ../core/target/release/evoker`. It stops when something is not described.
- `example/`: the add-on shown on the API page. `evoker try example` runs it.
- `film.json`: the steps under the recording on the home page, and when each starts.
