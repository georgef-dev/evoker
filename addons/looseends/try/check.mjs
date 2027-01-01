// Checks what must hold, in throwaway Evokers. All: node try/check.mjs. One part: node try/check.mjs filter
// With LOUD=1 it shows what the program says when it fails.
import "../shared.js";
import { browser } from "./browser.mjs";
import { start, wait } from "./start.mjs";

const { loose } = globalThis;
let failed = 0;
const page = "/#/add-on/looseends/";
const parts = {
  async rules(check) {
    const projects = [{ id: "1", name: "Bakery", repository: { id: "7" } }, { id: "2", name: "Gone", removed: true, repository: { id: "8" } }];
    check("a project by its work", loose.groupOf({ project: "1" }, projects).key === "p1");
    check("a project by its repository", loose.groupOf({ repository: { id: "7", name: "x" } }, projects).name === "Bakery");
    check("a removed project and no project share the place for the rest", loose.groupOf({ project: "2", repository: { id: "8", name: "x" } }, projects).key === "none" && loose.groupOf({}, projects).key === "none");
    check("without Projects, by repository", loose.groupOf({ project: "1", repository: { id: "7", name: "bread" } }, null).name === "bread");
    let g = loose.toggle(null, "p1");
    check("a press picks one, a second adds one, the last taken away gives all", g.join() === "p1" && (g = loose.toggle(g, "none")).join() === "p1,none" && loose.toggle(loose.toggle(g, "p1"), "none") === null);
  },

  async reading(check, t) {
    const a = await t.put("Project", { name: "Bakery", removed: false, repository: 1 });
    const one = await t.report("First oven", "Built the oven.\nLoose before 3: The oven door has no lock yet, so keep children away.\nLoose you 2: Somebody must sign up for a gas account in person.", { project: a });
    await t.report("Check: the oven", "Loose gap 1: This line is in a check and must be skipped here.", { project: a });
    await t.report("Review: the oven", "Loose gap 1: This line is in a review and must be skipped here.", { project: a });
    await t.report("Empty handed", "LIE\nNothing at all is loose in this one.", { project: a });
    await t.set({});
    await t.calm("done", 2);
    let ends = await t.ends();
    check("finds what reports say, and leaves out checks and reviews", ends.length === 2 && ends.every((e) => e.project === a), JSON.stringify(ends.map((e) => e.text)));
    check("each keeps the exact words and its report", ends.every((e) => e.sources[0].work === one && e.text === e.sources[0].quote));
    const reading = () => t.work().then((all) => all.filter((w) => w.title.startsWith("Read ")));
    const jobs = await reading();
    check("one piece of reading, only looking", jobs.length === 1 && jobs[0].may === "READ");
    check("words that are not in the report are refused", jobs[0].answer.includes("These words are not in report"), jobs[0].answer);

    // As after a crash between starting the work and storing that it was: the batch is there, without its work.
    // Each time it is woken, the program is started anew and knows only what is stored.
    const [batch] = await t.all("looseends_batchs", "id reports day noted");
    await t.put("Batch", { reports: batch.reports, day: batch.day, noted: batch.noted, state: "planned" }, batch.id);
    await t.set({ limitCents: 900 });
    await t.until("the batch is closed", async () => (await t.all("looseends_batchs", "id state")).every((b) => b.state === "ended"));
    await t.set({ limitCents: 800 });
    await wait(1500);
    check("after a crash halfway nothing is read or paid for again", (await reading()).length === 1 && (await t.ends()).length === 2);

    // The same thing in other words, handed in twice, in a later report.
    await t.report("Second oven", "TWICE\nLoose before 3: The oven door has no lock yet, so keep all children away.", { project: a });
    await t.set({});
    await t.calm("done", 3);
    ends = await t.ends();
    check("the same loose end of two reports is one", ends.length === 2 && ends.find((e) => e.kind === "before").sources.length === 2, JSON.stringify(ends.map((e) => [e.text, e.sources.length])));
    const b = await t.put("Project", { name: "Boat", removed: false });
    await t.report("Boat oven", "Loose before 3: The oven door has no lock yet, so keep children away.", { project: b });
    await t.set({});
    await t.until("the boat is read", async () => (await t.ends()).length === 3);
    check("but not that of another project", true);

    // Later work settles one: only a suggestion.
    await t.calm("done", 4);
    await t.report("Gas", "Signed the papers.\nSettles: Somebody must sign up for a gas account", { project: a });
    await t.set({});
    const gas = await t.until("something seems settled", async () => (await t.ends()).find((e) => e.settledBy));
    const choices = await t.all("looseends_choices", "id state against end { id }");
    check("later work only suggests that it is settled", gas.kind === "you" && choices.length === 0 && loose.stand(gas, choices).state === "maybe");
    check("and a no to that holds", loose.stand(gas, [{ id: "9", state: "open", against: gas.settledBy.id, end: { id: gas.id } }]).state === "open");
  },

  async dismissed(check, t) {
    const a = await t.put("Project", { name: "Bakery", removed: false, repository: 1 });
    await t.report("Bread", "Loose gap 2: Very long names of bread are cut off on the label.\nLoose gap 1: The label printer was never tried with blue ink.", { project: a });
    await t.set({});
    await t.calm("done", 1);
    const [x, y] = await t.ends();
    await t.put("Choice", { end: x.id, state: "never", at: new Date().toISOString() });
    await t.put("Choice", { end: y.id, state: "done", at: new Date().toISOString() });
    await t.report("Bread again", "Loose gap 3: Very long names of bread are still cut off on the label.\nLoose gap 1: The label printer was never tried with blue ink.", { project: a });
    await t.set({});
    await t.until("it is read", async () => (await t.status()).read === 2);
    const ends = await t.ends();
    const choices = await t.all("looseends_choices", "id state end { id } work { id state }");
    check("what is settled does not come back, not in other words either", ends.length === 2 && ends.every((e) => loose.closed(loose.stand(e, choices).state)), JSON.stringify(ends.map((e) => e.text)));
    const [last] = (await t.work()).filter((w) => w.title.startsWith("Read "));
    check("the reader is told what is settled", last.ask.split("# Settled by the person")[1].split("# What later")[0].includes("label"));
  },

  async limit(check, t) {
    // The pretend agent costs 10 cents a time. Reports are put in batches of ten, so 24 of them take three.
    await t.set({ limitCents: 0 });
    for (let i = 0; i < 24; i += 6) await Promise.all([0, 1, 2, 3, 4, 5].map((n) => t.report(`Job ${i + n}`, `Loose gap 1: Thing${i + n} alpha${i + n} beta${i + n} gamma${i + n} is not tried.`)));
    await t.calm("off");
    check("a limit of nothing reads nothing", (await t.ends()).length === 0);
    await t.set({ limitCents: 30 }); // 30: a first batch, and then 20 is left, too little for a second.
    const s = await t.calm("limit");
    check("stops at the limit, and says what is left", s.read === 10 && s.unread === 14 && s.spentToday <= 30, JSON.stringify(s));
    const [job] = (await t.work()).filter((w) => w.title.startsWith("Read "));
    check("the work itself may cost no more than is left of the day", job.limitCents <= 30, String(job.limitCents));
    const ahead = Date.parse(s.nextAt) - Date.now();
    check("it goes on the next day", ahead > 0 && ahead < 24.5 * 3600000, s.nextAt);
    for (let i = 0; i < 3; i++) { await t.set({}); await wait(500); }
    check("being woken again does not give more", (await t.status()).read === 10);
    // The next day: what was spent belongs to the day before.
    for (const b of await t.all("looseends_batchs", "id reports state noted endedAt work { id }")) await t.put("Batch", { ...b, id: undefined, work: b.work?.id, day: "2020-01-01" }, b.id);
    await t.set({ limitCents: 1000 });
    const done = await t.calm("done", 24);
    const ends = await t.ends();
    check("then the rest is read, each once", done.read === 24 && done.unread === 0 && ends.length === 24 && ends.every((e) => e.sources.length === 1), `${done.read} ${ends.length}`);
  },

  async stuck(check, t) {
    await t.set({ quietMinutes: 30 });
    await t.report("Fresh", "Loose gap 1: Something that came just now is loose.");
    const soon = await t.calm("soon");
    check("a new report waits a little for more", Date.parse(soon.nextAt) > Date.now() + 20 * 60000);
    await t.set({ quietMinutes: 0 });
    await t.calm("done", 1);
    await t.report("Quiet", "MUTE\nThe reader says nothing of this one.");
    await t.set({});
    const s = await t.until("it is left alone", async () => { const now = await t.status(); if (now?.gaveUp) return now; await t.set({}); await wait(700); return null; });
    const jobs = (await t.work()).filter((w) => w.title.startsWith("Read "));
    check("a report that cannot be read is tried three times, no more", s.unread === 0 && s.gaveUp === 1 && jobs.length === 4, `${jobs.length}`);
  },

  async fix(check, t, web) {
    const a = await t.put("Project", { name: "Bakery", about: "Bread by post", removed: false, repository: 1, reviewer: null, unreviewed: true });
    await t.put("Note", { project: a, kind: "decided", text: "Only rye bread", words: "just rye please", pictures: [] });
    await t.put("Note", { project: a, kind: "decided", text: "Only white bread", over: "Replaced", pictures: [] });
    const id = await t.report("Bread", "Built the shop. SLOW\nLoose gap 2: Very long names of bread are cut off on the label.\nAround it: the label is 4 cm.", { project: a });
    await t.set({});
    await t.calm("done", 1);
    const screens = [await web.open(t.base + page, { width: 440, apart: true }), await web.open(t.base + page, { width: 1280, apart: true })];
    for (const s of screens) await s.says("cut off on the label");
    // Two presses at once on each of two devices.
    const twice = `(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent === "Fix it"); b.click(); b.click(); return true; })()`;
    await Promise.all(screens.map((s) => s.ask(twice)));
    await screens[0].says("Being fixed");
    await screens[1].says("Being fixed");
    const fixes = async () => (await t.work()).filter((w) => w.title.startsWith("Loose end:"));
    check("four presses on two devices start one piece of work", (await fixes()).length === 1, String((await fixes()).length));
    const [work] = await fixes();
    const asked = work.ask;
    check("it is told the loose end, its report and where it is from", asked.includes("cut off on the label") && asked.includes("the label is 4 cm") && asked.includes(`work ${id}`) && asked.includes('"Bread"'));
    check("and what was decided in the project, not what no longer holds", asked.includes("just rye please") && !asked.includes("Only white bread") && asked.includes("Bread by post"));
    check("it may change the repository", work.may === "CHANGE");
    await screens[0].says("The fix has ended", 60000);
    check("a fix that ended is only suggested as done", (await t.all("looseends_choices", "state")).every((c) => c.state === "fix"));
    await screens[0].press("Still open");
    await screens[0].until(`[...document.querySelectorAll("button")].some((x) => x.textContent === "Fix it")`);
    await screens[0].press("Fix it");
    await screens[0].says("Being fixed");
    check("only after that a second fix can start", (await fixes()).length === 2);
  },

  async filter(check, t, web) {
    const [a, b, c] = [await t.put("Project", { name: "Bakery", removed: false, repository: 1 }), await t.put("Project", { name: "Boat", removed: false }), await t.put("Project", { name: "Garden", removed: false })];
    await t.report("Bread", "Loose before 3: The bakery has no till that works.\nLoose gap 1: Bakery labels are too small.", { project: a });
    await t.report("Sail", "Loose you 2: The boat needs a harbour contract.", { project: b });
    await t.report("Odd job", "Loose gap 1: A stray thing of no project is open.");
    await t.set({});
    await t.calm("done", 3);
    const s = await web.open(t.base + page, { width: 440 });
    const press = (name) => s.until(`(() => { const x = [...document.querySelectorAll(".bar")].find((y) => y.firstChild.textContent === ${JSON.stringify(name)}); x?.click(); return Boolean(x); })()`);
    const has = async (...words) => { const text = await s.text(); return words.map((w) => text.includes(w)); };
    await s.says("harbour");
    check("all at first, also what has no project", (await has("no till", "harbour", "stray thing", "No project")).every(Boolean));
    check("projects are read live, also those with nothing loose", (await s.text()).includes("Garden"));
    await press("Bakery");
    await s.says("Showing 2 of 4");
    let [till, boat, stray] = await has("no till", "harbour", "stray thing");
    check("one project hides the others, and says how many", till && !boat && !stray && (await s.text()).includes("2 hidden"));
    await press("No project");
    await s.says("stray thing");
    [till, boat, stray] = await has("no till", "harbour", "stray thing");
    check("a second one comes with it", till && !boat && stray);
    check("nothing was marked as done", (await t.all("looseends_choices", "id")).length === 0);
    await wait(500);
    const later = await web.open(t.base + page, { width: 1280 });
    await later.says("stray thing");
    check("the choice is remembered", !(await later.text()).includes("harbour"));
    const card = await web.open(`${t.base}/#/`, { width: 1280 });
    await card.says("1 hidden");
    const text = await card.text();
    check("the card follows, says which, and counts what is hidden", text.includes("Only Bakery and those without a project") && !text.includes("harbour"), text);
    await s.press("Show all");
    await s.says("harbour");
    await s.ask(`(() => { [...document.querySelectorAll(".kind-choice")].find((x) => x.textContent.includes("Only you")).click(); return true; })()`);
    await s.says("Showing 1 of 4");
    [till, boat] = await has("no till", "harbour");
    check("by kind too", boat && !till);
    await s.press("Show all");
    await s.says("no till");
    await s.press("Doesn't matter");
    await s.says("Put back");
    await wait(600);
    const fresh = await web.open(t.base + page, { width: 440 });
    await fresh.says("Settled by you");
    check("what does not matter leaves the list, and can be put back", (await fresh.ask(`document.querySelectorAll(".end:not(.gone)").length`)) === 3);
    check("nothing scrolls sideways", (await s.wide()) <= 0);
  },

  async alone(check, t, web) {
    await t.report("Bread", "Loose before 3: The bakery has no till that works.", { repository: 1 });
    await t.report("Odd job", "Loose gap 1: A stray thing of no project is open.");
    await t.set({});
    await t.calm("done", 2);
    const s = await web.open(t.base + page, { width: 440 });
    await s.says("No repository");
    const { repository } = await t.send("{ repository(id: 1) { name } }");
    check("without Projects it goes by repository", (await s.text()).includes(repository.name));
    await s.press("Fix it");
    await s.says("Being fixed");
    check("and Fix it works", (await t.work()).filter((w) => w.title.startsWith("Loose end:")).length === 1);
  },
};

const NEEDS_WEB = ["fix", "filter", "alone"];
const chosen = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(parts);
await Promise.all(chosen.map(async (name, i) => {
  const check = (what, ok, more = "") => { console.log(ok ? "ok  " : "FAIL", `${name}:`, what, ok ? "" : more); if (!ok) failed++; };
  let t, web;
  try {
    t = name === "rules" ? null : await start(8400 + i, { projects: name !== "alone", env: name === "alone" ? { SLOW_FIX: "1" } : {} });
    web = NEEDS_WEB.includes(name) ? await browser(9400 + i) : null;
    await parts[name](check, t, web);
    if (web) check("no errors on the pages", !web.wrong.length, web.wrong.join("\n"));
  } catch (error) { check(error.stack, false); } finally { t?.stop(); web?.close(); }
}));
console.log(failed ? `${failed} failed` : "All hold.");
process.exit(failed ? 1 : 0);
