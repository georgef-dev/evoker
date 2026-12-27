// Letting a change go in: what it changes, what was checked and where it goes, and the one button for it.
import type { ComponentChildren } from "preact";
import { ask, changed, useAsk } from "./api";
import { appAt } from "./App";
import { Do } from "./parts";

interface Waits {
  title: string; repository: { id: string } | null; thread: { id: string } | null;
  approval: { changes: string; checked: string; unchecked: boolean; goes: string } | null;
}

/** Nothing for work that does not wait for the person. */
export function Approve({ work, tried, done, children }: { work: string | number; tried?: boolean; done?: () => void; children?: ComponentChildren }) {
  const found = useAsk<{ work: Waits | null }>(`{ work(id: ${work}) { title repository { id } thread { id } approval { changes checked unchecked goes } } }`)?.work;
  if (!found?.approval) return null;
  const { title, repository, thread, approval } = found;
  return (
    <div class="approve">
      <dl class="approval">
        <div><dt>Changes</dt><dd>{approval.changes}</dd></div>
        <div><dt>Checked</dt><dd>{approval.unchecked && <span class="dot need" />}{approval.checked}</dd></div>
        <div><dt>Goes</dt><dd>{approval.goes}</dd></div>
      </dl>
      <div class="buttons">
        {children}
        {!tried && repository && <a class="button" href={appAt(repository.id, work, thread?.id)} aria-label={`Try ${title}`}>Try it</a>}
        <Do solid label={`Approve ${title}`} what={() => ask(`mutation { release(id: ${work}) { id } }`).then(() => { changed(); done?.(); })}>Approve</Do>
      </div>
    </div>
  );
}
