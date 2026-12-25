// The core's own cards.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type AddOn, ask, changed, type Me, own, useAsk } from "./api";
import { Frame } from "./Frame";
import { Markdown } from "./Markdown";
import { Do, money, when } from "./parts";
import { themes } from "./themes";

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

interface Message { id: string; by: string; text: string; createdAt: string }

function Chat() {
  const data = useAsk<{ messages: { nodes: Message[] }; allWork: { nodes: Work[] } }>(
    `{ messages(first: 60) { nodes { id by text createdAt } } allWork(first: 20) { nodes { ${WORK} } } }`);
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
  const say = async () => {
    const said = text;
    if (!said.trim()) return;
    setText("");
    setWhy("");
    low.current = true;
    await ask("mutation ($text: String!) { say(text: $text) }", { text: said }).then(changed, () => {
      setText(said);
      setWhy("That was not sent. Try again.");
    });
  };
  return (
    <div class="chat">
      <div class="chat-list" ref={list} tabIndex={0} role="log" aria-label="Chat" onScroll={({ currentTarget: at }) => {
        low.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40;
      }}>
        <div>
        {data && !messages.length && <p class="lede">Say what you want made. An app, a change to something you have, or just a question.</p>}
        {messages.map(({ id, by, text, createdAt }) => {
          const mine = by.startsWith("person:");
          return (
            <article key={id} class={mine ? "said mine" : "said"}>
              <p class="meta">{mine ? "You" : by.startsWith("work:") ? `Work ${by.slice(5)}` : by === "lead" ? "Lead" : by === "evoker" ? "Evoker" : by.replace("add-on:", "")} · {when(createdAt)}</p>
              {mine ? <p class="plain">{text}</p> : <Markdown text={text} />}
            </article>
          );
        })}
        {running.map((work) => (
          <p key={work.id} class="meta going"><span class={work.state === "WORKING" ? "dot live" : "dot"} />
            {states[work.state]}: {work.title} · {money(work.spentCents)}</p>
        ))}
        {waits && <p class="meta going"><span class="dot live" />Answering…</p>}
        <Questions />
        </div>
      </div>
      {why && <p class="wrong" role="alert">{why}</p>}
      <form class="chat-box" onSubmit={(event) => {
        event.preventDefault();
        void say();
      }}>
        <textarea rows={1} value={text} placeholder="Say what you want" aria-label="Your message"
          onInput={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            // On a phone, Enter makes a new line.
            if (event.key !== "Enter" || event.shiftKey || event.isComposing || matchMedia("(pointer: coarse)").matches) return;
            event.preventDefault();
            void say();
          }} />
        <button class="button solid" disabled={!text.trim()}>Send</button>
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
      {work.artifacts.nodes.map((one) => <p key={one.id}><a href={`/artifacts/${one.id}`} download={one.name}>{one.name}</a></p>)}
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

interface Agent { id: string; name: string; runtime: string; model: string; effort: string | null; atOnce: number; leads: boolean; retired: boolean; pausedUntil: number | null }
const EFFORTS: Record<string, string[]> = { claude: ["low", "medium", "high", "xhigh", "max"], codex: ["low", "medium", "high", "xhigh"] };
const effortName: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Most" };

/** A page of its own, like the settings. */
export function Agents() {
  const data = useAsk<{ agents: { nodes: Agent[] } }>("{ agents(first: 50) { nodes { id name runtime model effort atOnce leads retired pausedUntil } } }");
  const [adding, setAdding] = useState(false);
  return (
    <main class="page">
      <header><a class="back" href="#/">‹ Back</a></header>
      <h1>Agents</h1>
      <ul class="rows" role="list">
        {data && [...data.agents.nodes].reverse().filter(({ retired }) => !retired).map((agent) => <AgentRow key={agent.id} agent={agent} />)}
      </ul>
      {adding ? <AddAgent done={() => setAdding(false)} /> : <button type="button" class="button" onClick={() => setAdding(true)}>Add an agent</button>}
    </main>
  );
}

function AgentRow({ agent }: { agent: Agent }) {
  const change = (next: Partial<Agent>) => {
    const { id, model, effort, atOnce, leads, retired } = { ...agent, ...next };
    return own({ do: "changeAgent", id: Number(id), model, effort, atOnce, leads, retired }).then(changed);
  };
  const paused = agent.pausedUntil && agent.pausedUntil * 1000 > Date.now();
  return (
    <li class="agent">
      <h3>{agent.name}{agent.leads && <span class="meta"> · leads</span>}</h3>
      <p class="meta">{agent.model}{paused && ` · at its limit until ${new Date(agent.pausedUntil! * 1000).toLocaleString([], { hour: "numeric", minute: "2-digit", weekday: "short" })}`}</p>
      <div class="fields">
        <label>Effort
          <select value={agent.effort ?? ""} onChange={(event) => void change({ effort: event.currentTarget.value || null })}>
            <option value="">Its own</option>
            {EFFORTS[agent.runtime]?.map((effort) => <option key={effort} value={effort}>{effortName[effort]}</option>)}
          </select>
        </label>
        <label>At once
          <input type="number" min={1} max={20} value={agent.atOnce} onChange={(event) => void change({ atOnce: Number(event.currentTarget.value) || 1 })} />
        </label>
      </div>
      <div class="buttons">
        {!agent.leads && <Do what={() => change({ leads: true })}>Make it lead</Do>}
        {!agent.leads && <Do what={() => change({ retired: true })}>Retire</Do>}
      </div>
    </li>
  );
}

function AddAgent({ done }: { done: () => void }) {
  const [agent, setAgent] = useState({ name: "", runtime: "claude", model: "" });
  return (
    <div class="fields add">
      <label>Name<input value={agent.name} onInput={(event) => setAgent({ ...agent, name: event.currentTarget.value })} /></label>
      <label>Runs in
        <select value={agent.runtime} onChange={(event) => setAgent({ ...agent, runtime: event.currentTarget.value })}>
          <option value="claude">Claude Code</option><option value="codex">Codex</option>
        </select>
      </label>
      <label>Model<input value={agent.model} placeholder="opus" onInput={(event) => setAgent({ ...agent, model: event.currentTarget.value })} /></label>
      <div class="buttons">
        <Do solid what={() => own({ do: "addAgent", ...agent, effort: null, atOnce: 2 }).then(() => { changed(); done(); })}>Add</Do>
        <button type="button" class="button" onClick={done}>Cancel</button>
      </div>
    </div>
  );
}

/** A key for a service outside. What was given is never shown again. */
function KeyField({ addOn, of, renew }: { addOn: string; of: AddOn["keys"][number]; renew: () => Promise<void> }) {
  const [value, setValue] = useState("");
  const save = (value: string) => own({ do: "setKey", addOn, name: of.name, value }).then(() => { setValue(""); return renew(); });
  return (
    <div class="fields key">
      <label>{of.title}
        <input type="password" autocomplete="off" value={value} placeholder={of.given ? "Given" : "Paste it here"} onInput={(event) => setValue(event.currentTarget.value)} />
      </label>
      {value.trim() ? <Do solid what={() => save(value)}>Save</Do> : of.given && <Do what={() => save("")}>Forget</Do>}
      <p class="meta">Goes only to {of.site}. The add-on never sees it.{of.help && ` ${of.help}`}</p>
    </div>
  );
}

function AddOnRow({ addOn, renew }: { addOn: AddOn; renew: () => Promise<void> }) {
  const [removing, setRemoving] = useState(false);
  const act = (what: Parameters<typeof own>[0]) => own(what).then(renew);
  const remove = (things: boolean) => act({ do: "removeAddOn", name: addOn.name, things });
  return (
    <li class="agent">
      <h3>{addOn.title}{!addOn.on && <span class="meta"> · off</span>}</h3>
      {!!addOn.wants.length && <p class="meta">May {addOn.wants.join(", ")}.</p>}
      {addOn.keys.map((key) => <KeyField key={key.name} addOn={addOn.name} of={key} renew={renew} />)}
      {addOn.why && <p class="wrong">Its program failed: {addOn.why}</p>}
      {removing ? <>
        <p>Remove {addOn.title}, and what it stored?</p>
        <div class="buttons">
          <Do what={() => remove(false)}>Remove, keep what it stored</Do>
          <Do what={() => remove(true)}>Remove everything</Do>
          <button type="button" class="button" onClick={() => setRemoving(false)}>Cancel</button>
        </div>
      </> : (
        <div class="buttons">
          <Do what={() => act({ do: "switchAddOn", name: addOn.name, on: !addOn.on })}>{addOn.on ? "Switch off" : "Switch on"}</Do>
          <button type="button" class="button" onClick={() => setRemoving(true)}>Remove</button>
        </div>
      )}
    </li>
  );
}

/** A page of its own, so that it is always in the same place. */
export function Settings({ me, renew }: { me: Me; renew: () => Promise<void> }) {
  const [limit, setLimit] = useState(String(me.limitCents / 100));
  const save = (what: Parameters<typeof own>[0]) => own(what).then(renew);
  return (
    <main class="page">
      <header><a class="back" href="#/">‹ Back</a></header>
      <h1>Settings</h1>
      <section><h2>Add-ons</h2>
        {!me.addOns.length && <p class="meta">None yet. Ask for something new in the chat, and Evoker builds it.</p>}
        <ul class="rows" role="list">{me.addOns.map((addOn) => <AddOnRow key={addOn.name} addOn={addOn} renew={renew} />)}</ul>
      </section>
      <section><h2>Limits</h2>
      <div class="fields add">
        <label>Work may cost up to, in dollars
          <input type="number" min={1} value={limit} onInput={(event) => setLimit(event.currentTarget.value)}
            onBlur={() => void save({ do: "setLimit", cents: Math.round(Number(limit) * 100) })} />
        </label>
        <p class="meta">Work that reaches this stops and asks you.</p>
      </div></section>
      <section><h2>Look</h2>
      <div class="fields add">
        <label>Theme
          <select value={me.theme} onChange={(event) => void save({ do: "setTheme", theme: event.currentTarget.value })}>
            {Object.entries(themes).map(([name, { title }]) => <option key={name} value={name}>{title}</option>)}
          </select>
        </label>
      </div></section>
      <section><h2>This device</h2>
      <p class="meta">Signed in as {me.name}.</p>
      <Do what={() => own({ do: "signOut" }).then(() => location.reload())}>Sign out</Do></section>
    </main>
  );
}

export interface CardKind { title: string; about: string; size?: [number, number] | null; show: (me: Me, renew: () => Promise<void>) => ComponentChildren }
export const cards: Record<string, CardKind> = {
  chat: { title: "Chat", about: "Say what you want", show: () => <Chat /> },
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
