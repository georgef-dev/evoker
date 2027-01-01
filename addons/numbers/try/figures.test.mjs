// The counting by itself: node --test try/figures.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
process.env.TZ = "America/New_York";
await import("../figures.js");
const f = globalThis.figures;

const at = (local) => new Date(local).toISOString(); // Without a Z it is the clock of New York.
let last = 0;
const job = (o = {}) => ({ id: String(++last), title: "x", state: "DONE", may: "CHANGE", by: "lead", spentCents: 100, createdAt: at("2026-12-27T10:00"), startedAt: null, endedAt: at("2026-12-27T11:00"), agent: { id: "1" }, repository: null, partOf: null, reviews: null, ...o });
const review = (of, o = {}) => job({ partOf: { id: of.id }, reviews: { id: of.id }, may: "READ", spentCents: 10, ...o });
const now = new Date("2026-12-27T15:00");
const week = f.range({ days: 7 }, now, +new Date("2026-12-24T12:00"));
const none = (work) => f.grouping({ work, projects: [] });
const day = (list, d) => list.find((b) => b.from.getDate() === d);

test("a day ends at midnight where the person is, not in Greenwich", () => {
  const work = [job({ createdAt: at("2026-12-26T23:59:59") }), job({ createdAt: at("2026-12-27T00:00:00"), spentCents: 7 })];
  assert.equal(work[0].createdAt.slice(0, 10), "2026-12-27");
  const m = f.money({ work, groups: none(work), over: week });
  assert.equal(day(m.buckets, 26).total, 100);
  assert.equal(day(m.buckets, 27).total, 7);
});

test("the days when the clock changes are whole days", () => {
  for (const [a, hours] of [["2026-03-08", 23], ["2026-11-01", 25]]) {
    const [b] = f.buckets({ from: new Date(`${a}T00:00`), to: f.later(new Date(`${a}T00:00`), 1) });
    assert.equal((b.to - b.from) / 3600000, hours);
  }
  const over = { from: new Date("2026-10-30T00:00"), to: new Date("2026-11-04T00:00") };
  assert.deepEqual(f.buckets(over).map((b) => [b.from.getDate(), b.from.getHours()]), [[30, 0], [31, 0], [1, 0], [2, 0], [3, 0]]);
});

test("the days that are shown", () => {
  const dates = ({ from, to }) => [from.toLocaleDateString("en-CA"), f.later(to, -1).toLocaleDateString("en-CA")];
  const first = +new Date("2026-12-24T12:00");
  assert.deepEqual(dates(week), ["2026-12-21", "2026-12-27"]);
  assert.deepEqual(dates(f.range({ days: 90 }, now, first)), ["2026-12-21", "2026-12-27"], "nothing was recorded before, so a week");
  assert.deepEqual(dates(f.range({ days: 30 }, now, +new Date("2026-01-01"))), ["2026-11-28", "2026-12-27"]);
  assert.deepEqual(dates(f.range({}, now, +new Date("2026-06-03T09:00"))), ["2026-06-03", "2026-12-27"]);
  assert.deepEqual(dates(f.range({ days: 1 }, now, first)), ["2026-12-27", "2026-12-27"]);
  assert.deepEqual(dates(f.range({ days: 7 }, now, null)), ["2026-12-21", "2026-12-27"], "no data at all");
  assert.deepEqual(dates(f.range({ from: "2026-12-26T00:00", to: "2026-12-24T00:00" }, now, first)), ["2026-12-24", "2026-12-26"], "the wrong way round");
  assert.deepEqual(dates(f.range({ from: "2026-12-26T00:00", to: "2027-02-01T00:00" }, now, first)), ["2026-12-26", "2026-12-27"], "not past today");
});

test("a long time is shown by weeks from Monday, and loses nothing", () => {
  const list = f.buckets({ from: new Date("2026-10-01T00:00"), to: new Date("2026-12-28T00:00") });
  assert.ok(list.length < 15 && list[0].week);
  assert.ok(list.slice(1).every((b) => b.from.getDay() === 1));
  assert.ok(list.slice(1).every((b, i) => +b.from === +list[i].to));
});

test("the cost of parts and reviews is not counted twice", () => {
  const top = job({ spentCents: 500 });
  const part = job({ spentCents: 200, partOf: { id: top.id } });
  const work = [top, part, review(part, { spentCents: 50 }), review(top, { spentCents: 30 })];
  assert.equal(f.money({ work, groups: none(work), over: week }).total, 500);
  const k = f.byKind({ work, groups: none(work), kindOf: f.kinds({ work }), over: week });
  assert.equal(k.total, 500);
  assert.equal(k.by.review.cents, 80);
  assert.equal(k.by.build.cents, 420);
});

test("a part on another day counts there, and the rest where the work began", () => {
  const top = job({ spentCents: 500, createdAt: at("2026-12-25T22:00"), startedAt: at("2026-12-26T00:30") });
  const work = [top, review(top, { spentCents: 40 })];
  const m = f.money({ work, groups: none(work), over: week });
  assert.deepEqual([25, 26, 27].map((d) => day(m.buckets, d).total), [0, 460, 40]);
});

test("projects: what Projects says, then the parent, then the repository, and none has its own place", () => {
  const projects = [{ id: "1", name: "Shop", removed: false, repository: { id: "9" } }, { id: "2", name: "Blog", removed: false, repository: null }];
  const led = job(), feature = job({ repository: { id: "9", name: "shop" } }), byRepo = job({ repository: { id: "9", name: "shop" } }), loose = job();
  const work = [led, feature, byRepo, loose, review(led)];
  const groups = f.grouping({ work, projects, objectives: [{ id: "5", project: { id: "2" } }], runs: [{ objective: { id: "5" }, leading: [{ id: led.id }] }], features: [{ objective: { id: "5" }, work: { id: feature.id } }] });
  assert.deepEqual(work.map((w) => groups.of(w.id)), ["p2", "p2", "p1", "none", "p2"]);
  const m = f.money({ work, groups, over: week });
  assert.deepEqual(m.by, { p2: 190 + 10, p1: 100, none: 100 });
  assert.equal(f.money({ work, groups, project: "none", over: week }).total, 100);
  const shared = f.grouping({ work, projects: [projects[0], { ...projects[1], repository: { id: "9" } }] });
  assert.equal(shared.of(byRepo.id), "none", "two projects share the repository, so no guess");
  const without = f.grouping({ work, projects: null });
  assert.equal(without.names.get(without.of(byRepo.id)), "shop", "without Projects, by repository");
  assert.equal(without.names.get("none"), "No repository");
});

test("kinds of work go by what Evoker and Projects say, not by any title that looks like it", () => {
  const plan = job({ title: "Plan: a", may: "READ" }), check = job({ title: "Check: a", may: "READ" }), more = job({ title: "More: a", may: "READ" });
  const mine = job({ title: "Check: the garden", may: "READ" }), builds = job({ title: "Plan: B", may: "CHANGE" }), reads = job({ title: "A feature", may: "READ" });
  const old = job({ title: "Check: b", may: "READ", by: "add-on:projects" });
  const work = [plan, check, more, mine, builds, reads, review(builds), old];
  const kinds = f.kinds({ work, runs: [{ leading: [plan, check, more] }], features: [{ work: reads }] });
  assert.deepEqual(work.map((w) => kinds.get(w.id)), ["plan", "check", "plan", "other", "build", "build", "review", "check"]);
});

const ask = (w, from, to, o = {}) => ({ id: String(++last), work: w && { id: w.id }, text: "May it?", createdAt: at(from), answeredAt: to && at(to), ...o });
test("waits: over midnight, still open, and those that held nothing up", () => {
  const goes = job({ state: "ASKING", endedAt: null }), done = job(), stopped = job({ state: "STOPPED", endedAt: at("2026-12-25T09:30") });
  const work = [goes, done, stopped];
  const questions = [ask(done, "2026-12-25T23:00", "2026-12-26T01:30"), ask(goes, "2026-12-27T14:00", null), ask(stopped, "2026-12-25T09:00", null), ask(null, "2026-12-26T08:00", "2026-12-26T20:00")];
  const w = f.waits({ work, questions, groups: none(work), over: week, now });
  const minutes = Object.fromEntries(w.buckets.map((b) => [b.from.getDate(), b.ms / 60000]));
  assert.deepEqual([minutes[25], minutes[26], minutes[27]], [90, 90, 60]);
  assert.equal(w.ms / 60000, 240);
  assert.deepEqual(w.list.map((x) => [x.ms / 60000, x.open]), [[150, false], [60, true], [30, false]]);
  assert.equal(w.open, 1);
  assert.equal(w.others, 1);
  const later = f.waits({ work, questions, groups: none(work), over: week, now: new Date("2026-12-27T15:30") });
  assert.equal(later.ms / 60000, 270, "an open one goes on");
  const today = f.waits({ work, questions, groups: none(work), over: f.range({ days: 1 }, now, null), now });
  assert.equal(today.list.length, 1);
});

test("right the first time: rounds, not reviewers, and only what is done", () => {
  const once = job(), twice = job(), two = job(), goes = job({ state: "WORKING", endedAt: null }), broke = job(), not = job();
  const work = [once, review(once), twice, review(twice), review(twice), two, review(two, { agent: { id: "1" } }), review(two, { agent: { id: "2" } }),
    goes, review(goes), broke, review(broke, { state: "FAILED" }), review(broke), not];
  const r = f.reviews({ work, groups: none(work), over: week });
  assert.deepEqual([r.first, r.again.length, r.total], [3, 1, 4]);
  assert.equal(r.again[0].rounds, 2);
});

test("a loose end belongs where Loose ends itself puts it", () => {
  const repository = { id: "9", name: "shop" };
  const projects = [{ id: "3", name: "New", removed: false, repository: { id: "9" } }, { id: "2", name: "Old", removed: false, repository: { id: "9" } }, { id: "1", name: "Gone", removed: true, repository: { id: "9" } }];
  const { ofEnd } = f.grouping({ work: [], projects });
  assert.deepEqual([{ project: "3", repository }, { project: null, repository }, { project: "1", repository }, { project: "1" }, {}].map(ofEnd), ["p3", "p2", "p2", "none", "none"]);
});

test("loose ends: first said, closed, put back, and closed for good", () => {
  const e = (id, saidAt, o = {}) => ({ id, project: null, repository: null, saidAt: at(saidAt), sources: [], ...o });
  const c = (id, end, state, when) => ({ id, end: { id: end }, state, at: at(when) });
  const all = [e("1", "2026-12-27T09:00", { sources: [{ at: at("2026-12-22T09:00") }, { at: at("2026-12-27T09:00") }] }), e("2", "2026-12-25T09:00"), e("3", "2026-12-10T09:00")];
  const choices = [c("13", "2", "done", "2026-12-27T10:00"), c("12", "2", "open", "2026-12-26T10:00"), c("11", "2", "done", "2026-12-25T10:00"), c("10", "3", "never", "2026-12-26T10:00"), c("14", "3", "done", "2026-12-26T11:00"), c("15", "1", "fix", "2026-12-27T11:00")];
  const n = f.ends({ ends: all, choices, groups: none([]), over: week, now });
  const days = Object.fromEntries(n.buckets.map((b) => [b.from.getDate(), [b.fresh, b.closed, b.open]]));
  assert.deepEqual(days, { 21: [0, 0, 1], 22: [1, 0, 2], 23: [0, 0, 2], 24: [0, 0, 2], 25: [1, 1, 2], 26: [1, 1, 2], 27: [0, 1, 1] });
  assert.deepEqual([n.open, n.fresh, n.closed], [1, 3, 3]);
});

test("nothing at all, and one day", () => {
  const groups = none([]);
  assert.equal(f.firstOf([]), null);
  assert.equal(f.money({ work: [], groups, over: week }).total, 0);
  assert.equal(f.byKind({ work: [], groups, kindOf: new Map(), over: week }).total, 0);
  assert.deepEqual([f.waits({ work: [], questions: [], groups, over: week, now }).ms, f.reviews({ work: [], groups, over: week }).total, f.ends({ ends: [], choices: [], groups, over: week, now }).any], [0, 0, false]);
  const work = [job()];
  const m = f.money({ work, groups: none(work), over: f.range({}, now, f.firstOf(work)) });
  assert.equal(m.buckets.length, 7);
  assert.equal(m.buckets.at(-1).total, 100);
});

test("several chosen projects add up, and a removed one is known as gone", () => {
  const projects = [{ id: "1", name: "Shop", removed: false, repository: { id: "7" } }, { id: "2", name: "Blog", removed: false, repository: { id: "8" } }, { id: "3", name: "Old", removed: true, repository: null }];
  const work = [job({ repository: { id: "7" } }), job({ repository: { id: "8" } }), job()];
  const groups = f.grouping({ work, projects });
  const total = (project) => f.money({ work, groups, project, over: week }).total;
  assert.deepEqual([total(["p1"]), total(["p1", "p2"]), total(["p1", "none"]), total([]), total(null)], [100, 200, 200, 300, 300]);
  assert.deepEqual([...groups.gone], ["p3"]);
});
