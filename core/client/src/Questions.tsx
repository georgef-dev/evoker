// What waits for the person's word. Only the core shows these, and it always does.
import { useState } from "preact/hooks";
import { changed, type Me, own, useAsk } from "./api";
import { Bar } from "./Bar";
import { Markdown } from "./Markdown";
import { Do } from "./parts";

interface Question { id: string; text: string; choices: string[]; answer: string | null; work: { id: string } | null }
export function useQuestions(): Question[] | undefined {
  const data = useAsk<{ questions: { nodes: Question[] } }>("{ questions(first: 50) { nodes { id text choices answer work { id } } } }");
  return data?.questions.nodes.filter(({ answer }) => answer === null);
}

export function Questions() {
  const open = useQuestions() ?? [];
  return <>{open.map((question) => <Asked key={question.id} question={question} />)}</>;
}

function Asked({ question: { id, text, choices, work } }: { question: Question }) {
  const [words, setWords] = useState("");
  const answer = (answer: string) => own({ do: "answer", question: Number(id), answer }).then(changed);
  return (
    <section class="need-box" aria-label="A question for you">
      {work && <p class="meta">Work {work.id} asks</p>}
      <Markdown text={text} />
      <div class="buttons">
        {choices.map((choice, index) => <Do key={choice} solid={index === 0} what={() => answer(choice)}>{choice}</Do>)}
      </div>
      <form class="line" onSubmit={(event) => {
        event.preventDefault();
        if (words.trim()) void answer(words);
      }}>
        <input value={words} onInput={(event) => setWords(event.currentTarget.value)} placeholder="Or say it yourself" aria-label="Your answer" />
      </form>
    </section>
  );
}


export function QuestionsPage({ me, at }: { me: Me; at: string }) {
  const open = useQuestions();
  return (
    <main class="page">
      <Bar me={me} at={at} />
      <div class="title"><h1>For you to answer</h1></div>
      {open?.length === 0 && <p class="lede">Nothing waits for you. <a href="#/">Back to the screen</a></p>}
      <Questions />
    </main>
  );
}
