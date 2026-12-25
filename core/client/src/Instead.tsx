// Something of an add-on in the place of one of the core's screens. When it breaks, the core's own is
// there again.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { AddOn, Me } from "./api";
import { Frame } from "./Frame";

export interface Stands { addOn: AddOn; piece: string; page: string }
/** What stands in for a card of the core, or its home page, if the person chose that. */
export function standsIn(me: Me, place: string): Stands | undefined {
  const piece = me.screens[place];
  const addOn = piece && me.addOns.find(({ name, on }) => on && piece.startsWith(`${name}/`));
  if (!addOn) return undefined;
  const found = [...addOn.cards, ...addOn.pages].find(({ replaces }) => replaces === place);
  return found && { addOn, piece, page: found.page };
}

export function Instead({ of: { addOn, page }, place, title, children }: { of: Stands; place: string; title: string; children: ComponentChildren }) {
  const [why, setWhy] = useState<string>();
  if (why === undefined) {
    return <Frame addOn={addOn} file={page} title={title} within={place === "home" ? "page" : "card"} place={place} broke={setWhy} />;
  }
  return <>
    <p class="fell-back" role="status"><span>{addOn.title} could not show this, so this is Evoker’s own. <span class="meta">{why}</span></span>
      <button type="button" class="text-control" onClick={() => setWhy(undefined)}>Try it again</button></p>
    {children}
  </>;
}
