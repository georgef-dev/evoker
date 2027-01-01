// A throwaway Evoker with this add-on, with made-up work in every state, for tests in the browser and for pictures.
// `evoker try` starts with one add-on. This adds Projects to it, to see them together:
//   PROJECTS=/path/to/projects node try/scene.mjs pictures/     (without PROJECTS it is absent)
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { browser } from "./browser.mjs";

const [out = "pictures", portText = "8171"] = process.argv.slice(2);
const port = Number(portText);
const projects = process.env.PROJECTS;
mkdirSync(out, { recursive: true });
const top = mkdtempSync(`${tmpdir()}/scout-scene-`); // `evoker try` keeps its data in a folder in here.
const base = `http://127.0.0.1:${port}`;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
let failed = 0;
const check = (what, ok, more = "") => { console.log(ok ? "ok  " : "FAIL", what, ok ? "" : more); if (!ok) failed++; };

const server = spawn("evoker", ["try", ".", "--port", String(port)], { env: { ...process.env, TMPDIR: top }, stdio: ["ignore", "ignore", process.env.LOUD ? "inherit" : "ignore"] });
let window;
try {
  let up = false;
  for (let i = 0; i < 80 && !up; i++) { up = await fetch(base).then(() => true, () => false); if (!up) await wait(100); }
  if (!up) throw new Error("Evoker did not start. LOUD=1 shows why");
  const data = readdirSync(top).map((name) => `${top}/${name}`).find((folder) => existsSync(`${folder}/evoker.db`));
  // Its pretend agents rest, so that the made-up work stays as it is.
  const db = new DatabaseSync(`${data}/evoker.db`);
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("UPDATE agents SET paused_until = 9999999999");
  if (projects) {
    execFileSync("evoker", ["--data", data, "offer", projects]);
    const { id } = db.prepare("SELECT max(id) AS id FROM questions WHERE answer IS NULL").get();
    const yes = await fetch(`${base}/own`, { method: "POST", body: JSON.stringify({ do: "answer", question: id, answer: "Yes" }), headers: { "content-type": "application/json", "x-evoker": "1" } });
    if (!yes.ok) throw new Error(await yes.text());
    await wait(1500); // Its program hears that it is there, before there is anything.
  }

  const own = (what) => fetch(`${base}/own`, { method: "POST", body: JSON.stringify(what), headers: { "content-type": "application/json", "x-evoker": "1" } });
  await own({ do: "setTheme", theme: "device" });

  // ---- How the screens are read
  window = await browser(port + 1);
  const at2 = (path) => `${base}/#/add-on/scout${path}`;
  // A few pages at a time, each with connections of its own, as a browser keeps only a few to one place.
  let free = 6;
  const queue = [];
  const turn = async (f) => {
    if (free) free--; else await new Promise((go) => queue.push(go));
    try { return await f(); } finally { if (queue.length) queue.shift()(); else free++; }
  };
  const see = async (name, url, words, sizes = [[1280, 1000], [440, 950]]) => {
    const texts = await Promise.all(sizes.flatMap(([width, height]) => [true, false].map((dark) => turn(async () => {
      const page = await window.open(url, { width, height, dark, apart: true });
      await page.says(words, 8000).catch(() => check(`${name} says “${words}”`, false));
      await page.run(`[...document.querySelectorAll("button")].find((b) => b.textContent === "Later")?.click()`); // Evoker's own card with the question.
      await wait(500);
      if (await page.wide() > 0) check(`${name} at ${width} does not scroll sideways`, false);
      await page.picture(`${out}/${name}-${width > 600 ? "computer" : "phone"}-${dark ? "dark" : "light"}.png`);
      const text = await page.text();
      await page.close();
      return text;
    }))));
    return texts[0];
  };
  await Promise.all([see("empty", at2("/"), "Nothing is being worked on.", [[440, 700]]), see("gone", at2("/work/99"), "not there any more", [[440, 700]])]);

  // ---- Made-up work
  const at = (minutes) => new Date(Date.now() - minutes * 60e3).toISOString();
  const agent = db.prepare("SELECT id FROM agents WHERE name = 'opus'").get().id;
  const repository = db.prepare("SELECT min(id) AS id FROM repositories").get().id;
  const work = (w) => Number(db.prepare(`INSERT INTO work (title, ask, state, may, by, agent, repository, part_of, reviews, limit_cents, spent_cents, answer, created_at, started_at, ended_at, stage)
    VALUES (?, ?, ?, 'CHANGE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(w.title, w.ask ?? `${w.title}, please. It should be easy on a phone.`, w.state, w.by ?? "lead", agent, repository, w.part ?? null, w.reviews ?? null, w.limit ?? 1000, w.cents ?? 0,
    w.answer ?? null, at(w.start ?? 30), w.state === "WAITING" && !w.begun ? null : at(w.start ?? 30), w.end === undefined ? null : at(w.end), w.stage ?? null).lastInsertRowid);
  const row = (type, value) => Number(db.prepare("INSERT INTO rows (type, value) VALUES (?, ?)").run(type, JSON.stringify(value)).lastInsertRowid);
  const plan = (id, updated, steps, note = null) => row("scout_Plan", { work: id, steps, note, madeAt: at(updated + 10), updatedAt: at(updated), told: true });
  const steps = (states, ...texts) => texts.map((text, i) => ({ id: i + 1, text, state: { d: "done", n: "now", l: "left", x: "dropped" }[states[i]] }));
  const mark = "\n\n---\nTHE PERSON FOLLOWS ALONG\nHidden words for the agent.";
  const a = work({ title: "A page for the trips we plan", by: "add-on:scout", state: "WORKING", start: 42, cents: 187, ask: `Make a page for the trips we plan.\n\n- A list on a phone\n- One page for each trip${mark}` });
  const trip = steps("ddnxll", "Look at how trips are kept now", "Draw the page for a phone", "Build the page", "Add a map", "Make old trips fit the new page", "Try it with real trips");
  Object.assign(trip[3], { why: "You said maps can wait" });
  Object.assign(trip[4], { added: true, why: "Old trips have no dates" });
  plan(a, 4, trip, "The list works. The page of one trip is next.");
  work({ title: "Review: A page for the trips we plan", state: "WORKING", part: a, reviews: a, start: 2, cents: 12 });
  db.prepare("INSERT INTO proof (work, claim, how, held, evidence, created_at) VALUES (?, 'A trip without a date still shows', 'TESTS', 1, '12 tests passed', ?), (?, 'It was not tried on a real phone', 'NONE', NULL, NULL, ?)").run(a, at(6), a, at(5));
  db.prepare("INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, 'trips-phone.png', 3000, ?)").run(a, at(5));
  const b = work({ title: "Send the invoices of December", by: "add-on:scout", state: "ASKING", start: 65, cents: 74 });
  plan(b, 58, steps("dnll", "Find what was not sent", "Write the invoices", "Check the sums", "Send them"));
  db.prepare("INSERT INTO questions (work, by, text, choices, created_at) VALUES (?, ?, 'Should the discount for Jo go on the invoice of December, or on the next one?', '[\"December\",\"The next one\"]', ?)").run(b, `work:${b}`, at(57));
  const quiet = work({ title: "Tidy the photos", by: "add-on:scout", state: "WORKING", start: 130, cents: 240 });
  plan(quiet, 95, steps("dnl", "Find doubles", "Sort them by year", "Show what is left"));
  const fresh = work({ title: "Look for a train to Porto", by: "add-on:scout", state: "WORKING", start: 1, cents: 3 });
  const c = work({ title: "Build the add-on Weather", state: "WORKING", start: 23, cents: 96, limit: 2500 });
  work({ title: "Clean up the start page", state: "WAITING", start: 3 });
  const f = work({ title: "Move the old notes over", by: "add-on:scout", state: "FAILED", start: 300, end: 240, cents: 310, answer: "The old notes could not be read." });
  plan(f, 250, steps("ddnl", "Read the old notes", "Make room for them", "Copy them", "Check that none is missing"));
  const s = work({ title: "Try another font", by: "add-on:scout", state: "STOPPED", start: 500, end: 480, cents: 22 });
  plan(s, 490, steps("nl", "Pick three fonts", "Show them side by side"));
  const done = work({ title: "A dark look for the menu", by: "add-on:scout", state: "DONE", start: 1500, end: 1440, cents: 130, answer: "The menu has a **dark** look now." });
  plan(done, 1441, steps("ddd", "Find the colours", "Use them", "Look at it in both themes"));
  let objective = null;
  if (projects) {
    const p = row("projects_Project", { name: "Garden", about: null, atOnce: 2, paused: false, removed: false });
    objective = row("projects_Objective", { project: p, name: "Watering by itself", text: "Water the plants when it is dry", limitCents: 1500, removed: false, starts: "once" });
    const of = (w) => work({ by: "add-on:projects", ...w });
    const lead = of({ title: "Plan: Water the plants", state: "DONE", start: 90, end: 84, cents: 40 });
    const f1 = of({ title: "Read the sensors", state: "DONE", start: 83, end: 50, cents: 210 });
    const f2 = of({ title: "Open the tap", state: "WORKING", start: 49, cents: 120 });
    const feature = (title, w, needs = []) => row("projects_Feature", { objective, title, task: title, after: needs, work: w });
    const [x1, x2] = [feature("Read the sensors", f1), feature("Open the tap", f2)];
    const x3 = feature("A page with the last week", null, [x2]);
    const going = row("projects_Run", { objective, state: "going", why: "once", key: "k", startedAt: at(90), endedAt: null, understood: "Each bed is watered when its soil is dry.", leading: [lead], features: [x1, x2, x3], beforeCents: 0 });
    row("projects_Track", { objective, run: going, earlier: [] });
    const o2 = row("projects_Objective", { project: p, name: "Count the birds", text: "Count birds", limitCents: 500, removed: false, starts: "once" });
    const y1 = feature("Put up the camera", of({ title: "Put up the camera", state: "FAILED", start: 900, end: 860, cents: 90, answer: "No camera was found." }));
    const y2 = feature("Know the birds", null, [y1]);
    row("projects_Track", { objective: o2, run: row("projects_Run", { objective: o2, state: "failed", why: "once", key: "k2", startedAt: at(910), endedAt: at(855), leading: [], features: [y1, y2], beforeCents: 0, summary: "The camera is missing." }), earlier: [] });
  }
  db.close();

  // ---- What the screens say
  const list = await see("list", at2("/"), "One thing waits for you.");
  check("the list shows steps, the step at hand and when it was told", /2 of 5\s+steps done/.test(list) && list.includes("Build the page") && list.includes("plan updated 4 min ago"), list);
  check("work without a plan says so", list.includes("This work cannot tell its steps") && list.includes("No plan handed in yet"), list);
  check("what waits for the person comes first", list.indexOf("Send the invoices") < list.indexOf("A page for the trips"), list);
  const one = await see("work", at2(`/work/${a}`), "2 of 5 steps done", [[1280, 1100], [440, 1250]]);
  check("one piece of work: steps, note, dropped, review, money", ["The list works.", "Added later", "1 step dropped", "Reviews", "$1.87 of $10.00"].every((x) => one.includes(x)) && !one.includes("Hidden words"), one);
  const [asked, old, new1, other, broke, halted, ended] = await Promise.all([[b, "Asks you: "], [quiet, "may be further"], [fresh, "No plan handed in yet"], [c, "cannot tell its steps"], [f, "2 steps not marked as done"], [s, "2 steps not marked as done"], [done, "3 of 3 steps done"]]
    .map(([id, words], i) => see(`work-${["asks", "quiet", "new", "other", "failed", "stopped", "done"][i]}`, at2(`/work/${id}`), words, [[440, 950]])));
  check("a question leads to Evoker's own list", asked.includes("Answer"), asked);
  check("an old plan does not look live", old.includes("last updated this 1 h ago"), old);
  check("work that failed does not tick what is left", broke.includes("2 of 4 steps done") && broke.includes("Begun, not done") && broke.includes("Not done"), broke);
  check("work that was stopped does not either", halted.includes("0 of 2 steps done"), halted);
  if (projects) {
    const o = await see("objective", at2(`/objective/${objective}`), "1 of 3 features done");
    check("an objective shows its features", ["Open the tap", "After Open the tap", "Project Garden"].every((x) => o.includes(x)), o);
    check("the work of an objective is not in the list again", list.includes("Watering by itself") && !list.includes("Plan: Water"), list);
  } else check("without Projects nothing is wrong", !/wrong|Unknown/i.test(list) && !list.includes("feature"), list);
  check("no page had an error", !window.wrong.length, window.wrong.join("\n"));
} catch (error) { check(error.message, false, error.stack); } finally { window?.close(); server.kill(); }
console.log(failed ? `${failed} failed` : "All of it holds.");
process.exit(failed ? 1 : 0);
