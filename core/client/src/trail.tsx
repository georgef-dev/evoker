// Where the person came from. Every page they open remembers it in the browser's own history, so that the link
// above a page leads there, also after going back and forth, or loading it again.
import type { Me } from "./api";
import { titleOf } from "./Pages";

interface From { at: string; y: number }
const from = () => (history.state as { from?: From | null } | null)?.from;

/** What scrolls: the middle of the home, and the whole page anywhere else. */
const scroller = () => document.querySelector("main.home:not(.editing) > .home-scroll") ?? document.documentElement;

/** An iPhone can leave the page moved up after its keyboard is gone, with what stays in place moved too. This puts it back. */
export function settleAfterKeyboard() {
  const view = window.visualViewport;
  if (!view) return;
  const look = () => setTimeout(() => {
    const typing = document.activeElement?.matches("input, textarea, select, iframe, [contenteditable]");
    if (!typing && view.scale === 1 && view.offsetTop > 0) scrollTo(0, scrollY);
  }, 100);
  addEventListener("focusout", look);
  view.addEventListener("resize", look);
}

let here = location.hash;
let landing = 0;
if (from() === undefined) history.replaceState({ from: null }, "");

/** Another page is open now. A new one gets to know the one before it, and one from before knows its own. */
export function moved() {
  if (from() === undefined) history.replaceState({ from: { at: here, y: scroller().scrollTop } }, "");
  here = location.hash;
  const y = landing;
  landing = 0;
  requestAnimationFrame(() => scroller().scrollTo(0, y));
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

/** Closes a page with an app in it. The browser counts each page of the app as a step back, and this skips them. */
export function leave(to: string) {
  const before = from();
  const { navigation } = window;
  const entry = before && navigation?.entries()[(navigation.currentEntry?.index ?? 0) - 1];
  if (before && entry?.url && new URL(entry.url).hash.slice(1) === before.at.slice(1)) {
    landing = before.y;
    navigation.traverseTo(entry.key);
    return;
  }
  // A browser that cannot do that opens it in the place of the app.
  history.replaceState({ from: null }, "", before ? before.at || "#/" : to);
  dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Opens a page in the place of this one, which is not to be gone back to. */
export function openInstead(to: string) {
  history.replaceState(history.state, "", to);
  dispatchEvent(new HashChangeEvent("hashchange"));
}

let led: string | undefined;

/** Something that waits leads to this page, where it can be settled. It may be open already. */
export function lead(to: string) {
  led = to;
  dispatchEvent(new Event("led"));
}

/** Whether the person was just led to this page. It says so once. */
export function wasLed(to: string): boolean {
  const is = led === to;
  if (is) led = undefined;
  return is;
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
