// A card or page of an add-on: a web page in a frame that has no sign-in, no network and no sight of
// the rest. What it asks is asked here, in the add-on's name.
import { useEffect, useRef, useState } from "preact/hooks";
import { type AddOn, addFile, askAs, onChange } from "./api";
import { worn } from "./themes";

export const pageOf = (addOn: AddOn, path: string) => addOn.pages
  .filter((page) => path === page.path || path.startsWith(page.path.endsWith("/") ? page.path : `${page.path}/`))
  .sort((a, b) => b.path.length - a.path.length)[0];

/** How long one that stands in for a screen of the core may take to be there. */
const PATIENCE = 10_000;

/** `place` is the screen of the core it stands in for, and `broke` hears why it cannot. */
export function Frame({ addOn, file, title, path = "/", within, place, broke }: {
  addOn: AddOn; file: string; title: string; path?: string; within: "card" | "page"; place?: string; broke?: (why: string) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [source] = useState(() => `${addOn.base}${file}#${encodeURIComponent(JSON.stringify({ in: within, path, theme: worn() }))}`);
  useEffect(() => {
    const tell = (what: object) => frame.current?.contentWindow?.postMessage(what, "*");
    const hear = async ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || !data) return;
      if (data.up) clearTimeout(slow);
      if (typeof data.broke === "string") broke?.(data.broke.slice(0, 200));
      if (typeof data.open === "string") location.hash = `#/add-on/${addOn.name}/${data.open.replace(/^\/+/, "")}`;
      if (place === "chat" && data.addFiles) {
        const chooser = Object.assign(document.createElement("input"), { type: "file", multiple: true });
        chooser.onchange = async () => {
          const given = [...chooser.files ?? []].map(async (file) => ({ id: await addFile(file, file.name), name: file.name }));
          tell({ id: data.id, ...await Promise.all(given).then((data) => ({ data }), (error: Error) => ({ error: error.message })) });
        };
        chooser.oncancel = () => tell({ id: data.id, data: [] });
        chooser.click();
      }
      if (place === "chat" && /^\d+$/.test(data.openFile)) window.open(`/files/${data.openFile}`, "_blank", "noopener");
      if (!data.ask) return;
      const { query, variables } = data.ask;
      tell({ id: data.id, ...await askAs(addOn.name, String(query), variables, place).then((data) => ({ data }), (error: Error) => ({ error: error.message })) });
    };
    const slow = broke && setTimeout(() => broke("It took too long."), PATIENCE);
    const look = () => tell({ theme: worn() });
    addEventListener("message", hear);
    addEventListener("theme", look);
    const stop = onChange(() => tell({ changed: true }));
    return () => {
      clearTimeout(slow);
      removeEventListener("message", hear);
      removeEventListener("theme", look);
      stop();
    };
  }, [addOn.name]);
  return <iframe ref={frame} class={`frame frame-${within}`} title={title} src={source} sandbox="allow-scripts allow-forms allow-modals" />;
}
