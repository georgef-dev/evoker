// The core's own cards.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { type AddOn, changed, type Me, own, useAsk } from "./api";
import { appAt } from "./App";
import { Approve } from "./Approve";
import { Chat } from "./Chat";
import { Files } from "./Files";
import { Frame } from "./Frame";
import { DonePiece, NowPiece, RingPiece, ThingsPiece } from "./Home";
import { Instead, Roomy, standsIn } from "./Instead";
import { Markdown } from "./Markdown";
import { Do, Few, money, time, when } from "./parts";
import { Repositories } from "./Repositories";
import { mark, OPEN, state, WORK, type Work } from "./work";

function WorkCard() {
  const data = useAsk<{ allWork: { nodes: Work[] } }>(`{ allWork(first: 60) { nodes { ${WORK} } } }`);
  const work = data?.allWork.nodes.filter(({ partOf }) => !partOf) ?? [];
  return (
    <>
      <h2>Work</h2>
      {data && !work.length && <p class="meta">Nothing yet. Ask for something in the chat.</p>}
      <Few of={work} many={5} show={(one) => <WorkRow key={one.id} work={one} />} />
    </>
  );
}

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
  /** It is as high as it is wide. */ square?: boolean;
  show: (me: Me, renew: () => Promise<void>, tall?: (height: number) => void) => ComponentChildren;
  /** The same without its room around it, inside of what could not stand in for it. */ plain?: (me: Me) => ComponentChildren }
export const cards: Record<string, CardKind> = {
  ring: { title: "The ring", about: "What goes on, at a glance", size: [10, 28], bare: true, square: true, show: () => <RingPiece /> },
  now: { title: "What needs you", about: "The first of it, to answer right there", size: [10, 14], bare: true, show: (me) => <NowPiece me={me} /> },
  things: { title: "What goes on", about: "Each thing on the ring, in words", size: [10, 20], bare: true, show: () => <ThingsPiece /> },
  done: { title: "Done today", about: "What was finished", size: [10, 6], bare: true, show: () => <DonePiece /> },
  chat: { title: "Chat", about: "Say what you want", show: (me) => <Chat me={me} /> },
  work: { title: "Work", about: "What agents do and did", room: true, plain: () => <WorkCard />, show: (_, __, tall) => <Roomy tall={tall!}><WorkCard /></Roomy> },
  repositories: { title: "What you’ve made", about: "Your apps and everything else that was built", room: true, plain: (me) => <Repositories me={me} />, show: (me, _, tall) => <Roomy tall={tall!}><Repositories me={me} /></Roomy> },
};

const framed = (addOn: AddOn, { name, title, page, size, many }: AddOn["cards"][number], id?: string): CardKind =>
  ({ title, about: addOn.title, size, many, room: true, show: (_, __, tall) => <Frame key={`${addOn.base}${name}#${id}`} addOn={addOn} file={page} title={title} within="card" card={id} tall={tall} /> });

/**
 * What a placed card is, and which of `allCards` that makes it. One that can be there many times has its id after a
 * `#`. Placed before it could, or under an earlier name, its old name is its id.
 */
export function placed(me: Me, all: Record<string, CardKind>, piece: string): { of: string; kind: CardKind } | undefined {
  const [of, id] = piece.split("#") as [string, string?];
  const [from, name] = of.split("/") as [string, string?];
  const addOn = me.addOns.find((one) => one.on && one.name === from);
  const card = addOn?.cards.find((one) => !one.replaces && (one.name === name || one.was?.includes(name!)));
  if (addOn && card) return { of: `${from}/${card.name}`, kind: card.many ? framed(addOn, card, id ?? name) : framed(addOn, card) };
  return all[of] && { of, kind: all[of] };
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
