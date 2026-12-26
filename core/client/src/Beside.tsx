// A page of an add-on about one thing, with the chat about that thing beside it. On a phone they are two
// tabs, and the chat is first.
import { useState } from "preact/hooks";
import type { AddOn, Me } from "./api";
import { useAsk } from "./api";
import { Chat } from "./Chat";
import { Frame } from "./Frame";

export function Beside({ me, addOn, page, path, from, back }: {
  me: Me; addOn: AddOn; page: AddOn["pages"][number]; path: string; from?: string; back: (to: string) => void;
}) {
  const id = path.match(/\/(\d+)\/?$/)?.[1];
  const data = useAsk<{ threadAbout: { id: string; title: string } | null }>(
    `{ threadAbout(about: { type: "${addOn.name}_${page.thread}", id: "${id ?? 0}" }) { id title } }`);
  const thread = data?.threadAbout;
  const [tab, setTab] = useState<"chat" | "page">("chat");
  return (
    <div class={thread ? `beside on-${tab}` : "beside alone"}>
      {thread && (
        <fieldset class="choice" aria-label="What to show">
          <label><input type="radio" name="beside" checked={tab === "chat"} onChange={() => setTab("chat")} /><span>Chat</span></label>
          <label><input type="radio" name="beside" checked={tab === "page"} onChange={() => setTab("page")} /><span>{page.title}</span></label>
        </fieldset>
      )}
      <div class="beside-page"><Frame addOn={addOn} file={page.page} title={page.title} path={path} within="page" from={from} back={back} /></div>
      {thread && <section class="beside-chat" aria-label={`Chat about ${thread.title}`}><p class="beside-title">{thread.title}</p><Chat key={thread.id} me={me} thread={thread.id} about={thread.title} /></section>}
    </div>
  );
}
