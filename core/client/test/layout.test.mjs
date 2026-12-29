import assert from "node:assert/strict";
import { test } from "node:test";
import { flow, settle } from "../src/layout.ts";

const card = (piece, x, y, w, h) => ({ piece, x, y, w, h });
const at = (cards) => Object.fromEntries(cards.map(({ piece, y, h }) => [piece, [y, h]]));
const cards = [card("done", 12, 30, 10, 6), card("ring", 0, 0, 10, 28), card("now", 12, 2, 10, 14), card("things", 12, 18, 10, 10), card("wide", 0, 40, 24, 10)];

test("what is below something that grows or shrinks keeps its distance", () => {
  assert.deepEqual(at(flow(cards, {})), at(cards));
  assert.deepEqual(at(flow(cards, { now: 24 })), { ring: [0, 28], now: [2, 24], things: [28, 10], done: [40, 6], wide: [50, 10] });
  assert.deepEqual(at(flow(cards, { now: 4, things: 0 })), { ring: [0, 28], now: [2, 4], things: [8, 0], done: [10, 6], wide: [40, 10] });
});

test("nothing ever lies on something else", () => {
  let seed = 7;
  const some = (most) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
  for (let n = 0; n < 500; n++) {
    const all = [];
    for (let i = 0; i < 12; i++) {
      const one = card(`c${i}`, some(20), some(60), 4 + some(4), 3 + some(12));
      if (!all.some((a) => a.x < one.x + one.w && one.x < a.x + a.w && a.y < one.y + one.h && one.y < a.y + a.h)) all.push(one);
    }
    const next = flow(all, Object.fromEntries(all.filter(() => some(2)).map(({ piece }) => [piece, some(30)])));
    for (const a of next) for (const b of next) assert.ok(a === b || !a.h || !b.h || !(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), JSON.stringify([n, a, b]));
  }
});

test("what a moved card covers goes below it, in the order it stood in", () => {
  const next = at(settle(cards, card("ring", 12, 0, 10, 28)));
  assert.deepEqual(next, { done: [52, 6], ring: [0, 28], now: [28, 14], things: [42, 10], wide: [58, 10] });
  assert.deepEqual(at(settle(cards, card("ring", 0, 1, 10, 28))), { ...at(cards), ring: [1, 28] });
});
