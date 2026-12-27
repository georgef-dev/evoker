// What offers models: Claude Code, Codex, Pi, and services with a token. Agents use a model of one.
import { useEffect, useState } from "preact/hooks";
import { type Connector, type Connectors, changed, type Me, own } from "./api";
import { Choice, Group, Kept, Meter, Row, useKeep } from "./fields";
import { Do } from "./parts";

const PROGRAM: Record<string, string> = { claude: "Claude Code", codex: "Codex", pi: "Pi" };
const time = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const near = at.getTime() - Date.now() < 20 * 3600 * 1000;
  return at.toLocaleString([], near ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", hour: "numeric", minute: "2-digit" });
};

const what = (one: Connector, services: Connectors["services"]) => {
  if (one.url) return `Your own service at ${one.url}`;
  if (one.service) return `${services.find(({ name }) => name === one.service)?.title ?? one.service}, with a token`;
  return `${PROGRAM[one.runtime]}, ${one.token ? "with a token" : "as signed in on Evoker’s computer"}`;
};

export function ConnectorList({ me, renew, data }: { me: Me; renew: () => Promise<void>; data: Connectors }) {
  const [adding, setAdding] = useState(false);
  const [said, keep] = useKeep();
  return (
    <>
      <div class="title"><h2>Connectors</h2>{!adding && <button type="button" class="button" onClick={() => setAdding(true)}>Add a connector</button>}</div>
      <p class="meta">They offer the models your agents use.</p>
      {adding && <AddConnector data={data} done={() => setAdding(false)} />}
      <div class="agents">
        {data.all.map((one) => <ConnectorPanel key={one.id} one={one} services={data.services} />)}
      </div>
      {data.all.some(({ allowance }) => allowance) && (
        <Group title="Your allowance">
          <Row title="Leave some of the week for yourself" about={me.waits === "allowance" ? <span class="wrong">Reached. New work waits, and the chat still answers.</span> : "New work waits when only this much of a subscription is left. The chat still answers."}>
            {said}
            <select aria-label="How much to leave" value={String(me.settings["allowance.keep"] ?? "")}
              onChange={(event) => void keep(own({ do: "set", name: "allowance.keep", value: event.currentTarget.value }).then(renew))}>
              <option value="">Use it all</option>
              {["5", "10", "20", "30", "40", "50"].map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
            </select>
          </Row>
        </Group>
      )}
    </>
  );
}

function ConnectorPanel({ one, services }: { one: Connector; services: Connectors["services"] }) {
  const [said, keep] = useKeep();
  const [asking, setAsking] = useState<"token" | "remove">();
  const { hours, week } = one.allowance ?? {};
  return (
    <section class="panel agent" aria-label={one.name}>
      <div class="panel-head">
        <div>
          <Kept label="Name" wide at={one.name} keep={(name) => keep(own({ do: "changeConnector", id: one.id, name, key: null }).then(changed))} />
          <p class="meta">{what(one, services)}</p>
        </div>
        {!asking && <div class="agent-does">
          {said}
          {(one.token || one.url) && <button type="button" class="text-control" onClick={() => setAsking("token")}>Change its token</button>}
          <button type="button" class="text-control" onClick={() => setAsking("remove")}>Remove</button>
        </div>}
      </div>
      {one.problem && <p class="wrong agent-note">{one.problem}.</p>}
      {(hours || week) && (
        <div class="meters">
          {hours && <Meter label="These 5 hours" used={hours.used} about={`Starts again at ${time(hours.until)}`} />}
          {week && <Meter label="This week" used={week.used} about={`Starts again ${time(week.until)}`} />}
        </div>
      )}
      {asking === "token" && (
        <Row title="Another token" about="It takes the place of the one that is there.">
          <Token save={async (key) => { await own({ do: "changeConnector", id: one.id, name: one.name, key }); setAsking(undefined); changed(); }} />
          <button type="button" class="text-control" onClick={() => setAsking(undefined)}>Cancel</button>
        </Row>
      )}
      {asking === "remove" && (
        <div class="panel-foot">
          <span class="meta">Remove it{one.token ? ", and its token" : ""}?</span>
          <button type="button" class="button" onClick={() => setAsking(undefined)}>Keep it</button>
          <Do what={() => own({ do: "removeConnector", id: one.id }).then(changed)}>Remove</Do>
        </div>
      )}
    </section>
  );
}

function Token({ save }: { save: (key: string) => Promise<unknown> }) {
  const [key, setKey] = useState("");
  return <>
    <input type="password" autocomplete="off" aria-label="Token" value={key} placeholder="Paste it here" onInput={(event) => setKey(event.currentTarget.value)} />
    <Do what={() => save(key)}>Save</Do>
  </>;
}

type Kind = "claude" | "codex" | "pi" | "token" | "own";
const KINDS: [Kind, string][] = [["claude", "Claude Code"], ["codex", "Codex"], ["pi", "Pi"], ["token", "API token"], ["own", "Your own"]];
const ABOUT: Record<Kind, string> = {
  claude: "Anthropic’s program. With your subscription, or with a token.",
  codex: "OpenAI’s program. With your subscription, or with a token.",
  pi: "An open program, with every service you added to it on Evoker’s computer.",
  token: "A service you pay by use. Agents run in Pi.",
  own: "A service of your own, such as Ollama or a proxy. Agents run in Pi. Evoker can’t see what it costs, so limits on money don’t hold for it.",
};

function AddConnector({ data, done }: { data: Connectors; done: () => void }) {
  const [kind, setKind] = useState<Kind>("claude");
  const [name, setName] = useState("");
  const [service, setService] = useState(data.services[0]!.name);
  const [speaks, setSpeaks] = useState("like-openai");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [signs, setSigns] = useState("computer");
  const program = kind === "claude" || kind === "codex";
  const first = kind === "token" ? data.services.find((one) => one.name === service)!.title
    : kind === "own" ? "My models" : `${PROGRAM[kind]}${signs === "token" && program ? " with a token" : ""}`;
  const names = data.all.map((one) => one.name);
  let usual = first;
  for (let n = 2; names.includes(usual); n++) usual = `${first} ${n}`;
  const token = kind === "token" || kind === "own" || (program && signs === "token");
  return (
    <Group title="A new connector">
      <Row tall title="What it is" about={ABOUT[kind]}><Choice label="What it is" at={kind} of={KINDS} choose={(kind) => { setKind(kind); setKey(""); }} /></Row>
      {program && <Row title="Signs in"><Choice label="Signs in" at={signs} choose={setSigns} of={[["computer", "As Evoker’s computer"], ["token", "With a token"]]} /></Row>}
      {kind === "token" && <Row title="Service"><select aria-label="Service" value={service} onChange={(event) => setService(event.currentTarget.value)}>
        {data.services.map((one) => <option key={one.name} value={one.name}>{one.title}</option>)}
      </select></Row>}
      {kind === "own" && <>
        <Row title="Address" about="As Evoker’s computer reaches it."><input aria-label="Address" inputMode="url" value={url} placeholder="http://127.0.0.1:11434/v1" onInput={(event) => setUrl(event.currentTarget.value)} /></Row>
        <Row title="It speaks like"><Choice label="It speaks like" at={speaks} choose={setSpeaks} of={[["like-openai", "OpenAI"], ["like-anthropic", "Anthropic"]]} /></Row>
      </>}
      {token && <Row title="Token" about={kind === "own" ? "If it wants one." : kind === "claude" ? "An Anthropic API key, or what “claude setup-token” gives for a subscription." : "Kept on Evoker’s computer. Agents that use it can read it, so take one with a limit."}>
        <input type="password" autocomplete="off" aria-label="Token" value={key} placeholder="Paste it here" onInput={(event) => setKey(event.currentTarget.value)} />
      </Row>}
      <Row title="Name"><input aria-label="Name" value={name} placeholder={usual} onInput={(event) => setName(event.currentTarget.value)} /></Row>
      <div class="panel-foot">
        <button type="button" class="button" onClick={done}>Cancel</button>
        <Do solid what={async () => {
          if (program && signs === "token" && !key.trim()) throw new Error("Paste a token first");
          await own({
            do: "addConnector", name: name || usual, runtime: program ? kind : "pi",
            service: kind === "token" ? service : kind === "own" ? speaks : null,
            url: kind === "own" ? url : null, key: token ? key : null,
          });
          changed();
          done();
        }}>Add</Do>
      </div>
    </Group>
  );
}

interface Model { id: string; title: string }
/** Chooses a model of a connector: from a list, or by its name when the list is long or not known. With `first`, the first of a list is chosen already. */
export function ModelField({ connector, at, first, choose }: { connector: number; at: string; first?: boolean; choose: (model: string) => void }) {
  const [models, setModels] = useState<Model[]>();
  const [why, setWhy] = useState("");
  const [other, setOther] = useState(false);
  useEffect(() => {
    let here = true;
    setModels(undefined);
    setWhy("");
    setOther(false);
    fetch(`/connectors/${connector}/models`, { headers: { "x-evoker": "1" } }).then(async (answer) => {
      const said = await answer.json();
      if (!answer.ok) throw new Error(said.error);
      if (!here) return;
      setModels(said);
      if (first && said[0]) choose(said[0].id);
    }).catch((error: Error) => { if (here) { setModels([]); setWhy(error.message); } });
    return () => { here = false; };
  }, [connector]);
  if (!models) return <span class="meta">Looking what it has…</span>;
  const listed = models.length > 0 && models.length <= 60 && !other;
  if (listed) {
    const known = models.some(({ id }) => id === at);
    return (
      <select aria-label="Model" value={at} onChange={(event) => event.currentTarget.value === "…" ? setOther(true) : choose(event.currentTarget.value)}>
        {!at && <option value="">Choose one</option>}
        {at && !known && <option value={at}>{at}</option>}
        {models.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
        <option value="…">Another…</option>
      </select>
    );
  }
  const list = `models-${connector}`;
  return <>
    {why && <span class="wrong">{why}</span>}
    <NameField at={at} list={models.length ? list : undefined} choose={choose} />
    {!!models.length && <datalist id={list}>{models.map(({ id }) => <option key={id} value={id} />)}</datalist>}
  </>;
}

function NameField({ at, list, choose }: { at: string; list: string | undefined; choose: (model: string) => void }) {
  const [value, setValue] = useState(at);
  useEffect(() => setValue(at), [at]);
  const leave = () => { if (value.trim() && value.trim() !== at) choose(value.trim()); };
  return <input aria-label="Model" value={value} list={list} placeholder={list ? "Type to search" : "Its name"} autocomplete="off"
    onInput={(event) => setValue(event.currentTarget.value)} onBlur={leave} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />;
}
