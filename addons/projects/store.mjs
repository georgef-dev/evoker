// Reading and writing through Evoker's API.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export const ask = (query, variables = {}) => {
  const out = execFileSync("evoker", ["ask"], { input: JSON.stringify({ query, variables }), maxBuffer: 1 << 28 });
  const { data, errors } = JSON.parse(out);
  if (errors) throw new Error(errors[0].message);
  return data;
};

export const all = (list, fields) => {
  const found = [];
  let after = null;
  do {
    const page = ask(`query($after: ID) { page: ${list}(first: 50, after: $after) { nodes { ${fields} } next } }`, { after }).page;
    found.push(...page.nodes);
    after = page.next;
  } while (after);
  return found;
};

const { stores } = JSON.parse(readFileSync(new URL("./evoker.json", import.meta.url), "utf8"));
const id = (value) => (value && typeof value === "object" && "id" in value ? value.id : value);

// `put` replaces the whole thing, so every field is given each time: what `thing` holds, with `changes` over it.
export const put = (type, thing, changes = {}) => {
  Object.assign(thing, changes);
  const input = {};
  for (const field of Object.keys(stores[type])) {
    const value = thing[field] ?? null;
    input[field] = Array.isArray(value) ? value.map(id) : id(value);
  }
  const saved = ask(`mutation($id: ID, $input: projects_${type}Input!) { it: projects_put${type}(id: $id, input: $input) { id } }`,
    { id: thing.id ?? null, input }).it;
  thing.id = saved.id;
  return thing;
};

export const remove = (type, thing) => ask(`mutation($id: ID!) { projects_remove${type}(id: $id) }`, { id: thing.id });
