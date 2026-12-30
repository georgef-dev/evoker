// The core's own cards.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { type AddOn, changed, type Me, own, useAsk } from "./api";
import { appAt } from "./App";
import { Approve } from "./Approve";
import { Chat } from "./Chat";
import { Files } from "./Files";
import { Frame } from "./Frame";
import { NowPiece, RingPiece, ThingsPiece } from "./Home";
import { Instead, Roomy, standsIn } from "./Instead";
import { type Card, flow } from "./layout";
import { Markdown } from "./Markdown";
import { Do, money, time, when } from "./parts";
import { Repositories } from "./Repositories";
import { mark, OPEN, state, WORK, type Work } from "./work";

export function WorkRow({ work }: { work: Work }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" class="thing small" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class={mark(work)} />
        <span class="thing-words"><span>{work.title}</span><span>{state(work)}</span></span>
        <span class="thing-end">{money(work.spentCents)}</span>
      </button>
      {open && <WorkDetail id={work.id} />}
    </li>
  );
}

export function WorkDetail({ id }: { id: string }) {
  const data = useAsk<{ work: Work & {
    parts: { nodes: Work[] };
    proof: { nodes: { id: string; claim: string; how: string; held: boolean | null; evidence: string }[] };
    artifacts: { nodes: { id: string; name: string }[] };
  } }>(`{ work(id: ${id}) { ${WORK} parts(first: 50) { nodes { ${WORK} } }
    proof(first: 50) { nodes { id claim how held evidence } } artifacts(first: 50) { nodes { id name } } } }`);
  const work = data?.work;
  if (!work) return null;
  const how: Record<string, string> = { TESTS: "Tested", REVIEW: "Reviewed", MODEL: "Proven", NONE: "Not checked" };
  return (
    <div class="detail">
      <p class="meta">{[work.agent?.name, work.repository?.name, work.limitCents === null ? money(work.spentCents) : `${money(work.spentCents)} of ${money(work.limitCents)}`, when(work.createdAt)].filter(Boolean).join(" · ")}</p>
      {work.pausedUntil && <p class="meta">The account of its agent is at its limit. It goes on by itself at {time(work.pausedUntil)}, with all it has.</p>}
      {OPEN.includes(work.state) && <Do what={() => own({ do: "stopWork", id: Number(id) }).then(changed)}>Stop</Do>}
      {work.state === "HELD" && work.waitsFor !== "RELEASE" && work.repository && <p><a class="button" href={appAt(work.repository.id, id)}>Try it</a></p>}
      {work.waitsFor === "RELEASE" && <Approve work={id} />}
      {work.answer && <Markdown text={work.answer} under={2} />}
      {work.link && <p><a href={work.link} target="_blank" rel="noopener">See the pull request</a></p>}
      {!!work.parts.nodes.length && <><h3>Parts</h3>
        <ul class="rows" role="list">{[...work.parts.nodes].reverse().map((part) => <WorkRow key={part.id} work={part} />)}</ul></>}
      {!!work.proof.nodes.length && <><h3>What was checked</h3>
        <ul class="proof" role="list">{[...work.proof.nodes].reverse().map((one) => (
          <li key={one.id}><strong class={one.held === false ? "wrong" : undefined}>{how[one.how]}{one.held === false && ", and it failed"}</strong> {one.claim}
            {one.evidence && <p class="meta">{one.evidence}</p>}</li>
        ))}</ul></>}
      <Files of={[...work.artifacts.nodes].reverse()} from="artifacts" />
      <details><summary class="meta">What was asked</summary><Markdown text={work.ask} under={2} /></details>
    </div>
  );
}

export interface CardKind { title: string; about: string; size?: [number, number] | null;
  /** It can be there any number of times. */ many?: boolean;
  /** It is as high as what is in it. */ bare?: boolean;
  /** Its height is the most it takes: with less in it, it is lower. `tall` hears how high it is. */ room?: boolean;
  /** Cards that are gone, whose place it takes: `needs/needs` was the one of an add-on. */ was?: string[];
  /** It is as high as it is wide. */ square?: boolean;
  show: (me: Me, renew: () => Promise<void>, tall?: (height: number) => void) => ComponentChildren;
  /** The same without its room around it, inside of what could not stand in for it. */ plain?: (me: Me) => ComponentChildren }
export const cards: Record<string, CardKind> = {
  ring: { title: "The ring", about: "What goes on, at a glance", size: [10, 28], bare: true, square: true, show: () => <RingPiece /> },
  now: { title: "What needs you", about: "The first of it, to answer right there", size: [10, 14], bare: true, was: ["needs/needs"], show: (me) => <NowPiece me={me} /> },
  things: { title: "What goes on", about: "Each thing on the ring, in words", size: [10, 20], bare: true, show: (me) => <ThingsPiece me={me} /> },
  chat: { title: "Chat", about: "Say what you want", show: (me) => <Chat me={me} /> },
  repositories: { title: "What you’ve made", about: "Your apps and everything else that was built", room: true, plain: (me) => <Repositories me={me} />, show: (me, _, tall) => <Roomy tall={tall!}><Repositories me={me} /></Roomy> },
};

/** Whether a card of this add-on has taken the place of this one, such as `evoker/work`. */
export const tookOver = (addOn: AddOn, gone: string) => addOn.on ? addOn.cards.find(({ replaces, was }) => !replaces && was?.includes(gone)) : undefined;

const framed = (addOn: AddOn, { name, title, page, size, many }: AddOn["cards"][number], id?: string): CardKind =>
  ({ title, about: addOn.title, size, many, room: true, show: (_, __, tall) => <Frame key={`${addOn.base}${name}#${id}`} addOn={addOn} file={page} title={title} within="card" card={id} tall={tall} /> });

/**
 * What a placed card is, and which of `allCards` that makes it. One that can be there many times has its id after a
 * `#`. Placed before it could, or under an earlier name, its old name is its id. When it is gone, and another card
 * says that it does what this one did, it is that one: `now` is its name then.
 */
export function placed(me: Me, all: Record<string, CardKind>, piece: string): { of: string; kind: CardKind; now?: string } | undefined {
  const [of, id] = piece.split("#") as [string, string?];
  const [from, name] = of.split("/") as [string, string?];
  const addOn = me.addOns.find((one) => one.on && one.name === from);
  const card = addOn?.cards.find((one) => !one.replaces && (one.name === name || one.was?.includes(name!)));
  if (addOn && card) return { of: `${from}/${card.name}`, kind: card.many ? framed(addOn, card, id ?? name) : framed(addOn, card) };
  if (all[of]) return { of, kind: all[of] };
  const gone = name ? of : `evoker/${of}`;
  for (const other of me.addOns) {
    const next = tookOver(other, gone);
    if (!next) continue;
    const whole = `${other.name}/${next.name}`;
    const its = next.many ? id ?? name ?? of : undefined;
    return { of: whole, kind: framed(other, next, its), now: its ? `${whole}#${its}` : whole };
  }
  const own = Object.keys(cards).find((one) => cards[one]!.was?.includes(gone));
  return own ? { of: own, kind: all[own]!, now: own } : undefined;
}

/** The cards a person placed, with what is there now in the place of what is gone, and room for it. */
export function current(me: Me, all: Record<string, CardKind>, kept: Card[]): Card[] {
  const now = kept.map((card) => ({ card, found: placed(me, all, card.piece) }));
  if (!now.some(({ found }) => found?.now)) return kept;
  const there = new Set(now.flatMap(({ card, found }) => (found && !found.now ? [found.kind.many ? card.piece : found.of] : [])));
  const higher: Record<string, number> = {};
  const next = now.flatMap(({ card, found }) => {
    if (!found?.now) return [card];
    if (there.has(found.now)) return [];
    there.add(found.now);
    higher[found.now] = Math.max(card.h, found.kind.size?.[1] ?? 0);
    return [{ ...card, piece: found.now }];
  });
  return flow(next, higher);
}

/** Every card there is now: the core's, or what stands in for them, and those of add-ons that are on. */
export const allCards = (me: Me): Record<string, CardKind> => Object.fromEntries([
  ...Object.entries(cards).map(([place, kind]): [string, CardKind] => {
    const found = standsIn(me, place);
    return [place, found ? { ...kind, show: (me, renew, tall) => <Instead key={found.piece} of={found} place={place} title={kind.title} tall={tall}>{(kind.plain ?? kind.show)(me, renew)}</Instead> } : kind];
  }),
  ...me.addOns.filter(({ on }) => on).flatMap((addOn) => addOn.cards.filter(({ replaces }) => !replaces)
    .map((card): [string, CardKind] => [`${addOn.name}/${card.name}`, framed(addOn, card)])),
]);
