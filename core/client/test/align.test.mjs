import assert from "node:assert/strict";
import { test } from "node:test";
import { ways } from "../src/align.ts";

const over = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const wish = (count) => Array.from({ length: count }, (_, at) => ({ piece: `card${at}`, w: 8, h: at ? 24 : 45 }));

test("cards fill the screen, never lie on each other, and can be shuffled", () => {
  for (let count = 1; count <= 14; count++) {
    for (const least of [5, 7, 9]) {
      const all = ways(wish(count), { columns: 24, rows: 45, least });
      assert.ok(all.length >= (count === 1 ? 1 : 2), `${count} cards, least ${least}: ${all.length} ways`);
      for (const cards of all) {
        const high = Math.max(...cards.map(({ y, h }) => y + h));
        assert.equal(cards.length, count);
        assert.equal(cards.reduce((sum, { w, h }) => sum + w * h, 0), 24 * high);
        assert.ok(cards.every((a, at) => a.w >= least && a.h >= 12 && a.x >= 0 && a.x + a.w <= 24 && cards.every((b, other) => at === other || !over(a, b))));
      }
    }
  }
});

test("a few cards need no scrolling", () => {
  for (const count of [1, 2, 3, 4]) assert.equal(Math.max(...ways(wish(count), { columns: 24, rows: 45, least: 6 })[0].map(({ y, h }) => y + h)), 45);
});

test("the same cards give the same ways, and a phone has them one below the other", () => {
  const screen = { columns: 12, rows: 45, least: 9 };
  const all = ways(wish(4), screen);
  assert.deepEqual(all, ways(wish(4), screen));
  assert.ok(all.length > 3);
  for (const cards of all) assert.ok(cards.every(({ x, w }) => x === 0 && w === 12) && !cards.some((a, at) => cards.some((b, other) => at < other && over(a, b))));
  assert.deepEqual(ways([], screen), []);
});
