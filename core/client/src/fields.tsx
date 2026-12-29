// What settings are made of: groups of rows, each with words on one side and one thing to change on the
// other. Everything is kept as soon as it is changed.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";

export function Group({ title, about, children }: { title?: string; about?: string; children: ComponentChildren }) {
  return (
    <section class="group">
      {title && <h2>{title}</h2>}
      {about && <p class="meta">{about}</p>}
      <div class="panel">{children}</div>
    </section>
  );
}

/** One line of a group. `tall` puts what is changed below the words. */
export function Row({ title, about, tall, children }: { title: ComponentChildren; about?: ComponentChildren; tall?: boolean; children?: ComponentChildren }) {
  return (
    <div class={tall ? "item tall" : "item"}>
      <div class="item-words"><p>{title}</p>{about && <p class="meta">{about}</p>}</div>
      {children && <div class="item-end">{children}</div>}
    </div>
  );
}

/** Keeps what was changed, and says when that did not work. */
export function useKeep(): [ComponentChildren, (what: Promise<unknown>) => Promise<boolean>] {
  const [said, setSaid] = useState<{ wrong?: string; kept?: true }>({});
  const timer = useRef(0);
  const keep = async (what: Promise<unknown>) => {
    clearTimeout(timer.current);
    try {
      await what;
      setSaid({ kept: true });
      timer.current = window.setTimeout(() => setSaid({}), 1600);
      return true;
    } catch (error) {
      const why = (error as Error).message;
      setSaid({ wrong: `${why.charAt(0).toUpperCase()}${why.slice(1)}.` });
      return false;
    }
  };
  return [said.wrong ? <span class="wrong" role="alert">{said.wrong}</span> : <span class="kept" role="status">{said.kept && <><span class="check done" />Saved</>}</span>, keep];
}

/** A few things of which one holds. */
export function Choice<T extends string>({ label, of, at, choose }: { label: string; of: [T, ComponentChildren][]; at: T; choose: (to: T) => void }) {
  const name = useId();
  // Shows what was pressed at once, and what holds when that is known.
  const [now, setNow] = useState(at);
  useEffect(() => setNow(at), [at]);
  return (
    <fieldset class="choice">
      <legend class="sr-only">{label}</legend>
      {of.map(([value, words]) => (
        <label key={value}><input type="radio" name={name} checked={value === now} onChange={() => { setNow(value); choose(value); }} /><span>{words}</span></label>
      ))}
    </fieldset>
  );
}

export function Stepper({ label, at, least, most, change }: { label: string; at: number; least: number; most: number; change: (to: number) => void }) {
  return (
    <div class="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="Fewer" disabled={at <= least} onClick={() => change(at - 1)}>−</button>
      <output>{at}</output>
      <button type="button" aria-label="More" disabled={at >= most} onClick={() => change(at + 1)}>+</button>
    </div>
  );
}

/** A field that keeps what is in it when it is left. */
export function Kept({ label, at, keep, before, placeholder, wide, number }: {
  label: string; at: string; keep: (to: string) => Promise<unknown>; before?: string; placeholder?: string; wide?: boolean; number?: boolean;
}) {
  const [value, setValue] = useState(at);
  useEffect(() => setValue(at), [at]);
  const leave = async () => {
    if (value.trim() !== at && !await keep(value.trim())) setValue(at);
  };
  return (
    <span class={wide ? "kept-field wide" : "kept-field"}>
      {before && <span aria-hidden="true">{before}</span>}
      <input aria-label={label} value={value} placeholder={placeholder} inputMode={number ? "decimal" : undefined}
        onInput={(event) => setValue(event.currentTarget.value)} onBlur={() => void leave()}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
    </span>
  );
}

/** How much of something is used. */
export function Meter({ label, used, about }: { label: string; used: number; about: ComponentChildren }) {
  return (
    <div class="meter">
      <p><span>{label}</span><span class="meta">{Math.round(used)}% used</span></p>
      <div role="meter" aria-label={label} aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100}
        class={used >= 90 ? "meter-bar low" : "meter-bar"}><span style={{ width: `${Math.min(100, used)}%` }} /></div>
      <p class="meta">{about}</p>
    </div>
  );
}
