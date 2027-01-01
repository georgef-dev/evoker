// Evoker runs this when somebody uses an ability, and when work that this add-on started has ended. It looks at how
// things stand and does what is left to do, so being told the same twice changes nothing.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { change, clean, hand, move, say } from "./steps.mjs";

const { name: NAME } = JSON.parse(readFileSync(new URL("./evoker.json", import.meta.url), "utf8"));

// Pages cut the ask off here, so that the person reads only what was asked. Keep it as it is in plans.js.
const MARK = "\n\n---\nTHE PERSON FOLLOWS ALONG";
const FOLLOW = `${MARK}
The person cannot see what you do. Show them your plan with these tools. It takes a few short calls and is no diary.
- Once you know enough to plan, call \`${NAME}_steps\` with your 3 to 8 main steps, in the order you mean to do them. Write for somebody who reads no code: "Build the page", not "Implement list.html".
- Each time you finish a step, call \`${NAME}_move\` once, with \`done\` and the step you begin as \`doing\`. Say done only of what is really done. Say it of the last one just before you end.
- When the plan changes, call \`${NAME}_change\` to add or drop steps.
If such a call fails, leave it and go on with the work. It must never hold you up or change what you do.`;

const ask = (query, variables = {}) => {
  const { data, errors } = JSON.parse(execFileSync("evoker", ["ask"], { input: JSON.stringify({ query, variables }), maxBuffer: 1 << 28 }));
  if (errors) throw new Error(errors[0].message);
  return data;
};

// ---- What is stored

const OPEN = ["WAITING", "WORKING", "ASKING", "HELD"];
const ABOUT = `about { ... on ${NAME}_Plan { id } }`;
const PLAN = `id work { id title state ${ABOUT} } steps note madeAt updatedAt told`;
const plans = function* (pages = Infinity) {
  let after = null;
  do {
    const { page } = ask(`query($after: ID) { page: ${NAME}_plans(first: 100, after: $after) { nodes { ${PLAN} } next } }`, { after });
    yield* page.nodes;
    after = page.next;
  } while (after && --pages > 0);
};
const planAt = (id) => ask(`query($id: ID!) { it: ${NAME}_plan(id: $id) { ${PLAN} } }`, { id }).it;
const planOf = (work) => {
  // Work says which plan it is about.
  const about = ask(`query($id: ID!) { it: work(id: $id) { ${ABOUT} } }`, { id: work }).it?.about?.id;
  const its = about ? planAt(about) : null;
  if (its) return { ...its, work: { id: work }, steps: its.steps ?? [] };
  for (const plan of plans()) if (plan.work?.id === work) return { ...plan, steps: plan.steps ?? [] };
  return { id: null, work: { id: work }, steps: [], note: null, madeAt: null, updatedAt: null, told: null };
};
const keep = ({ id, work, ...rest }) => ask(`mutation($id: ID, $input: ${NAME}_PlanInput!) { it: ${NAME}_putPlan(id: $id, input: $input) { id } }`,
  { id, input: { work: work.id, steps: rest.steps, note: rest.note, madeAt: rest.madeAt, updatedAt: rest.updatedAt, told: rest.told } }).it;

// ---- What goes on, for the home of Evoker: it shows each with its steps. Who works on it and what it cost, Evoker finds
// by itself, from the work that is about the plan.
const tellHome = () => {
  const on = [...plans(3)].filter(({ id, work }) => work && OPEN.includes(work.state) && work.about?.id === id);
  const going = on.slice(0, 50).map(({ id, work, steps }) => {
    const live = (steps ?? []).filter((s) => s.state !== "dropped");
    return { key: id, title: clean(work.title, 80), text: clean(live.find((s) => s.state === "now")?.text, 120), page: `/work/${work.id}`, about: [{ type: `${NAME}_Plan`, id }],
      ...(live.length && { done: live.filter((s) => s.state === "done").length, of: live.length }) };
  });
  // An Evoker before 0.2.0 has no such place, and nothing else depends on it.
  try { ask("mutation($going: [GoingInput!]!) { setGoing(going: $going) }", { going }); } catch { /* The page has it. */ }
};

// ---- What the lead does

const start = ({ title, ask: what, change: may, repository, agent, limitCents, continues }) => {
  let who = null;
  if (agent) {
    const all = ask("{ agents(first: 100) { nodes { id name retired } } }").agents.nodes.filter((a) => !a.retired);
    who = all.find((a) => a.name.toLowerCase() === agent.toLowerCase())?.id;
    if (!who) throw new Error(`There is no agent ${agent}. There are: ${all.map((a) => a.name).join(", ")}.`);
  }
  const plan = ask(`mutation($input: ${NAME}_PlanInput!) { it: ${NAME}_putPlan(input: $input) { id } }`, { input: { steps: [] } }).it.id;
  let it;
  try {
    ({ it } = ask("mutation($input: StartWork!) { it: startWork(input: $input) { id title } }", { input: {
    about: { type: `${NAME}_Plan`, id: plan }, title, ask: `${what.trim()}${FOLLOW}`, may: may ? "CHANGE" : "READ", repository: repository ?? null, agent: who, limitCents: limitCents ?? null, continues: continues ?? null,
    } }));
  } catch (error) {
    ask(`mutation($id: ID!) { ${NAME}_removePlan(id: $id) }`, { id: plan });
    throw error;
  }
  const now = planAt(plan);
  if (!now.work) keep({ ...now, steps: now.steps ?? [], work: { id: it.id } });
  tellHome();
  return JSON.stringify({ say: `Started as work ${it.id}. Its answer comes into this chat.`, did: `Started “${it.title}”: see its steps`, open: `/work/${it.id}` });
};

const tell = ({ work, text }) => {
  ask("mutation($id: ID!, $text: String!) { tellWork(id: $id, text: $text) { id } }", { id: work, text });
  return JSON.stringify({ say: "Told. Its agent goes on with it.", did: "Told its agent", open: `/work/${work}` });
};

// ---- What an agent at work says

const CHANGES = { steps: (plan, input) => hand(plan, input.steps), move, change };
const report = (work, ability, input) => {
  let plan;
  try { plan = planOf(work); } catch { return "That could not be kept now. Leave it, and go on with your work."; }
  const after = CHANGES[ability](plan, input);
  if (after === plan) return `That was known already. ${say(plan.steps)}`;
  const at = new Date().toISOString();
  try { keep({ ...after, madeAt: plan.madeAt ?? at, updatedAt: at }); } catch { return "That could not be kept now. Leave it, and go on with your work."; }
  try { tellHome(); } catch { /* Its page has it. */ }
  return `${say(after.steps)}`;
};

// ---- When work has ended. Evoker tells the chat only of work the lead started itself, so this does it for its own.

const WORK = "id title state answer by partOf { id } reviews { id } artifacts(first: 20) { nodes { name } }";
const tellChat = (id) => {
  const work = ask(`query($id: ID!) { it: work(id: $id) { ${WORK} } }`, { id }).it;
  if (!work || work.by !== `add-on:${NAME}` || work.partOf || work.reviews || !["DONE", "FAILED"].includes(work.state)) return;
  const plan = planOf(id);
  if (plan.told) return;
  const failed = work.state === "FAILED";
  const files = work.artifacts.nodes.map((a) => a.name).reverse();
  const answer = work.answer?.trim() || (failed ? "It did not say why." : "It ended without a word.");
  ask("mutation($text: String!) { say(text: $text) }", { text: [`**${clean(work.title)}** ${failed ? "failed" : "is done"}.`, failed ? `It failed: ${answer}` : answer,
    files.length ? `Its files are on the page of this work: ${files.join(", ")}` : ""].filter(Boolean).join("\n\n").slice(0, 60_000) });
  // Only after it was said: if this stops in between, the answer comes twice, which is better than never.
  keep({ ...plan, told: true });
  try {
    ask("mutation($title: String!, $text: String, $open: String) { notify(title: $title, text: $text, open: $open) }",
      { title: `${failed ? "Failed" : "Done"}: ${clean(work.title)}`, text: clean(answer, 200), open: `/work/${id}` });
  } catch { /* It is in the chat, which is what counts. */ }
};

// ----

const told = JSON.parse(readFileSync(0, "utf8"));
try {
  if (told.wake) {
    tellHome();
    for (const id of new Set(told.wake.filter((w) => w.type === "Work").map((w) => w.id))) tellChat(id);
  } else if (["start", "tell"].includes(told.ability)) {
    if (told.work) throw new Error("This is for the main chat. For a part of your work use start_work.");
    console.log((told.ability === "start" ? start : tell)(told.input));
  } else if (!told.work) throw new Error("This is for the agent that does the work. Its steps are its own to tell.");
  else console.log(report(told.work, told.ability, told.input));
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
