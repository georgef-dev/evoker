// Runs the add-on in throwaway Evokers, one for each part, side by side, and checks that it holds to its limits.
// All of it: node try/check.mjs. One part: node try/check.mjs money
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
let failed = 0;
const part = async (name, port, test) => {
const base = `http://127.0.0.1:${port}`;
const data = mkdtempSync(`${tmpdir()}/projects-`);
const evoker = spawn("evoker", ["--data", data, "try", ".", "--port", String(port), "--agent", `node ${process.cwd()}/try/pretend.mjs`],
  { env: { ...process.env, TRY_PORT: String(port) }, stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const send = async (query, addOn = true) => {
  const r = await fetch(`${base}/graphql`, { method: "POST", body: JSON.stringify({ query }),
    headers: { "content-type": "application/json", "x-evoker": "1", ...(addOn && { "x-evoker-add-on": "projects" }) } });
  const { data, errors } = await r.json();
  if (errors) throw new Error(errors[0].message);
  return data;
};
const check = (what, ok, more = "") => { console.log(ok ? "ok  " : "FAIL", `${name}:`, what, more); if (!ok) failed++; };
const until = async (what, f, ms = 60000) => {
  for (const stop = Date.now() + ms; Date.now() < stop; await wait(300)) { const r = await f(); if (r) return r; }
  check(`in time: ${what}`, false); return null;
};
const project = async (name, atOnce, more = "") => (await send(`mutation { it: projects_putProject(input: { name: "${name}", lead: 1, atOnce: ${atOnce}, repository: 1, paused: false, removed: false ${more} }) { id } }`)).it.id;
const objective = async (p, text, limitCents, more = 'starts: "once"', id = null) => (await send(`mutation { it: projects_putObjective(id: ${id}, input: { project: ${p}, text: "${text}", limitCents: ${limitCents}, removed: false, ${more} }) { id } }`)).it.id;
const track = async (o) => (await send(`{ projects_tracks(first: 50) { nodes { nextAt objective { id } earlier { id }
  run { state why problem understood summary beforeCents leading { id agent { name } state answer spentCents limitCents startedAt endedAt } features { title objective { id } work { id state spentCents limitCents startedAt endedAt } } } } } }`)).projects_tracks.nodes.find((t) => t.objective?.id === o);
const over = (o) => until(`objective ${o} ends`, async () => { const t = await track(o); return t?.run && t.run.state !== "going" && t; });
const allWork = async () => (await send("{ allWork(first: 100) { nodes { id title state startedAt endedAt spentCents limitCents about { ... on projects_Project { id } } } } }")).allWork.nodes;
const peak = (work) => Math.max(0, ...work.filter((w) => w.startedAt).map((w) => work.filter((x) => x.startedAt && x.startedAt <= w.startedAt && (!x.endedAt || x.endedAt > w.startedAt)).length));
const cost = (t) => t.run.leading.concat(t.run.features.map((f) => f.work).filter(Boolean)).reduce((a, w) => a + w.spentCents, 0);

// The most an objective could have cost at any moment: what ended work cost, and all that running work was allowed.
const worst = (t) => {
  const work = t.run.leading.concat(t.run.features.map((f) => f.work).filter(Boolean));
  return Math.max(...work.map((w) => work.filter((x) => x.startedAt && x.startedAt <= w.startedAt)
    .reduce((a, x) => a + (x.endedAt && x.endedAt <= w.startedAt ? x.spentCents : x.limitCents), 0)));
};

try {
  await until("evoker is up", () => send("{ __typename }").catch(() => null));
  await test({ project, objective, track, over, until, check, allWork, send, peak, cost, worst, wait });
} catch (error) {
  check(error.message, false);
} finally {
  evoker.kill();
}
};

const parts = {
parallel: async ({ project, objective, track, over, until, check, allWork, send, peak, cost, worst, wait }) => {
  const p1 = await project("Two at once", 2);
  const a = await objective(p1, "Site with 5 features, early", 500);
  const b = await objective(p1, "Shop with 4 features", 500);
  const [ta, tb] = [await over(a), await over(b)];
  check("the lead chosen by the person plans", ta.run.leading.every((w) => w.agent.name === "opus"));
  check("the lead defined the features, each tied to its objective", ta.run.features.length === 5 && ta.run.features.every((f) => f.objective.id === a) && tb.run.features.length === 4);
  check("both objectives are met", ta.run.state === "met" && tb.run.state === "met", `${ta.run.state} ${tb.run.state}`);
  check("a feature before understanding, and finishing too early, are refused", /First say/.test(ta.run.leading[0].answer) && /are not done/.test(ta.run.leading[0].answer));
  const f = ta.run.features;
  check("a feature waits for the one it needs", f[4].work.startedAt >= f[0].work.endedAt);
  check("running work could never have cost more than the limit", worst(ta) <= 500 && worst(tb) <= 500, `${worst(ta)} and ${worst(tb)} of 500`);
  const w1 = (await allWork()).filter((w) => w.about?.id === p1);
  check("two at the same time, never more", peak(w1) === 2, `most at once: ${peak(w1)} of ${w1.length} works`);

  const p2 = await project("One at once", 1);
  const c = await objective(p2, "Page with 3 features", 500);
  await until("features wait", async () => (await track(c))?.run?.features.some((x) => x.work));
  await over(c);
  const w2 = (await allWork()).filter((w) => w.about?.id === p2);
  check("one at a time when set to one", peak(w2) === 1, `${w2.length} works`);
},

money: async ({ project, objective, track, over, until, check, allWork, send, peak, cost, worst, wait }) => {
  const p3 = await project("Small limit", 3);
  const g = await objective(p3, "greedy with 2 features", 100);
  const tg = await over(g);
  check("work stops at the limit of the objective", tg.run.state === "limit" && cost(tg) <= 100, `spent ${cost(tg)} of 100`);
  check("nor here, where money is short", worst(tg) <= 100, `${worst(tg)} of 100`);
  const n = tg.run.leading.length;
  await objective(p3, "greedy with 2 features", 160, 'starts: "once"', g);
  await until("it goes on after the limit is raised", async () => (await track(g)).run.leading.length > n);
  const tg2 = await over(g);
  check("raising the limit goes on, up to the new limit", tg2.run.state === "limit" && cost(tg2) > cost(tg) && cost(tg2) <= 160, `spent ${cost(tg2)} of 160`);
  await send(`mutation { projects_putStart(input: { objective: ${g}, why: "person" }) { id } }`);
  await until("a second run", async () => (await track(g)).earlier.length === 1);
  const tg3 = await over(g);
  check("starting a one-time objective again gives it no new money", cost(tg2) + cost(tg3) <= 160, `spent ${cost(tg2) + cost(tg3)} of 160`);

  const s = await objective(p3, "silent", 100);
  const ts = await over(s);
  check("a lead that does nothing is shown as failed", ts.run.state === "failed" && ts.run.problem.includes("nothing to say"));
},

starts: async ({ project, objective, track, over, until, check, allWork, send, peak, cost, worst, wait }) => {
  const p3 = await project("Starts", 3);
  const minute = new Date(Date.now() + 60000 + (new Date().getSeconds() > 50 ? 60000 : 0)).getUTCMinutes();
  const h = await objective(p3, "quick look", 100, `starts: "schedule", every: "hour", time: "00:${String(minute).padStart(2, "0")}", zone: "UTC"`);
  const k = await objective(p3, "quick follow", 100, `starts: "after", after: ${h}`);
  const r = await objective(p3, "quick repository", 100, 'starts: "repository", repository: 1');
  const th0 = await until("the next time is set", async () => { const t = await track(h); return t?.nextAt && t; });
  check("a schedule does not start before its time", !th0.run);
  const th = await until("the schedule starts it", async () => { const t = await track(h); return t.run && t.run.state !== "going" && t; }, 130000);
  check("a schedule starts it at its time, and sets the next", th?.run.why === "schedule" && Date.parse(th.nextAt) > Date.now() + 50 * 60000, th?.nextAt);
  const tk = await over(k);
  check("meeting one objective starts the one that follows it", tk?.run.why === "after");
  check("our own work in a repository did not start the one that waits for changes", !(await track(r)).run);
},

pause: async ({ project, objective, track, over, until, check, allWork, send, peak, cost, worst, wait }) => {
  const p4 = await project("Paused", 1, "").then(async (id) => { await send(`mutation { projects_putProject(id: ${id}, input: { name: "Paused", lead: 1, atOnce: 1, paused: true, removed: false }) { id } }`); return id; });
  const q = await objective(p4, "Wait with 2 features", 200);
  await wait(3000);
  check("a paused project starts nothing", !(await track(q))?.run);
  await send(`mutation { projects_putProject(id: ${p4}, input: { name: "Paused", lead: 1, atOnce: 1, paused: false, removed: false }) { id } }`);
  await until("work runs", async () => (await allWork()).some((w) => w.about?.id === p4 && w.state === "WORKING"));
  await send(`mutation { projects_putProject(id: ${p4}, input: { name: "Paused", lead: 1, atOnce: 1, paused: false, removed: true }) { id } }`);
  const gone = await until("a removed project is gone", async () => !(await send(`{ it: projects_project(id: ${p4}) { id } }`)).it);
  check("removing a project stops its work", gone && (await send("{ allWork(first: 100) { nodes { title state } } }")).allWork.nodes.every((w) => !(w.title.includes("Wait with") && ["WORKING", "WAITING"].includes(w.state))));
},
};

const chosen = process.argv[2] ? [process.argv[2]] : Object.keys(parts);
await Promise.all(chosen.map((name) => part(name, 8137 + Object.keys(parts).indexOf(name), parts[name])));
console.log(failed ? `${failed} failed` : "All held.");
process.exitCode = failed ? 1 : 0;
