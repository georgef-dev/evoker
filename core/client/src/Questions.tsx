// What waits for the person's word: one list of it, which the mark at the top opens from every page. A new
// question also comes to them, in the chat, or else as one line in the corner. Only the core shows these.
import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { amount } from "./amount";
import { changed, type Me, own, useAsk } from "./api";
import { Markdown } from "./Markdown";
import { NeedsDialog } from "./Needs";
import { Do, money } from "./parts";

export interface Question { id: string; text: string; choices: string[]; /** The limit its work reached, if it asks for more. */ limitCents: number | null; work: { id: string; spentCents: number } | null; thread: { id: string; title: string; page: string } | null }
export interface Need {
  id: string; title: string; text: string; page: string | null; does: string | null; addOn: string | null;
  question: Question | null; work: { id: string } | null; repository: { id: string; url: string | null } | null;
}
interface Waiting {
  /** Newest first, as a new one is the one that was not seen yet. */
  needs: Need[] | undefined;
  /** Opens the list, at one of them if its id is given. */
  show: (id?: string) => void;
  /** Said by each question that is on the page itself. */
  here: (id: string, on: boolean) => void;
  /** Said by a page with a chat beside it: a line in the corner would lie over where the person writes. */
  quiet: (on: boolean) => void;
}
const Context = createContext<Waiting>({ needs: undefined, show: () => undefined, here: () => undefined, quiet: () => undefined });
export const useWaiting = () => useContext(Context);

const LATER = "questions/later";

/** Around every screen. */
export function WaitingAround({ me, children }: { me: Me; children: ComponentChildren }) {
  const needs = useAsk<{ needs: Need[] }>(`{ needs { id title text page does addOn work { id } repository { id url }
    question { id text choices limitCents work { id spentCents } thread { id title page } } } }`)?.needs;
  const [later, setLater] = useState<string[]>(() => JSON.parse(localStorage.getItem(LATER) ?? "[]"));
  const [isQuiet, quiet] = useState(false);
  const [list, setList] = useState<{ at?: string }>();
  const [shown, setShown] = useState<string[]>([]);
  const { current: here } = useRef((id: string, on: boolean) => setShown((before) => {
    const rest = before.filter((one) => one !== id);
    return on ? [...rest, id] : rest;
  }));
  const { current: show } = useRef((at?: string) => setList({ at }));
  const count = needs?.length ?? 0;
  useEffect(() => {
    document.title = count ? `(${count}) Evoker` : "Evoker";
  }, [count]);
  const questions = needs?.flatMap(({ question }) => question ?? []) ?? [];
  const next = isQuiet ? undefined : needs?.find(({ question }) => question && !shown.includes(question.id) && !later.includes(question.id));
  const putOff = () => {
    const ids = questions.map(({ id }) => id);
    localStorage.setItem(LATER, JSON.stringify(ids));
    setLater(ids);
  };
  return (
    <Context.Provider value={{ needs, show, here, quiet }}>
      {children}
      <div aria-live="polite">{next && <Corner key={next.id} need={next} later={putOff} />}</div>
      {list && needs && <NeedsDialog me={me} needs={needs} at={list.at} close={() => setList(undefined)} />}
    </Context.Provider>
  );
}

/** One line, so that the page stays readable: what it is about, and the way to answer it.
 *  Nothing in it can be pressed at first: it may come up right under a finger. */
function Corner({ need: { id, question }, later }: { need: Need; later: () => void }) {
  const { show } = useWaiting();
  const [still, setStill] = useState(true);
  useEffect(() => {
    const wait = setTimeout(() => setStill(false), 700);
    return () => clearTimeout(wait);
  }, []);
  const { text, thread, work } = question!;
  return (
    <section class="corner" aria-label="A question for you" inert={still}>
      <div class="corner-words">
        <h2><span class="dot need" />{thread ? thread.title : work ? `Work ${work.id} asks` : "A question for you"}</h2>
        <p class="meta">{text.split("\n")[0]!.replace(/[*_`#]/g, "")}</p>
      </div>
      <button type="button" class="button" onClick={() => show(id)}>Answer</button>
      <button type="button" class="icon" title="Later" aria-label="Later" onClick={later}><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg></button>
    </section>
  );
}

/** All questions, as a part of a chat, or those of one thread. */
export function Questions({ thread: only }: { thread?: string }) {
  const { needs } = useWaiting();
  return <>{needs?.flatMap(({ question }) => question ?? []).filter(({ thread }) => !only || thread?.id === only).map((question) => <Asked key={question.id} question={question} within={!!only} />)}</>;
}

function Asked({ question, within }: { question: Question; within: boolean }) {
  const { here } = useWaiting();
  const { id, work, thread } = question;
  useLayoutEffect(() => {
    here(id, true);
    return () => here(id, false);
  }, [id]);
  return (
    <section class="need-box" aria-label="A question for you">
      {within ? <p class="meta">You are asked</p> : thread ? <p class="meta"><a href={`#${thread.page}`}>{thread.title}</a></p> : work && <p class="meta">Work {work.id} asks</p>}
      <Answer question={question} />
    </section>
  );
}

export function Answer({ question: { id, text, choices, limitCents, work } }: { question: Question }) {
  const now = limitCents === null ? "" : (limitCents / 100).toFixed(2);
  const [words, setWords] = useState(now);
  const limit = limitCents === null ? undefined : amount(words, limitCents);
  const ready = limitCents === null ? !!words.trim() : limit !== undefined && limit !== limitCents;
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const answer = (answer: string) => own({ do: "answer", question: Number(id), answer }).then(changed);
  return (
    <>
      <div class="asked-text"><Markdown text={text} /></div>
      {!!choices.length && <div class="buttons">
        {choices.map((choice, index) => <Do key={choice} solid={index === 0} what={() => answer(choice)}>{choice}</Do>)}
      </div>}
      <form class="answer" onSubmit={(event) => {
        event.preventDefault();
        if (busy || !ready) return;
        setBusy(true);
        void answer(limit === undefined ? words : (limit / 100).toFixed(2)).then(() => setWhy(""), (error: Error) => setWhy(error.message)).then(() => setBusy(false));
      }}>
        {limitCents !== null ? (
          <>
            <p class="meta" id={`now-${id}`}>The limit is {money(limitCents)} now{work && <>, and {money(work.spentCents)} is spent</>}. Or set another. You can write a sum, such as +10.</p>
            <span class="kept-field"><span aria-hidden="true">$</span>
              <input value={words} onInput={(event) => setWords(event.currentTarget.value)} aria-label="New limit in dollars" aria-describedby={`now-${id}`} autoComplete="off"
                onFocus={({ currentTarget }) => setTimeout(() => currentTarget.select())} /></span>
            {[1, 5, 10].map((more) => <button key={more} type="button" class="button" aria-label={`Add $${more}`}
              onClick={() => setWords((((limit ?? limitCents) + more * 100) / 100).toFixed(2))}>+{more}</button>)}
          </>
        ) : <input value={words} onInput={(event) => setWords(event.currentTarget.value)} placeholder={choices.length ? "Or say it yourself" : "Your answer"} aria-label="Your answer" />}
        <button class="button" disabled={busy || !ready}>{limitCents === null ? "Send" : ready ? `Set to ${money(limit!)}` : "Set"}</button>
      </form>
      {why && <p class="wrong" role="alert">{why}</p>}
    </>
  );
}
