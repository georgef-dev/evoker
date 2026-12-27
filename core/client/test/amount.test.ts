import assert from "node:assert/strict";
import { test } from "node:test";
import { amount } from "../src/amount.ts";

test("an amount is a number or a sum, in cents", () => {
  const good: [string, number][] = [["5", 500], ["$7.50", 750], ["7,50", 750], [" 0.63 + 10 ", 1063], ["+10", 1063], ["+10-1", 963], ["2*3+1", 700],
    ["1+2*3", 700], ["(1+2)*3", 900], ["10-2-3", 500], ["12/4/3", 100], ["3×2", 600], [".5", 50], ["0.1+0.2", 30]];
  for (const [written, cents] of good) assert.equal(amount(written, 63), cents, written);
  for (const wrong of ["", "five", "5x", "5+", "(5", "5)", "5 5+*2", "1/0", "*2", "1..2", "()", "$"]) assert.equal(amount(wrong, 63), undefined, wrong);
});
