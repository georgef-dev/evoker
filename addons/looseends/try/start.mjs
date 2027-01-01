// Starts a throwaway Evoker with this add-on in it, and what a test needs around that.
//
// `evoker try` holds one add-on only, so for a try with Projects the copy gets stores of its own that stand in for
// those of Projects: the same names and fields, but for the word in front.
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const start = async (port, { projects = true, env = {} } = {}) => {
  let folder = root;
  if (projects) {
    folder = mkdtempSync(`${tmpdir()}/loose-copy-`);
    cpSync(root, folder, { recursive: true, filter: (f) => !/[\\/]\.git($|[\\/])/.test(f) });
    for (const f of readdirSync(folder, { recursive: true }).filter((x) => /\.(js|mjs)$/.test(x) && !x.startsWith("try")))
      writeFileSync(`${folder}/${f}`, readFileSync(`${folder}/${f}`, "utf8").replaceAll("projects_", "looseends_"));
    const manifest = JSON.parse(readFileSync(`${folder}/evoker.json`, "utf8"));
    manifest.stores.Project = { name: "String!", about: "String", removed: "Boolean!", unreviewed: "Boolean", showFirst: "Boolean", reviewer: "Agent", lead: "Agent", repository: "Repository" };
    manifest.stores.Note = { project: "Project", kind: "String!", text: "String!", words: "String", over: "String", pictures: "[Artifact!]" };
    writeFileSync(`${folder}/evoker.json`, JSON.stringify(manifest));
  }
  const data = mkdtempSync(`${tmpdir()}/loose-data-`);
  let evoker;
  const base = `http://127.0.0.1:${port}`;
  const send = async (query, variables = {}, addOn = true) => {
    const r = await fetch(`${base}/graphql`, { method: "POST", body: JSON.stringify({ query, variables }),
      headers: { "content-type": "application/json", "x-evoker": "1", ...(addOn && { "x-evoker-add-on": "looseends" }) } });
    const { data: got, errors } = await r.json();
    if (errors) throw new Error(errors[0].message);
    return got;
  };
  const until = async (what, f, ms = 40000) => {
    for (const stop = Date.now() + ms; Date.now() < stop; await wait(200)) { const r = await f(); if (r) return r; }
    throw new Error(`not in time: ${what}`);
  };
  const run = async () => {
    evoker = spawn("evoker", ["--data", data, "try", folder, "--port", String(port), "--agent", `node ${root}/try/pretend.mjs`],
      { env: { ...process.env, TRY_PORT: String(port), ...env }, stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"] });
    await until("evoker is up", () => send("{ __typename }").catch(() => null));
  };
  await run();
  const put = async (type, input, id = null) => (await send(`mutation($id: ID, $input: looseends_${type}Input!) { it: looseends_put${type}(id: $id, input: $input) { id } }`, { id, input })).it.id;
  const all = async (list, fields) => {
    const found = [];
    for (let after = null; ;) {
      const { page } = await send(`query($after: ID) { page: ${list}(first: 100, after: $after) { nodes { ${fields} } next } }`, { after });
      found.push(...page.nodes);
      if (!(after = page.next)) return found;
    }
  };
  const work = async () => all("allWork", "id title ask state may spentCents limitCents answer about { __typename ... on looseends_End { id } }");
  // A finished report, as other work would leave it.
  const report = async (title, text, { project, repository } = {}) => {
    const { it } = await send("mutation($input: StartWork!) { it: startWork(input: $input) { id } }", { input: { title, ask: `SEED\n${text}\nDEES`, may: "READ", repository, about: project ? { type: "looseends_Project", id: project } : null } });
    await until(`${title} is done`, async () => (await send("query($id: ID!) { work(id: $id) { state } }", { id: it.id })).work.state === "DONE");
    return it.id;
  };
  // With no waiting for more reports, unless a test is about that.
  let settings = null;
  const set = async (change) => { settings = { limitCents: 1000, zone: "America/New_York", quietMinutes: 0, checks: false, ...settings?.input, ...change }; const id = (await all("looseends_settingss", "id"))[0]?.id; await put("Settings", settings, id); settings = { input: settings }; };
  const ends = () => all("looseends_ends", "id text kind matters project repository { id } sources saidAt settledBy { id } settledWords");
  const status = async () => (await all("looseends_statuss", "read unread gaveUp state spentToday spentInAll nextAt"))[0];
  const calm = (state = "done", read = null) => until(`the status is ${state}${read === null ? "" : ` with ${read} read`}`, async () => { const s = await status(); return s?.state === state && (read === null || s.read === read) && s; });
  return { base, folder, send, put, all, work, report, set, ends, status, calm, until, stop: () => evoker.kill() };
};
