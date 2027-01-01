// A whole throwaway Evoker with a pretend person signed in, so that an add-on is offered, installed and updated as in the
// real one. Work and questions are written straight into its database, as no agent runs and times must lie in the past.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

export const here = (path) => fileURLToPath(new URL(path, import.meta.url));
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const start = async (port) => {
  const data = mkdtempSync(`${tmpdir()}/numbers-`);
  const base = `http://127.0.0.1:${port}`;
  const evoker = spawn("evoker", ["--data", data, "serve", "--listen", `127.0.0.1:${port}`], { stdio: "ignore" });
  process.on("exit", () => evoker.kill());
  const cli = (...args) => execFileSync("evoker", ["--data", data, ...args], { encoding: "utf8" }).trim();
  for (let i = 0; !(await fetch(base).catch(() => null)); i++) { if (i > 100) throw new Error("Evoker does not start"); await wait(100); }
  const link = cli("invite", "Sam", "--url", base);
  const cookie = (await fetch(link, { method: "POST", redirect: "manual", headers: { origin: base } })).headers.get("set-cookie").split(";")[0];
  const post = async (path, body, more = {}) => fetch(base + path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "x-evoker": "1", cookie, ...more } });

  const own = async (body) => { const r = await post("/own", body); if (!r.ok) throw new Error(await r.text()); };
  const me = async () => (await fetch(`${base}/me`, { headers: { cookie, "x-evoker": "1" } })).json();
  // As an add-on asks, with only what it may.
  const raw = async (addOn, query, variables) => (await post("/graphql", { query, variables }, addOn ? { "x-evoker-add-on": addOn } : {})).json();
  const ask = async (addOn, query, variables) => { const r = await raw(addOn, query, variables); if (r.errors) throw new Error(r.errors[0].message); return r.data; };
  const install = async (folder) => {
    cli("offer", folder);
    const { questions } = await ask(null, "{ questions(first: 1) { nodes { id text choices } } }");
    const [question] = questions.nodes;
    await own({ do: "answer", question: Number(question.id), answer: "Yes" });
    return question.text;
  };
  const db = (sql, ...values) => { const d = new DatabaseSync(`${data}/evoker.db`); try { d.exec("PRAGMA busy_timeout = 5000"); return /^\s*select/i.test(sql) ? d.prepare(sql).all(...values) : d.prepare(sql).run(...values); } finally { d.close(); } };
  const row = (table, values) => { const names = Object.keys(values); return Number(db(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`, ...Object.values(values)).lastInsertRowid); };
  const put = async (addOn, type, input) => (await ask(addOn, `mutation($input: ${addOn}_${type}Input!) { it: ${addOn}_put${type}(input: $input) { id } }`, { input })).it.id;
  return { base, cookie, data, own, me, raw, ask, install, db, row, put, stop: () => evoker.kill() };
};
