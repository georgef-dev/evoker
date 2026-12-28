// A card or page of an add-on: a web page in a frame that has no sign-in, no network and no sight of
// the rest. What it asks is asked here, in the add-on's name.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type AddOn, addFile, askAs, onChange } from "./api";
import { appAt } from "./App";
import { useWaiting } from "./Questions";
import { worn } from "./themes";
import { openInstead } from "./trail";

export const pageOf = (addOn: AddOn, path: string) => addOn.pages
  .filter((page) => path === page.path || path.startsWith(page.path.endsWith("/") ? page.path : `${page.path}/`))
  .sort((a, b) => b.path.length - a.path.length)[0];

/** How long one that stands in for a screen of the core may take to be there. */
const PATIENCE = 10_000;

/** The sites this add-on's links open without asking, on this device. */
const known = (addOn: string): string[] => JSON.parse(localStorage.getItem(`links/${addOn}`) ?? "[]");

const visit = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

/** Asks before an add-on's link leaves Evoker, as an address can carry what the add-on knows. */
function Leave({ addOn, url, close }: { addOn: AddOn; url: URL; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [always, setAlways] = useState(false);
  useEffect(() => box.current?.showModal(), []);
  const go = () => {
    if (always) localStorage.setItem(`links/${addOn.name}`, JSON.stringify([...known(addOn.name), url.host]));
    visit(url.href);
    close();
  };
  return (
    <dialog ref={box} class="leave" onClose={close}>
      <h2>Open {url.host}?</h2>
      <p>{addOn.title} has a link to this address:</p>
      <p class="address">{url.href}</p>
      <label><input type="checkbox" checked={always} onChange={(event) => setAlways(event.currentTarget.checked)} /> Do not ask again for {url.host}</label>
      <div class="line">
        <button type="button" class="button solid" autofocus onClick={go}>Open it</button>
        <button type="button" class="button" onClick={close}>Stay here</button>
      </div>
    </dialog>
  );
}

/** A page of an add-on over what the person looks at, as high as what is in it. */
function Over({ addOn, path, title, close }: { addOn: AddOn; path: string; title?: string; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const frame = useRef<{ end: () => void }>(null);
  const [height, setHeight] = useState(160);
  const page = pageOf(addOn, path);
  useEffect(() => {
    box.current!.showModal();
    // Going somewhere leaves it as well.
    const leave = () => box.current?.close();
    addEventListener("hashchange", leave);
    return () => removeEventListener("hashchange", leave);
  }, []);
  // What was just typed in it is kept first.
  const end = () => (frame.current ? frame.current.end() : box.current!.close());
  if (!page) return null;
  const name = title ?? page.title;
  return (
    <dialog ref={box} class="leave over" aria-label={name} onClose={close} onCancel={(event) => {
      event.preventDefault();
      end();
    }} onClick={(event) => event.target === event.currentTarget && end()}>
      <div class="over-in">
        <div class="title"><h2 tabIndex={-1} autoFocus>{name}</h2><button type="button" class="button" onClick={end}>Close</button></div>
        <div class="over-page" style={{ height: `${height}px` }}>
          <Frame addOn={addOn} file={page.page} title={name} path={path} within="window" ends={frame} tall={setHeight} close={() => box.current?.close()} />
        </div>
      </div>
    </dialog>
  );
}

/** `place` is the screen of the core it stands in for, and `broke` hears why it cannot. Each new `top` shows its beginning. */
export function Frame({ addOn, file, title, path = "/", within, card, place, broke, from, back, top, ends, tall, close }: {
  addOn: AddOn; file: string; title: string; path?: string; within: "card" | "page" | "window"; /** Which one it is, of a card that can be there many times. */ card?: string; place?: string; broke?: (why: string) => void;
  from?: string; back?: (to: string) => void; top?: number;
  /** In a window: how to end it, what hears how high it is, and what closes it. */
  ends?: { current: { end: () => void } | null }; tall?: (height: number) => void; close?: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [leaving, setLeaving] = useState<URL>();
  const [over, setOver] = useState<{ path: string; title?: string }>();
  const { show } = useWaiting();
  const [source] = useState(() => `${addOn.base}${file}#${encodeURIComponent(JSON.stringify({ in: within, path, from, card, theme: worn() }))}`);
  // Before anything else runs. The page in it asks as soon as it is there, and a question nobody hears is never answered.
  useLayoutEffect(() => {
    const tell = (what: object) => frame.current?.contentWindow?.postMessage(what, "*");
    const hear = async ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || !data) return;
      if (data.up) clearTimeout(slow);
      if (typeof data.broke === "string") broke?.(data.broke.slice(0, 200));
      const page = (path: string) => `#/add-on/${addOn.name}/${path.replace(/^\/+/, "")}`;
      if (data.window && typeof data.window.path === "string" && !close && pageOf(addOn, data.window.path)) {
        setOver({ path: data.window.path, title: data.window.title ? String(data.window.title).slice(0, 80) : undefined });
      }
      if (Number.isFinite(data.height)) tall?.(Math.max(80, Math.min(data.height, 20_000)));
      if (close && (data.close || typeof data.back === "string")) return close();
      if (typeof data.open === "string") {
        // It may lead to the page the window is over.
        close?.();
        if (data.instead && within === "page" && !place) openInstead(page(data.open));
        else location.hash = page(data.open);
      }
      if (typeof data.back === "string") back ? back(page(data.back)) : (location.hash = page(data.back));
      // Only right after a press, so that nothing is opened behind the person's back.
      if (typeof data.visit === "string" && navigator.userActivation?.isActive !== false && URL.canParse(data.visit)) {
        const url = new URL(data.visit);
        if (!/^https?:$/.test(url.protocol)) return;
        if (known(addOn.name).includes(url.host)) visit(url.href);
        else setLeaving(url);
      }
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
      if (/^\d+$/.test(data.openApp?.repository)) {
        const [work, thread] = [data.openApp.work, data.openApp.thread].map((id) => (/^\d+$/.test(id) ? String(id) : null));
        location.hash = appAt(data.openApp.repository, work, thread);
      }
      if (typeof data.openNeeds === "string") show(data.openNeeds || undefined);
      if (/^\d+$/.test(data.openArtifact)) window.open(`/artifacts/${data.openArtifact}`, "_blank", "noopener");
      if (!data.ask) return;
      const { query, variables } = data.ask;
      tell({ id: data.id, ...await askAs(addOn.name, String(query), variables, place).then((data) => ({ data }), (error: Error) => ({ error: error.message })) });
    };
    const slow = broke && setTimeout(() => broke("It took too long."), PATIENCE);
    if (ends) {
      ends.current = { end: () => {
        tell({ end: true });
        // One that does not answer closes all the same.
        ending = setTimeout(() => close?.(), 3000);
      } };
    }
    let ending: ReturnType<typeof setTimeout> | undefined;
    const look = () => tell({ theme: worn() });
    addEventListener("message", hear);
    addEventListener("theme", look);
    const stop = onChange(() => tell({ changed: true }));
    return () => {
      clearTimeout(slow);
      clearTimeout(ending);
      removeEventListener("message", hear);
      removeEventListener("theme", look);
      stop();
    };
  }, [addOn.name]);
  useEffect(() => {
    if (top) frame.current?.contentWindow?.postMessage({ top: true }, "*");
  }, [top]);
  return (
    <>
      <iframe ref={frame} class={`frame frame-${within}`} title={title} src={source} sandbox="allow-scripts allow-forms allow-modals" />
      {over && <Over key={over.path} addOn={addOn} {...over} close={() => setOver(undefined)} />}
      {leaving && <Leave addOn={addOn} url={leaving} close={() => setLeaving(undefined)} />}
    </>
  );
}
