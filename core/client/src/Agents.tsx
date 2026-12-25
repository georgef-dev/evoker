// Who works for the person: how each of them is set up, what it does now, and what is left of the
// account they work on.
import { useState } from "preact/hooks";
import { changed, type Me, own, useAsk } from "./api";
import { Bar } from "./Bar";
import { Choice, Group, Kept, Meter, Row, Stepper, useKeep } from "./fields";
import { Do, money } from "./parts";

interface Agent {
  id: string; name: string; runtime: string; model: string; effort: string | null; atOnce: number;
  leads: boolean; retired: boolean; pausedUntil: number | null; spentWeekCents: number;
}
const EFFORTS: Record<string, string[]> = { claude: ["low", "medium", "high", "xhigh", "max"], codex: ["low", "medium", "high", "xhigh"] };
const effortName: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Higher", max: "Most" };
const runtimeName: Record<string, string> = { claude: "Claude Code", codex: "Codex" };
const MODELS: [string, string][] = [["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"], ["fable", "Fable"]];

const time = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const near = at.getTime() - Date.now() < 20 * 3600 * 1000;
  return at.toLocaleString([], near ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", hour: "numeric", minute: "2-digit" });
};

export function Agents({ me, renew, at }: { me: Me; renew: () => Promise<void>; at: string }) {
  const data = useAsk<{ agents: { nodes: Agent[] }; allWork: { nodes: { id: string; state: string; title: string; agent: { id: string } | null }[] } }>(
    `{ agents(first: 50) { nodes { id name runtime model effort atOnce leads retired pausedUntil spentWeekCents } }
       allWork(first: 100) { nodes { id state title agent { id } } } }`);
  const [adding, setAdding] = useState(false);
  const agents = [...(data?.agents.nodes ?? [])].reverse();
  const retired = agents.filter((agent) => agent.retired);
  return (
    <main class="page">
      <Bar me={me} at={at} />
      <div class="title"><h1>Agents</h1>{!adding && <button type="button" class="button" onClick={() => setAdding(true)}>Add an agent</button>}</div>
      {adding && <AddAgent done={() => setAdding(false)} />}
      {me.allowance && <Allowance me={me} renew={renew} />}
      <div class="agents">
        {agents.filter((agent) => !agent.retired).sort((a, b) => Number(b.leads) - Number(a.leads)).map((agent) => (
          <AgentPanel key={agent.id} agent={agent} doing={data!.allWork.nodes.filter((work) => work.state === "WORKING" && work.agent?.id === agent.id).map(({ title }) => title)} />
        ))}
      </div>
      {!!retired.length && (
        <Group title="Retired" about="They take no new work. What they did stays.">
          {retired.map((agent) => <Row key={agent.id} title={agent.name} about={agent.model}><Do what={() => change(agent, { retired: false })}>Bring back</Do></Row>)}
        </Group>
      )}
    </main>
  );
}

const change = (agent: Agent, next: Partial<Agent>) => {
  const { id, name, model, effort, atOnce, leads, retired } = { ...agent, ...next };
  return own({ do: "changeAgent", id: Number(id), name, model, effort, atOnce, leads, retired }).then(changed);
};

function Allowance({ me, renew }: { me: Me; renew: () => Promise<void> }) {
  const [said, keep] = useKeep();
  const { hours, week } = me.allowance!;
  if (!hours && !week) return null;
  return (
    <Group title="Your Claude allowance" about="As Claude said when an agent last worked.">
      <div class="meters">
        {hours && <Meter label="These 5 hours" used={hours.used} about={`Starts again at ${time(hours.until)}`} />}
        {week && <Meter label="This week" used={week.used} about={`Starts again ${time(week.until)}`} />}
      </div>
      <Row title="Leave some of the week for yourself" about={me.waits === "allowance" ? <span class="wrong">Reached. New work waits, and the chat still answers.</span> : "New work waits when only this much is left. The chat still answers."}>
        {said}
        <select aria-label="How much to leave" value={String(me.settings["allowance.keep"] ?? "")}
          onChange={(event) => void keep(own({ do: "set", name: "allowance.keep", value: event.currentTarget.value }).then(renew))}>
          <option value="">Use it all</option>
          {["5", "10", "20", "30", "40", "50"].map((percent) => <option key={percent} value={percent}>{percent}%</option>)}
        </select>
      </Row>
    </Group>
  );
}

function AgentPanel({ agent, doing }: { agent: Agent; doing: string[] }) {
  const [said, keep] = useKeep();
  const put = (next: Partial<Agent>) => keep(change(agent, next));
  const paused = agent.pausedUntil && agent.pausedUntil * 1000 > Date.now();
  const known = agent.runtime !== "claude" || MODELS.some(([model]) => model === agent.model);
  const [other, setOther] = useState(!known);
  return (
    <section class="panel agent" aria-label={agent.name}>
      <div class="agent-head">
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
      <Row title="Model" about={`In ${runtimeName[agent.runtime]}`}>
        {agent.runtime === "claude" && !other ? (
          <select aria-label="Model" value={agent.model} onChange={(event) => event.currentTarget.value ? void put({ model: event.currentTarget.value }) : setOther(true)}>
            {MODELS.map(([model, name]) => <option key={model} value={model}>{name}</option>)}
            <option value="">Another…</option>
          </select>
        ) : <Kept label="Model" at={agent.model} keep={(model) => put({ model })} />}
      </Row>
      <Row tall title="Effort" about="More thinks longer and costs more. Auto is what the model does by itself.">
        <Choice label="Effort" at={agent.effort ?? ""} choose={(effort) => void put({ effort: effort || null })}
          of={[["", "Auto"], ...EFFORTS[agent.runtime]!.map((effort): [string, string] => [effort, effortName[effort]!])]} />
      </Row>
      <Row title="At once" about="How many things it may do at the same time.">
        <Stepper label="At once" at={agent.atOnce} least={1} most={20} change={(atOnce) => void put({ atOnce })} />
      </Row>
      <div class="agent-foot">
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

function AddAgent({ done }: { done: () => void }) {
  const [agent, setAgent] = useState({ name: "", runtime: "claude", model: "opus" });
  return (
    <Group title="A new agent">
      <Row title="Works in"><Choice label="Works in" at={agent.runtime} of={[["claude", "Claude Code"], ["codex", "Codex"]]}
        choose={(runtime) => setAgent({ ...agent, runtime, model: runtime === "claude" ? "opus" : "" })} /></Row>
      <Row title="Model">
        {agent.runtime === "claude" ? (
          <select aria-label="Model" value={agent.model} onChange={(event) => setAgent({ ...agent, model: event.currentTarget.value })}>
            {MODELS.map(([model, name]) => <option key={model} value={model}>{name}</option>)}
          </select>
        ) : <input aria-label="Model" value={agent.model} placeholder="As Codex names it" onInput={(event) => setAgent({ ...agent, model: event.currentTarget.value })} />}
      </Row>
      <Row title="Name" about="The lead knows it by this."><input aria-label="Name" value={agent.name} placeholder={agent.model || "Anything"} onInput={(event) => setAgent({ ...agent, name: event.currentTarget.value })} /></Row>
      <div class="agent-foot">
        <button type="button" class="button" onClick={done}>Cancel</button>
        <Do solid what={() => own({ do: "addAgent", ...agent, name: agent.name || agent.model, effort: null, atOnce: 2 }).then(() => { changed(); done(); })}>Add</Do>
      </div>
    </Group>
  );
}
