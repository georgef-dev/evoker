// What waits for the person's word. Only the core shows these, and it always does: in its chat, or else
// as a card in the corner of whatever page is open, or, once put off, as a mark at the top.
import { type ComponentChildren, createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { changed, type Me, own, useAsk } from "./api";
import { Bar } from "./Bar";
import { Markdown } from "./Markdown";
import { Do } from "./parts";
import { Back } from "./trail";

interface Question { id: string; text: string; choices: string[]; answer: string | null; work: { id: string } | null; thread: { id: string; title: string; page: string } | null }
interface Asking {
  open: Question[] | undefined;
  /** How many the mark at the top speaks of: none while they are in sight anyway. */
  marked: number;
  /** Shows them, wherever they are. */
  find: () => void;
  /** Said by each that is on the page itself, and whether it is in sight there. */
  here: (id: string, sight: boolean | undefined) => void;
  /** Said by a page with a chat beside it: a card in the corner would lie over where the person writes. */
  quiet: (on: boolean) => void;
}
const Context = createContext<Asking>({ open: undefined, marked: 0, find: () => undefined, here: () => undefined, quiet: () => undefined });
export const useAsking = () => useContext(Context);

const LATER = "questions/later";

/** Around every screen. Newest first, as a new question is the one that was not seen yet. */
export function AskingAround({ at, children }: { at: string; children: ComponentChildren }) {
  const data = useAsk<{ questions: { nodes: Question[] } }>("{ questions(first: 50) { nodes { id text choices answer work { id } thread { id title page } } } }");
  const open = data?.questions.nodes.filter(({ answer }) => answer === null);
  const [later, setLater] = useState<string[]>(() => JSON.parse(localStorage.getItem(LATER) ?? "[]"));
  const [isQuiet, quiet] = useState(false);
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const putOff = (ids: string[]) => {
    localStorage.setItem(LATER, JSON.stringify(ids));
    setLater(ids);
  };
  const { current: here } = useRef((id: string, sight: boolean | undefined) => setShown((before) => {
    if (before[id] === sight) return before;
    const { [id]: _, ...rest } = before;
    return sight === undefined ? rest : { ...rest, [id]: sight };
  }));
  const count = open?.length ?? 0;
  useEffect(() => {
    document.title = count ? `(${count}) Evoker` : "Evoker";
  }, [count]);
  const all = at === "#/questions";
  const card = all || isQuiet ? undefined : open?.find(({ id }) => shown[id] === undefined && !later.includes(id));
  const marked = all || card || open?.every(({ id }) => shown[id]) ? 0 : count;
  const find = () => {
    const near = open?.find(({ id }) => shown[id] === false);
    if (near) {
      dispatchEvent(new Event("to-chat")); // On a phone, it may be on the other tab.
      requestAnimationFrame(() => document.querySelector(`[data-question="${near.id}"]`)?.scrollIntoView({ block: "center" }));
    } else if (isQuiet) location.hash = "#/questions";
    else putOff([]);
  };
  return (
    <Context.Provider value={{ open, marked, find, here, quiet }}>
      {children}
      <div aria-live="polite">
        {card && <Corner key={card.id} question={card} more={count - 1} later={() => putOff(open!.map(({ id }) => id))} />}
      </div>
    </Context.Provider>
  );
}

/** Nothing in it can be pressed at first: it may come up right under a finger. */
function Corner({ question, more, later }: { question: Question; more: number; later: () => void }) {
  const [still, setStill] = useState(true);
  useEffect(() => {
    const wait = setTimeout(() => setStill(false), 700);
    return () => clearTimeout(wait);
  }, []);
  return (
    <section class="corner" aria-label="A question for you" inert={still}>
      <div class="corner-head">
        <span class="dot need" /><h2>{question.thread ? question.thread.title : question.work ? `Work ${question.work.id} asks` : "A question for you"}</h2>
        <button type="button" class="text-control" onClick={later}>Later</button>
      </div>
      <Answer question={question} />
      {more > 0 && <a class="text-control" href="#/questions">{more === 1 ? "1 more waits" : `${more} more wait`}</a>}
    </section>
  );
}

/** All of them, as a part of a page, or those of one thread. */
export function Questions({ thread: only }: { thread?: string }) {
  const { open } = useAsking();
  return <>{open?.filter(({ thread }) => !only || thread?.id === only).map((question) => <Asked key={question.id} question={question} within={!!only} />)}</>;
}

function Asked({ question, within }: { question: Question; within: boolean }) {
  const { here } = useAsking();
  const box = useRef<HTMLElement>(null);
  const { id, work, thread } = question;
  useLayoutEffect(() => {
    here(id, false);
    const observer = new IntersectionObserver((seen) => {
      const { intersectionRect: part, boundingClientRect: whole } = seen.at(-1)!;
      here(id, part.height > 0 && part.height >= Math.min(whole.height * 0.6, 160));
    }, { threshold: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 1] });
    observer.observe(box.current!);
    return () => {
      observer.disconnect();
      here(id, undefined);
    };
  }, [id]);
  return (
    <section class="need-box" aria-label="A question for you" data-question={id} ref={box}>
      {within ? <p class="meta">You are asked</p> : thread ? <p class="meta"><a href={`#${thread.page}`}>{thread.title}</a></p> : work && <p class="meta">Work {work.id} asks</p>}
      <Answer question={question} />
    </section>
  );
}

function Answer({ question: { id, text, choices } }: { question: Question }) {
  const [words, setWords] = useState("");
  const [why, setWhy] = useState("");
  const answer = (answer: string) => own({ do: "answer", question: Number(id), answer }).then(changed);
  return (
    <>
      <div class="asked-text"><Markdown text={text} /></div>
      <div class="buttons">
        {choices.map((choice, index) => <Do key={choice} solid={index === 0} what={() => answer(choice)}>{choice}</Do>)}
      </div>
      <form class="line" onSubmit={(event) => {
        event.preventDefault();
        if (words.trim()) answer(words).then(() => setWhy(""), (error: Error) => setWhy(error.message));
      }}>
        <input value={words} onInput={(event) => setWords(event.currentTarget.value)} placeholder="Or say it yourself" aria-label="Your answer" />
        {why && <p class="wrong" role="alert">{why}</p>}
      </form>
    </>
  );
}

export function QuestionsPage({ me, at }: { me: Me; at: string }) {
  const { open } = useAsking();
  return (
    <main class="page">
      <Bar me={me} at={at} />
      <Back me={me} to="#/" />
      <div class="title"><h1>For you to answer</h1></div>
      {open?.length === 0 && <p class="lede">Nothing waits for you.</p>}
      <Questions />
    </main>
  );
}
