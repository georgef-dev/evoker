// The first screen: all that goes on as one ring, what needs the person beside it, and the place to say something.
import { useEffect, useRef, useState } from "preact/hooks";
import { FirstAgent } from "./AddAgent";
import { type Me, useAsk } from "./api";
import { Bar } from "./Bar";
import { Canvas, Pencil } from "./Canvas";
import { tookOver, WorkDetail, WorkRow } from "./cards";
import { Chat, EXAMPLES, Held, SEEN } from "./Chat";
import { bottom, type Card, NARROW, ROW, settle, WIDE, within } from "./layout";
import { Waits } from "./Needs";
import { Few, money, time } from "./parts";
import { useWaiting } from "./Questions";
import { type Circle, pressing, Ring } from "./Ring";
import { useWriting } from "./Say";
import { OPEN, WORK, type Work } from "./work";

interface Going extends Circle {
  text: string; atWork: number; spentCents: number; pausedUntil: number | null; page: string | null; work: { id: string } | null;
}
const GOING = "{ going { id title text state done of atWork spentCents pausedUntil page work { id } } }";
const AT_FIRST = 6;

const words = (one: Going) => (one.state === "NEEDS_YOU" ? "Needs you" : one.of ? `${one.done} of ${one.of}` : one.state === "WORKING" ? "At work" : "");

/** What was read last, so that a piece that is drawn anew does not begin empty. */
const last: { going?: Going[] | null; work?: AllWork } = {};
interface AllWork { allWork: { nodes: Work[] }; agents: { nodes: { id: string }[] } }
function useGoing() {
  const read = useAsk<{ going: Going[] | null }>(GOING)?.going;
  if (read !== undefined) last.going = read;
  return read ?? last.going;
}
function useAllWork() {
  const read = useAsk<AllWork>(`{ allWork(first: 100) { nodes { ${WORK} } } agents(first: 1) { nodes { id } } }`);
  if (read) last.work = read;
  return read ?? last.work;
}

/** What the ring and the list know of each other, wherever the person put them: which one is pointed at, and which is open. */
const both: { at?: string; open?: string } = {};
const drawn = new Set<() => void>();
function useBoth() {
  const [, turn] = useState(0);
  useEffect(() => {
    const again = () => turn((n) => n + 1);
    drawn.add(again);
    return () => void drawn.delete(again);
  }, []);
  return both;
}
const point = (at?: string) => {
  both.at = at;
  for (const again of drawn) again();
};
const pick = (all: Going[], id: string) => {
  const page = all.find((one) => one.id === id)?.page;
  if (page) location.hash = `#${page}`;
  else both.open = both.open === id ? undefined : id;
  point(both.at);
};

/** How far it is, a piece for each step. More than these are told in numbers alone. */
const STEPS = 20;
const Trail = ({ of: { done, of, state, atWork } }: { of: Going }) => (of && of > 1 && of <= STEPS
  ? <span class="trail" aria-hidden="true">{Array.from({ length: of }, (_, at) => <i key={at} class={at < done! ? "done" : at > done! ? undefined : state === "NEEDS_YOU" ? "need" : atWork ? "now" : undefined} />)}</span> : null);

/** All that ended, for as long as no add-on has a card for that. */
function useEnded(me: Me) {
  const work = useAllWork();
  if (me.addOns.some((one) => tookOver(one, "evoker/work") ?? tookOver(one, "evoker/done"))) return [];
  return work?.allWork.nodes.filter(({ state, partOf }) => !partOf && !OPEN.includes(state)) ?? [];
}
const Ended = ({ of }: { of: Work[] }) => (of.length
  ? <details class="home-done"><summary>What was finished</summary><Few of={of} many={5} show={(one) => <WorkRow key={one.id} work={one} />} /></details> : null);

// The home is made of these three pieces. A person can put them where they like, on any of their screens.

export function RingPiece() {
  const going = useGoing();
  const { at } = useBoth();
  if (going === undefined) return null;
  const all = going ?? [];
  return <Ring things={all} big={all.reduce((sum, { atWork }) => sum + atWork, 0)} small="at work" at={at} look={point} pick={(id) => pick(all, id)} />;
}

export function ThingsPiece({ me }: { me: Me }) {
  const going = useGoing();
  const { open } = useBoth();
  const [more, setMore] = useState(false);
  const ended = useEnded(me);
  if (!going?.length) return ended.length ? <div class="piece"><Ended of={ended} /></div> : null;
  const list = pressing(going);
  // What was opened from the ring is seen, wherever it stands.
  const few = list.length > AT_FIRST + 1 && !more ? list.filter(({ id }, index) => index < AT_FIRST || id === open) : list;
  return (
    <div class="piece">
      <ul class="things" role="list" aria-label="What goes on">
        {few.map((one) => {
          const inside = <>
            <span class={`dot ${{ NEEDS_YOU: "need", WORKING: "live", WAITING: "wait", DONE: "done" }[one.state]}`} />
            <span class="thing-words"><span>{one.title}</span><span>{[one.pausedUntil ? `Paused until ${time(one.pausedUntil)}` : one.text, one.spentCents ? money(one.spentCents) : ""].filter(Boolean).join(" · ")}</span><Trail of={one} /></span>
            <span class="thing-end">{words(one)}</span>
          </>;
          const kind = `thing is-${one.state.toLowerCase().replace("_", "-")}`;
          const pointing = { onPointerEnter: () => point(one.id), onPointerLeave: () => point(), onFocus: () => point(one.id), onBlur: () => point() };
          return (
            <li key={one.id}>
              {one.page ? <a class={kind} href={`#${one.page}`} {...pointing}>{inside}</a> : (
                <>
                  <button type="button" class={kind} aria-expanded={open === one.id} onClick={() => pick(going, one.id)} {...pointing}>{inside}</button>
                  {open === one.id && one.work && <WorkDetail id={one.work.id} />}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {few.length < list.length && <button type="button" class="text-control" onClick={() => setMore(true)}>All {list.length}</button>}
      <Ended of={ended} />
    </div>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const SMALL = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

export function NowPiece({ me }: { me: Me }) {
  const { needs, show, quiet } = useWaiting();
  const going = useGoing();
  const work = useAllWork();
  // Whatever is asked is here, so it does not come up in the corner as well.
  useEffect(() => {
    quiet(true);
    return () => quiet(false);
  }, []);
  // The one that is being read stays, also when a newer one comes.
  const reading = useRef<string | undefined>(undefined);
  if (!needs || going === undefined || !work) return null;
  const need = needs.find(({ id }) => id === reading.current) ?? needs[0];
  reading.current = need?.id;
  // An add-on can say that something needs the person before it says what.
  const waits = Math.max(needs.length, going?.filter(({ state }) => state === "NEEDS_YOU").length ?? 0);
  const nobody = work.agents.nodes.length === 0;
  const blank = !waits && going?.length === 0;
  return (
    <div class="piece piece-now">
      <h1 class="headline">{nobody ? "Who does the work?" : waits ? `${SMALL[waits] ?? waits} ${waits === 1 ? "thing needs" : "things need"} you.` : blank ? "What do you want made?" : "Nothing needs you."}</h1>
      {nobody && <FirstAgent />}
      {need && (
        <div class="home-need">
          <Waits key={need.id} me={me} need={need} big />
          {needs.length > 1 && <button type="button" class="text-control" onClick={() => show()}>{count(needs.length - 1, "more waits", "more wait")}</button>}
        </div>
      )}
      <Held me={me} waiting={!!going?.some(({ state }) => state === "WAITING")} />
      {blank && !nobody && <Examples />}
    </div>
  );
}

/** Where each piece is seen now, as cards on the grid. The person goes on from what is in front of them. */
function asCards(box: HTMLElement, columns: number): Card[] {
  const main = box.closest("main")!;
  const { paddingLeft, paddingRight } = getComputedStyle(main);
  const left = main.getBoundingClientRect().left + parseFloat(paddingLeft);
  const column = (main.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)) / columns;
  const top = box.getBoundingClientRect().top;
  let cards: Card[] = [];
  for (const element of box.querySelectorAll<HTMLElement>("[data-piece]")) {
    const at = element.getBoundingClientRect();
    const before = cards.at(-1);
    const x = Math.round((at.left - left) / column);
    const card = at.height ? { x, y: Math.round((at.top - top) / ROW), w: Math.round((at.right - left) / column) - x, h: Math.ceil(at.height / ROW) }
      // It has nothing to show now, and stands below the one before it.
      : { x: before?.x ?? 0, y: bottom(cards.filter((one) => one.x === before?.x)), w: before?.w ?? columns, h: 0 };
    const whole = { piece: element.dataset["piece"]!, ...within(card, columns, 1) };
    cards = settle([...cards, whole], whole);
  }
  return cards;
}

const PHONE = "(max-width: 775px)";

export function Home({ me, renew, there, at = "#/" }: { me: Me; renew: () => Promise<void>; there: boolean; at?: string }) {
  const [talking, setTalking] = useState(false);
  const [device, setDevice] = useState<"phone" | "wide">(() => (matchMedia(PHONE).matches ? "phone" : "wide"));
  // What the person begins to arrange, before anything is kept.
  const [start, setStart] = useState<Card[]>();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const media = matchMedia(PHONE);
    const turn = () => {
      setStart(undefined);
      setDevice(media.matches ? "phone" : "wide");
    };
    media.addEventListener("change", turn);
    return () => media.removeEventListener("change", turn);
  }, []);
  const { needs } = useWaiting();
  const going = useGoing();
  const work = useAllWork();
  const ready = needs && going !== undefined && work;
  const foot = <>
    <Foot open={() => setTalking(true)} talking={talking} />
    {talking && <Talk me={me} close={() => setTalking(false)} />}
  </>;
  if (start || Array.isArray(me.canvases["home"]?.[device])) {
    return <Canvas key={device} me={me} renew={renew} there={there} at={at} home={{ device, start, foot, done: () => setStart(undefined) }} />;
  }
  return (
    <main class="home">
      <Bar me={me} at={at}>
        {!there && <span class="meta">Reconnecting…</span>}
        <Pencil press={() => {
          scrollTo(0, 0);
          if (box.current) setStart(asCards(box.current, device === "phone" ? NARROW : WIDE));
        }} />
      </Bar>
      <div class="home-scroll">{ready && (
        <div class="home-in" ref={box}>
          <div class="home-ring" data-piece="ring"><RingPiece /></div>
          <div class="home-side">
            <div data-piece="now"><NowPiece me={me} /></div>
            <div data-piece="things"><ThingsPiece me={me} /></div>
          </div>
        </div>
      )}</div>
      {foot}
    </main>
  );
}

function Examples() {
  return (
    <div class="buttons">{EXAMPLES.map((one) => (
      <button key={one} type="button" class="button" onClick={() => dispatchEvent(new CustomEvent("write", { detail: one }))}>{one}</button>
    ))}</div>
  );
}

/** The place to write, and above it the last thing that was said if the person has not seen it. */
function Foot({ open, talking }: { open: () => void; talking: boolean }) {
  const newest = useAsk<{ messages: { nodes: { id: string; by: string; text: string }[] } }>("{ messages(first: 1) { nodes { id by text } } }")?.messages.nodes[0];
  const { form, over, dropping, write, again } = useWriting({
    sent: open,
    other: <button type="button" class="button" onClick={open}>Chat</button>,
  });
  useEffect(() => {
    const hear = (event: Event) => write((event as CustomEvent<string>).detail);
    addEventListener("write", hear);
    return () => removeEventListener("write", hear);
  }, []);
  useEffect(() => {
    if (!talking) again();
  }, [talking]);
  const mine = newest?.by.startsWith("person:");
  const fresh = newest && !talking && (mine || Number(newest.id) > Number(localStorage.getItem(SEEN) ?? 0));
  return (
    <div class={`foot${over ? " over" : ""}`} {...dropping}>
      {fresh && (
        <button type="button" class="foot-said" onClick={open} aria-label={mine ? "Your lead is answering. Open the chat" : "The lead answered. Open the chat"}>
          <span class="dot live" /><span>{mine ? "Answering…" : newest.text.replace(/[*`#>]|\[|\]\([^)]*\)/g, "").replace(/\s+/g, " ").trim().slice(0, 300)}</span>
        </button>
      )}
      {form}
    </div>
  );
}

/** The whole chat, over the home. */
function Talk({ me, close }: { me: Me; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current!.showModal();
    box.current!.querySelector("textarea")?.focus();
    const leave = () => box.current?.close();
    addEventListener("hashchange", leave);
    return () => removeEventListener("hashchange", leave);
  }, []);
  return (
    <dialog ref={box} class="talk" aria-labelledby="talk-title" onClose={close} onClick={(event) => event.target === event.currentTarget && event.currentTarget.close()}>
      <div class="talk-in">
        <div class="title"><h2 id="talk-title">Chat</h2><button type="button" class="button" onClick={() => box.current!.close()}>Close</button></div>
        <Chat me={me} />
      </div>
    </dialog>
  );
}
