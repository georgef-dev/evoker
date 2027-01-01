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
    const { page } = ask(`query($after: ID) { page: ${list}(first: 100, after: $after) { nodes { ${fields} } next } }`, { after });
    found.push(...page.nodes.filter(Boolean));
    after = page.next;
  } while (after);
  return found;
};

const { stores } = JSON.parse(readFileSync(new URL("./evoker.json", import.meta.url), "utf8"));
const id = (value) => (value && typeof value === "object" && "id" in value ? value.id : value);

// `put` replaces the whole thing, so every field is given each time: what `thing` holds, with `changes` over it.
export const put = (type, thing, changes = {}) => {
  Object.assign(thing, changes);
  const input = Object.fromEntries(Object.entries(stores[type]).map(([field, is]) => [field, /^JSON/.test(is) ? thing[field] ?? null : id(thing[field] ?? null)]));
  thing.id = ask(`mutation($id: ID, $input: looseends_${type}Input!) { it: looseends_put${type}(id: $id, input: $input) { id } }`, { id: thing.id ?? null, input }).it.id;
  return thing;
};
