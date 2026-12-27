// A new agent: what offers its model, which one, and a name. Under Agents, and in the chat while there is none.
import { useState } from "preact/hooks";
import { changed, type Connector, own, useConnectors } from "./api";
import { ModelField } from "./Connectors";
import { Group, Row } from "./fields";
import { Do } from "./parts";

/** `cancel` is for one that the person asked for. The first one comes with a model already chosen. */
export function AddAgent({ connectors, done, cancel }: { connectors: Connector[]; done?: () => void; cancel?: () => void }) {
  const [agent, setAgent] = useState({ name: "", connector: connectors.find(({ problem }) => !problem)?.id ?? connectors[0]?.id ?? 0, model: "" });
  const problem = connectors.find(({ id }) => id === agent.connector)?.problem;
  return (
    <Group title={cancel ? "A new agent" : "Your first agent"} about={cancel ? undefined : "It answers you here, and does the work. You can add others and change all of this later, under Agents."}>
      <Row title="Connector" about={problem ? <span class="wrong">{problem}.</span> : cancel ? "What offers its model. Add others below." : "What offers its model."}><select aria-label="Connector" value={agent.connector} onChange={(event) => setAgent({ ...agent, connector: Number(event.currentTarget.value), model: "" })}>
        {connectors.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></Row>
      <Row title="Model"><ModelField connector={agent.connector} at={agent.model} first={!cancel} choose={(model) => setAgent((before) => ({ ...before, model }))} /></Row>
      <Row title="Name" about={cancel ? "The lead knows it by this." : "As you like."}><input aria-label="Name" value={agent.name} placeholder={agent.model || "Anything"} onInput={(event) => setAgent({ ...agent, name: event.currentTarget.value })} /></Row>
      <div class="panel-foot">
        {cancel && <button type="button" class="button" onClick={cancel}>Cancel</button>}
        <Do solid what={async () => {
          if (!agent.model) throw new Error("Choose a model first");
          await own({ do: "addAgent", ...agent, name: (agent.name || agent.model).slice(0, 40), effort: null, atOnce: 2 });
          changed();
          done?.();
        }}>{cancel ? "Add" : "Begin"}</Do>
      </div>
    </Group>
  );
}

/** In the empty chat of who has no agent yet. */
export function FirstAgent() {
  const connectors = useConnectors()?.all;
  if (!connectors) return null;
  const fit = connectors.filter(({ problem }) => !problem);
  if (fit.length) return <AddAgent key={fit[0]!.id} connectors={fit} />;
  return (
    <Group title="First, a model to work with" about="Evoker uses the programs and subscriptions you have. Put one of these right on the computer Evoker runs on.">
      {connectors.map(({ id, name, problem }) => <Row key={id} title={name} about={`${problem}.`} />)}
      <div class="panel-foot">
        <a class="button" href="#/agents">Use a token instead</a>
        <Do solid what={async () => changed()}>Look again</Do>
      </div>
    </Group>
  );
}
