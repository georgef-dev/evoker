// Files and pictures in the chat: those a person gives, and those agents made.
import { useEffect, useRef, useState } from "preact/hooks";
import { addFile, useAsk } from "./api";

export interface Given { id: string; name: string }

export const isPicture = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);
/** A page that an agent made to be looked at, such as a mock. */
export const isPage = (name: string) => /\.html?$/i.test(name);

/** What a picture is called, for a person: agents name the number when they speak of it. */
const nameOf = ({ id, name }: Given, from: string) => {
  const words = name.replace(/\.\w+$/, "").replace(/^\d+[-_ ]+/, "").replace(/[-_]+/g, " ");
  return from === "artifacts" ? `${id} · ${words}` : words;
};

/** Pictures as pictures, which open large over the page, pages as a link that opens them, and the rest to download. */
export function Files({ of, from, named }: { of: Given[]; from: "files" | "artifacts"; /** Says below each picture what it is. */ named?: boolean }) {
  const [broken, setBroken] = useState<string[]>([]);
  const [open, setOpen] = useState<string>();
  if (!of.length) return null;
  const shown = (file: Given) => isPicture(file.name) && !broken.includes(file.id);
  const pictures = of.filter(shown);
  return (
    <div class={named ? "files is-named" : "files"}>
      {of.map((file) => (shown(file)
        ? <a key={file.id} class="picture" href={`/${from}/${file.id}`} target="_blank" rel="noopener" onClick={(event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            setOpen(file.id);
          }}><img src={`/${from}/${file.id}`} alt={named ? "" : file.name} loading="lazy" onError={() => setBroken((all) => [...all, file.id])} />{named && <span>{nameOf(file, from)}</span>}</a>
        : from === "artifacts" && isPage(file.name) ? <a key={file.id} class="button" href={`#/look/${file.id}`}>Open {nameOf(file, from)}</a>
        : <a key={file.id} class="file" href={`/${from}/${file.id}`} download={file.name}>{file.name}</a>))}
      {open && pictures.length > 0 && <Large of={pictures} from={from} at={open} close={() => setOpen(undefined)} />}
    </div>
  );
}

/** Pictures one beside the other, as large as the screen. A press shows one in its full size, and another takes that back. */
function Large({ of, from, at, close }: { of: Given[]; from: string; at: string; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Math.max(0, of.findIndex(({ id }) => id === at)));
  const [full, setFull] = useState(false);
  const go = (to: number) => {
    const pane = row.current?.children[to] as HTMLElement | undefined;
    if (pane) row.current!.scrollTo({ left: pane.offsetLeft, behavior: "instant" });
  };
  useEffect(() => {
    box.current!.showModal();
    go(now);
    const leave = () => box.current?.close();
    addEventListener("hashchange", leave);
    return () => removeEventListener("hashchange", leave);
  }, []);
  const file = of[now]!;
  return (
    <dialog ref={box} class="large" aria-label="Pictures" onClose={close} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step || full) return;
      event.preventDefault();
      go(now + step);
    }}>
      <div class="large-head">
        <p aria-live="polite">{nameOf(file, from)}{of.length > 1 && <span class="meta">{now + 1} of {of.length}</span>}</p>
        {of.length > 1 && <>
          <button type="button" class="button" aria-label="The one before" disabled={now === 0} onClick={() => go(now - 1)}>‹</button>
          <button type="button" class="button" aria-label="The next one" disabled={now === of.length - 1} onClick={() => go(now + 1)}>›</button>
        </>}
        <button type="button" class="button" onClick={() => box.current!.close()}>Close</button>
      </div>
      <div class="large-row" ref={row} onScroll={(event) => {
        const { scrollLeft, clientWidth } = event.currentTarget;
        const next = Math.round(scrollLeft / clientWidth);
        if (event.target !== event.currentTarget || next === now || !of[next]) return;
        setFull(false);
        setNow(next);
      }}>
        {of.map((one, index) => (
          <div key={one.id} class={full && index === now ? "is-full" : undefined}>
            <button type="button" aria-label={full ? "Show all of it" : "Show it in full size"} tabIndex={index === now ? 0 : -1} onClick={(event) => {
              // Where it was pressed stays in sight.
              const button = event.currentTarget, pane = button.parentElement!;
              const { left, top, width, height } = button.getBoundingClientRect();
              const x = (event.clientX - left) / width, y = (event.clientY - top) / height;
              setFull(!full);
              requestAnimationFrame(() => requestAnimationFrame(() => pane.scrollTo(x * button.offsetWidth - pane.clientWidth / 2, y * button.offsetHeight - pane.clientHeight / 2)));
            }}><img src={`/${from}/${one.id}`} alt={nameOf(one, from)} loading={Math.abs(index - now) < 2 ? "eager" : "lazy"} /></button>
          </div>
        ))}
      </div>
    </dialog>
  );
}

/** What the agent of some work kept for the person. */
export function Made({ work, pictures }: { work: string; /** Only those and pages, with what they are called. */ pictures?: boolean }) {
  const data = useAsk<{ work: { artifacts: { nodes: Given[] } } | null }>(`{ work(id: ${work}) { artifacts(first: 20) { nodes { id name } } } }`);
  const all = [...(data?.work?.artifacts.nodes ?? [])].reverse();
  if (!pictures) return <Files of={all} from="artifacts" />;
  return (
    <>
      <Files of={all.filter(({ name }) => isPage(name))} from="artifacts" />
      <Files of={all.filter(({ name }) => isPicture(name))} from="artifacts" named />
    </>
  );
}

const MOST = 10;
interface Going extends Given { key: number; why?: string }
let count = 0;

/** The files that go with what the person writes. Each is sent as soon as it is there. */
export function useFiles() {
  const [files, setFiles] = useState<Going[]>([]);
  const add = (chosen: Iterable<File>) => {
    for (const file of [...chosen].slice(0, MOST - files.length)) {
      const key = ++count;
      // A picture that was pasted has no name of its own.
      const name = file.name || `picture.${file.type.split("/")[1] ?? "png"}`;
      setFiles((all) => [...all, { key, id: "", name }]);
      const put = (now: Partial<Going>) => setFiles((all) => all.map((one) => (one.key === key ? { ...one, ...now } : one)));
      addFile(file, name).then((id) => put({ id }), (error: Error) => put({ why: error.message }));
    }
  };
  const drop = (key: number) => setFiles((all) => all.filter((one) => one.key !== key));
  return { files, add, drop, put: setFiles, busy: files.some(({ id, why }) => !id && !why) };
}

export function Going({ files, drop }: { files: Going[]; drop: (key: number) => void }) {
  if (!files.length) return null;
  return (
    <ul class="files going-files" role="list">
      {files.map(({ key, id, name, why }) => (
        <li key={key} class={why ? "file wrong" : "file"}>
          {id && isPicture(name) ? <img src={`/files/${id}`} alt="" /> : null}
          <span>{name}{why ? `: ${why}` : !id && "…"}</span>
          <button type="button" aria-label={`Leave out ${name}`} onClick={() => drop(key)}>×</button>
        </li>
      ))}
    </ul>
  );
}
