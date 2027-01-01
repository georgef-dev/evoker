// Plays the agents for `evoker try`. What it does as a lead depends on words in the objective.
import { readFileSync } from "node:fs";
const { work, thread, ask } = JSON.parse(readFileSync(0, "utf8"));
const id = work?.id ?? work;
const port = process.env.TRY_PORT ?? 8123;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const use = async (name, input) => {
  const r = await fetch(`http://127.0.0.1:${port}/try/projects_${name}?${thread ? `thread=${thread}` : work ? `work=${id}` : ""}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const text = await r.text();
  console.error(name, r.status, text);
  return text;
};
const objective = /^The objective: (.*)$/m.exec(ask)?.[1] ?? "";
if (thread) {
  const last = ask.split("\n[").at(-1);
  if (last.includes("add")) console.log(await use("goOn", {}));
  else if (last.includes("from now on")) console.log(await use("decide", { text: "It is round", words: "round from now on" }));
  else if (last.includes("made up")) console.log(await use("decide", { text: "It is square", words: "we want it square" }));
  else if (last.includes("wrong place")) console.log(await use("newObjective", { project: 1, text: "x" }));
  else console.log(/^How it stands: (.*)$/m.exec(ask)?.[1] ?? "I do not know.");
} else if (!work) {
  const last = ask.split("\n[").at(-1);
  const numbers = (text) => text.match(/\d+/g) ?? [];
  const [, one, first] = /objective (\d+) waits for ([\d ]*)\./.exec(last) ?? [];
  const [, p, before] = /barn for project (\d+) once (.*) is there/.exec(last) ?? [];
  if (one) { console.log(await use("waitFor", { objective: one, after: numbers(first) })); process.exit(); }
  if (p) { console.log(await use("newObjective", { project: p, text: "A quick barn", after: numbers(before) })); process.exit(); }
  const made = /shed for project (\d+)/.exec(ask.split("\n[").at(-1))?.[1];
  console.log(made ? await use("newObjective", { project: made, text: "A quick shed" }) : "Hello.");
} else if (ask.includes("You do one feature of a project.")) {
  await wait(1500);
  if (/^The objective it serves: .*\bapp\b/m.test(ask)) {
    console.log(await use("made", { what: "Bad", url: "http://localhost:3000" }));
    await use("made", { what: "The running app", url: "https://example.com/app" });
    await use("made", { what: "A command-line tool" });
    console.log("See https://example.com/report. Locally it was http://localhost:3000.");
  }
  if (ask.includes("choose something dear")) await use("leaveOpen", { text: "Kept in one file: an agent chose this" });
  console.log("I did it.\n\n- It works\n- I looked at it once");
} else if (objective.includes("halfway") && !ask.includes("without saying what comes next")) {
  console.log("Waiting for the tests to finish.");
} else if (objective.includes("silent")) {
  console.log("I had nothing to say.");
} else if (ask.includes("Your part now is to understand")) {
  const said = [];
  if (objective.includes("early")) said.push(await use("feature", { title: "Too early", task: "x" }));
  await use("understood", { text: `It means: ${objective}. It is met when all of it works.`, ...(objective.includes("Hut") ? { name: "The  little hut." } : {}) });
  if (/decides/i.test(objective)) {
    said.push(await use("decide", { text: "It is red", words: "we love red" }));
    said.push(await use("decide", { text: "It is blue", words: "make it BLUE please" }));
  }
  if (objective.includes("quick")) await use("finish", { met: true, summary: "Nothing to do this time." });
  else {
    const n = Number(/(\d+) features/.exec(objective)?.[1] ?? 2);
    for (let i = 1; i <= n; i++) await use("feature", { title: `Feature ${i}`, task: `Do part ${i}.`, after: i === n && n > 2 ? ["Feature 1"] : [] });
    if (objective.includes("early")) said.push(await use("finish", { met: true, summary: "Too soon" }));
  }
  console.log(said.join("\n") || "Planned.");
} else {
  if (ask.includes("The person now adds this")) {
    const old = /- \[(\d+)\] It is blue/.exec(ask)?.[1];
    if (old) await use("decide", { text: "It is green", words: "I want green after all", replaces: Number(old) });
    const open = /- \[(\d+)\] Kept in one file/.exec(ask)?.[1];
    if (open) await use("settle", { number: Number(open), why: "One file is enough" });
    await use("feature", { title: "Repaint", task: "Paint it green.", follows: "Feature 1" });
  } else if (objective.includes("greedy")) await use("feature", { title: `More after ${id}`, task: "More." });
  else await use("finish", { met: true, summary: "All of it works." });
  console.log("Checked.");
}
