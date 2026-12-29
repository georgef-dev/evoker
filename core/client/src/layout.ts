// Where cards stand on a screen: whole columns and rows of a fine grid, with nothing between them but
// what the person leaves. Only what is under a card that is moved ever gives way, downward.

export interface Box { x: number; y: number; w: number; h: number }
export interface Card extends Box { piece: string }

/** How many columns a screen has, made on a phone and on anything wider. */
export const NARROW = 12;
export const WIDE = 24;
/** The height of a row, in pixels. */
export const ROW = 16;
/** The lowest a card can be, in rows: its bar and its corner fit beside each other. */
export const LEAST_ROWS = 6;
const MOST_ROWS = 2000;

const over = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const bottom = (cards: Box[]) => cards.reduce((most, { y, h }) => Math.max(most, y + h), 0);

/** As they are read: from the top, and from the left where they start at the same height. */
export const inOrder = <T extends Box>(cards: T[]): T[] => [...cards].sort((a, b) => a.y - b.y || a.x - b.x);

/** Keeps a card on the screen, at least as large as it can be. */
export function within(box: Box, columns: number, least: number): Box {
  const w = Math.min(Math.max(box.w, least), columns);
  const h = Math.min(Math.max(box.h, LEAST_ROWS), MOST_ROWS);
  return { w, h, x: Math.min(Math.max(box.x, 0), columns - w), y: Math.min(Math.max(box.y, 0), MOST_ROWS - h) };
}

/**
 * The cards with one of them put where it was let go. Whatever it then covers moves to just below it,
 * and so on, in the order they stood in. The order of the list stays, so that nothing is drawn anew.
 */
export function settle(cards: Card[], moved: Card): Card[] {
  const placed: Card[] = [{ ...moved }];
  for (const card of inOrder(cards)) {
    if (card.piece === moved.piece) continue;
    const next = { ...card };
    for (let on; (on = placed.find((one) => over(one, next)));) next.y = on.y + on.h;
    placed.push(next);
  }
  return cards.map(({ piece }) => placed.find((one) => one.piece === piece)!);
}

/** The highest free place, and there the one most to the left. */
export function freeSpot(cards: Box[], w: number, h: number, columns: number): { x: number; y: number } {
  const last = bottom(cards);
  for (let y = 0; y < last; y++) {
    for (let x = 0; x + w <= columns; x++) if (!cards.some((card) => over(card, { x, y, w, h }))) return { x, y };
  }
  return { x: 0, y: last };
}

/**
 * The cards when some are higher or lower than their place, by what is in them now. What is below one keeps its
 * distance to it, so the rest of the screen moves along.
 */
export function flow(cards: Card[], heights: Record<string, number>): Card[] {
  const beside = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w;
  const placed: { was: Card; now: Card }[] = [];
  for (const was of inOrder(cards)) {
    const above = placed.filter((one) => beside(one.was, was) && one.was.y + one.was.h <= was.y);
    const next = above.filter((one) => !above.some((other) => other !== one && beside(other.was, one.was) && one.was.y + one.was.h <= other.was.y));
    const y = Math.max(above.length ? 0 : was.y, ...next.map((one) => one.now.y + one.now.h + was.y - one.was.y - one.was.h), ...above.map((one) => one.now.y + one.now.h));
    placed.push({ was, now: { ...was, y, h: heights[was.piece] ?? was.h } });
  }
  return cards.map((card) => placed.find(({ was }) => was === card)!.now);
}
