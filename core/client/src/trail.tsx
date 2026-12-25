// Where the person came from. Every page they open remembers it in the browser's own history, so that the link
// above a page leads there, also after going back and forth, or loading it again.
import type { Me } from "./api";
import { titleOf } from "./Pages";

interface From { at: string; y: number }
const from = () => (history.state as { from?: From | null } | null)?.from;

let here = location.hash;
let landing = 0;
if (from() === undefined) history.replaceState({ from: null }, "");

/** Another page is open now. A new one gets to know the one before it, and one from before knows its own. */
export function moved() {
  if (from() === undefined) history.replaceState({ from: { at: here, y: scrollY } }, "");
  here = location.hash;
  const y = landing;
  landing = 0;
  requestAnimationFrame(() => scrollTo(0, y));
}

/** The name of the page the person came from, if there is one and it is still there. */
export const cameFrom = (me: Me): string | undefined => {
  const before = from();
  return before ? titleOf(me, before.at) : undefined;
};

/** Goes there, to where they were on it. If they came from nowhere, it opens what this page belongs to. */
export function goBack(me: Me, to: string) {
  if (cameFrom(me) === undefined) return void (location.hash = to);
  landing = from()!.y;
  history.back();
}

/** Opens a page in the place of this one, which is not to be gone back to. */
export function openInstead(to: string) {
  history.replaceState(history.state, "", to);
  dispatchEvent(new HashChangeEvent("hashchange"));
}

/** The link above a page. `to` is what the page belongs to, for who came from nowhere. */
export function Back({ me, to }: { me: Me; to: string }) {
  return (
    <a class="back" href={to} onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      goBack(me, to);
    }}>{cameFrom(me) ?? titleOf(me, to)}</a>
  );
}
