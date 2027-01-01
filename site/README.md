# Evoker's website

Plain files, no packages. `node build.mjs` writes the pages into `public/`, which is all that is served.

- `src/home.html` is the home page: one stage that stays while scrolling moves what is on it. What is where, and when,
  is in `public/home.js`; how it looks is in `public/home.css`. The screens on it are drawn after Evoker's own.
- `src/add-ons.html` is the page about add-ons. `add-ons.mjs` puts ours on it, from `../addons`, and those of others,
  from `../addons/community.json`, which `community.mjs` writes. A new version of one of ours changes the page too.
- `pictures.mjs` takes the pictures of our add-ons, with made-up work in them. Run it when one of them looks different.
- `changelog.mjs` makes the changelog from `../CHANGELOG.md`, and gives a release its part of it.
- `src/docs/` holds the docs, one file a page. Their order is in `build.mjs`, which also makes the side bars, the search
  and the colours of code, and stops when a link inside the docs leads nowhere.
- `reference.mjs` makes the reference, one page for each query, mutation, object, input and enum, from `schema.json`
  and the words in `words.mjs`. The answers in its examples are worked out from the made-up things in `samples.mjs`.
  After a change to the API, run `node build.mjs --schema ../core/target/release/evoker`. It stops when something is
  not described, or when an example asks for something that is not there.
- `example/`: the add-on in "Your first add-on". `evoker try example` runs it.
- `public/themes.css` is made from Evoker's own themes.

A push to `main` that changes the site puts it on evoker.run, with GitHub Pages (`.github/workflows/site.yml`). Commit `public/` too: the job stops when it is not what the sources make.
