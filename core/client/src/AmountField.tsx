// An amount of dollars: what it is now, buttons that add to it, and room for a sum such as `+10`. Used where work
// asks for more, and by add-ons as `<evoker-amount>`.
import { useState } from "preact/hooks";
import { amount } from "./amount";

/** `at` is in cents. What is written stays with whoever uses it, as `useAmount` keeps it. */
export function useAmount(at: number) {
  const [words, setWords] = useState((at / 100).toFixed(2));
  return { words, setWords, cents: amount(words, at), at };
}

export function Amount({ of: { words, setWords, cents, at }, label, about, add = [1, 5, 10] }: {
  of: ReturnType<typeof useAmount>; label: string; about?: string; add?: number[];
}) {
  return (
    <>
      <span class="kept-field"><span aria-hidden="true">$</span>
        <input value={words} onInput={(event) => setWords(event.currentTarget.value)} aria-label={label} aria-describedby={about} autoComplete="off"
          onFocus={({ currentTarget }) => setTimeout(() => currentTarget.select())} /></span>
      {add.map((more) => <button key={more} type="button" class="button" aria-label={`Add $${more}`}
        onClick={() => setWords((((cents ?? at) + more * 100) / 100).toFixed(2))}>+{more}</button>)}
    </>
  );
}
