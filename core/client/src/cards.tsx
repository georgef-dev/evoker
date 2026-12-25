// The core's own cards.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ask, changed, type Me, own, useAsk } from "./api";
import { Files, type Given, Going, Made, useFiles } from "./Files";
import { Frame } from "./Frame";
import { Markdown } from "./Markdown";
import { Do, money, when } from "./parts";

interface Question { id: string; text: string; choices: string[]; answer: string | null; work: { id: string } | null }
interface Work {
  id: string; title: string; ask: string; state: string; spentCents: number; limitCents: number; createdAt: string;
  answer: string | null; agent: { name: string } | null; repository: { id: string; name: string } | null; partOf: { id: string } | null;
}
const WORK = "id title ask state spentCents limitCents createdAt answer agent { name } repository { id name } partOf { id }";
const OPEN = ["WAITING", "WORKING", "ASKING", "HELD"];
const states: Record<string, string> = {
  WAITING: "Waiting", WORKING: "Working", ASKING: "Asks you", HELD: "Held", DONE: "Done", FAILED: "Failed", STOPPED: "Stopped",
};

function Questions() {
  const data = useAsk<{ questions: { nodes: Question[] } }>("{ questions(first: 50) { nodes { id text choices answer work { id } } } }");
  const open = data?.questions.nodes.filter(({ answer }) => answer === null) ?? [];
  return <>{open.map((question) => <Asked key={question.id} question={question} />)}</>;
}

function Asked({ question: { id, text, choices, work } }: { question: Question }) {
  const [words, setWords] = useState("");
  const answer = (answer: string) => own({ do: "answer", question: Number(id), answer }).then(changed);
  return (
    <section class="need-box" aria-label="A question for you">
      {work && <p class="meta">Work {work.id} asks</p>}
      <Markdown text={text} />
      <div class="buttons">
        {choices.map((choice, index) => <Do key={choice} solid={index === 0} what={() => answer(choice)}>{choice}</Do>)}
      </div>
      <form class="line" onSubmit={(event) => {
        event.preventDefault();
        if (words.trim()) void answer(words);
      }}>
        <input value={words} onInput={(event) => setWords(event.currentTarget.value)} placeholder="Or say it yourself" aria-label="Your answer" />
      </form>
    </section>
  );
}

interface Message { id: string; by: string; text: string; createdAt: string; files: { nodes: Given[] } }

function Chat({ me }: { me: Me }) {
  const data = useAsk<{ messages: { nodes: Message[] }; allWork: { nodes: Work[] } }>(
    `{ messages(first: 60) { nodes { id by text createdAt files(first: 10) { nodes { id name } } } } allWork(first: 20) { nodes { ${WORK} } } }`);
  const messages = [...(data?.messages.nodes ?? [])].reverse();
  const last = messages.at(-1);
  const waits = last?.by.startsWith("person:");
  const running = data?.allWork.nodes.filter(({ state, partOf }) => OPEN.includes(state) && !partOf) ?? [];
  const list = useRef<HTMLDivElement>(null);
  const low = useRef(true);
  // Whatever comes at the end is seen, also a question, unless the person reads further up.
  useLayoutEffect(() => {
    const at = list.current!;
    const observer = new ResizeObserver(() => {
      if (low.current) at.scrollTop = at.scrollHeight;
    });
    observer.observe(at);
    observer.observe(at.firstElementChild!);
    return () => observer.disconnect();
  }, []);
  const [text, setText] = useState(() => sessionStorage.getItem("draft") ?? "");
  const [why, setWhy] = useState("");
  useEffect(() => sessionStorage.setItem("draft", text), [text]);
  const { files, add, drop, put, busy } = useFiles();
  const chooser = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const ready = !busy && files.every(({ why }) => !why) && (!!text.trim() || !!files.length);
  const say = async () => {
    if (!ready) return;
    const said = text;
    const sent = files;
    setText("");
    put([]);
    setWhy("");
    low.current = true;
    await ask("mutation ($text: String!, $files: [ID!]!) { say(text: $text, files: $files) }", { text: said, files: sent.map(({ id }) => id) }).then(changed, () => {
      setText(said);
      put(sent);
      setWhy("That was not sent. Try again.");
    });
  };
  return (
    <div class={over ? "chat over" : "chat"}
      onDragOver={(event) => {
        if (!event.dataTransfer?.types.includes("Files")) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => event.currentTarget.contains(event.relatedTarget as Node | null) || setOver(false)}
      onDrop={(event) => {
        setOver(false);
        if (!event.dataTransfer?.files.length) return;
        event.preventDefault();
        add(event.dataTransfer.files);
      }}>
      <div class="chat-list" ref={list} tabIndex={0} role="log" aria-label="Chat" onScroll={({ currentTarget: at }) => {
        low.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40;
      }}>
        <div>
        {data && !messages.length && <p class="lede">Say what you want made. An app, a change to something you have, or just a question.</p>}
        {messages.map(({ id, by, text, createdAt, files }) => {
          const mine = by.startsWith("person:");
          return (
            <article key={id} class={mine ? "said mine" : "said"}>
              <p class="meta">{mine ? "You" : by.startsWith("work:") ? `Work ${by.slice(5)}` : by === "lead" ? "Lead" : by === "evoker" ? "Evoker" : by.replace("add-on:", "")} · {when(createdAt)}</p>
              {mine ? text && <p class="plain">{text}</p> : <Markdown text={text} />}
              <Files of={[...files.nodes].reverse()} from="files" />
              {by.startsWith("work:") && <Made work={by.slice(5)} />}
            </article>
          );
        })}
        {running.map((work) => (
          <p key={work.id} class="meta going"><span class={work.state === "WORKING" ? "dot live" : "dot"} />
            {states[work.state]}: {work.title} · {money(work.spentCents)}</p>
        ))}
        {me.waits && running.some(({ state }) => state === "WAITING") && (
          <p class="meta going"><span class="dot need" />Work waits, as you set it: {me.waits === "day" ? <>{money(me.settings["limit.day"] as number)} in 24 hours is reached. <a href="#/settings">Change that</a></>
            : <>what is left of your week is yours. <a href="#/agents">Change that</a></>}</p>
        )}
        {waits && <p class="meta going"><span class="dot live" />Answering…</p>}
        <Questions />
        </div>
      </div>
      {why && <p class="wrong" role="alert">{why}</p>}
      <Going files={files} drop={drop} />
      <form class="chat-box" onSubmit={(event) => {
        event.preventDefault();
        void say();
      }}>
        <input ref={chooser} type="file" multiple hidden aria-label="Files to send" onChange={({ currentTarget: at }) => {
          add([...at.files ?? []]);
          at.value = "";
        }} />
        <button type="button" class="icon" aria-label="Add files or pictures" title="Add files or pictures" onClick={() => chooser.current!.click()}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5 12.4 19a4.8 4.8 0 0 1-6.8-6.8L13.4 4.4a3.2 3.2 0 0 1 4.5 4.5l-7.7 7.7a1.6 1.6 0 0 1-2.3-2.3l7-7" /></svg>
        </button>
        <textarea rows={1} value={text} placeholder="Say what you want" onPaste={(event) => {
          if (!event.clipboardData?.files.length) return;
          event.preventDefault();
          add(event.clipboardData.files);
        }} aria-label="Your message"
          onInput={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            // On a phone, Enter makes a new line.
            if (event.key !== "Enter" || event.shiftKey || event.isComposing || matchMedia("(pointer: coarse)").matches) return;
            event.preventDefault();
            void say();
          }} />
        <button class="button solid" disabled={!ready}>Send</button>
      </form>
    </div>
  );
}

function WorkCard() {
  const data = useAsk<{ allWork: { nodes: Work[] } }>(`{ allWork(first: 60) { nodes { ${WORK} } } }`);
  const work = data?.allWork.nodes.filter(({ partOf }) => !partOf) ?? [];
  return (
    <>
      <h2>Work</h2>
      {data && !work.length && <p class="meta">Nothing yet. Ask for something in the chat.</p>}
      <ul class="rows" role="list">{work.map((one) => <WorkRow key={one.id} work={one} />)}</ul>
    </>
  );
}

function WorkRow({ work }: { work: Work }) {
  const [open, setOpen] = useState(false);
  return (
    <li>
      <button type="button" class="row" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span class={work.state === "WORKING" ? "dot live" : work.state === "ASKING" ? "dot need" : "dot"} />
        <span class="row-text">{work.title}</span>
        <span class="meta">{states[work.state]} · {money(work.spentCents)}</span>
      </button>
      {open && <WorkDetail id={work.id} />}
    </li>
  );
}

function WorkDetail({ id }: { id: string }) {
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
      <p class="meta">{[work.agent?.name, work.repository?.name, `${money(work.spentCents)} of ${money(work.limitCents)}`, when(work.createdAt)].filter(Boolean).join(" · ")}</p>
      {OPEN.includes(work.state) && <Do what={() => own({ do: "stopWork", id: Number(id) }).then(changed)}>Stop</Do>}
      {work.answer && <Markdown text={work.answer} under={2} />}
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

function Repositories() {
  const data = useAsk<{ repositories: { nodes: { id: string; name: string; about: string; work: { nodes: Work[] } }[] } }>(
    `{ repositories(first: 50) { nodes { id name about work(first: 1) { nodes { ${WORK} } } } } }`);
  return (
    <>
      <h2>What you’ve made</h2>
      {data && !data.repositories.nodes.length && <p class="meta">Nothing yet.</p>}
      <ul class="rows" role="list">
        {data?.repositories.nodes.map(({ id, name, about, work }) => (
          <li key={id} class="made">
            <h3>{name}</h3>
            <p>{about}</p>
            <p class="meta">{work.nodes[0] && `${states[work.nodes[0].state]} · ${when(work.nodes[0].createdAt)} · `}<a href={`/repositories/${id}`} download={`${name}.zip`}>Download</a></p>
          </li>
        ))}
      </ul>
    </>
  );
}

export interface CardKind { title: string; about: string; size?: [number, number] | null; show: (me: Me, renew: () => Promise<void>) => ComponentChildren }
export const cards: Record<string, CardKind> = {
  chat: { title: "Chat", about: "Say what you want", show: (me) => <Chat me={me} /> },
  work: { title: "Work", about: "What agents do and did", show: () => <WorkCard /> },
  repositories: { title: "What you’ve made", about: "Your apps and everything else that was built", show: () => <Repositories /> },
};

/** Every card there is now: the core's, and those of add-ons that are on. */
export const allCards = (me: Me): Record<string, CardKind> => Object.fromEntries([
  ...Object.entries(cards),
  ...me.addOns.filter(({ on }) => on).flatMap((addOn) => addOn.cards.map(({ name, title, page, size }): [string, CardKind] => [
    `${addOn.name}/${name}`,
    { title, about: addOn.title, size, show: () => <Frame key={addOn.base} addOn={addOn} file={page} title={title} within="card" /> },
  ])),
]);
