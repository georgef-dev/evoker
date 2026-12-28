// Small things every card uses.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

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

/** An id for something the person puts on a screen. */
export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (one) => one.toString(16).padStart(2, "0")).join("");
