// A card or page of an add-on: a web page in a frame that has no sign-in, no network and no sight of
// the rest. What it asks is asked here, in the add-on's name.
import { useEffect, useRef, useState } from "preact/hooks";
import { type AddOn, askAs, onChange } from "./api";
import { worn } from "./themes";

export const pageOf = (addOn: AddOn, path: string) => addOn.pages
  .filter((page) => path === page.path || path.startsWith(page.path.endsWith("/") ? page.path : `${page.path}/`))
  .sort((a, b) => b.path.length - a.path.length)[0];

export function Frame({ addOn, file, title, path = "/", within }: { addOn: AddOn; file: string; title: string; path?: string; within: "card" | "page" }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [source] = useState(() => `${addOn.base}${file}#${encodeURIComponent(JSON.stringify({ in: within, path, theme: worn() }))}`);
  useEffect(() => {
    const tell = (what: object) => frame.current?.contentWindow?.postMessage(what, "*");
    const hear = async ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || !data) return;
      if (typeof data.open === "string") location.hash = `#/add-on/${addOn.name}/${data.open.replace(/^\/+/, "")}`;
      if (!data.ask) return;
      const { query, variables } = data.ask;
      tell({ id: data.id, ...await askAs(addOn.name, String(query), variables).then((data) => ({ data }), (error: Error) => ({ error: error.message })) });
    };
    const look = () => tell({ theme: worn() });
    addEventListener("message", hear);
    addEventListener("theme", look);
    const stop = onChange(() => tell({ changed: true }));
    return () => {
      removeEventListener("message", hear);
      removeEventListener("theme", look);
      stop();
    };
  }, [addOn.name]);
  return <iframe ref={frame} class={`frame frame-${within}`} title={title} src={source} sandbox="allow-scripts allow-forms allow-modals" />;
}
