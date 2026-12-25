// Who works for the person: how each of them is set up, what it does now, and the connectors whose
// models they use.
import { useState } from "preact/hooks";
import { changed, type Connector, type Me, own, useAsk, useConnectors } from "./api";
import { Bar } from "./Bar";
import { ConnectorList, ModelField } from "./Connectors";
import { Choice, Group, Kept, Row, Stepper, useKeep } from "./fields";
import { Do, money } from "./parts";

interface Agent {
  id: string; name: string; connector: string | null; model: string; effort: string | null; atOnce: number;
  leads: boolean; retired: boolean; pausedUntil: number | null; spentWeekCents: number;
}
const effortName: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Higher", max: "Most" };

const time = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const near = at.getTime() - Date.now() < 20 * 3600 * 1000;
  return at.toLocaleString([], near ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", hour: "numeric", minute: "2-digit" });
};

export function Agents({ me, renew, at }: { me: Me; renew: () => Promise<void>; at: string }) {
  const data = useAsk<{ agents: { nodes: Agent[] }; allWork: { nodes: { id: string; state: string; title: string; agent: { id: string } | null }[] } }>(
    `{ agents(first: 50) { nodes { id name connector model effort atOnce leads retired pausedUntil spentWeekCents } }
       allWork(first: 100) { nodes { id state title agent { id } } } }`);
  const connectors = useConnectors();
  const [adding, setAdding] = useState(false);
  const agents = [...(data?.agents.nodes ?? [])].reverse();
  const retired = agents.filter((agent) => agent.retired);
  return (
    <main class="page">
      <Bar me={me} at={at} />
      <div class="title"><h1>Agents</h1>{!adding && <button type="button" class="button" onClick={() => setAdding(true)}>Add an agent</button>}</div>
      {adding && connectors && <AddAgent connectors={connectors.all} done={() => setAdding(false)} />}
      <div class="agents">
        {connectors && agents.filter((agent) => !agent.retired).sort((a, b) => Number(b.leads) - Number(a.leads)).map((agent) => (
          <AgentPanel key={agent.id} agent={agent} connectors={connectors.all} doing={data!.allWork.nodes.filter((work) => work.state === "WORKING" && work.agent?.id === agent.id).map(({ title }) => title)} />
        ))}
      </div>
      {!!retired.length && (
        <Group title="Retired" about="They take no new work. What they did stays.">
          {retired.map((agent) => <Row key={agent.id} title={agent.name} about={agent.model}><Do what={() => change(agent, { retired: false })}>Bring back</Do></Row>)}
        </Group>
      )}
      {connectors && <ConnectorList me={me} renew={renew} data={connectors} />}
    </main>
  );
}

const change = (agent: Agent, next: Partial<Agent>, connector: number | null = null) => {
  const { id, name, model, effort, atOnce, leads, retired } = { ...agent, ...next };
  return own({ do: "changeAgent", id: Number(id), name, connector, model, effort, atOnce, leads, retired }).then(changed);
};

function AgentPanel({ agent, connectors, doing }: { agent: Agent; connectors: Connector[]; doing: string[] }) {
  const [said, keep] = useKeep();
  const put = (next: Partial<Agent>, connector?: number) => keep(change(agent, next, connector));
  const now = connectors.find(({ name }) => name === agent.connector);
  // Another connector holds once a model of it is chosen.
  const [to, setTo] = useState<number>();
  const via = connectors.find(({ id }) => id === to) ?? now;
  const paused = agent.pausedUntil && agent.pausedUntil * 1000 > Date.now();
  return (
    <section class="panel agent" aria-label={agent.name}>
      <div class="panel-head">
        <div>
          <Kept label="Name" wide at={agent.name} keep={(name) => put({ name })} />
          <p class="meta">
            {paused ? <><span class="dot need" />At its limit until {time(agent.pausedUntil!)}</>
              : doing.length ? <><span class="dot live" />{doing.length === 1 ? doing[0] : `Doing ${doing.length} things`}</>
                : <><span class="dot" />Free</>}
          </p>
        </div>
        {agent.leads && <span class="badge">Leads</span>}
      </div>
      <Row title="Connector" about={via?.problem ? <span class="wrong">{via.problem}.</span> : undefined}>
        <select aria-label="Connector" value={via?.id} onChange={(event) => {
          const id = Number(event.currentTarget.value);
          setTo(id === now?.id ? undefined : id);
        }}>
          {connectors.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Row>
      <Row title="Model" about={to ? "Choose one, and it changes over." : undefined}>
        {via && <ModelField connector={via.id} at={to ? "" : agent.model} choose={(model) => void put({ model }, to).then((kept) => { if (kept) setTo(undefined); })} />}
      </Row>
      <Row tall title="Effort" about="More thinks longer and costs more. Auto is what the model does by itself.">
        <Choice label="Effort" at={agent.effort ?? ""} choose={(effort) => void put({ effort: effort || null })}
          of={[["", "Auto"], ...(now?.efforts ?? []).map((effort): [string, string] => [effort, effortName[effort]!])]} />
      </Row>
      <Row title="At once" about="How many things it may do at the same time.">
        <Stepper label="At once" at={agent.atOnce} least={1} most={20} change={(atOnce) => void put({ atOnce })} />
      </Row>
      <div class="panel-foot">
        <span class="meta">{agent.spentWeekCents ? `${money(agent.spentWeekCents)} of work in 7 days` : "No work in 7 days"}</span>
        {said}
        {!agent.leads && <>
          <button type="button" class="text-control" onClick={() => void put({ retired: true })}>Retire</button>
          <button type="button" class="text-control" onClick={() => void put({ leads: true })}>Make it lead</button>
        </>}
      </div>
    </section>
  );
}

function AddAgent({ connectors, done }: { connectors: Connector[]; done: () => void }) {
  const [agent, setAgent] = useState({ name: "", connector: connectors.find(({ problem }) => !problem)?.id ?? connectors[0]?.id ?? 0, model: "" });
  return (
    <Group title="A new agent">
      <Row title="Connector" about="What offers its model. Add others below."><select aria-label="Connector" value={agent.connector} onChange={(event) => setAgent({ ...agent, connector: Number(event.currentTarget.value), model: "" })}>
        {connectors.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></Row>
      <Row title="Model"><ModelField connector={agent.connector} at={agent.model} choose={(model) => setAgent({ ...agent, model })} /></Row>
      <Row title="Name" about="The lead knows it by this."><input aria-label="Name" value={agent.name} placeholder={agent.model || "Anything"} onInput={(event) => setAgent({ ...agent, name: event.currentTarget.value })} /></Row>
      <div class="panel-foot">
        <button type="button" class="button" onClick={done}>Cancel</button>
        <Do solid what={() => own({ do: "addAgent", ...agent, name: (agent.name || agent.model).slice(0, 40), effort: null, atOnce: 2 }).then(() => { changed(); done(); })}>Add</Do>
      </div>
    </Group>
  );
}
