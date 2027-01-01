// The parts of Evoker's own screens that add-ons can put on their pages, as elements of their own. They are the
// very same components, so what gets better here gets better there. A page loads them with
// <script src="/add-on-parts.js"></script>, after /add-on.js. docs/add-ons.md says how each is used.
import { type ComponentChildren, render } from "preact";
import { useEffect } from "preact/hooks";
import { Amount, useAmount } from "./AmountField";
import { Markdown } from "./Markdown";
import { type Circle, Ring } from "./Ring";
import { mark, state, type Work } from "./work";

/** An element that shows what its properties say, and again when one of them is set. */
function part<P extends object>(name: string, usual: P, show: (given: P, element: HTMLElement) => ComponentChildren) {
  class Part extends HTMLElement {
    given = { ...usual };
    due = false;
    connectedCallback() {
      this.show();
    }
    show() {
      if (this.due) return;
      this.due = true;
      queueMicrotask(() => {
        this.due = false;
        if (this.isConnected) render(show(this.given, this), this);
      });
    }
  }
  const lower = (key: string) => key.toLowerCase();
  Object.defineProperty(Part, "observedAttributes", { value: Object.keys(usual).map(lower) });
  Object.assign(Part.prototype, {
    attributeChangedCallback(this: Part, name: string, _: string | null, value: string | null) {
      const key = Object.keys(usual).find((one) => lower(one) === name) as keyof P;
      const was = usual[key];
      this.given[key] = (value === null ? was : typeof was === "number" ? Number(value) : typeof was === "boolean" ? value !== "false" : value) as P[keyof P];
      this.show();
    },
  });
  for (const key of Object.keys(usual) as (keyof P)[]) {
    Object.defineProperty(Part.prototype, key, {
      get(this: Part) {
        return this.given[key];
      },
      set(this: Part, value: P[keyof P]) {
        this.given[key] = value;
        this.show();
      },
    });
  }
  customElements.define(`evoker-${name}`, Part);
}
const tell = (element: HTMLElement, what: string, detail: unknown) => element.dispatchEvent(new CustomEvent(what, { detail, bubbles: true }));

part("ring", { things: [] as Circle[], big: "", small: "", at: "", still: false }, ({ things, big, small, at, still }, element) => (
  <Ring things={things} big={big === "" ? undefined : big} small={small} at={at || undefined}
    look={still ? undefined : (id) => tell(element, "look", id)} pick={still ? undefined : (id) => tell(element, "pick", id)} />
));

part("markdown", { text: "", under: 2, inline: false }, ({ text, under, inline }) => (
  // What work attached has no address in here. Evoker opens it.
  <div class="evoker-text" onClick={(event) => {
    const file = (event.target as Element).closest?.('a[href^="#/look/"]')?.getAttribute("href")?.match(/\d+$/)?.[0];
    if (!file) return;
    event.preventDefault();
    window.evoker?.openArtifact(file);
  }}><Markdown text={text} under={under} inline={inline} /></div>
));

part("work", { work: null as Work | null }, ({ work }) => work && <><span class={mark(work)} aria-hidden="true" />{state(work)}</>);

part("amount", { cents: 0, label: "Dollars" }, ({ cents, label }, element) => <AmountOf key={cents} cents={cents} label={label} tell={(now) => tell(element, "amount", now)} />);
function AmountOf({ cents, label, tell }: { cents: number; label: string; tell: (cents: number | undefined) => void }) {
  const now = useAmount(cents);
  useEffect(() => {
    if (now.cents !== cents) tell(now.cents);
  }, [now.words]);
  return <div class="amount"><Amount of={now} label={label} /></div>;
}

declare global {
  interface Window { evoker?: { openArtifact: (id: string) => void } }
}
