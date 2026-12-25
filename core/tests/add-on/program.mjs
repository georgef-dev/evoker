import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const ask = (query, variables) => {
  const { data, errors } = JSON.parse(execFileSync("evoker", ["ask"], { input: JSON.stringify({ query, variables }) }));
  if (errors) throw new Error(errors[0].message);
  return data;
};
const put = (id, input) =>
  ask("mutation ($id: ID, $input: notes_NoteInput!) { notes_putNote(id: $id, input: $input) { id } }", { id, input }).notes_putNote;

const told = JSON.parse(readFileSync(0, "utf8"));

if (told.ability === "keep") {
  put(null, { text: told.input.text, done: false });
  console.log("Kept.");
}
catchUp();

/** Whatever woke it, it does all there is left to do. So it does not matter if it is told twice. */
function catchUp() {
  const { notes_notes: { nodes } } = ask("{ notes_notes(first: 100) { nodes { id text done answer work { id state answer } } } }");
  for (const { id, text, done, answer, work } of nodes) {
    if (!done && text.endsWith("?") && !work) {
      const { startWork } = ask("mutation ($input: StartWork!) { startWork(input: $input) { id } }", {
        input: { title: text.slice(0, 80), ask: `Answer in two lines: ${text}`, may: "READ", limitCents: 50, once: `note-${id}`, about: { type: "notes_Note", id } },
      });
      put(id, { text, done, answer, work: startWork.id });
    } else if (work?.state === "DONE" && !answer) {
      put(id, { text, done, answer: work.answer, work: work.id });
    }
  }
}
