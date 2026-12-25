// How changes get in: who reviews them, and the way to GitHub.
import { useState } from "preact/hooks";
import { type Me, own, useAsk } from "./api";
import { Group, Row, useKeep } from "./fields";
import { Do } from "./parts";

export function Building({ me, renew }: { me: Me; renew: () => Promise<void> }) {
  const [said, keep] = useKeep();
  const data = useAsk<{ agents: { nodes: { id: string; name: string; model: string; retired: boolean }[] } }>("{ agents(first: 50) { nodes { id name model retired } } }");
  const [token, setToken] = useState("");
  const [giving, setGiving] = useState(false);
  const github = (how: string) => own({ do: "github", how, token }).then(() => {
    setToken("");
    setGiving(false);
    return renew();
  });
  const reviewer = me.settings["review.agent"];
  return (
    <Group title="Changes" about="What happens with a change before it goes in.">
      <Row title="Reviewed by" about="Another agent looks at every change first, and sends it back while something is wrong. It costs more, and takes longer.">
        <select aria-label="Who reviews changes" value={reviewer === null ? "" : String(reviewer)}
          onChange={(event) => void keep(own({ do: "set", name: "review.agent", value: event.currentTarget.value }).then(renew))}>
          <option value="">Nobody</option>
          {data?.agents.nodes.filter(({ retired }) => !retired).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Row>
      <p class="said-line">{said}</p>
      <Row title="GitHub" about={me.github === "token" ? "Signed in with your token. Agents never see it."
        : me.github === "computer" ? "Signed in as this computer is. Agents never see it."
        : "To bring in private repositories, and to send changes back."}>
        {me.github ? <Do what={() => github("out")}>Sign out</Do>
          : !giving && <button type="button" class="button" onClick={() => setGiving(true)}>Sign in</button>}
      </Row>
      {giving && !me.github && (
        <div class="need-box github">
          <p>Evoker runs on a computer that may be signed in already, with GitHub’s program <code>gh</code>. Then this is all it takes:</p>
          <div class="buttons"><Do solid what={() => github("computer")}>Use this computer’s sign-in</Do></div>
          <p>Or give it a token of its own, which you make on <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub</a>. It needs to read and write contents and pull requests.</p>
          <form class="line" onSubmit={(event) => event.preventDefault()}>
            <input type="password" autocomplete="off" aria-label="A token for GitHub" placeholder="Paste it here" value={token} onInput={(event) => setToken(event.currentTarget.value)} />
          </form>
          <div class="buttons">
            {token.trim() && <Do solid what={() => github("token")}>Save</Do>}
            <button type="button" class="button" onClick={() => setGiving(false)}>Cancel</button>
          </div>
        </div>
      )}
    </Group>
  );
}
