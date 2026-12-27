// A page of an add-on about one thing, with the chat about that thing beside it. On a phone they are two
// tabs. The chat is first, unless something that waits led here: that is settled on the page.
import { useEffect, useState } from "preact/hooks";
import type { AddOn, Me } from "./api";
import { useAsk } from "./api";
import { Chat } from "./Chat";
import { Frame } from "./Frame";
import { useWaiting } from "./Questions";
import { wasLed } from "./trail";

export function Beside({ me, addOn, page, path, from, back }: {
  me: Me; addOn: AddOn; page: AddOn["pages"][number]; path: string; from?: string; back: (to: string) => void;
}) {
  const id = path.match(/\/(\d+)\/?$/)?.[1];
  const data = useAsk<{ threadAbout: { id: string; title: string } | null }>(
    `{ threadAbout(about: { type: "${addOn.name}_${page.thread}", id: "${id ?? 0}" }) { id title } }`);
  const thread = data?.threadAbout;
  const at = `/add-on/${addOn.name}${path}`;
  const [tab, setTab] = useState<"chat" | "page">(() => (wasLed(at) ? "page" : "chat"));
  const [top, setTop] = useState(0);
  useEffect(() => {
    const go = () => {
      if (!wasLed(at)) return;
      setTab("page");
      setTop((before) => before + 1);
    };
    addEventListener("led", go);
    return () => removeEventListener("led", go);
  }, [at]);
  const { quiet } = useWaiting();
  useEffect(() => {
    if (!thread) return;
    quiet(true);
    return () => quiet(false);
  }, [thread?.id]);
  return (
    <div class={thread ? `beside on-${tab}` : "beside alone"}>
      {thread && (
        <fieldset class="choice" aria-label="What to show">
          <label><input type="radio" name="beside" checked={tab === "chat"} onChange={() => setTab("chat")} /><span>Chat</span></label>
          <label><input type="radio" name="beside" checked={tab === "page"} onChange={() => setTab("page")} /><span>{page.title}</span></label>
        </fieldset>
      )}
      <div class="beside-page"><Frame addOn={addOn} file={page.page} title={page.title} path={path} within="page" from={from} back={back} top={top} /></div>
      {thread && <section class="beside-chat" aria-label={`Chat about ${thread.title}`}>
        <div class="beside-title"><button type="button" class="back" onClick={() => back(`#/add-on/${addOn.name}/`)}>{from ?? addOn.title}</button><h1>{thread.title}</h1></div>
        <Chat key={thread.id} me={me} thread={thread.id} about={thread.title} /></section>}
    </div>
  );
}
