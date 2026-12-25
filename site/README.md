# Evoker's website

Plain files, no packages. `node build.mjs` writes the pages into `public/`, which is all that is served.

- `src/home.html` is the home page: one stage that stays while scrolling moves what is on it. What is where, and when,
  is in `public/home.js`; how it looks is in `public/home.css`. The screens on it are drawn after Evoker's own.
- `src/docs/` holds the docs, one file a page. Their order is in `build.mjs`, which also makes the side bars, the search
  and the colours of code, and stops when a link inside the docs leads nowhere.
- The reference is made from `schema.json` and the words in `words.mjs`. After a change to the API, run
  `node build.mjs --schema ../core/target/release/evoker`. It stops when something is not described.
- `example/`: the add-on in "Your first add-on". `evoker try example` runs it.
- `public/themes.css` is made from Evoker's own themes.
