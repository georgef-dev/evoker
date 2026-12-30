// The formal models Evoker knows, and what came out when it checked each. Settings shows how
// they stand, and leads to a page with all.
import { useId } from "preact/hooks";
import { changed, type Me, own, useAsk } from "./api";
import { Bar } from "./Bar";
import { Group, Row, useKeep } from "./fields";
import { Do, when } from "./parts";
import { Back } from "./trail";

type State = "WAITING" | "CHECKING" | "HOLDS" | "FAILS" | "UNABLE";
interface Model {
  id: string; name: string; rule: string | null; inPlace: boolean; state: State; states: number | null; seconds: number | null;
  found: string | null; checkedAt: string | null; repository: { id: string; name: string } | null; work: { id: string; title: string } | null;
}
export const useModels = () => useAsk<{ formalModels: { nodes: Model[] } }>(
  "{ formalModels(first: 100) { nodes { id name rule inPlace state states seconds found checkedAt repository { id name } work { id title } } } }")?.formalModels.nodes;

const words: Record<State, string> = {
  HOLDS: "Holds", FAILS: "Does not hold", CHECKING: "Being checked", WAITING: "Waits to be checked", UNABLE: "Could not be checked here",
};
export const dot = (state: State) => ({ HOLDS: "dot done", FAILS: "dot need", CHECKING: "dot live", WAITING: "dot wait", UNABLE: "dot need" })[state];
const order: State[] = ["FAILS", "UNABLE", "CHECKING", "WAITING", "HOLDS"];
const ago = (at: string) => {
  const said = when(at);
  return said === "now" ? "just now" : said.endsWith(" min") ? `${said} ago` : said;
};

const time = (seconds: number) => (seconds < 1 ? "under a second" : seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);

/** All of them in one line. */
export function inShort(models: Model[]): [State, string] {
  const count = (state: State) => models.filter((model) => model.state === state).length;
  const [fails, unable, holds] = [count("FAILS"), count("UNABLE"), count("HOLDS")];
  const open = count("CHECKING") + count("WAITING");
  const said = [fails && `${fails} ${fails === 1 ? "does" : "do"} not hold`, unable && `${unable} could not be checked here`, open && `${open} being checked`, holds && `${holds} ${holds === 1 ? "holds" : "hold"}`];
  return [fails ? "FAILS" : unable ? "UNABLE" : open ? "CHECKING" : "HOLDS", said.filter(Boolean).join(" · ") || "None yet"];
}

/** The one switch for when rules are checked, wherever it is shown. */
export function When({ me, change }: { me: Me; change: (what: Promise<unknown>) => void }) {
  const name = useId();
  return (
    <fieldset class="choice checks-when"><legend class="sr-only">When rules are checked</legend>
      {([[false, "While building"], [true, "Later"]] as const).map(([later, words]) => (
        <label key={words}><input type="radio" name={name} checked={me.modelsLater === later} onChange={() => change(own({ do: "checkModelsLater", later }))} /><span>{words}</span></label>
      ))}
    </fieldset>
  );
}
export const whenSays = (later: boolean) => (later ? "Agents build without them. What is in place is checked when you choose “While building” again." : "Checks run beside the work, and agents don’t wait for them.");

export function ModelsPage({ me, at, renew }: { me: Me; at: string; renew: () => Promise<void> }) {
  const [said, keep] = useKeep();
  const models = useModels();
  const places = new Map<string, Model[]>();
  const sorted = [...(models ?? [])].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  // Those with something wrong first, and Evoker's own last.
  for (const model of [...sorted.filter(({ repository, work }) => repository || work), ...sorted.filter(({ repository, work }) => !repository && !work)]) {
    const place = model.repository?.name ?? (model.work ? "Not in a repository" : "Evoker itself");
    places.set(place, [...(places.get(place) ?? []), model]);
  }
  return (
    <main class="page">
      <Bar me={me} at={at} />
      <Back me={me} to="#/settings" />
      <div class="title"><h1>Formal checks</h1></div>
      <p class="lede checks-lede">A formal model describes one rule. Evoker goes through every order in which things can happen, and looks for one that breaks it. It checks by itself when a model changes, and never the same one twice.</p>
      <Group>
        <Row title="Check rules" about={whenSays(me.modelsLater)} tall>
          <When me={me} change={(what) => void keep(what.then(renew))} />
        </Row>
        <p class="said-line">{said}</p>
      </Group>
      {[...places].map(([place, all]) => (
        <Group key={place} title={place} about={place === "Evoker itself" ? "How Evoker’s own core was designed." : undefined}>
          {all.map((model) => <One key={model.id} model={model} later={me.modelsLater} />)}
        </Group>
      ))}
      {models && !models.some(({ repository, work }) => repository || work) && (
        <Group title="Yours"><div class="empty"><p class="lede">None of what you’ve made has one yet. Agents make one where a mistake would be dear, such as with money. You can also ask for one in the chat.</p></div></Group>
      )}
      <p class="meta checks-end">A model shows that a design keeps its rule. It does not read the code: whether that does the same is for tests and reviews.</p>
    </main>
  );
}

function One({ model: { id, name, rule, inPlace, state, states, seconds, found, checkedAt, work }, later }: { model: Model; later: boolean }) {
  const said = [
    later && state === "WAITING" ? "Checked later, as you chose" : words[state], state === "HOLDS" && states !== null && `${states.toLocaleString("en-US")} ${states === 1 ? "situation" : "situations"} looked at`,
    state === "HOLDS" && seconds !== null && seconds > 60 && `took ${time(seconds)}`,
    checkedAt && !["CHECKING", "WAITING"].includes(state) && ago(checkedAt),
  ].filter(Boolean).join(" · ");
  return (
    <details>
      <summary class="item">
        <span class="item-words"><span>{rule ?? name}</span><span class="meta"><span class={dot(state)} />{said}</span></span>
        {!inPlace && <span class="badge">Being made</span>}
      </summary>
      <div class="item-more">
        {state === "HOLDS" && <p>No order breaks it. With its protection left out it does break, so the model can catch the mistake.</p>}
        {state === "FAILS" && <p>{inPlace ? "What Evoker found is below. Ask in the chat to have it looked at." : "What Evoker found is below. The agent that makes it has read this too."}</p>}
        {found && <pre class="found" tabIndex={0}>{found}</pre>}
        <p class="meta">{[`tla/${name}.tla`, work && `Made in work ${work.id}: ${work.title}`, seconds !== null && `Took ${time(seconds)}`].filter(Boolean).join(" · ")}</p>
        {inPlace && !later && !["CHECKING", "WAITING"].includes(state) && <Do what={() => own({ do: "checkModel", id: Number(id) }).then(changed)}>Check again</Do>}
      </div>
    </details>
  );
}
