// Where the person writes to a lead: under a chat, and at the foot of the home. What is written and not sent
// yet is the same in both.
import { type ComponentChildren, Fragment } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { ask, changed } from "./api";
import { Going, useFiles } from "./Files";

/** `sent` hears that something is on its way, and `other` is there for as long as nothing is written. */
export function useWriting({ thread, sent, other }: { thread?: string; sent?: () => void; other?: ComponentChildren }) {
  const draft = thread ? `draft/${thread}` : "draft";
  const [text, setText] = useState(() => sessionStorage.getItem(draft) ?? "");
  const [why, setWhy] = useState("");
  // At once, or what was sent the moment it was written would come back.
  useLayoutEffect(() => sessionStorage.setItem(draft, text), [text]);
  const { files, add, drop, put, busy } = useFiles();
  const chooser = useRef<HTMLInputElement>(null);
  const writing = useRef<HTMLTextAreaElement>(null);
  const [over, setOver] = useState(false);
  const ready = !busy && files.every(({ why }) => !why) && (!!text.trim() || !!files.length);
  const say = async () => {
    if (!ready) return;
    const said = text;
    const given = files;
    setText("");
    // Whoever opens now begins with an empty field.
    sessionStorage.setItem(draft, "");
    put([]);
    setWhy("");
    sent?.();
    await ask("mutation ($text: String!, $files: [ID!]!, $thread: ID) { say(text: $text, files: $files, thread: $thread) }", { text: said, files: given.map(({ id }) => id), thread }).then(changed, () => {
      setText(said);
      put(given);
      setWhy("That was not sent. Try again.");
    });
  };
  const form = (
    <Fragment key="write">
      {why && <p class="wrong" role="alert">{why}</p>}
      <Going files={files} drop={drop} />
      <form class="chat-box" onSubmit={(event) => {
        event.preventDefault();
        void say();
      }}>
        <input ref={chooser} type="file" multiple hidden aria-label="Files to send" onChange={({ currentTarget: at }) => {
          add([...at.files ?? []]);
          at.value = "";
        }} />
        <button type="button" class="icon" aria-label="Add files or pictures" title="Add files or pictures" onClick={() => chooser.current!.click()}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5 12.4 19a4.8 4.8 0 0 1-6.8-6.8L13.4 4.4a3.2 3.2 0 0 1 4.5 4.5l-7.7 7.7a1.6 1.6 0 0 1-2.3-2.3l7-7" /></svg>
        </button>
        <textarea ref={writing} rows={1} value={text} placeholder={thread ? "Talk to the lead" : "Say what you want"} onPaste={(event) => {
          if (!event.clipboardData?.files.length) return;
          event.preventDefault();
          add(event.clipboardData.files);
        }} aria-label="Your message"
          onInput={(event) => setText(event.currentTarget.value)}
          onKeyDown={(event) => {
            // On a phone, Enter makes a new line.
            if (event.key !== "Enter" || event.shiftKey || event.isComposing || matchMedia("(pointer: coarse)").matches) return;
            event.preventDefault();
            void say();
          }} />
        {other && !text.trim() && !files.length ? other : <button class="button solid" disabled={!ready}>Send</button>}
      </form>
    </Fragment>
  );
  const dropping = {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => void ((event.currentTarget as Element).contains(event.relatedTarget as Node | null) || setOver(false)),
    onDrop: (event: DragEvent) => {
      setOver(false);
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      add(event.dataTransfer.files);
    },
  };
  const write = (words: string) => {
    setText(words);
    writing.current?.focus();
  };
  /** Read again: something else that writes the same was open. */
  const again = () => setText(sessionStorage.getItem(draft) ?? "");
  return { form, over, dropping, write, again };
}
