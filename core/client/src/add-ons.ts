// How an add-on stands, in the words Settings uses for it.
import type { AddOn, Me } from "./api";
import { money } from "./parts";

export const PLACES: Record<string, string> = { chat: "your chat", work: "your list of work", repositories: "your list of what you’ve made", home: "your home" };
export const reached = ({ dayCents, spentDayCents }: AddOn) => dayCents !== null && spentDayCents >= dayCents;
/** Something about it only the person can put right. */
export const needsLook = (addOn: AddOn) => !!addOn.why || (addOn.on && (addOn.keys.some(({ given }) => !given) || (addOn.startsWork && reached(addOn))));

export function standing(me: Me, addOn: AddOn): string {
  const stands = Object.entries(me.screens).filter(([, piece]) => piece.startsWith(`${addOn.name}/`)).map(([place]) => PLACES[place]);
  return addOn.why ? "Something is wrong with it" : !addOn.on ? "Off" : addOn.keys.some(({ given }) => !given) ? "Needs a key from you"
    : addOn.startsWork && reached(addOn) ? "Its limit is reached, so its new work waits"
    : [stands.length ? `Is ${stands.join(" and ")}` : "On", addOn.startsWork && addOn.spentDayCents > 0 && `${money(addOn.spentDayCents)} in 24 hours`].filter(Boolean).join(" · ");
}
