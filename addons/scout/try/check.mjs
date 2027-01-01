// The automated tests: node try/check.mjs. First the rules for steps, then the add-on in a throwaway Evoker, which has
// no Projects in it.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { change, hand, move } from "../steps.mjs";

let failed = 0;
const check = (what, ok, more = "") => { console.log(ok ? "ok  " : "FAIL", what, ok ? "" : JSON.stringify(more)); if (!ok) failed++; };
const refuses = (what, f, words) => { try { f(); check(what, false, "it was let through"); } catch (error) { check(what, words.test(error.message), error.message); } };
const states = (plan) => plan.steps.map((s) => `${s.id}${s.state === "dropped" ? "x" : s.state[0]}`).join(" ");
const none = { steps: [], note: null };

// ---- The rules
const p = hand(none, ["1. Look", "Build **it**", "Try it"]);
check("a plan is handed in, and its first step is begun", states(p) === "1n 2l 3l" && p.steps[1].text === "Build it", p);
check("the same plan twice changes nothing", hand(p, ["Look", "Build it", "Try it"]) === p);
const q = move(p, { done: [1], doing: 2, note: "Half way" });
check("steps move on", states(q) === "1d 2n 3l" && q.note === "Half way", q);
check("the same move twice changes nothing", move(q, { done: [1], doing: 2, note: "Half way" }) === q && move(q, { done: [1], doing: 2 }) === q);
check("a step that is left for another is not ticked", states(move(q, { doing: 3 })) === "1d 2l 3n");
check("an old sentence goes when the steps move", move(q, { done: [2], doing: 3 }).note === null);
const r = change(q, { add: ["Ask around"], before: 3, drop: [3], why: "Not needed" });
check("steps are added and dropped, with why", states(r) === "1d 2n 4l 3x" && r.steps[2].added && r.steps[2].why === "Not needed", r);
check("the same change twice changes nothing", change(r, { add: ["Ask around"], before: 3, drop: [3], why: "Not needed" }) === r);
check("a dropped step can come back", change(r, { add: ["Try it"] }).steps.find((s) => s.id === 3).state === "left");
const s = hand(q, ["Build it", "Show it"]);
check("a new plan keeps what was done and what goes on, and drops the rest", states(s) === "1d 2n 4l 3x" && s.steps[2].added, s);
refuses("what was done cannot be dropped", () => change(q, { drop: [1] }), /is done/);
refuses("a step that is not there", () => move(p, { done: [9] }), /no step 9/);
refuses("moving without a plan", () => move(none, { done: [1] }), /no plan yet/);
refuses("dropping everything", () => change(p, { drop: [1, 2, 3] }), /no steps/);
refuses("a diary", () => hand(none, Array.from({ length: 13 }, (_, i) => `Step ${"abcdefghijklm"[i]}`)), /main ones/);

// ---- The whole of it
const port = 8161;
const base = `http://127.0.0.1:${port}`;
const evoker = spawn("evoker", ["--data", mkdtempSync(`${tmpdir()}/scout-`), "try", ".", "--port", String(port), "--agent", `node ${process.cwd()}/try/pretend.mjs`],
  { env: { ...process.env, TRY_PORT: String(port) }, stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"] });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const send = async (query, addOn = "scout") => {
  const answer = await fetch(`${base}/graphql`, { method: "POST", body: JSON.stringify({ query }), headers: { "content-type": "application/json", "x-evoker": "1", ...(addOn && { "x-evoker-add-on": addOn }) } });
  const { data, errors } = await answer.json();
  if (errors) throw new Error(errors[0].message);
  return data;
};
const use = async (name, input, work) => { const a = await fetch(`${base}/try/scout_${name}${work ? `?work=${work}` : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }); return { ok: a.ok, text: await a.text() }; };
const until = async (what, f, ms = 40000) => { for (const stop = Date.now() + ms; Date.now() < stop; await wait(200)) { const found = await f().catch(() => null); if (found) return found; } check(`in time: ${what}`, false); return null; };
const plans = async () => (await send("{ scout_plans(first: 50) { nodes { id steps note updatedAt told work { id state } } } }")).scout_plans.nodes;
const planOf = async (work) => (await plans()).find((x) => x.work?.id === work);
const work = async (id) => (await send(`{ work(id: ${id}) { id title ask answer state by may agent { name } limitCents continues { id } } }`)).work;
const begin = async (input) => { const a = await use("start", { title: input.ask, change: false, ...input }); return /work (\d+)/.exec(a.text)?.[1] ?? a; };
const ends = (id) => until(`work ${id} ends`, async () => { const w = await work(id); return ["DONE", "FAILED", "STOPPED"].includes(w.state) && w; });
const onHome = async (title) => { const its = (await send("{ going { title text done of page addOn state } }", null)).going.filter((g) => g.title === title); return its.length ? its : null; };
const said = async () => (await send("{ messages(first: 50) { nodes { by text } } }", null)).messages.nodes;
const about = async (words) => (await said()).filter((m) => m.by === "add-on:scout" && m.text.includes(words));

try {
  if (!(await until("Evoker is up", () => send("{ __typename }"), 10000))) throw new Error("Evoker did not start. LOUD=1 shows why");
  const fields = (await send("{ __schema { queryType { fields { name } } } }")).__schema.queryType.fields.map((f) => f.name);
  check("Projects is not here", !fields.includes("projects_tracks"));

  // These do not touch each other, so they run at the same time.
  await Promise.all([async () => {
  const a = await begin({ ask: "The page of trips", agent: "Sonnet", limitCents: 300, repository: 1, change: true });
  const done = await ends(a);
  check("the lead starts work with its agent, limit and repository", done.by === "add-on:scout" && done.agent.name === "sonnet" && done.limitCents === 300 && done.may === "CHANGE", done);
  check("its agent is told how to hand in steps", done.ask.startsWith("The page of trips") && done.ask.includes("scout_steps") && done.ask.includes("scout_move"));
  const plan = await until("its plan is told", async () => { const x = await planOf(a); return x?.told && x; });
  check("steps handed in, moved on, added and dropped are kept", states(plan) === "1d 2d 3d 4x 6d 5d", plan.steps);
  await wait(1500);
  const answers = await about("**The page of trips** is done");
  check("the answer comes into the chat, once", answers.length === 1 && answers[0].text.startsWith("**") && answers[0].text.includes("tried on a phone"), answers);

  const next = await begin({ ask: "LEAVES the rest", continues: Number(a) });
  check("work can be carried on", (await work(next)).continues?.id === a);
  await ends(next);
  check("steps left when it ends well are not ticked either", states(await planOf(next)) === "1d 2n 3l");
  }, async () => {
  const silent = await begin({ ask: "SILENT errand" });
  await ends(silent);
  await until("it is told", async () => (await about("SILENT")).length);
  check("work without a plan has none, and its answer still comes", !((await planOf(silent))?.steps?.length));
  }, async () => {
  const broken = await begin({ ask: "BREAKS badly" });
  check("work that fails", (await ends(broken)).state === "FAILED");
  check("a failure comes into the chat", Boolean(await until("the failure is told", async () => (await about("BREAKS")).find((m) => m.text.includes("failed")))));
  const left = await planOf(broken);
  check("what was not done when it failed is not ticked, though it told its plan more than once", states(left) === "1d 2n 3l", left.steps);
  const before = left.updatedAt;
  await use("steps", { steps: ["Read what there is", "Write it", "Check it"] }, broken);
  check("telling the program the same twice does not even change the time", (await planOf(broken)).updatedAt === before && (await plans()).filter((x) => x.work.id === broken).length === 1);
  }, async () => {
  const stopped = await begin({ ask: "SILENT and stopped" });
  await use("steps", { steps: ["Begin", "End"] }, stopped);
  const seen = await onHome("SILENT and stopped");
  check("the home shows its steps, once and as work that goes on", seen.length === 1 && seen[0].done === 0 && seen[0].of === 2 && seen[0].text === "Begin" && seen[0].addOn === "scout" && seen[0].page === `/add-on/scout/work/${stopped}`, seen);
  await send(`mutation { stopWork(id: ${stopped}) { id } }`);
  await until("the work is stopped", async () => (await work(stopped)).state === "STOPPED");
  await until("it goes from the home", async () => !(await onHome("SILENT and stopped")));
  await wait(1500);
  check("stopped work keeps its steps as they were, and the chat is not told", (await work(stopped)).state === "STOPPED" && states(await planOf(stopped)) === "1n 2l" && !(await about("stopped")).length);
  }, async () => {
  const heard = await begin({ ask: "Another page" });
  check("the lead can tell its agent more", (await use("tell", { work: Number(heard), text: "Make it blue" })).ok);
  check("an agent that does not exist is refused, with those there are", /There are: .*opus/.test((await use("start", { title: "x", ask: "x", change: false, agent: "nobody" })).text));
  check("an agent at work cannot start work past its limit", /main chat/.test((await use("start", { title: "x", ask: "x", change: false }, heard)).text));
  check("the lead cannot tell steps", /agent that does the work/.test((await use("steps", { steps: ["x"] })).text));
  await ends(heard);
  }].map((part) => part()));
} catch (error) { check(error.message, false, error.stack); } finally { evoker.kill(); }
console.log(failed ? `${failed} failed` : "All of it holds.");
process.exit(failed ? 1 : 0);
