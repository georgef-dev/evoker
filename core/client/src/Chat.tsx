// The chat. The core draws it, on its own card and beside the pages of add-ons, so that nothing else can
// ask in its name.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { FirstAgent } from "./AddAgent";
import { ask, changed, type Me, useAsk } from "./api";
import { Files, type Given, Going, Made, useFiles } from "./Files";
import { Markdown } from "./Markdown";
import { money, time, when } from "./parts";
import { Questions } from "./Questions";
import { OPEN, state, WORK, type Work } from "./work";

interface Message {
  id: string; by: string; text: string; createdAt: string; files: { nodes: Given[] };
  /** Said in the main chat, and passed on. */
  fromChat: boolean;
  /** What came of it, and the page where to see that. */
  did: { text: string; open: string | null }[];
}
interface Asked { id: string; text: string; answer: string | null; answeredAt: string | null; work: { id: string } | null }
type Done = Work & { says: boolean; endedAt: string | null };
interface Said { messages: { nodes: Message[] }; allWork?: { nodes: Work[] };
  thread?: { answering: boolean; messages: { nodes: Message[] }; work: { nodes: Done[] }; questions: { nodes: Asked[] } } | null }
/** What somebody new could ask, in a chat with nothing in it. */
const EXAMPLES = ["Make a shopping list I can use on my phone", "Make a page that counts down to a day I choose", "What can you do for me?"];
const MESSAGE = "nodes { id by text createdAt fromChat did files(first: 10) { nodes { id name } } } next";

/** What the person and a lead say to each other: with Evoker's own lead, or, in a thread, about one thing. */
export function Chat({ me, thread, about }: { me: Me; thread?: string; about?: string }) {
  const data = useAsk<Said>(thread
    ? `{ thread(id: ${thread}) { answering messages(first: 60) { ${MESSAGE} } work(first: 50) { nodes { ${WORK} says endedAt } }
        questions(first: 50) { nodes { id text answer answeredAt work { id } } } } }`
    : `{ messages(first: 60) { ${MESSAGE} } allWork(first: 40) { nodes { ${WORK} thread { id } } } }`);
  const page = thread ? data?.thread?.messages : data?.messages;
  const [older, setOlder] = useState<Message[]>([]);
  const [more, setMore] = useState<string | null>();
  const next = more === undefined ? page?.nodes.length === 60 ? page.nodes.at(-1)!.id : null : more;
  // What moved out of the newest 60 since more were read is still known.
  const known = useRef(new Map<string, Message>()).current;
  for (const one of [...older, ...(page?.nodes ?? [])]) known.set(one.id, one);
  const messages = [...known.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const last = messages.at(-1);
  const answering = thread ? data?.thread?.answering : last?.by.startsWith("person:");
  const work = (thread ? data?.thread?.work.nodes : data?.allWork?.nodes.filter((one) => !(one as Work & { thread: unknown }).thread)) ?? [];
  const running = work.filter(({ state, partOf }) => OPEN.includes(state) && !partOf);
  // Between what was said: the work that ended, and what the person was asked by an agent and answered.
  const from = next ? messages[0]?.createdAt ?? "" : "";
  const between = [
    ...(data?.thread?.work.nodes ?? []).filter((one) => one.endedAt && !one.says).map((one) => ({ at: one.endedAt!, key: `work-${one.id}`, show: <Ended work={one} /> })),
    ...(data?.thread?.questions.nodes ?? []).filter((one) => one.answer && one.answeredAt && one.work).map((one) => ({ at: one.answeredAt!, key: `asked-${one.id}`, show: <Answered one={one} /> })),
  ].filter(({ at }) => at > from);
  const lines = [...messages.map((one) => ({ at: one.createdAt, key: one.id, show: <One of={one} thread={!!thread} /> })), ...between]
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const earlier = async () => {
    low.current = false;
    hold();
    const query = `messages(first: 60, after: ${next}) { ${MESSAGE} }`;
    const read = await ask<Said>(thread ? `{ thread(id: ${thread}) { ${query} } }` : `{ ${query} }`);
    const got = (thread ? read.thread!.messages : read.messages) as { nodes: Message[]; next: string | null };
    setOlder((before) => [...before, ...got.nodes]);
    setMore(got.next);
  };
  // The person chooses at which end the newest is. The place to write is beside it.
  const first = me.settings["chat.newestFirst"] === 1;
  const list = useRef<HTMLDivElement>(null);
  const low = useRef(true); // Whether the newest is in sight.
  const [away, setAway] = useState(false);
  const [seen, setSeen] = useState<string>();
  useEffect(() => {
    if (!away) setSeen(last?.id);
  }, [away, last?.id]);
  // What is read further away stays where it is, whatever comes before or after it.
  const held = useRef<{ said: Element; y: number } | null>(null);
  const hold = () => {
    const y = list.current!.getBoundingClientRect().top;
    const said = [...list.current!.querySelectorAll(".said")].find((one) => one.getBoundingClientRect().bottom > y);
    held.current = !said ? null : { said, y: said.getBoundingClientRect().top - y };
  };
  const look = () => {
    const at = list.current!;
    const far = first ? at.scrollTop : at.scrollHeight - at.scrollTop - at.clientHeight;
    low.current = far < 40;
    setAway(far > 200);
    hold();
  };
  // Whatever comes at the end is seen, also a question, unless the person reads further away.
  useLayoutEffect(() => {
    const at = list.current!;
    const observer = new ResizeObserver(() => {
      const one = held.current;
      if (low.current) at.scrollTop = first ? 0 : at.scrollHeight;
      else if (one?.said.isConnected) at.scrollTop += one.said.getBoundingClientRect().top - at.getBoundingClientRect().top - one.y;
      look();
    });
    low.current = true;
    observer.observe(at);
    observer.observe(at.firstElementChild!);
    return () => observer.disconnect();
  }, [first]);
  const toNewest = () => {
    const at = list.current!;
    at.focus({ preventScroll: true });
    at.scrollTo({ top: first ? 0 : at.scrollHeight, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  const agents = useAsk<{ agents: { nodes: { id: string }[] } }>("{ agents(first: 1) { nodes { id } } }");
  const draft = thread ? `draft/${thread}` : "draft";
  const [text, setText] = useState(() => sessionStorage.getItem(draft) ?? "");
  const [why, setWhy] = useState("");
  useEffect(() => sessionStorage.setItem(draft, text), [text]);
  const { files, add, drop, put, busy } = useFiles();
  const chooser = useRef<HTMLInputElement>(null);
  const writing = useRef<HTMLTextAreaElement>(null);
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
    await ask("mutation ($text: String!, $files: [ID!]!, $thread: ID) { say(text: $text, files: $files, thread: $thread) }", { text: said, files: sent.map(({ id }) => id), thread }).then(changed, () => {
      setText(said);
      put(sent);
      setWhy("That was not sent. Try again.");
    });
  };
  const fresh = away && last?.id !== seen;
  const earliest = next && <p key="earlier" class="earlier"><button type="button" class="text-control" onClick={() => void earlier()}>Show earlier</button></p>;
  // What goes on now, beside the newest.
  const now = [
    ...running.map((work) => (
      <p key={work.id} class="meta going"><span class={work.state === "WORKING" ? "dot live" : "dot"} />
        {state(work)}: {work.title} · {money(work.spentCents)}</p>
    )),
    me.waits && running.some(({ state }) => state === "WAITING") && (
      <p key="waits" class="meta going"><span class="dot need" />Work waits, as you set it: {me.waits === "day" ? <>{money(me.settings["limit.day"] as number)} in 24 hours is reached. <a href="#/settings">Change that</a></>
        : <>what is left of your week is yours. <a href="#/agents">Change that</a></>}</p>
    ),
    me.paused && <p key="paused" class="meta going"><span class="dot" />{me.paused.by} is at its limit. {answering ? "Your answer comes" : "Agents go on by themselves"} at {time(me.paused.until)}.</p>,
    answering && !me.paused && <p key="answering" class="meta going"><span class="dot live" />Answering…</p>,
    <Questions key="questions" thread={thread} />,
  ];
  const write = (
    <>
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
        <textarea ref={writing} rows={1} value={text} placeholder={thread ? "Talk to the lead" : "Say what you want"} onPaste={(event) => {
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
    </>
  );
  return (
    <div class={`chat${over ? " over" : ""}${first ? " first" : ""}`}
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
      {first && write}
      <div class="chat-view">
        <div class="chat-list" ref={list} tabIndex={0} role="log" aria-label={about ? `Chat about ${about}` : "Chat"} onScroll={look}>
          <div>
          {agents?.agents.nodes.length === 0 ? <FirstAgent /> : agents && data && !messages.length && !thread && (
            <div class="examples"><p class="lede">Say what you want made. An app, a change to something you have, or just a question.</p>
              <div class="buttons">{EXAMPLES.map((one) => <button key={one} type="button" class="button" onClick={() => {
                setText(one);
                writing.current!.focus();
              }}>{one}</button>)}</div></div>
          )}
            {!first && earliest}
            {first ? [...now].reverse() : null}
            {(first ? [...lines].reverse() : lines).map(({ key, show }) => <Fragment key={key}>{show}</Fragment>)}
            {first ? earliest : now}
          </div>
        </div>
        {away && (
          <button type="button" class="to-newest" aria-label={fresh ? "Something new. Go to the newest" : "Go to the newest"} title="Go to the newest" onClick={toNewest}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={first ? "M12 19V5m-6 6 6-6 6 6" : "M12 5v14m-6-6 6 6 6-6"} /></svg>
            {fresh && <span class="dot live" />}
          </button>
        )}
      </div>
      {!first && write}
    </div>
  );
}


function One({ of: { by, text, createdAt, files, fromChat, did }, thread }: { of: Message; thread: boolean }) {
  const mine = by.startsWith("person:");
  const who = mine ? "You" : by === "lead" ? (thread && fromChat ? "Evoker’s lead" : "Lead") : by === "evoker" ? "Evoker"
    : by.startsWith("work:") ? (thread ? "Lead" : `Work ${by.slice(5)}`) : by.replace("add-on:", "");
  return (
    <article class={mine ? "said mine" : "said"}>
      <p class="meta">{who}{fromChat && ", in the main chat"} · {when(createdAt)}</p>
      {mine ? text && <p class="plain">{text}</p> : <Markdown text={text} />}
      <Files of={[...files.nodes].reverse()} from="files" />
      {by.startsWith("work:") && <Made work={by.slice(5)} />}
      {!!did.length && <ul class="did meta">{did.map(({ text, open }, index) => <li key={index}>{open ? <a href={`#${open}`}>{text}</a> : text}</li>)}</ul>}
    </article>
  );
}

function Ended({ work }: { work: Work }) {
  return <p class="meta going"><span class={work.state === "FAILED" ? "dot need" : "dot"} />{state(work)}: {work.title} · {money(work.spentCents)}</p>;
}

function Answered({ one }: { one: Asked }) {
  return (
    <>
      <article class="said"><p class="meta">You were asked</p><Markdown text={one.text} /></article>
      <article class="said mine"><p class="meta">You · {when(one.answeredAt!)}</p><p class="plain">{one.answer}</p></article>
    </>
  );
}
