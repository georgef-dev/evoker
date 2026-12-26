// Makes the site: node build.mjs [--schema <the evoker program>]
//
// The pages are in src/, the looks come from Evoker's own themes, and the reference in the docs is made
// from the schema in schema.json. With --schema that is first read anew from a program.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addOns } from "./add-ons.mjs";
import { changelog } from "./changelog.mjs";
import { reference } from "./reference.mjs";
import * as words from "./words.mjs";

const here = import.meta.dirname;
const read = (path) => readFileSync(join(here, path), "utf8");
const safe = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const stop = (why) => { console.error(why); process.exit(1); };

// The schema.
const TYPE = "kind name ofType { kind name ofType { kind name ofType { kind name } } }";
const ASK = `{ __schema { types { kind name enumValues { name } inputFields { name type { ${TYPE} } }
  fields { name args { name type { ${TYPE} } } type { ${TYPE} } } } } }`;
const at = process.argv.indexOf("--schema");
if (at > 0) {
  const data = mkdtempSync(join(tmpdir(), "evoker-site-"));
  const said = JSON.parse(execFileSync(process.argv[at + 1], ["--data", data, "query", ASK]));
  rmSync(data, { recursive: true });
  const types = said.data.__schema.types.filter(({ name }) => !name.startsWith("__"));
  writeFileSync(join(here, "schema.json"), `${JSON.stringify(types, null, 1)}\n`);
}
const schema = JSON.parse(read("schema.json"));
const type = (name) => schema.find((one) => one.name === name) ?? stop(`the schema has no ${name}`);

// Everything is described, and nothing that is gone.
const same = (what, there, told) => {
  const missing = there.filter((name) => !told.includes(name));
  const gone = told.filter((name) => !there.includes(name));
  if (missing.length || gone.length) stop(`words.mjs, ${what}: not described: ${missing}; no longer there: ${gone}`);
};
const plain = ["Boolean", "Float", "ID", "Int", "String", "Time", "JSON", "Thing", "Query", "Mutation", "Subscription"];
same("types", schema.map(({ name }) => name).filter((name) => !plain.includes(name) && !name.endsWith("Page")), Object.keys(words.types));
for (const [name, told] of Object.entries(words.fields)) {
  same(name, (type(name).fields ?? type(name).inputFields).map((f) => f.name), Object.keys(told));
}
for (const [name, told] of Object.entries(words.values)) same(name, type(name).enumValues.map((v) => v.name), Object.keys(told));
same("changes", type("Mutation").fields.map((f) => f.name), Object.keys(words.changes));
for (const [name, told] of Object.entries(words.args)) same(name, type("Mutation").fields.find((f) => f.name === name).args.map((a) => a.name), Object.keys(told));
same("arguments", Object.keys(words.changes), Object.keys(words.args));
same("reads", type("Query").fields.map((f) => f.name), [...Object.entries(words.reads).flat(), ...Object.keys(words.others)]);

// Code, coloured. The first pattern that fits at a place wins.
const LANGS = {
  graphql: [["note", /#[^\n]*/], ["text", /"[^"\n]*"/], ["word", /\b(?:query|mutation|subscription|true|false|null)\b/], ["name", /\$?\b[A-Za-z_]\w*(?=\s*:)/], ["type", /\b[A-Z]\w*\b/], ["value", /\b\d+\b/]],
  json: [["name", /"[^"\n]*"(?=\s*:)/], ["text", /"[^"\n]*"/], ["word", /\b(?:true|false|null)\b/], ["value", /\b\d+\b/]],
  js: [["note", /\/\/[^\n]*/], ["text", /"[^"\n]*"|`[^`]*`/], ["word", /\b(?:const|let|await|async|function|return|if|for|of|import|from|throw|new|continue|null)\b/], ["value", /\b\d[\de]*\b/]],
  html: [["note", /<!--[\s\S]*?-->|\/\/[^\n]*/], ["text", /"[^"\n]*"|`[^`]*`/], ["type", /<\/?[a-z]\w*|\/?>/], ["word", /\b(?:const|let|await|async|function|return|if|new)\b/]],
  sh: [["word", /^\w+/m]],
};
const colour = (text, lang) => {
  const kinds = LANGS[lang] ?? stop(`no colours for ${lang}`);
  const any = new RegExp(kinds.map(([, pattern]) => `(${pattern.source})`).join("|"), "gm");
  let out = "", at = 0;
  for (const found of text.matchAll(any)) {
    out += safe(text.slice(at, found.index)) + `<i class="${kinds[found.slice(1).findIndex((one) => one !== undefined)][0]}">${safe(found[0])}</i>`;
    at = found.index + found[0].length;
  }
  return out + safe(text.slice(at));
};
const listing = (text, lang, title) => `<figure class="code"><figcaption>${title}<button type="button" class="copy">Copy</button></figcaption><pre tabindex="0"><code>${colour(text, lang)}</code></pre></figure>`;

/** The same request in several languages. */
const tabs = (title, all) => `<figure class="code tabs"><figcaption>${title}<button type="button" class="copy">Copy</button></figcaption><div class="pick" hidden>${
  all.map(([name]) => `<button type="button" aria-pressed="false">${name}</button>`).join("")}</div>${
  all.map(([name, lang, text]) => `<pre tabindex="0" aria-label="${name}"><code>${colour(text, lang)}</code></pre>`).join("")}</figure>`;

// The reference.
const { pages: made, parts: lists } = reference({ schema, safe, stop, listing, tabs });
const code = (text) => `<code>${safe(text)}</code>`;
const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
  rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("\n")}</tbody></table>`;
const parts = {
  ...lists,
  PERMISSIONS: table(["Permission", "Lets it"], Object.entries(words.permissions).map(([name, means]) => [code(name), safe(means)])),
  EVENTS: table(["Event", "When"], Object.entries(words.events).map(([name, means]) => [code(name), safe(means)])),
};

// The looks: Evoker's own themes.
const source = read("../core/client/src/themes.ts");
const block = source.slice(source.indexOf("themes: Record"), source.indexOf("let now"));
const looks = Object.fromEntries([...block.matchAll(/^ {2}(\w+): \{([\s\S]*?)^ {2}\}/gm)].map(([, name, inside]) =>
  [name, { title: inside.match(/title: "(.*?)"/)[1], dark: /dark: true/.test(inside), values: [...inside.matchAll(/"?([\w-]+)"?: "((?:#|rgb)[^"]+)"/g)] }]));
const css = ({ dark, values }) => `color-scheme: ${dark ? "dark" : "light"}; ${values.map(([, name, value]) => `--${name}: ${value};`).join(" ")}`;
writeFileSync(join(here, "public/themes.css"), `/* Made by build.mjs from Evoker's themes. */
:root { ${css(looks.light)} }
@media (prefers-color-scheme: dark) { :root { ${css(looks.dark)} } }
${Object.entries(looks).map(([name, look]) => `${["light", "dark"].includes(name) ? `:root[data-theme="${name}"]:not([data-look]), ` : ""}:root[data-look="${name}"], [data-worn="${name}"] { ${css(look)} }`).join("\n")}
`);
parts.LOOKS = Object.entries(looks).map(([name, { title }]) =>
  `<button type="button" data-look="${name}" aria-pressed="false"><i data-worn="${name}"></i>${title}</button>`).join("");

parts.EXAMPLE_JSON = read("example/evoker.json").trimEnd();
parts.EXAMPLE_CARD = read("example/card.html").trimEnd();
// The example in the guide that agents read.
parts.DESIGN_PAGE = read("../docs/add-ons.md").split("### One page, whole")[1].match(/```html\n([\s\S]*?)```/)[1].trimEnd();
parts.BARS = [["Sat", 1], ["Sun", 2], ["Mon", 1], ["Tue", 1], ["Wed", 2], ["Thu", 1], ["Today", 1]].map(([day, n]) => `<span><i style="--n:${n}"></i>${day}</span>`).join("");
parts.FEATURES = ["Fetch the rain of the last three days", "Learn how fast each path dries", "Colour the paths on the map", "Check it against old walks"]
  .map((title) => `<p class="line"><i class="dot"></i><b>${title}</b><span>Waits</span></p>`).join("");

const fill = (text, more) => text.replace(/\{\{([A-Z_]+)\}\}/g, (_, name) => ({ ...parts, ...more })[name] ?? stop(`nothing fills {{${name}}}`));
const write = (to, more) => {
  mkdirSync(join(here, "public", to, ".."), { recursive: true });
  writeFileSync(join(here, "public", to), fill(read("src/frame.html"), more));
};

// Whether everybody can get Evoker. While its repository is private, the page about installing says that the
// downloads are only for testers.
const OPEN = true;
const MARK = '<svg viewBox="0 0 16 16" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/></svg>';
const GITHUB = `<a class="mark" href="https://github.com/georgef-dev/evoker" aria-label="Evoker on GitHub">${MARK}</a>`;
parts.NOT_YET = OPEN ? "" : '<div class="note"><b>Only for testers so far.</b> While the repository is private, the install line does not work yet, and the links to GitHub work only for people who were let in.</div>';
parts.GET = '<a class="button solid" href="api/install.html">Install it</a><a class="button" href="api/index.html">Read the docs</a>';
copyFileSync(join(here, "../install.sh"), join(here, "public/install.sh"));

parts.SOURCE = '<a href="https://github.com/georgef-dev/evoker">GitHub</a>';

// The home page.
const [head, home] = read("src/home.html").split("<!-- page -->\n");
write("index.html", {
  ROOT: "", KIND: "home", ROOT_LOOK: ' data-look="dark"', HEAD: head, PAGE: fill(home), FOOT: `Evoker is early. ${OPEN ? "" : "Downloads are only for testers so far. "}The projects shown here are made up.`,
  TOP: `<nav aria-label="Pages"><a href="add-ons.html">Add-ons</a><a href="api/index.html">Docs</a><a href="api/install.html">Install</a>${GITHUB}</nav>`,
});

// The page about add-ons.
Object.assign(parts, addOns({ safe, stop, listing, permissions: words.permissions }));
const coded = (html) => html.replace(/<pre data-lang="(\w+)" data-title="([^"]+)">([\s\S]*?)<\/pre>/g, (_, lang, name, text) => listing(fill(text), lang, name));
const [addOnsHead, addOnsPage] = read("src/add-ons.html").split("<!-- page -->\n");
write("add-ons.html", {
  ROOT: "", KIND: "add-ons", ROOT_LOOK: "", HEAD: addOnsHead, PAGE: fill(coded(addOnsPage)), FOOT: "The work in the pictures is made up.",
  TOP: `<nav aria-label="Pages"><a href="add-ons.html" aria-current="page">Add-ons</a><a href="api/index.html">Docs</a><a href="api/install.html">Install</a>${GITHUB}</nav>`,
});

// What changed in each version.
parts.CHANGES = changelog({ safe });
const [changesHead, changesPage] = read("src/changelog.html").split("<!-- page -->\n");
write("changelog.html", {
  ROOT: "", KIND: "changelog", ROOT_LOOK: "", HEAD: changesHead, PAGE: fill(changesPage), FOOT: "Evoker is early.",
  TOP: `<nav aria-label="Pages"><a href="add-ons.html">Add-ons</a><a href="api/index.html">Docs</a><a href="api/install.html">Install</a>${GITHUB}</nav>`,
});

rmSync(join(here, "public/api"), { recursive: true, force: true });

// The docs: what is in the side bar, in this order.
const DOCS = {
  "Get started": [["index", "Introduction"], ["install", "Install"], ["first-add-on", "Your first add-on"]],
  "Guides": [["evoker-json", "evoker.json"], ["screens", "Cards and pages"], ["design", "Designing a page"], ["requests", "Making requests"], ["storing", "Storing data"], ["repositories", "Repositories"], ["opening", "Opening what was built"], ["programs", "Programs"], ["internet", "The internet"], ["permissions", "Permissions"]],
  "API reference": [["reference", "Overview"], ["events", "Events"], ["scalars", "Scalars"], ["thing", "Thing"]],
};
const GROUPS = { queries: "Queries", mutations: "Mutations", subscriptions: "Subscriptions", objects: "Objects", inputs: "Inputs", enums: "Enums" };
const every = [...Object.values(DOCS).flat().map(([file, title]) => ({ file, title })), ...made];
const plainly = (html) => html.replace(/<small>.*?<\/small>/g, "").replace(/<[^>]+>/g, "").trim();
const unsafe = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const ids = {}, find = [], links = [];
every.forEach(({ file, title, group, body: ready, aside }, i) => {
  const up = group ? "../" : "";
  // Code is written as it is, between <pre data-lang data-title> and </pre>.
  let body = coded(ready ?? read(`src/docs/${file}.html`));
  body = fill(body);
  const sections = [];
  body = body.replace(/<h2(?: id="([^"]+)")?>(.*?)<\/h2>/g, (_, given, inner) => {
    const name = plainly(inner);
    const id = given ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    sections.push([id, name]);
    return `<h2 id="${id}">${inner}<a class="here" href="#${id}" aria-label="Link to ${name}">#</a></h2>`;
  }).replace(/<table>/g, '<div class="scroll"><table>').replace(/<\/table>/g, "</table></div>");
  ids[file] = [...sections.map(([id]) => id), ...[...body.matchAll(/class="field" id="(\w+)"/g)].map(([, id]) => id)];
  for (const [, href] of (body + (aside ?? "")).matchAll(/href="([^"]+)"/g)) links.push([file, href]);
  const lede = unsafe(plainly(body.match(/<p class="lede">(.*?)<\/p>/)[1]));
  const kind = group?.replace(/ies$/, "y").replace(/s$/, "") ?? "";
  if (group) find.push([title, `${file}.html`, kind, lede], ...ids[file].slice(sections.length).map((id) => [`${title}.${id}`, `${file}.html#${id}`, "field", ""]));
  else find.push([title, `${file}.html`, "", lede], ...sections.map(([id, name]) => [unsafe(name), `${file}.html#${id}`, title, ""]));
  const step = (to, word) => (to ? `<a href="${to.file}.html"><span>${word}</span>${to.title}</a>` : "<span></span>");
  const place = (to, name) => `<a href="${to}.html"${to === file ? ' aria-current="page"' : ""}>${name}</a>`;
  const side = Object.entries(DOCS).map(([name, pages]) => `<p>${name}</p>${pages.map(([to, called]) => place(to, called)).join("")}`).join("")
    + Object.entries(GROUPS).map(([key, name]) => `<details${key === group ? " open" : ""}><summary>${name}</summary>${made.filter((one) => one.group === key).map((one) => place(one.file, one.title)).join("")}</details>`).join("");
  const toc = sections.length > 1 ? `<p>On this page</p>${sections.map(([id, name]) => `<a href="#${id}">${name}</a>`).join("")}` : "";
  // Links are written from the top of the docs. A page in a folder has to go up first.
  const from = (html) => html.replace(/ href="(?!#|https?:)([^"]+)"/g, ` href="${up}$1"`);
  write(`api/${file}.html`, {
    ROOT: `../${up}`, KIND: "docs", ROOT_LOOK: "", FOOT: "Version 0 of the API. It may still change.",
    HEAD: `<title>${title === "Introduction" ? "Evoker docs" : `${title}${kind && ` (${kind})`} – Evoker docs`}</title>
<meta name="description" content="${safe(lede)}">
`,
    TOP: `<span class="in">Docs</span><button type="button" class="find" id="find">Search<kbd>/</kbd></button>${GITHUB}`,
    PAGE: `<div class="docs${group ? " made" : ""}">
<nav class="side" aria-label="Docs"><details open><summary>${title}</summary><div>${from(side)}</div></details></nav>
<main id="content">
<article>${from(body)}</article>
${group ? `<aside aria-label="Examples and links">${from(aside)}</aside>\n` : ""}<nav class="steps" aria-label="Previous and next">${from(step(every[i - 1], "Previous") + step(every[i + 1], "Next"))}</nav>
</main>
${group ? "" : `<nav class="toc" aria-label="On this page">${toc}</nav>\n`}</div>
<dialog id="search" aria-label="Search the docs"><input id="words" type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off"><ul id="found"></ul></dialog>`,
  });
});
// Every link inside the docs leads somewhere.
for (const [file, href] of links) {
  if (href.startsWith("https://")) continue;
  const [to, id] = href.split("#");
  const page = to ? to.replace(/\.html$/, "") : file;
  if (!ids[page] || (id && !ids[page].includes(id))) stop(`docs/${file}: ${href} leads nowhere`);
}
writeFileSync(join(here, "public/docs-search.js"), `// Made by build.mjs: what the search looks through.\nwindow.DOCS = ${JSON.stringify(find).replace(/\],\[/g, "],\n[")};\n`);
