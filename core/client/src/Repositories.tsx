// What was made here, and what was brought in from elsewhere.
import { useState } from "preact/hooks";
import { changed, type Me, own, useAsk } from "./api";
import { appAt } from "./App";
import { Do, Few } from "./parts";

interface Repository {
  id: string; owner: string; name: string; about: string; createdAt: string;
  url: string | null; sends: string | null; problem: string | null;
}
const ways: [string, string][] = [
  ["PULL_REQUEST", "Changes go there as pull requests"],
  ["PUSH", "Changes go straight in there"],
  ["HERE", "Changes stay here"],
];
const act = (what: Parameters<typeof own>[0]) => own(what).then(changed);
const problem = (why: string) => `${why.charAt(0).toUpperCase()}${why.slice(1)}.`;

export function Repositories({ me }: { me: Me }) {
  const data = useAsk<{ repositories: { nodes: Repository[] } }>("{ repositories(first: 50) { nodes { id owner name about createdAt url sends problem } } }");
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState(false);
  return (
    <>
      <h2>What you’ve made</h2>
      {data && !data.repositories.nodes.length && <p class="meta">Nothing yet. Ask for something in the chat, or bring in what you have.</p>}
      <Few of={data?.repositories.nodes ?? []} many={5} show={(one) => (
          <li key={one.id}>
            <button type="button" class="thing small" aria-expanded={open === one.id} onClick={() => setOpen(open === one.id ? undefined : one.id)}>
              {one.problem && <span class="dot need" />}
              <span class="thing-words"><span>{one.url && <span class="meta">{one.owner}/</span>}{one.name}</span><span>{one.about}</span></span>
              <span class="thing-end">{one.url ? new URL(one.url).hostname : ""}</span>
            </button>
            {open === one.id && <Detail of={one} me={me} />}
          </li>
        )} />
      {adding ? <BringIn me={me} done={() => setAdding(false)} />
        : <button type="button" class="text-control" onClick={() => setAdding(true)}>Bring in a repository</button>}
    </>
  );
}

function Detail({ of: { id, name, about, url, sends, problem: why }, me }: { of: Repository; me: Me }) {
  const [sure, setSure] = useState(false);
  const repository = Number(id);
  return (
    <div class="detail">
      <p>{url ? <a href={url} target="_blank" rel="noopener">{url.replace("https://", "")}</a> : about}</p>
      {why && <p class="wrong">It could not be compared with the one there. {problem(why)} <button type="button" class="text-control" onClick={() => void act({ do: "lookAgain", repository })}>Try again</button></p>}
      {url && (
        <select aria-label={`Where changes to ${name} go`} value={sends ?? "HERE"}
          onChange={(event) => {
            const at = event.currentTarget;
            void act({ do: "changeRemote", repository, sends: at.value }).catch((error: Error) => {
              at.value = sends ?? "HERE";
              alert(problem(error.message));
            });
          }}>
          {ways.map(([way, words]) => <option key={way} value={way}>{words}</option>)}
        </select>
      )}
      {me.appsMay[id] !== undefined && (
        <select aria-label={`What ${name} may use when it is open`} value={me.appsMay[id] ? "yes" : "no"}
          onChange={(event) => void act({ do: "letApp", repository, may: event.currentTarget.value === "yes" }).catch((error: Error) => alert(problem(error.message)))}>
          <option value="yes">It may use your sign-in to Claude Code</option>
          <option value="no">It opens without your sign-in to Claude Code</option>
        </select>
      )}
      <div class="buttons">
        <a class="button" href={appAt(id)}>Open it</a>
        <a class="button" href={`/repositories/${id}`} download={`${name}.zip`}>Download</a>
        {!url && me.github && !sure && <button type="button" class="button" onClick={() => setSure(true)}>Put it on GitHub</button>}
      </div>
      {sure && !url && (
        <div class="need-box">
          <p>Put {name} in your GitHub account, as a private repository? What agents change here goes there as well from then on.</p>
          <div class="buttons">
            <Do solid what={() => act({ do: "putOnGithub", repository })}>Put it there</Do>
            <button type="button" class="button" onClick={() => setSure(false)}>Leave it</button>
          </div>
        </div>
      )}
    </div>
  );
}

function BringIn({ me, done }: { me: Me; done: () => void }) {
  const [url, setUrl] = useState("");
  return (
    <div class="bring-in">
      <label for="bring-in-url">Its address</label>
      <input id="bring-in-url" type="url" value={url} placeholder="https://github.com/who/what" autoFocus onInput={(event) => setUrl(event.currentTarget.value)} />
      <p class="meta">{me.github ? "Changes to one on GitHub go there as pull requests. You can change that afterwards."
        : <>Changes stay here. To bring in private ones, or send changes back, <a href="#/settings/work">sign in to GitHub</a> first.</>}</p>
      <div class="buttons">
        <Do solid what={() => (url.trim() ? act({ do: "bringIn", url }).then(done) : Promise.reject(new Error("Give its address.")))}>Bring it in</Do>
        <button type="button" class="button" onClick={done}>Cancel</button>
      </div>
    </div>
  );
}
