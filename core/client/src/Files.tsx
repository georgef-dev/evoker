// Files and pictures in the chat: those a person gives, and those agents made.
import { useState } from "preact/hooks";
import { addFile, useAsk } from "./api";

export interface Given { id: string; name: string }

const isPicture = (name: string) => /\.(png|jpe?g|gif|webp)$/i.test(name);

/** Pictures as pictures, everything else as a link. */
export function Files({ of, from }: { of: Given[]; from: "files" | "artifacts" }) {
  const [broken, setBroken] = useState<string[]>([]);
  if (!of.length) return null;
  const shown = (file: Given) => isPicture(file.name) && !broken.includes(file.id);
  return (
    <div class="files">
      {of.map((file) => (shown(file)
        ? <a key={file.id} class="picture" href={`/${from}/${file.id}`} target="_blank" rel="noopener"><img src={`/${from}/${file.id}`} alt={file.name} onError={() => setBroken((all) => [...all, file.id])} /></a>
        : <a key={file.id} class="file" href={`/${from}/${file.id}`} download={file.name}>{file.name}</a>))}
    </div>
  );
}

/** What the agent of some work kept for the person. */
export function Made({ work }: { work: string }) {
  const data = useAsk<{ work: { artifacts: { nodes: Given[] } } | null }>(`{ work(id: ${work}) { artifacts(first: 20) { nodes { id name } } } }`);
  return <Files of={[...(data?.work?.artifacts.nodes ?? [])].reverse()} from="artifacts" />;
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
