// The list of everything that waits for the person, over whatever page is open. Each thing is settled right
// there, or has a button that leads to where it is.
import { useEffect, useRef } from "preact/hooks";
import { changed, type Me, own } from "./api";
import { Approve } from "./Approve";
import { Markdown } from "./Markdown";
import { Do } from "./parts";
import { lead } from "./trail";
import { Answer, type Need } from "./Questions";

export function NeedsDialog({ me, needs, at, close }: { me: Me; needs: Need[]; at?: string; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current!.showModal();
    if (at) document.getElementById(`waits-${at}`)?.scrollIntoView({ block: "start" });
    // Going somewhere leaves it as well. A link to the page it is over goes nowhere, so a press on one counts too.
    const leave = () => box.current?.close();
    addEventListener("hashchange", leave);
    return () => removeEventListener("hashchange", leave);
  }, []);
  // Opened for one thing, it is done once that is.
  const there = needs.some(({ id }) => id === at), was = useRef(there);
  useEffect(() => {
    if (was.current && !there) box.current?.close();
    was.current = there;
  }, [there]);
  return (
    <dialog ref={box} class="leave needs" onClose={close} aria-labelledby="needs-title" onClick={(event) => {
      const to = event.target as Element;
      if (to === event.currentTarget || to.closest('a[href^="#"]')) event.currentTarget.close();
    }}>
      <div class="needs-in">
        <div class="title"><h2 id="needs-title" tabIndex={-1} autoFocus>Needs you</h2><button type="button" class="button" onClick={() => box.current!.close()}>Close</button></div>
        {!needs.length && <p class="lede">Nothing waits for you.</p>}
        {needs.map((need) => <Waits key={need.id} me={me} need={need} />)}
      </div>
    </dialog>
  );
}

export function Waits({ me, big, need: { id, title, text, page, does, addOn, question, work, repository } }: { me: Me; need: Need; /** On the home, where it is the main thing. */ big?: boolean }) {
  const from = question ? "Asks you" : work ? "Done, and waits for your yes" : repository ? "Not in touch with where it came from"
    : addOn ? me.addOns.find(({ name }) => name === addOn)?.title : "The computer Evoker runs on";
  const name = title || (question?.work ? `Work ${question.work.id}` : "Evoker");
  return (
    <section class={big ? "need-box big" : "need-box"} id={big ? undefined : `waits-${id}`} aria-label={name}>
      <p class="meta">{from}</p>
      <h3>{page && !addOn ? <a href={`#${page}`}>{name}</a> : name}</h3>
      {question ? <Answer question={question} /> : work ? (
        <>
          {text && <details><summary>What its agent says</summary><Markdown text={text} under={3} /></details>}
          <Approve work={work.id} />
        </>
      ) : (
        <>
          {text && <Markdown text={repository ? `${text.charAt(0).toUpperCase()}${text.slice(1)}.` : text} under={3} />}
          <div class="buttons">
            {repository ? (
              <>
                {repository.url && <a class="button" href={repository.url} target="_blank" rel="noopener">Look there</a>}
                <Do solid what={() => own({ do: "lookAgain", repository: Number(repository.id) }).then(changed)}>Try again</Do>
              </>
            ) : <a class="button solid" href={`#${page}`} onClick={() => lead(page!)}>{does}</a>}
          </div>
        </>
      )}
    </section>
  );
}
