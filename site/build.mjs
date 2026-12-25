// Makes the site: node build.mjs [--schema <the evoker program>]
//
// The pages are in src/, the looks come from Evoker's own themes, and the reference in the docs is made
// from the schema in schema.json. With --schema that is first read anew from a program.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
const spell = (t) => (t.kind === "NON_NULL" ? `${spell(t.ofType)}!` : t.kind === "LIST" ? `[${spell(t.ofType)}]` : t.name);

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
same("reads", type("Query").fields.map((f) => f.name), Object.entries(words.reads).flat());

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

// The reference.
const code = (text) => `<code>${safe(text)}</code>`;
const inside = (t) => (t.ofType ? inside(t.ofType) : t.name);
/** A type as it is written, which leads to where it is described. */
const typed = (t) => {
  const name = inside(t).replace(/Page$/, "");
  const text = code(spell(t));
  return words.types[name] ? `<a class="type" href="types.html#${name}">${text}</a>` : text;
};
const table = (head, rows) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
  rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("\n")}</tbody></table>`;
const badge = (need) => (need ? `<p class="needs">Permission: ${need === "nothing" ? "none" : safe(need).replace(/^[a-z]+\.[a-z]+|^notify$/, (p) => `<a href="permissions.html#all-permissions"><code>${p}</code></a>`)}</p>` : "");
const usual = { id: "Its id.", name: "Its name.", createdAt: "When it was made.", startedAt: "When an agent began.", endedAt: "When it ended.", at: "When.", bytes: "How large it is, in bytes.", work: "The work it belongs to.", text: "What it says.", model: "The model it uses." };
const takes = (args) => (args?.length ? `<span class="takes">(${args.map((a) => a.name).join(", ")})</span>` : "");
const parts = {
  TYPES: Object.entries(words.types).map(([name, [about, need]]) => {
    const { fields, inputFields, kind } = type(name);
    const told = words.fields[name];
    const kinds = { OBJECT: "type", INPUT_OBJECT: "input", ENUM: "enum" };
    return `<h2 id="${name}">${name} <small>${kinds[kind]}</small></h2><p>${safe(about)}</p>${badge(need)}` + (told
      ? table(["Field", "Type", "What it is"], (fields ?? inputFields).map((f) => [code(f.name) + takes(f.args), typed(f.type), safe(told[f.name] || usual[f.name] || stop(`${name}.${f.name} is not described`))]))
      : table(["Value", "What it means"], Object.entries(words.values[name]).map(([value, means]) => [code(value), safe(means)])));
  }).join("\n"),
  MUTATIONS: Object.entries(words.changes).map(([name, [does, need, example]]) => {
    const field = type("Mutation").fields.find((f) => f.name === name);
    return `<section class="entry"><div><h2 id="${name}">${name}</h2><p>${safe(does)}</p>${badge(need)}`
      + table(["Argument", "Type", "What it is"], field.args.map((a) => [code(a.name), typed(a.type), safe(words.args[name][a.name])]))
      + `<p class="gives">Gives ${typed(field.type)}</p></div>${listing(example, "graphql", "Example")}</section>`;
  }).join("\n"),
  QUERIES: Object.entries(words.reads).map(([one, many]) => {
    const field = (name) => type("Query").fields.find((f) => f.name === name);
    const [about, need] = words.types[inside(field(one).type)];
    return `<h2 id="${one}">${one} and ${many}</h2><p>${safe(about)}</p>${badge(need)}`
      + table(["Query", "Gives"], [one, many].map((name) => [code(`${name}(${field(name).args.map((a) => `${a.name}: ${spell(a.type)}`).join(", ")})`), typed(field(name).type)]));
  }).join("\n"),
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
parts.BARS = [["Sat", 1], ["Sun", 2], ["Mon", 1], ["Tue", 1], ["Wed", 2], ["Thu", 1], ["Today", 1]].map(([day, n]) => `<span><i style="--n:${n}"></i>${day}</span>`).join("");
parts.FEATURES = ["Fetch the rain of the last three days", "Learn how fast each path dries", "Colour the paths on the map", "Check it against old walks"]
  .map((title) => `<p class="line"><i class="dot"></i><b>${title}</b><span>Waits</span></p>`).join("");

const fill = (text, more) => text.replace(/\{\{([A-Z_]+)\}\}/g, (_, name) => ({ ...parts, ...more })[name] ?? stop(`nothing fills {{${name}}}`));
const write = (to, more) => {
  mkdirSync(join(here, "public", to, ".."), { recursive: true });
  writeFileSync(join(here, "public", to), fill(read("src/frame.html"), more));
};

// The home page.
const [head, home] = read("src/home.html").split("<!-- page -->\n");
write("index.html", {
  ROOT: "", KIND: "home", ROOT_LOOK: ' data-look="dark"', HEAD: head, PAGE: fill(home), FOOT: "Evoker is early. There is nothing to download yet. The projects shown here are made up.",
  TOP: '<nav aria-label="Pages"><a href="api/index.html">Docs</a></nav>',
});

// The docs: what is in the side bar, in this order.
const DOCS = {
  "Get started": [["index", "Introduction"], ["first-add-on", "Your first add-on"]],
  "Guides": [["evoker-json", "evoker.json"], ["screens", "Cards and pages"], ["requests", "Making requests"], ["storing", "Storing data"], ["programs", "Programs"], ["internet", "The internet"], ["permissions", "Permissions"]],
  "Reference": [["queries", "Queries"], ["mutations", "Mutations"], ["types", "Types"], ["events", "Events"]],
};
const every = Object.values(DOCS).flat();
const plainly = (html) => html.replace(/<small>.*?<\/small>/g, "").replace(/<[^>]+>/g, "").trim();
const unsafe = (text) => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const ids = {}, find = [], links = [];
every.forEach(([file, title], i) => {
  // Code is written as it is, between <pre data-lang data-title> and </pre>.
  let body = read(`src/docs/${file}.html`).replace(/<pre data-lang="(\w+)" data-title="([^"]+)">([\s\S]*?)<\/pre>/g, (_, lang, name, text) => listing(fill(text), lang, name));
  body = fill(body);
  const sections = [];
  body = body.replace(/<h2(?: id="([^"]+)")?>(.*?)<\/h2>/g, (_, given, inner) => {
    const name = plainly(inner);
    const id = given ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    sections.push([id, name]);
    return `<h2 id="${id}">${inner}<a class="here" href="#${id}" aria-label="Link to ${name}">#</a></h2>`;
  }).replace(/<table>/g, '<div class="scroll"><table>').replace(/<\/table>/g, "</table></div>");
  ids[file] = sections.map(([id]) => id);
  for (const [, href] of body.matchAll(/href="([^"]+)"/g)) links.push([file, href]);
  const lede = unsafe(plainly(body.match(/<p class="lede">(.*?)<\/p>/)[1]));
  find.push([title, `${file}.html`, "", lede], ...sections.map(([id, name]) => [unsafe(name), `${file}.html#${id}`, title, ""]));
  const step = (to, word) => (to ? `<a href="${to[0]}.html"><span>${word}</span>${to[1]}</a>` : "<span></span>");
  const side = Object.entries(DOCS).map(([group, pages]) => `<p>${group}</p>${pages.map(([to, name]) => `<a href="${to}.html"${to === file ? ' aria-current="page"' : ""}>${name}</a>`).join("")}`).join("");
  write(`api/${file}.html`, {
    ROOT: "../", KIND: "docs", ROOT_LOOK: "", FOOT: "Version 0 of the API. It may still change.",
    HEAD: `<title>${title === "Introduction" ? "Evoker docs" : `${title} – Evoker docs`}</title>
<meta name="description" content="${safe(lede)}">
`,
    TOP: '<span class="in">Docs</span><button type="button" class="find" id="find">Search<kbd>/</kbd></button>',
    PAGE: `<div class="docs">
<nav class="side" aria-label="Docs"><details><summary>${title}</summary><div>${side}</div></details></nav>
<main id="content">
${body}<nav class="steps" aria-label="Previous and next">${step(every[i - 1], "Previous")}${step(every[i + 1], "Next")}</nav>
</main>
<nav class="toc" aria-label="On this page">${sections.length > 1 ? `<p>On this page</p>${sections.map(([id, name]) => `<a href="#${id}">${name}</a>`).join("")}` : ""}</nav>
</div>
<dialog id="search" aria-label="Search the docs"><input id="words" type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off"><ul id="found"></ul></dialog>`,
  });
});
// Every link inside the docs leads somewhere.
for (const [file, href] of links) {
  const [to, id] = href.split("#");
  const page = to ? to.replace(/\.html$/, "") : file;
  if (!ids[page] || (id && !ids[page].includes(id))) stop(`docs/${file}: ${href} leads nowhere`);
}
writeFileSync(join(here, "public/docs-search.js"), `// Made by build.mjs: what the search looks through.\nwindow.DOCS = ${JSON.stringify(find).replace(/\],\[/g, "],\n[")};\n`);
