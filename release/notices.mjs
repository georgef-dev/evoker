// The licenses of everything that is in the program, for the file NOTICES beside it.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const core = join(import.meta.dirname, "../core");
const texts = (folder) => readdirSync(folder, { withFileTypes: true })
  .filter((one) => one.isFile() && /^(licen[cs]e|copying|notice|copyright|unlicense)/i.test(one.name))
  .map(({ name }) => readFileSync(join(folder, name), "utf8").trim());
const all = [];

const said = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--locked"], { cwd: core, maxBuffer: 1 << 28 }));
const needed = new Set();
const nodes = new Map(said.resolve.nodes.map((node) => [node.id, node]));
const follow = (id) => {
  if (needed.has(id)) return;
  needed.add(id);
  for (const { pkg, dep_kinds: kinds } of nodes.get(id).deps) if (kinds.some(({ kind }) => kind === null)) follow(pkg);
};
follow(said.resolve.root);
for (const one of said.packages) {
  if (one.id !== said.resolve.root && needed.has(one.id)) all.push([`${one.name} ${one.version}`, one.license, texts(dirname(one.manifest_path))]);
}
const lock = JSON.parse(readFileSync(join(core, "client/package-lock.json"), "utf8")).packages;
for (const [path, { version, license, dev }] of Object.entries(lock)) {
  const folder = join(core, "client", path);
  if (path && !dev && existsSync(folder)) all.push([`${path.replace(/^.*node_modules\//, "")} ${version}`, license, texts(folder)]);
}
all.push(["TLA+ tools (tla2tools.jar)", "MIT", [readFileSync(join(import.meta.dirname, "tla-license.txt"), "utf8").trim()]]);

// The same text once, with all it is for.
const by = new Map();
for (const [name, license, words] of all) for (const text of words.length ? words : [`License: ${license}`]) by.set(text, [...(by.get(text) ?? []), `${name} (${license})`]);
console.log("Evoker holds the work of many others. Thank you.\n");
for (const [text, names] of by) console.log(`${"=".repeat(80)}\n${names.join("\n")}\n${"-".repeat(80)}\n${text}\n`);
