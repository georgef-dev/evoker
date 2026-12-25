// Lines cards up so that they fill a screen, in more than one good way. A screen is cut in two, and
// each part again, at places that look right, until every card has one. Of many such cuts the best are
// kept: each card near the size it likes, and no lower than the screen when it can be helped.
import type { Box, Card } from "./layout";

export interface Wish { piece: string; w: number; h: number }
interface Screen { columns: number; rows: number; /** The least a card may be across. */ least: number }

const LOW = 12;
const CUTS = [1 / 2, 1 / 3, 2 / 3, 1 / 4, 3 / 4, 2 / 5, 3 / 5];

/** The same numbers each time for the same cards, so that shuffling goes on where it was. */
function random(seed: string) {
  let state = [...seed].reduce((sum, letter) => Math.imul(sum ^ letter.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function cut(box: Box, count: number, least: number, next: () => number): Box[] | undefined {
  if (count === 1) return [box];
  const share = CUTS[Math.floor(next() * CUTS.length)]!;
  // The larger part gets more of the cards, more or less.
  const first = Math.min(count - 1, Math.max(1, Math.round(count * share + (next() - 0.5) * 2)));
  const across = box.w >= least * 2 && (box.h < LOW * 2 || next() < 0.5);
  const size = Math.round((across ? box.w : box.h) * share);
  const low = across ? least : LOW;
  if (size < low || (across ? box.w : box.h) - size < low) return undefined;
  const [a, b] = across ? [{ ...box, w: size }, { ...box, x: box.x + size, w: box.w - size }]
    : [{ ...box, h: size }, { ...box, y: box.y + size, h: box.h - size }];
  const one = cut(a, first, least, next);
  const two = one && cut(b, count - first, least, next);
  return two && [...one, ...two];
}

/** Good ways for these cards to stand on a screen, the best first. */
export function ways(wishes: Wish[], { columns, rows, least }: Screen): Card[][] {
  if (!wishes.length) return [];
  const names = wishes.map(({ piece }) => piece).sort().join();
  const next = random(names);
  const mixed = <T>(all: T[]): T[] => all.map((one) => ({ one, at: next() })).sort((a, b) => a.at - b.at).map(({ one }) => one);
  if (columns < least * 2) {
    // Too narrow for two beside each other: one below the other, in another order each time.
    const stack = (all: Wish[]) => {
      let y = 0;
      return all.map(({ piece, h }) => ({ piece, x: 0, y: (y += h) - h, w: columns, h }));
    };
    const seen = new Map([wishes, ...Array.from({ length: 12 }, () => mixed(wishes))].map((all) => [all.map(({ piece }) => piece).join(), stack(all)]));
    return [...seen.values()];
  }
  const found = new Map<string, { cards: Card[]; cost: number }>();
  for (let height = 1; height <= 8 && (height === 1 || found.size < 60); height += 0.5) {
    const whole = { x: 0, y: 0, w: columns, h: Math.round(rows * height) };
    for (let tries = 0; tries < 1500; tries++) {
      const boxes = cut(whole, wishes.length, least, next);
      if (!boxes) continue;
      const given = mixed(boxes);
      let cost = (height - 1) * wishes.length;
      const cards = wishes.map(({ piece, w, h }, at) => {
        const box = given[at]!;
        cost += Math.abs(Math.log(box.w / w)) * 1.5 + Math.abs(Math.log(box.h / h));
        return { piece, ...box };
      });
      const key = JSON.stringify(cards);
      if (!found.has(key)) found.set(key, { cards, cost });
    }
  }
  const best = [...found.values()].sort((a, b) => a.cost - b.cost);
  if (!best.length) return [];
  // Ways that differ by a finger's width only would not look like a shuffle.
  const kept: Card[][] = [];
  for (const { cards, cost } of best) {
    if (kept.length >= 12 || cost > best[0]!.cost + 0.9 * wishes.length) break;
    const apart = (other: Card[]) => cards.some((card, at) => Math.abs(card.x - other[at]!.x) + Math.abs(card.w - other[at]!.w) > columns / 5
      || Math.abs(card.y - other[at]!.y) + Math.abs(card.h - other[at]!.h) > rows / 4);
    if (kept.every(apart)) kept.push(cards);
  }
  return kept;
}
