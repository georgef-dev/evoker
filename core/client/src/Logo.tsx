import { useEffect, useState } from "preact/hooks";
import { useAsk } from "./api";
import { useWaiting } from "./Questions";

const Mark = ({ turns, needed, onTurn }: { turns?: boolean; needed?: boolean; onTurn?: () => void }) => (
  <>
    <svg class={`mark${turns ? " turns" : ""}${needed ? " needed" : ""}`} width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle class="ring" cx="14" cy="14" r="10.5" />
      <g class="orbit" onAnimationIteration={onTurn}>
        {turns && <circle class="trail" cx="14" cy="14" r="10.5" pathLength="100" transform="rotate(-124 14 14)" />}
        <circle class="spark" cx="21.5" cy="6.5" r="4.5" />
      </g>
    </svg>
    <span>Evoker</span>
  </>
);

/** Evoker's mark and its name. */
export const Logo = () => <Mark />;

/** The mark at the top of every screen tells how things stand: the spark goes round while agents work, and has the
 *  colour of what waits while something needs the person. */
export function LiveLogo() {
  const { needs } = useWaiting();
  const works = useAsk<{ allWork: { nodes: { state: string }[] } }>("{ allWork(first: 40) { nodes { state } } }")?.allWork.nodes.some(({ state }) => state === "WORKING") ?? false;
  const [turns, setTurns] = useState(works);
  useEffect(() => {
    // Without motion no round ever ends, so there is none to wait for.
    if (works || matchMedia("(prefers-reduced-motion: reduce)").matches) setTurns(works);
  }, [works]);
  return (
    <>
      <Mark turns={turns} needed={!!needs?.length} onTurn={() => !works && setTurns(false)} />
      {works && <span class="sr-only">Agents are working</span>}
    </>
  );
}
