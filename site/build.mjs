// Makes the site: node build.mjs [--schema <the evoker program>]
//
// The pages are in src/, the looks come from Evoker's own themes, and the API page is made from the
// schema in schema.json. With --schema that is first read anew from a program.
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
const signed = ({ name, args }) => name + (args?.length ? `(${args.map((a) => `${a.name}: ${spell(a.type)}`).join(", ")})` : "");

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
same("reads", type("Query").fields.map((f) => f.name), Object.entries(words.reads).flat());

// The reference.
const code = (text) => `<code>${safe(text)}</code>`;
const table = (head, rows) => `<div class="wide"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${
  rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("\n")}</tbody></table></div>`;
const usual = { id: "", name: "", createdAt: "When it was made.", startedAt: "When an agent began.", endedAt: "When it ended.", at: "When.", bytes: "How large it is." };
const things = Object.entries(words.types).map(([name, [about, need]]) => {
  const { fields, inputFields } = type(name);
  const told = words.fields[name];
  const inside = told
    ? table(["Field", "Type", ""], (fields ?? inputFields).map((f) => [code(signed(f)), `<span class="sig">${code(spell(f.type))}</span>`, safe(told[f.name] || usual[f.name] || "")]))
    : table(["Value", ""], Object.entries(words.values[name]).map(([value, means]) => [code(value), safe(means)]));
  return `<h3 id="${name}">${name}</h3><p>${safe(about)}</p>${need ? `<p class="needs">Needs ${code(need)}</p>` : ""}${inside}`;
}).join("\n");
const changes = Object.entries(words.changes).map(([name, [does, need, example]]) => {
  const field = type("Mutation").fields.find((f) => f.name === name);
  return `<h3 id="${name}">${name}</h3><p>${safe(does)}</p><p class="sig">${code(`${signed(field)}: ${spell(field.type)}`)}</p><p class="needs">Needs ${need !== "nothing" && /^[a-z.]+$/.test(need) ? code(need) : safe(need)}</p>
<pre tabindex="0"><code>${safe(example)}</code></pre>`;
}).join("\n");
const parts = {
  THINGS: things,
  CHANGES: changes,
  READS: table(["One, by its id", "Many, in pages", "Gives"], Object.entries(words.reads).map(([one, many]) =>
    [code(`${one}(id: ID!)`), code(`${many}(first: Int, after: ID)`), code(spell(type("Query").fields.find((f) => f.name === one).type))])),
  PERMISSIONS: table(["Permission", "Lets you"], Object.entries(words.permissions).map(([name, means]) => [code(name), safe(means)])),
  EVENTS: table(["Event", "When"], Object.entries(words.events).map(([name, means]) => [code(name), safe(means)])),
  CHANGE_LINKS: Object.keys(words.changes).map((name) => `<a href="#${name}">${name}</a>`).join(""),
  THING_LINKS: Object.keys(words.types).map((name) => `<a href="#${name}">${name}</a>`).join(""),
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
${Object.entries(looks).map(([name, look]) => `:root[data-look="${name}"], [data-worn="${name}"] { ${css(look)} }`).join("\n")}
`);
parts.LOOKS = Object.entries(looks).map(([name, { title }]) =>
  `<button type="button" data-look="${name}" data-worn="${name}" aria-pressed="false" style="background: var(--panel); color: var(--ink)"><img src="media/look-${name}.webp" width="800" height="500" loading="lazy" alt="Evoker’s home in the ${title} theme"><span>${title}</span></button>`).join("\n");

parts.EXAMPLE_JSON = safe(read("example/evoker.json").trimEnd());
parts.EXAMPLE_CARD = safe(read("example/card.html").trimEnd());

// The film and its steps.
const film = JSON.parse(read("film.json"));
parts.STEPS = film.steps.map((says, i) => `<li><button type="button" data-home="${film.home.at[i]}" data-phone="${film.phone.at[i]}">${safe(says)}</button></li>`).join("\n");
parts.TOOK = safe(film.took);

const fill = (text, more) => text.replace(/\{\{(\w+)\}\}/g, (_, name) => ({ ...parts, ...more })[name] ?? stop(`nothing fills {{${name}}}`));
const page = (from, to, more) => {
  const [head, ...rest] = read(`src/${from}`).split("<!-- page -->\n");
  mkdirSync(join(here, "public", to, ".."), { recursive: true });
  writeFileSync(join(here, "public", to), fill(read("src/frame.html"), { ...more, HEAD: fill(head, more), PAGE: fill(rest.join(""), more) }));
};
page("home.html", "index.html", { ROOT: "", HOME_NOW: ' aria-current="page"', API_NOW: "" });
page("api.html", "api/index.html", { ROOT: "../", HOME_NOW: "", API_NOW: ' aria-current="page"' });
