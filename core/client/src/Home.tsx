// The first screen: all that goes on as one ring, what needs the person beside it, and the place to say something.
import { useEffect, useRef, useState } from "preact/hooks";
import { FirstAgent } from "./AddAgent";
import { type Me, useAsk } from "./api";
import { Bar } from "./Bar";
import { WorkDetail, WorkRow } from "./cards";
import { Chat, EXAMPLES, Held, SEEN } from "./Chat";
import { Waits } from "./Needs";
import { money, time } from "./parts";
import { useWaiting } from "./Questions";
import { type Circle, pressing, Ring } from "./Ring";
import { useWriting } from "./Say";
import { WORK, type Work } from "./work";

interface Going extends Circle {
  text: string; atWork: number; spentCents: number; pausedUntil: number | null; page: string | null; work: { id: string } | null;
}
const GOING = "{ going { id title text state done of atWork spentCents pausedUntil page work { id } } }";
const AT_FIRST = 6;

const words = (one: Going) => (one.state === "NEEDS_YOU" ? "Needs you" : one.of ? `${one.done} of ${one.of}` : one.state === "WORKING" ? "At work" : "");

/** The ring, and each thing on it in words. */
function useRing(short?: boolean) {
  const going = useAsk<{ going: Going[] | null }>(GOING)?.going;
  const [at, setAt] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [more, setMore] = useState(false);
  const all = going ?? [];
  const agents = all.reduce((sum, { atWork }) => sum + atWork, 0);
  const pick = (id: string) => {
    const one = all.find((one) => one.id === id);
    if (one?.page) location.hash = `#${one.page}`;
    else {
      setMore(true);
      setOpen((before) => (before === id ? undefined : id));
    }
  };
  const list = pressing(all);
  const few = list.length > AT_FIRST + 1 && !more ? list.slice(0, AT_FIRST) : list;
  return {
    going, agents,
    ring: <Ring things={all} big={agents} small="at work" at={at} look={setAt} pick={pick} />,
    list: !!all.length && (
      <>
        <ul class="things" role="list" aria-label="What goes on">
          {few.map((one) => {
            const inside = <>
              <span class={`dot ${{ NEEDS_YOU: "need", WORKING: "live", WAITING: "wait", DONE: "done" }[one.state]}`} />
              <span class="thing-words"><span>{one.title}</span><span>{[one.pausedUntil ? `Paused until ${time(one.pausedUntil)}` : one.text, !short && one.spentCents ? money(one.spentCents) : ""].filter(Boolean).join(" · ")}</span></span>
              <span class="thing-end">{words(one)}</span>
            </>;
            const point = { onPointerEnter: () => setAt(one.id), onPointerLeave: () => setAt(undefined), onFocus: () => setAt(one.id), onBlur: () => setAt(undefined) };
            return (
              <li key={one.id}>
                {one.page ? <a class={`thing is-${one.state.toLowerCase().replace("_", "-")}`} href={`#${one.page}`} {...point}>{inside}</a> : (
                  <>
                    <button type="button" class={`thing is-${one.state.toLowerCase().replace("_", "-")}`} aria-expanded={open === one.id} onClick={() => pick(one.id)} {...point}>{inside}</button>
                    {open === one.id && one.work && <WorkDetail id={one.work.id} />}
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {few.length < list.length && <button type="button" class="text-control" onClick={() => setMore(true)}>All {list.length}</button>}
      </>
    ),
  };
}

/** The same as a card, for the pages a person arranges. */
export function GoingCard() {
  const { ring, list, going } = useRing(true);
  return (
    <div class="going-card">
      <h2>What goes on</h2>
      {ring}
      {list || (going && <p class="meta">Nothing now.</p>)}
    </div>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const SMALL = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

export function Home({ me, there, at = "#/" }: { me: Me; there: boolean; at?: string }) {
  const { needs, show, quiet } = useWaiting();
  const { ring, list, going } = useRing();
  const [talking, setTalking] = useState(false);
  const work = useAsk<{ allWork: { nodes: (Work & { endedAt: string | null })[] }; agents: { nodes: { id: string }[] } }>(
    `{ allWork(first: 100) { nodes { ${WORK} endedAt } } agents(first: 1) { nodes { id } } }`);
  // Whatever is asked is here, so it does not come up in the corner as well.
  useEffect(() => {
    quiet(true);
    return () => quiet(false);
  }, []);
  // The one that is being read stays, also when a newer one comes.
  const reading = useRef<string | undefined>(undefined);
  const need = needs?.find(({ id }) => id === reading.current) ?? needs?.[0];
  reading.current = need?.id;
  // An add-on can say that something needs the person before it says what.
  const waits = Math.max(needs?.length ?? 0, going?.filter(({ state }) => state === "NEEDS_YOU").length ?? 0);
  const today = new Date().toDateString();
  const done = work?.allWork.nodes.filter(({ state, partOf, endedAt }) => state === "DONE" && !partOf && endedAt && new Date(endedAt).toDateString() === today) ?? [];
  const nobody = work?.agents.nodes.length === 0;
  const blank = !waits && going?.length === 0;
  return (
    <main class="home">
      <Bar me={me} at={at}>{!there && <span class="meta">Reconnecting…</span>}</Bar>
      {needs && going !== undefined && work && (
        <div class="home-in">
          <div class="home-ring">{ring}</div>
          <div class="home-side">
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
            {list}
            {!!done.length && (
              <details class="home-done"><summary><span class="dot done" />{done.length === 100 ? "100 or more things" : count(done.length, "thing", "things")} done today</summary>
                <ul class="rows" role="list">{done.map((one) => <WorkRow key={one.id} work={one} />)}</ul>
              </details>
            )}
          </div>
        </div>
      )}
      <Foot open={() => setTalking(true)} talking={talking} />
      {talking && <Talk me={me} close={() => setTalking(false)} />}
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
  const last = useAsk<{ messages: { nodes: { id: string; by: string; text: string }[] } }>("{ messages(first: 1) { nodes { id by text } } }")?.messages.nodes[0];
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
  const mine = last?.by.startsWith("person:");
  const fresh = last && !talking && (mine || Number(last.id) > Number(localStorage.getItem(SEEN) ?? 0));
  return (
    <div class={`foot${over ? " over" : ""}`} {...dropping}>
      {fresh && (
        <button type="button" class="foot-said" onClick={open} aria-label={mine ? "Your lead is answering. Open the chat" : "The lead answered. Open the chat"}>
          <span class="dot live" /><span>{mine ? "Answering…" : last.text.replace(/[*`#>]|\[|\]\([^)]*\)/g, "").replace(/\s+/g, " ").trim().slice(0, 300)}</span>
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
