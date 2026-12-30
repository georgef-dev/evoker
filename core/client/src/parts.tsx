// Small things every card uses.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function when(at: string): string {
  const date = new Date(at);
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60 && date.getDate() === new Date().getDate()) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** When something begins again, in seconds since 1970. */
export const time = (seconds: number) => {
  const at = new Date(seconds * 1000);
  const near = at.getTime() - Date.now() < 20 * 3600 * 1000;
  return at.toLocaleString([], near ? { hour: "numeric", minute: "2-digit" } : { weekday: "long", hour: "numeric", minute: "2-digit" });
};

/** A button that waits for what it does, and says when that fails. */
export function Do({ what, solid, label, children }: { what: () => Promise<unknown>; solid?: boolean; label?: string; children: ComponentChildren }) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState("");
  return (
    <>
      <button type="button" aria-label={label} class={solid ? "button solid" : "button"} disabled={busy} onClick={async () => {
        setBusy(true);
        setWhy("");
        await what().catch((error: Error) => setWhy(error.message));
        setBusy(false);
      }}>{children}</button>
      {why && <p class="wrong" role="alert">{why}</p>}
    </>
  );
}

/** Says how high what is in it is, in pixels, now and whenever that changes. */
export function Measured({ tell, children }: { tell: (height: number) => void; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const measure = () => tell(box.current!.offsetHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    measure();
    return () => observer.disconnect();
  }, []);
  return <div ref={box}>{children}</div>;
}

/** The first few of a long list, and a button for the rest. */
export function Few<T>({ of, many, show }: { of: T[]; many: number; show: (one: T) => ComponentChildren }) {
  const [all, setAll] = useState(false);
  // One more is no longer than the button.
  const few = all || of.length <= many + 1 ? of : of.slice(0, many);
  return <>
    {!!of.length && <ul class="things" role="list">{few.map(show)}</ul>}
    {few.length < of.length && <button type="button" class="text-control" onClick={() => setAll(true)}>All {of.length}</button>}
  </>;
}

/** An id for something the person puts on a screen. */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (one) => one.toString(16).padStart(2, "0")).join("");
