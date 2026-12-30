// One file that work attached, opened over the whole screen: a page such as a mock, a picture, or else what it is.
import { useEffect } from "preact/hooks";
import { type Me, useAsk } from "./api";
import { isPage, isPicture } from "./Files";
import { useWaiting } from "./Questions";
import { cameFrom, leave } from "./trail";

/** `#/look/470`: a link to what an agent made, on any device of the person. */
export const readLook = (at: string) => at.match(/^#\/look\/(\d+)$/)?.[1];

export function LookPage({ me, id }: { me: Me; id: string }) {
  const data = useAsk<{ artifact: { name: string; work: { title: string } | null } | null }>(`{ artifact(id: ${id}) { name work { title } } }`);
  // It is often what a question is about, so the question does not lie over it. It is back once this is closed.
  const { quiet } = useWaiting();
  useEffect(() => {
    quiet(true);
    return () => quiet(false);
  }, []);
  const file = data?.artifact, at = `/artifacts/${id}`;
  return (
    <main class="whole app">
      <header class="app-bar">
        <div class="app-name"><h1>{file ? file.name.replace(/\.\w+$/, "").replace(/[-_]+/g, " ") : "\u00a0"}</h1>{file?.work && <span class="meta">{file.work.title}</span>}</div>
        {file && <a class="icon" href={at} download={file.name} title="Download" aria-label="Download">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7.500 10.500 12 15l4.500-4.500M5 19.500h14" /></svg>
        </a>}
        <button type="button" class="icon" title="Close" aria-label={`Close it, back to ${cameFrom(me) ?? "Evoker"}`} onClick={() => leave("#/")}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="m6.500 6.500 11 11M17.500 6.500l-11 11" /></svg>
        </button>
      </header>
      {data && !file ? <div class="app-wait"><p>This file is not here any more.</p></div>
        : !file ? null
        : isPage(file.name) ? <iframe class="app-frame" title={file.name} src={at} sandbox="allow-scripts allow-forms allow-modals" />
        : isPicture(file.name) ? <div class="look-picture"><img src={at} alt={file.name} /></div>
        : <div class="app-wait"><p>Evoker cannot show this kind of file.</p><p><a class="button" href={at} download={file.name}>Download {file.name}</a></p></div>}
    </main>
  );
}
