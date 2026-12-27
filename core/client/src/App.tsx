// What Evoker built, opened: the app itself in a frame, one line of Evoker above it, and the way to say what
// is wrong by pointing at it.
import { useEffect, useRef, useState } from "preact/hooks";
import { addFile, ask, changed, type Me, onChange, own } from "./api";
import { Approve } from "./Approve";
import { Do } from "./parts";
import { cameFrom, leave } from "./trail";

interface Status {
  state: "preparing" | "up" | "broke" | "closed" | "unknown" | "gone";
  words: string | null; said: string | null; door: number | null; newer: boolean; name: string;
  /** The version that is open, and when it was made, in seconds. */
  commit: string | null; made: number | null;
  wants: boolean; may: boolean | null;
  work: { title: string; open: boolean; held: boolean; waits: boolean } | null;
}
interface Pointed { text: string; way: string; path: string; screen: string }

/** `#/app/2`, with `/change/57` to try that change, and `/thread/3` for where to say what is wrong. */
export const readApp = (at: string) => {
  const [, repository, , work, , thread] = at.match(/^#\/app\/(\d+)(\/change\/(\d+))?(\/thread\/(\d+))?$/) ?? [];
  return repository ? { repository: Number(repository), work: work ? Number(work) : null, thread: thread ?? null } : undefined;
};
export const appAt = (repository: string | number, work?: string | number | null, thread?: string | number | null) =>
  `#/app/${repository}${work ? `/change/${work}` : ""}${thread ? `/thread/${thread}` : ""}`;

const read = async (repository: number, work: number | null): Promise<Status> => {
  const answer = await fetch(`/apps/${repository}${work ? `?work=${work}` : ""}`, { headers: { "x-evoker": "1" } });
  const said = await answer.json();
  if (!answer.ok) throw new Error(said.error ?? "That did not work");
  return said;
};

/** When a version was made: the time today, and the day as well before that. */
const since = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
};

/** What was pointed at, for an agent that did not see it. */
const inWords = (text: string, what?: Pointed) => (what
  ? `${text}\n\n(Pointed at in the running app, on the page ${what.path}, on a screen of ${what.screen}: \`${what.way.replaceAll("`", "")}\`${what.text ? `, which says “${what.text}”` : ""}.)`
  : text);

export function AppPage({ me, at }: { me: Me; at: string }) {
  const { repository, work, thread } = readApp(at)!;
  const [now, setNow] = useState<Status>();
  const [wrong, setWrong] = useState<string>();
  const [reaches, setReaches] = useState<boolean>();
  const [saying, setSaying] = useState(false);
  const [pointed, setPointed] = useState<Pointed>();
  const [picture, setPicture] = useState<Blob | null>();
  const [text, setText] = useState("");
  const [done, setDone] = useState<string>();
  const [turn, setTurn] = useState(0);
  // Where there is something to go to in the app. Nothing while a page of it cannot say.
  const [moves, setMoves] = useState<{ back: boolean; forward: boolean }>();
  const steps = useRef(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const asked = useRef(false);
  const door = now?.door ? `${location.protocol}//${location.hostname}:${now.door}` : undefined;
  const close = () => leave("#/");
  const which = { repository, work };

  const look = () => read(repository, work).then((next) => {
    setNow((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    return next;
  }, (error: Error) => void setWrong(error.message));
  const open = () => {
    setWrong(undefined);
    return own({ do: "openApp", ...which }).then(look, (error: Error) => setWrong(error.message));
  };
  useEffect(() => {
    let next: number | undefined;
    let here = true;
    const again = async () => {
      if (document.visibilityState === "visible") {
        const found = await look();
        // It starts when it is opened, and once more when somebody comes back to it after a rest.
        if (here && found?.state === "closed" && !asked.current && (!found.wants || found.may !== null)) {
          asked.current = true;
          void open();
        }
        if (found?.state === "up") asked.current = false;
      }
      if (here) next = window.setTimeout(again, 1500);
    };
    void again();
    const stop = onChange(() => void look());
    return () => {
      here = false;
      clearTimeout(next);
      stop();
    };
  }, [at]);
  // Another device may not reach the port, though it reaches Evoker.
  useEffect(() => {
    if (!door) return;
    setReaches(undefined);
    fetch(`${door}/.evoker/there`, { mode: "no-cors", credentials: "include" }).then(() => setReaches(true), () => setReaches(false));
  }, [door]);

  const tell = (what: string) => door && frame.current?.contentWindow?.postMessage({ evoker: what }, door);
  useEffect(() => {
    const hear = ({ source, origin, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || origin !== door || !data) return;
      if (data.evoker === "picked" && data.what) {
        const word = (name: string) => String(data.what[name] ?? "").slice(0, 300);
        setPointed({ text: word("text"), way: word("way"), path: word("path"), screen: word("screen") });
        setPicture(undefined);
      }
      if (data.evoker === "moves") {
        steps.current = 0;
        setMoves({ back: data.back === true, forward: data.forward === true });
      }
      if (data.evoker === "picture") setPicture(data.picture instanceof Blob ? data.picture : null);
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, [door]);
  const stop = () => {
    tell("stop");
    setSaying(false);
    setPointed(undefined);
    setPicture(undefined);
  };
  const point = () => {
    setDone(undefined);
    setSaying(true);
    tell("point");
  };
  const send = async () => {
    if (!text.trim()) throw new Error("Say what should be different, in a few words.");
    const files = picture ? [await addFile(new File([picture], "pointed-at.jpg", { type: "image/jpeg" }), "pointed-at.jpg")] : [];
    const words = inWords(text.trim(), pointed);
    if (work) await own({ do: "notLikeThis", work, text: words, files: files.map(Number) });
    else await ask("mutation ($text: String!, $files: [ID!]!, $thread: ID) { say(text: $text, files: $files, thread: $thread) }", { text: words, files, thread });
    changed();
    setText("");
    stop();
    setDone(work ? "Its agent has it, and changes it. You can try it again after that." : thread ? "The lead has it. It answers in the chat of the objective." : "It is in the chat.");
  };

  if (wrong && !now) return <main class="whole app"><p class="lede">{wrong}. <a href="#/">Home</a></p></main>;
  if (!now) return null;
  const up = now.state === "up" && door;
  // Safari does not let the app do this itself. A second press waits for the first, or it could lead out of the app.
  const move = (way: "back" | "forward") => {
    if (Date.now() < steps.current) return;
    steps.current = Date.now() + 600;
    history[way]();
  };
  return (
    <main class="whole app">
      <header class="app-bar">
        {up && reaches && (["back", "forward"] as const).map((way) => (
          <button key={way} type="button" class="icon" title={way === "back" ? "Back in the app" : "Forward in the app"} aria-label={way === "back" ? "Back in the app" : "Forward in the app"} disabled={moves?.[way] === false} onClick={() => move(way)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={way === "back" ? "M14.500 5.500 8 12l6.500 6.500" : "M9.500 5.500 16 12l-6.500 6.500"} /></svg>
          </button>
        ))}
        <div class="app-name"><h1>{now.name}</h1>{work ? <span class="meta">Trying: {now.work?.title}</span>
          : up && now.made && <span class="meta">{now.newer ? "From" : "Newest ·"} {since(now.made)}</span>}</div>
        {up && reaches && (saying ? <button type="button" class="button" onClick={stop}>Done</button> : (
          <>
            <a class="icon" href={`${door}/.evoker/enter`} target="_blank" rel="noopener" title="Open it in a tab of its own" aria-label="Open it in a tab of its own">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 5h6v6M19 5l-9 9M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" /></svg>
            </a>
            <button type="button" class="button feedback" onClick={point} aria-label="Feedback">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-6l-4.500 3.500V16H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8.500 9h7M8.500 12h4" /></svg>
              <span>Feedback</span>
            </button>
          </>
        ))}
        <button type="button" class="icon" title="Close" aria-label={`Close it, back to ${cameFrom(me) ?? "Evoker"}`} onClick={close}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6.500 6.500 11 11M17.500 6.500l-11 11" /></svg>
        </button>
      </header>
      {now.newer && up && <div class="app-note"><span>There is a newer version.</span><button type="button" class="text-control" onClick={() => void open().then(() => setTurn((n) => n + 1))}>Open that one</button></div>}
      {done && <div class="app-note" role="status"><span>{done}</span><button type="button" class="text-control" onClick={() => setDone(undefined)}>Good</button></div>}
      {up && reaches ? <iframe key={`${door} ${now.commit} ${turn}`} ref={frame} class="app-frame" title={now.name} src={`${door}/.evoker/enter`} allow="clipboard-write; fullscreen; microphone; camera; geolocation; publickey-credentials-get; publickey-credentials-create"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads" onLoad={() => {
          setMoves(undefined);
          tell("where");
          if (saying) tell("point");
        }} />
        : <div class="app-wait"><Waiting me={me} now={now} {...which} wrong={wrong} reaches={up ? reaches : undefined} open={open} look={look} /></div>}
      {saying && (
        <form class="app-say" onSubmit={(event) => event.preventDefault()}>
          <p class="meta" role="status">{pointed ? `${pointed.text ? `“${pointed.text.slice(0, 60)}”` : "Something without words"} · ${picture ? "with a picture" : picture === null ? "without a picture" : "taking a picture…"}` : "Press what you mean in the app, or just write."}</p>
          <div class="app-say-line">
            <textarea rows={2} aria-label="What should be different" placeholder="What should be different?" value={text} onInput={(event) => setText(event.currentTarget.value)} />
            <Do solid what={send}>Send</Do>
          </div>
        </form>
      )}
      {!saying && work && now.work?.held && (
        <div class="app-end">{now.work.waits ? <Approve work={work} tried done={close} /> : <p class="meta">It goes in by itself when its check is done.</p>}</div>
      )}
    </main>
  );
}

/** Why it is not there yet, and what can be done about it. */
function Waiting({ me, now, repository, work, wrong, reaches, open, look }: {
  me: Me; now: Status; repository: number; work: number | null; wrong?: string; reaches?: boolean; open: () => Promise<unknown>; look: () => Promise<unknown>;
}) {
  const [finding, setFinding] = useState(false);
  const letIt = (may: boolean) => own({ do: "letApp", repository, may }).then(open);
  if (reaches === false) {
    const first = Number(me.settings["app.port"]);
    return (
      <>
        <h2>This device cannot reach it</h2>
        <p>It runs, on a port of its own beside Evoker’s: {now.door}. With Tailscale, open the eight ports for this once, on Evoker’s computer:</p>
        <pre>{`for p in $(seq ${first} ${first + 7}); do sudo tailscale serve --bg --https=$p http://127.0.0.1:$p; done`}</pre>
        <div class="buttons"><Do solid what={async () => location.reload()}>Try again</Do></div>
      </>
    );
  }
  if (now.wants && now.may === null && now.state !== "gone") {
    return (
      <div class="need-box">
        <p>{now.name} wants to use your sign-in to Claude Code. What it asks counts against your plan. You can change this later, under “What you’ve made”.</p>
        <div class="buttons"><Do solid what={() => letIt(true)}>Let it</Do><Do what={() => letIt(false)}>Open it without</Do></div>
      </div>
    );
  }
  if (now.state === "unknown") {
    return finding ? <p>An agent finds out how it starts. After that it opens here.</p> : (
      <>
        <h2>Nobody wrote down how it starts</h2>
        <p>An agent can find out once, and write it into the repository.</p>
        <div class="buttons"><Do solid what={() => own({ do: "findOutApp", repository }).then(() => { setFinding(true); changed(); })}>Find out</Do></div>
      </>
    );
  }
  if (now.state === "gone") return <p>{sentence(now.words)}</p>;
  if (now.state === "broke") {
    const fix = `${work ? "This change" : "It"} does not start in Evoker: ${now.words}.${now.said ? `\n\nIt said last:\n\n\`\`\`\n${now.said.slice(-2500)}\n\`\`\`` : ""}\n\nPut that right.`;
    return (
      <>
        <h2>It did not start</h2>
        <p>{sentence(now.words)}</p>
        {now.said && <details><summary>What it said</summary><pre>{now.said}</pre></details>}
        <div class="buttons">
          <Do solid what={open}>Try again</Do>
          {work ? <Do what={() => own({ do: "notLikeThis", work, text: fix }).then(look)}>Have it put right</Do>
            : <Do what={() => ask("mutation ($text: String!) { say(text: $text, files: []) }", { text: `About the repository ${repository}, ${now.name}: ${fix}` }).then(() => { location.hash = "#/"; })}>Have it put right</Do>}
        </div>
      </>
    );
  }
  if (wrong) return <><p class="wrong">{sentence(wrong)}</p><div class="buttons"><Do solid what={open}>Try again</Do></div></>;
  return <p role="status">{now.state === "preparing" ? `${now.words}…` : "Opening it…"}</p>;
}
const sentence = (words: string | null) => (words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}.` : "");
