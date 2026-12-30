// Makes the pages of the reference: one for each query, mutation, object, input and enum in the schema.
import * as words from "./words.mjs";
import { asks, others, results, world } from "./samples.mjs";

const usual = { id: "Its id.", name: "Its name.", createdAt: "When it was made.", startedAt: "When an agent began.", endedAt: "When it ended.", at: "When.", bytes: "How large it is, in bytes.", work: "The work it belongs to.", text: "What it says.", model: "The model it uses." };
const paging = { first: "How many: 20 unless you say otherwise, and at most 100.", after: "The “next” of the page before." };
const KINDS = { OBJECT: ["objects", "object"], INPUT_OBJECT: ["inputs", "input"], ENUM: ["enums", "enum"] };

export const reference = ({ schema, safe, stop, listing, tabs }) => {
  const type = (name) => schema.find((one) => one.name === name) ?? stop(`the schema has no ${name}`);
  const spell = (t) => (t.kind === "NON_NULL" ? `${spell(t.ofType)}!` : t.kind === "LIST" ? `[${spell(t.ofType)}]` : t.name);
  const inside = (t) => (t.ofType ? inside(t.ofType) : t.name);
  const about = (t) => inside(t).replace(/(?<=.)Page$/, "");
  const root = (name) => type(name).fields;
  const code = (text) => `<code>${safe(text)}</code>`;
  const at = (name) => (words.types[name] ? `${KINDS[type(name).kind][0]}/${name}.html` : name === "Thing" ? "thing.html" : `scalars.html#${name}`);
  /** A type as it is written, which leads to its page. */
  const typed = (t) => `<a class="type" href="${at(about(t))}">${code(spell(t))}</a>`;
  const must = (t, word) => (t.kind === "NON_NULL" ? `<span class="must">${word}</span>` : "");
  const more = (title, inner, open) => `<details class="more"${open ? " open" : ""}><summary>${title}</summary><div>${inner}</div></details>`;

  const row = ({ name, type: t, id, word, text, inner = "" }) =>
    `<div class="field"${id ? ` id="${id}"` : ""}><p class="sig"><b>${safe(name)}</b>${t ? typed(t) + must(t, word) : ""}</p><p>${safe(text)}</p>${inner}</div>`;
  const values = (name) => Object.entries(words.values[name]).map(([value, text]) => row({ name: value, text })).join("");
  const given = (list, told) => list.map((a) => {
    const kind = type(about(a.type)).kind;
    const inner = kind === "ENUM" ? more("Show values", values(about(a.type))) : kind === "INPUT_OBJECT" ? more("Show fields", given(type(about(a.type)).inputFields, words.fields[about(a.type)]), about(a.type) === "StartWork") : "";
    return row({ ...a, word: "required", text: told[a.name] || usual[a.name], inner });
  }).join("");
  const fields = (name, { ids, args } = {}) => type(name).fields.map((f) => row({
    ...f, id: ids && f.name, word: "non-null", text: words.fields[name][f.name] || usual[f.name] || stop(`${name}.${f.name} is not described`),
    inner: args && f.args.length ? more("Arguments", given(f.args, paging)) : "",
  })).join("");

  const needs = (need) => {
    if (!need) return "";
    if (need === "nothing") return '<p class="needs">Needs no permission.</p>';
    return `<p class="needs">Requires ${safe(need).replace(/^[a-z]+\.[a-z]+|^notify$/, (p) => `<a href="permissions.html#all-permissions">${code(p)}</a>`).replace(/ (repositories\.make)/, (_, p) => ` <a href="permissions.html#all-permissions">${code(p)}</a>`)}.</p>`;
  };
  const top = (name, kind, text, need) => `<h1>${name} <small>${kind}</small></h1>\n${needs(need)}<p class="lede">${safe(text)}</p>\n`;

  // The answers of the examples, worked out as the API would, from the made-up things.
  const answer = (query) => {
    const bits = query.replace(/#[^\n]*/g, "").match(/"[^"]*"|[\w$]+|[^\s\w]/g);
    let i = bits.indexOf("{");
    const until = (open, close) => { let deep = 0; const from = i; do { if (bits[i] === open) deep++; if (bits[i] === close) deep--; i++; } while (deep); return bits.slice(from, i); };
    const choose = (name, thing) => {
      const out = {};
      for (i++; bits[i] !== "}";) {
        const field = type(name).fields.find((f) => f.name === bits[i]) ?? stop(`an example asks ${name} for ${bits[i]}`);
        i++;
        const args = bits[i] === "(" ? until("(", ")") : [];
        const arg = (key) => (args.includes(key) ? args[args.indexOf(key) + 2] : null);
        const one = about(field.type), page = inside(field.type) !== one;
        let value = thing[field.name] ?? null;
        if (name === "Query") value = others[field.name] ?? (page ? Object.keys(world[one]).sort((a, b) => b - a) : arg("id"));
        if (name === "Mutation") value = results[field.name];
        if (bits[i] !== "{") { out[field.name] = value; continue; }
        const from = i;
        const find = (id) => (typeof id === "object" ? id : { id: String(id), ...(world[one][id] ?? stop(`samples.mjs has no ${one} ${id}`)) });
        if (value === null && !page) { until("{", "}"); out[field.name] = null; continue; }
        if (page) {
          const all = value ?? [], first = Number(arg("first") ?? 20), some = all.slice(0, first);
          out[field.name] = choose(inside(field.type), { nodes: some, next: all.length > first ? String(some.at(-1)) : null });
        } else if (Array.isArray(value)) {
          out[field.name] = value.map((id) => { i = from; return choose(one, find(id)); });
          if (!value.length) until("{", "}");
        } else out[field.name] = choose(one, find(value));
      }
      i++;
      return out;
    };
    return { data: choose(/^\s*mutation/.test(query) ? "Mutation" : "Query", {}) };
  };
  const pretty = (value, pad = "") => {
    const flat = JSON.stringify(value).replace(/("[^"]*")|([,:])/g, (_, text, mark) => text ?? `${mark} `).replace(/^\{(.+)\}$/, "{ $1 }");
    if (value === null || typeof value !== "object" || (flat.length + pad.length < 44 && !flat.slice(1).includes("{"))) return flat;
    const deep = `${pad}  `, list = Array.isArray(value);
    const lines = Object.entries(value).map(([key, one]) => `${deep}${list ? "" : `"${key}": `}${pretty(one, deep)}`);
    return `${list ? "[" : "{"}\n${lines.join(",\n")}\n${pad}${list ? "]" : "}"}`;
  };
  const example = (query, title) => {
    const js = query.replace(/`/g, "\\`").replace(/^/gm, "  ").trim();
    return tabs(title, [
      ["GraphQL", "graphql", query],
      ["Card or page", "js", `const data = await evoker.ask(\`\n  ${js}\n\`);`],
      ["Program", "js", `// ask() is the helper from the guide on programs.\nconst data = ask(\`\n  ${js}\n\`);`],
    ]) + listing(pretty(answer(query)), "json", "Response");
  };
  const readOne = (name) => {
    const [one] = Object.entries(words.reads).find(([field]) => about(root("Query").find((f) => f.name === field).type) === name);
    const id = name === "Work" ? 7 : Object.keys(world[name]).at(-1);
    return `{\n  ${one}(id: ${id}) {\n    ${asks[name][0]}\n  }\n}`;
  };
  const readMany = (name, many) => `{\n  ${many}(first: 2) {\n    nodes { ${asks[name][1]} }\n    next\n  }\n}`;

  const entry = (group, field, text, told) => `<div class="field"><p class="sig"><b><a href="${group}/${field.name}.html">${field.name}</a></b><span class="must">${group === "queries" ? "query" : "mutation"}</span></p><p>${safe(text)}</p>${field.args.length ? more("Arguments", given(field.args, told)) : ""}</div>`;
  const card = (title, links) => (links.length ? `<section class="map"><h2>${title}</h2><ul>${links.map(([href, name]) => `<li><a href="${href}">${code(name)}</a></li>`).join("")}</ul></section>` : "");

  const queries = Object.entries(words.reads).flatMap(([one, many]) => [one, many].map((name) => {
    const field = root("Query").find((f) => f.name === name), of = about(field.type), page = name === many;
    return { field, name, of, page, text: page ? `Gives ${one === "work" ? "all work" : one === "proof" ? "all proof" : name} in pages, with the newest first.` : `Gives one ${of.toLowerCase() === "work" ? "piece of work" : one} by its id.`, told: page ? paging : { id: `The id of the ${one}.` } };
  }));
  for (const [name, [of, text, more]] of Object.entries(words.others)) queries.push({ field: root("Query").find((f) => f.name === name), name, of, text, more, told: {} });
  const mutations = Object.entries(words.changes).map(([name, [text, need, query]]) => {
    const field = root("Mutation").find((f) => f.name === name);
    return { field, name, text, need, query, of: words.gives[name]?.[0] ?? (about(field.type) === "Work" ? "Work" : null), told: words.args[name] };
  });

  /** Everywhere a type is found: fields of other types, and arguments. */
  const uses = (name) => {
    const found = [];
    for (const one of Object.keys(words.types)) {
      for (const f of type(one).fields ?? type(one).inputFields ?? []) if (about(f.type) === name) found.push([`${at(one)}#${f.name}`, `${one}.${f.name}`]);
    }
    return found;
  };
  const taking = (name) => mutations.filter(({ field }) => field.args.some((a) => about(a.type) === name || (type(about(a.type)).inputFields ?? []).some((f) => about(f.type) === name)));
  const link = (group) => ({ name }) => [`${group}/${name}.html`, name];

  const pages = [];
  const page = (group, name, body, aside) => pages.push({ file: `${group}/${name}`, title: name, group, body, aside });
  for (const { field, name, of, page: many, text, told, more: note } of queries) {
    if (note) {
      const gives = `<div class="field"><p class="sig"><b>${of}</b>${typed(field.type)}</p><p>${safe(note)}</p>${type(of)?.fields ? more("Show fields", fields(of), true) : ""}</div>`;
      page("queries", name, top(name, "query", text, words.types[of]?.[1] ?? "repositories.read") + `<h2>Returns</h2>${gives}`, example(`{ ${name}${type(of).fields ? ` { ${type(of).fields.map((f) => f.name).join(" ")} }` : ""} }`, "Example"));
      continue;
    }
    const back = many
      ? `<div class="field"><p class="sig"><b>nodes</b><a class="type" href="${at(of)}">${code(`[${of}!]!`)}</a><span class="must">non-null</span></p><p>What is on this page.</p>${more("Show fields", fields(of))}</div>`
        + row({ name: "next", type: { kind: "SCALAR", name: "ID" }, text: "Give this as “after” to get the following page. Empty when there is no more." })
      : `<div class="field"><p class="sig"><b>${of}</b>${typed(field.type)}</p><p>${safe(words.types[of][0])} Empty when there is none with that id.</p>${more("Show fields", fields(of))}</div>`;
    page("queries", name, top(name, "query", text, words.types[of][1]) + `<h2>Arguments</h2>${given(field.args, told)}<h2>Returns</h2>${many ? `<p>A <a href="requests.html#pages-of-a-list">page of a list</a>, <code>${inside(field.type)}</code>.</p>` : ""}${back}`,
      example(many ? readMany(of, name) : readOne(of), `Read ${many ? "the last two" : "one"}`));
  }
  for (const { field, name, text, need, query, told } of mutations) {
    const back = words.gives[name]
      ? row({ name, type: field.type, word: "non-null", text: words.gives[name][1] })
      : `<div class="field"><p class="sig"><b>Work</b>${typed(field.type)}<span class="must">non-null</span></p><p>The work, as it is after this.</p>${more("Show fields", fields("Work"))}</div>`;
    page("mutations", name, top(name, "mutation", text, need) + `<h2>Arguments</h2>${given(field.args, told)}<h2>Returns</h2>${back}`, example(query, "Example"));
  }
  const listen = 'subscription {\n  events(after: "120") {\n    id at by what type thing\n  }\n}';
  page("subscriptions", "events", top("events", "subscription", "Tells of everything that happens, as it happens.", null)
    + `<p>Programs are woken by events, and <code>evoker.live</code> in cards and pages already uses them, so an add-on rarely needs this itself. See <a href="events.html">Events</a> for all there are.</p><h2>Arguments</h2>${given(root("Subscription")[0].args, { after: "The id of the last event you saw, to get what you missed." })}<h2>Returns</h2><div class="field"><p class="sig"><b>Event</b>${typed(root("Subscription")[0].type)}<span class="must">non-null</span></p><p>One for each thing that happens.</p>${more("Show fields", fields("Event"))}</div>`,
    listing(listen, "graphql", "Subscription") + listing(pretty({ data: { events: { id: "121", at: "2027-01-10T08:19:00Z", by: "agent:3", what: "work.done", type: "Work", thing: "7" } } }), "json", "Each event"));

  for (const [name, [text, need]] of Object.entries(words.types)) {
    const { kind } = type(name), [group, word] = KINDS[kind];
    const reads = queries.filter(({ of }) => of === name), changes = mutations.filter(({ of }) => of === name);
    let body = top(name, word, text, need), aside = "";
    if (kind === "OBJECT") {
      body += `<h2>Fields</h2>${fields(name, { ids: true, args: true })}`;
      if (reads.length) body += `<h2>Queries</h2>${reads.map((q) => entry("queries", q.field, q.text, q.told)).join("")}`;
      if (changes.length) body += `<h2>Mutations</h2>${changes.map((m) => entry("mutations", m.field, m.text, m.told)).join("")}`;
      if (asks[name]) aside += example(readOne(name), "Example");
      const thing = name === "Event" || asks[name];
      aside += card("Fields with this object", uses(name)) + card("Queried by", reads.map(link("queries"))) + card("Mutated by", changes.map(link("mutations")))
        + (name === "Event" ? card("Heard with", [["subscriptions/events.html", "events"]]) : thing ? card("Part of", [["thing.html", "Thing"]]) : "");
    } else if (kind === "ENUM") {
      body += `<h2>Values</h2>${values(name)}`;
      aside += card("Fields with this enum", uses(name)) + card("Taken by", taking(name).map(link("mutations")));
    } else {
      body += `<h2>Fields</h2>${type(name).inputFields.map((f) => given([f], words.fields[name]).replace('class="field"', `class="field" id="${f.name}"`)).join("")}`;
      aside += card("Fields with this input", uses(name)) + card("Taken by", taking(name).map(link("mutations")));
    }
    page(group, name, body, aside);
  }

  const list = (rows) => `<dl class="all">${rows.map(([href, name, text]) => `<div><dt><a href="${href}">${code(name)}</a></dt><dd>${safe(text)}</dd></div>`).join("")}</dl>`;
  const typesOf = (kind) => Object.entries(words.types).filter(([name]) => type(name).kind === kind).map(([name, [text]]) => [at(name), name, text]);
  return {
    pages,
    parts: {
      ALL_QUERIES: list(queries.map((q) => [`queries/${q.name}.html`, q.name, q.text])),
      ALL_MUTATIONS: list(mutations.map((m) => [`mutations/${m.name}.html`, m.name, m.text])),
      ALL_OBJECTS: list(typesOf("OBJECT")), ALL_INPUTS: list(typesOf("INPUT_OBJECT")), ALL_ENUMS: list(typesOf("ENUM")),
      SCALARS: Object.entries(words.scalars).map(([name, text]) => `<h2 id="${name}">${name}</h2><p>${safe(text)}</p>`).join("\n"),
      THINGS: `<ul>${Object.keys(asks).map((name) => `<li><a href="${at(name)}">${code(name)}</a></li>`).join("")}</ul>`,
      THING_FIELDS: `<ul>${uses("Thing").map(([href, name]) => `<li><a href="${href}">${code(name)}</a></li>`).join("")}</ul>`,
    },
  };
};
