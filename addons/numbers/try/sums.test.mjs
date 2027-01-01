import test from "node:test";
import assert from "node:assert/strict";
import "../sums.js";
const { Sums } = globalThis;

const t = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const ms = (minutes) => minutes * 60000;
const now = Date.parse(t(1000));
const work = (id, from, start, end, more = {}) => ({
  id, title: id, state: "DONE", may: "CHANGE", createdAt: t(from), startedAt: start == null ? null : t(start), endedAt: end == null ? null : t(end), ...more,
});
const ask = (id, from, to) => ({ work: { id }, createdAt: t(from), answeredAt: to == null ? null : t(to) });
const check = (id, endMinute, minutes) => ({ work: { id }, checkedAt: t(endMinute), seconds: minutes * 60 });
const run = (works, { questions = [], models = [] } = {}, options = {}) =>
  Sums.sum(Sums.tasks({ works, questions, models }, now), { now, ...options });
const minutes = (result) => Object.fromEntries(Object.entries(result.kinds).filter(([, v]) => v).map(([k, v]) => [k, v / 60000]));

test("kinds follow what the task was for", () => {
  const r = run([work("a", 0, 0, 10), work("b", 0, 0, 5, { may: "READ" }), work("c", 0, 0, 3, { may: "READ", reviews: { id: "a" } })]);
  assert.deepEqual(minutes(r), { build: 10, plan: 5, review: 3 });
});

test("overlapping checks, questions and waiting to start count each minute once", () => {
  const r = run([work("a", 0, 10, 100)], {
    questions: [ask("a", 30, 60), ask("a", 40, 70)],
    models: [check("a", 25, 10), check("a", 28, 8), check("a", 65, 5)],
  });
  assert.deepEqual(minutes(r), { queue: 10, build: 37, check: 18, you: 35 });
  assert.equal(r.total, ms(100));
});

test("a check or question outside the task's time is cut off", () => {
  const r = run([work("a", 10, 10, 20)], { questions: [ask("a", 15, 50)], models: [check("a", 12, 30), check("a", 90, 5)] });
  assert.deepEqual(minutes(r), { check: 2, build: 3, you: 5 });
});

test("waiting for own parts is not added to the total twice", () => {
  const r = run([work("a", 0, 0, 60), work("r", 20, 20, 50, { may: "READ", reviews: { id: "a" }, partOf: { id: "a" } })]);
  assert.deepEqual(minutes(r), { build: 30, review: 30 });
  assert.equal(r.parts, ms(30));
});

test("on the clock, side by side work shares a minute and waiting shows only when nobody works", () => {
  const works = [work("a", 0, 0, 20), work("b", 0, 0, 10, { may: "READ" }), work("c", 0, 0, 40)];
  const r = run(works, { questions: [ask("c", 5, 30)] }, { how: "clock" });
  // 0-5: all three; 5-10: a and b; 10-20: a; 20-30: only c's question; 30-40: c.
  assert.equal(r.total, ms(40));
  assert.equal(Math.round(r.kinds.you), ms(10));
  assert.equal(Math.round(r.kinds.plan), Math.round(ms(5 / 3 + 2.5)));
});

test("on the clock, a parent waiting for a part that asks you is waiting for you", () => {
  const r = run(
    [work("a", 0, 0, 30), work("p", 10, 10, 30, { partOf: { id: "a" } })],
    { questions: [ask("p", 15, 30)] },
    { how: "clock" },
  );
  assert.deepEqual(minutes(r), { build: 15, you: 15 });
});

test("waiting to start behind the work it continues is waiting for other work", () => {
  const r = run([work("a", 0, 0, 10), work("b", 2, 15, 20, { continues: { id: "a" } })]);
  assert.deepEqual(minutes(r), { build: 15, other: 8, queue: 5 });
});

test("unfinished work runs to now", () => {
  const r = run([work("a", 990, 990, null, { state: "WORKING" })]);
  assert.deepEqual(minutes(r), { build: 10 });
  assert.equal(r.running, 1);
});

test("unfinished work with an open question waits for you until now", () => {
  const r = run([work("a", 900, 900, null, { state: "ASKING" })], { questions: [ask("a", 920, null)] });
  assert.deepEqual(minutes(r), { build: 20, you: 80 });
});

test("a paused task is not known since its last known moment, a held one waits", () => {
  const paused = run([work("a", 900, 900, null, { state: "WAITING" })], { models: [check("a", 910, 2)] });
  assert.deepEqual(minutes(paused), { build: 8, check: 2, unknown: 90 });
  const held = run([work("a", 990, 990, null, { state: "HELD" })]);
  assert.deepEqual(minutes(held), { other: 10 });
  const yours = run([work("a", 990, 990, null, { state: "HELD", waitsFor: "RELEASE" })]);
  assert.deepEqual(minutes(yours), { you: 10 });
});

test("not yet started work waits to start", () => {
  assert.deepEqual(minutes(run([work("a", 990, null, null, { state: "WAITING" })])), { queue: 10 });
  assert.deepEqual(minutes(run([work("a", 0, null, 7, { state: "STOPPED" })])), { queue: 7 });
});

test("missing times are counted as missing, not guessed", () => {
  const r = run([work("a", 0, 0, null), work("b", 0, null, 9), work("c", 0, 0, 5, { createdAt: null })]);
  assert.equal(r.missing, 3);
  assert.equal(r.total, 0);
});

test("period and project narrow the sums", () => {
  const works = [work("a", 0, 0, 30, { repository: { id: "1" } }), work("b", 0, 0, 30)];
  assert.equal(run(works, {}, { since: Date.parse(t(20)) }).total, ms(20));
  assert.equal(run(works, {}, { belongs: (w) => w.repository?.id === "1" }).total, ms(30));
  assert.equal(run(works, {}, { belongs: (w) => !w.repository }).total, ms(30));
});

test("durations in words", () => {
  assert.equal(Sums.words(20000), "under 1 min");
  assert.equal(Sums.words(ms(59)), "59 min");
  assert.equal(Sums.words(ms(125)), "2 h 5 min");
});
