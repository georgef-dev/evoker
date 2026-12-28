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
const over = async (o) => {
  const t = await until(`objective ${o} ends`, async () => { const t = await track(o); return t?.run && t.run.state !== "going" && t; });
  if (!t) throw new Error(`objective ${o} did not end: ${JSON.stringify([await track(o), await allWork()])}`);
  return t;
};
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

lead: async ({ project, objective, track, over, until, check, send, wait }) => {
  const p = await project("One lead", 2);
  const o = await objective(p, "Decides: make it blue, please. choose something dear, with 1 features", 500);
  const works = async () => (await send("{ allWork(first: 100) { nodes { id title ask answer continues { id } about { ... on projects_Project { id } } } } }")).allWork.nodes.filter((w) => w.about?.id === p);
  const notes = async () => (await send("{ projects_notes(first: 50) { nodes { id kind text words from by over } } }")).projects_notes.nodes;
  const one = await over(o);
  check("it is met", one.run.state === "met", one.run.problem ?? "");
  const [plan, look] = [one.run.leading[0], one.run.leading[1]];
  check("words the person never said are refused as decided", /did not say that/.test(plan.answer), plan.answer);
  const blue = (await notes()).find((n) => n.text === "It is blue");
  check("what they did say is noted, with where", blue?.words === "make it BLUE please" && /in the objective/.test(blue.from), JSON.stringify(blue));
  const all = await works();
  check("the lead that checks carries on the one that planned", all.find((w) => w.id === look.id).continues?.id === plan.id);
  check("every agent after it reads what was decided", all.find((w) => w.title === "Feature 1").ask.includes("It is blue") && !all.find((w) => w.id === plan.id).ask.includes("It is blue"));
  check("an agent of a feature can leave something open", (await notes()).some((n) => n.by === "agent" && n.kind === "open" && !n.over));

  await send(`mutation { projects_putAddition(input: { objective: ${o}, text: "Hm, I want green after all.", at: "2026-12-01T09:00:00Z", by: "person" }) { id } }`);
  await until("the lead takes it up", async () => (await track(o)).run.features.length === 2);
  const two = await over(o);
  check("what the person adds after it was met goes to the same lead, in the same run", two.run.state === "met" && two.run.leading.length === 4, `${two.run.leading.length}`);
  const later = await works();
  check("and so on, one after the other", two.run.leading.slice(1).every((w, i) => later.find((x) => x.id === w.id).continues?.id === two.run.leading[i].id));
  check("a feature that follows another goes to its agent", later.find((w) => w.title === "Repaint").continues?.id === later.find((w) => w.title === "Feature 1").id);
  const now = await notes();
  check("what no longer holds is marked with what took its place", now.find((n) => n.text === "It is blue").over === "Replaced: It is green");
  check("and the lead settles what was open", now.some((n) => n.kind === "open" && n.over === "Settled: One file is enough"));
  check("nothing is on the page twice", now.filter((n) => n.text.startsWith("Kept in one file") && !n.over).length === 1);
  check("those who work later are told only what holds", /Decided by the person\n- \[\d+\] It is green[^\n]*\n\n/.test(later.find((w) => w.title === "Repaint").ask));

  const use = async (name, input, where = "") => { const r = await fetch(`http://127.0.0.1:${8137 + Object.keys(parts).indexOf("lead")}/try/projects_${name}${where}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }); return [r.status, await r.text()]; };
  check("only the chat about an objective hands on what the person said", (await use("goOn", {}, `?work=${plan.id}`))[0] === 422 && (await use("goOn", {}))[0] === 422);
},

// The person steers in the chat about an objective, and in the main chat.
chat: async ({ project, objective, over, until, check, send, track }) => {
  const p = await project("A chat for each", 2);
  const o = await objective(p, "Hut with 1 features\\n\\nMade of wood.", 500);
  const chat = async (of) => (await send(`{ threadAbout(about: { type: "projects_Objective", id: "${of}" }) { id title page answering work(first: 50) { nodes { id title says } }
    messages(first: 50) { nodes { by text fromChat did } } } }`)).threadAbout;
  const say = (words, thread = null) => send(`mutation { say(text: "${words}", files: [], thread: ${thread}) }`, false);
  const last = async (of) => { const it = await until("an answer", async () => { const c = await chat(of); return !c.answering && c; }); return it.messages.nodes[0]; };
  await over(o);
  await until("its last words", async () => (await chat(o)).messages.nodes[0].text === "Checked."); // It says it is met a little before.
  const one = await chat(o);
  check("an objective has a chat, on its page, by the name its lead gave it", one.title === "The little hut" && one.page === `/add-on/projects/objective/${o}`);
  const said = one.messages.nodes.toReversed();
  check("it begins with the objective, and what the lead says is there", said[0].text.includes("Made of wood.") && said[0].by.startsWith("person:") && said.slice(1).map((m) => m.text).join() === "Planned.,Checked.", JSON.stringify(said));
  check("all its work belongs to it, and only the lead speaks", one.work.nodes.length === 3 && one.work.nodes.every((w) => w.says === !w.title.startsWith("Feature")));

  await say("How is it going?", one.id);
  check("the lead answers there, and knows how it stands", /^It is met/.test((await last(o)).text));
  const before = (await track(o)).run.leading.length;
  await say("Please add a door, 2 metres wide", one.id);
  await until("the plan is made anew", async () => (await track(o)).run.leading.length > before);
  const two = await over(o);
  const work = (await send(`{ work(id: ${two.run.leading[before].id}) { ask continues { id } } }`)).work;
  check("what is steered there goes to the lead that plans, word for word", work.ask.includes("The person now adds this") && work.ask.includes("Please add a door, 2 metres wide") && Boolean(work.continues));
  check("and the person sees what came of it", (await chat(o)).messages.nodes.some((m) => m.did[0]?.text === "Planning it now"));
  await say("It is round from now on", one.id);
  await last(o);
  const notes = async () => (await send("{ projects_notes(first: 50) { nodes { text words from } } }")).projects_notes.nodes;
  check("what they decide there is noted, with where they said it", (await notes()).some((n) => n.text === "It is round" && /in the chat about/.test(n.from)), JSON.stringify(await notes()));
  await say("This is made up", one.id);
  check("what they never said is not", /did not say that/.test((await last(o)).text) && !(await notes()).some((n) => n.text === "It is square"));
  await say("In the wrong place", one.id);
  check("a new objective comes only from the main chat", /Only the main chat/.test((await last(o)).text));

  await say(`I want a shed for project ${p}`);
  const shed = await until("the shed", async () => (await send("{ projects_objectives(first: 9) { nodes { id text } } }")).projects_objectives.nodes.find((x) => x.text === "A quick shed"));
  check("the main chat can give a project something new to reach", (await over(shed.id)).run.state === "met");
  const its = (await chat(shed.id)).messages.nodes.at(-1);
  check("whose chat begins with what the person said in the main chat", its.text === `I want a shed for project ${p}` && its.fromChat);
  const main = await until("the main chat's answer", async () => (await send("{ messages(first: 5) { nodes { by text did } } }", false)).messages.nodes.find((m) => m.by === "lead"));
  check("which leads there, and has nothing else", main.did[0]?.open === `/add-on/projects/objective/${shed.id}` && (await send("{ messages(first: 50) { nodes { by } } }", false)).messages.nodes.filter((m) => m.by !== "evoker").length === 2, JSON.stringify((await send("{ messages(first: 50) { nodes { by text } } }", false)).messages.nodes));

  await send(`mutation { projects_putObjective(id: ${shed.id}, input: { project: ${p}, text: "A quick shed", limitCents: 1000, removed: true, starts: "once" }) { id } }`);
  check("a removed objective has no chat any more", await until("it is closed", async () => !(await chat(shed.id))));
},

together: async ({ project, objective, send, check, wait }) => {
  const made = [];
  await Promise.all([1, 2, 3, 4].map(async (n) => {
    for (let i = 0; i < 30; i++) { made.push(await objective(await project(`Pair ${n} ${i}`, 1), "quick", 100, 'starts: "schedule", every: "month", time: "09:00", day: 3, zone: "UTC"')); await wait(400 * Math.random()); }
  }));
  await wait(3000);
  const there = await Promise.all(made.map((o) => send(`{ it: projects_objective(id: ${o}) { id } }`).then((d) => d.it).catch(() => null)));
  check("an objective made right after its project stays", there.every(Boolean), `${there.filter((x) => !x).length} of ${made.length} are gone`);
},

stop: async ({ project, objective, track, over, until, check, send, wait }) => {
  const p = await project("Stopping", 1);
  const o = await objective(p, "Build with 2 features", 2000);
  const press = (why) => send(`mutation { projects_putStart(input: { objective: ${o}, why: "${why}" }) { id } }`);
  const waiting = async () => (await send("{ needs { title page does addOn } }")).needs;
  await until("work runs", async () => (await track(o))?.run?.leading.some((w) => w.state === "WORKING"));
  await press("stop");
  const t = await over(o);
  check("a stop ends the run and what runs in it", t.run.state === "stopped" && [...t.run.leading, ...t.run.features.map((f) => f.work)].every((w) => !w || !["WAITING", "WORKING", "ASKING"].includes(w.state)), JSON.stringify(t.run));
  await wait(2500);
  check("and nothing starts again by itself", (await track(o)).run.state === "stopped" && (await track(o)).run.leading.length === t.run.leading.length);
  check("what the person stopped does not wait for them", !(await waiting()).length, JSON.stringify(await waiting()));
  await send(`mutation { projects_putAddition(input: { objective: ${o}, text: "Go on with it", at: "${new Date().toISOString()}", by: "person" }) { id } }`);
  await until("it goes on", async () => (await track(o)).run.leading.length > t.run.leading.length);
  const met = await over(o);
  check("what they say then goes on with the same run", met.run.state === "met" && !met.earlier.length, JSON.stringify(met.run));

  const mute = await objective(p, "Stay silent", 1000);
  await over(mute);
  const need = await until("it is on the list", async () => (await waiting()).find((n) => n.page.endsWith(`/objective/${mute}`)));
  check("what failed is on Evoker's list of what waits", need.does === "See what happened" && need.addOn === "projects", JSON.stringify(need));
  await send(`mutation { projects_putObjective(id: ${mute}, input: { project: ${p}, text: "Stay silent", limitCents: 1000, starts: "once", removed: true }) { id } }`);
  check("and leaves it with its objective", await until("the list is empty", async () => !(await waiting()).length));
},

chain: async ({ project, objective, track, over, until, check, allWork, send, wait }) => {
  const p = await project("One after another", 3);
  const say = async (text) => {
    const had = (await send("{ messages(first: 1) { nodes { id } } }", false)).messages.nodes[0]?.id ?? 0;
    await send(`mutation { say(text: "${text}", files: [], thread: null) }`, false);
    return until(`an answer to ${text}`, async () => { const [m] = (await send("{ messages(first: 1) { nodes { id by text } } }", false)).messages.nodes; return m && m.by === "lead" && Number(m.id) > Number(had) && m.text; });
  };
  const paused = (yes) => send(`mutation { projects_putProject(id: ${p}, input: { name: "One after another", lead: 1, atOnce: 3, repository: 1, paused: ${yes}, removed: false }) { id } }`);
  const goals = async () => (await send("{ projects_objectives(first: 20) { nodes { id text starts limitCents waitsFor { id } } } }")).projects_objectives.nodes;
  const a = await objective(p, "Build one with 1 features", null);
  const b = await objective(p, "Build two with 1 features", 500, `starts: "after", waitsFor: [${a}]`);
  const told = await say(`A barn for project ${p} once ${a} and ${b} is there`);
  check("the main chat can add one that waits for others", /waits for .* and .*starts by itself/.test(told), told);
  const c = (await goals()).find((x) => x.text.includes("barn")).id;
  check("and it is kept as that", (await goals()).find((x) => x.id === c).waitsFor.map((x) => x.id).join() === `${a},${b}`);
  check("what waits has not begun", !(await track(b))?.run && !(await track(c))?.run);
  const loop = await say(`objective ${a} waits for ${c}.`);
  check("one at work cannot be made to wait", /worked on already/.test(loop), loop);
  const ta = await until("the first is met", async () => { const t = await track(a); return t?.run?.state === "met" && t; });
  const limits = [...ta.run.leading, ...ta.run.features.map((f) => f.work)].map((w) => w.limitCents);
  check("without a limit of its own, its work gets what the person lets any work cost", limits.length === 3 && limits.every((x) => x === 2500), limits.join());
  const tb = await over(b);
  check("the next one starts by itself", tb.run.state === "met" && tb.run.why === "after");
  check("the last one starts when both are met", (await over(c)).run.why === "after");
  const began = async (o) => Date.parse((await track(o)).run.leading[0].startedAt);
  check("one after another", await began(a) < await began(b) && await began(b) < await began(c));

  const round = await say(`objective ${a} waits for ${c}.`);
  check("they cannot wait for each other", /forever/.test(round) && (await goals()).find((x) => x.id === a).starts === "once", round);
  await paused(true);
  const d = await objective(p, "quick late", 100, `starts: "after", waitsFor: [${a}]`);
  await wait(1500);
  check("nothing starts while the project is paused", !(await track(d))?.run);
  await paused(false);
  check("one that waits for what is met already starts, as soon as it may", (await over(d)).run.state === "met");

  // What was told to wait in words has ended, not met. It waits for real from now on, and begins anew.
  const e = await objective(p, "silent with 1 features", 500);
  await over(e);
  const slow = await objective(p, "Build three with 1 features", 500);
  const held = await say(`objective ${e} waits for ${slow}.`);
  const te = await until("it is set aside", async () => { const t = await track(e); return !t.run && t; });
  check("one that ended can wait, and what it did is an earlier time", /starts by itself/.test(held) && te.earlier.length === 1, held);
  const free = await say(`objective ${e} waits for .`);
  await until("it starts", async () => (await track(e)).run);
  check("and with nothing to wait for it starts now", /starts now/.test(free) && (await goals()).find((x) => x.id === e).starts === "once", free);
  await over(slow);
  await send(`mutation { projects_putStart(input: { objective: ${a}, why: "person" }) { id } }`);
  await until("the first is met once more", async () => { const t = await track(a); return t.earlier.length === 1 && t.run?.state === "met"; });
  await wait(1500);
  check("doing the first once more does not start the others again", !(await track(b)).earlier.length && !(await track(d)).earlier.length);
  check("a list of what waits is empty but for what failed", (await send("{ needs { title } }")).needs.length === 1);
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
