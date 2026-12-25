// Plays the agents for `evoker try`. What it does as a lead depends on words in the objective.
import { readFileSync } from "node:fs";
const { work, ask } = JSON.parse(readFileSync(0, "utf8"));
const id = work?.id ?? work;
const port = process.env.TRY_PORT ?? 8123;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const use = async (name, input) => {
  const r = await fetch(`http://127.0.0.1:${port}/try/projects_${name}?work=${id}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input),
  });
  const text = await r.text();
  console.error(name, r.status, text);
  return text;
};
const objective = /^The objective: (.*)$/m.exec(ask)?.[1] ?? "";
if (ask.includes("You do one feature of a project.")) {
  await wait(1500);
  if (/^The objective it serves: .*\bapp\b/m.test(ask)) {
    console.log(await use("made", { what: "Bad", url: "http://localhost:3000" }));
    await use("made", { what: "The running app", url: "https://example.com/app" });
    await use("made", { what: "A command-line tool" });
    console.log("See https://example.com/report. Locally it was http://localhost:3000.");
  }
  console.log("I did it.\n\n- It works\n- I looked at it once");
} else if (objective.includes("silent")) {
  console.log("I had nothing to say.");
} else if (ask.includes("Your part now is to understand")) {
  const said = [];
  if (objective.includes("early")) said.push(await use("feature", { title: "Too early", task: "x" }));
  await use("understood", { text: `It means: ${objective}. It is met when all of it works.` });
  if (objective.includes("quick")) await use("finish", { met: true, summary: "Nothing to do this time." });
  else {
    const n = Number(/(\d+) features/.exec(objective)?.[1] ?? 2);
    for (let i = 1; i <= n; i++) await use("feature", { title: `Feature ${i}`, task: `Do part ${i}.`, after: i === n && n > 2 ? ["Feature 1"] : [] });
    if (objective.includes("early")) said.push(await use("finish", { met: true, summary: "Too soon" }));
  }
  console.log(said.join("\n") || "Planned.");
} else {
  if (objective.includes("greedy")) await use("feature", { title: `More after ${id}`, task: "More." });
  else await use("finish", { met: true, summary: "All of it works." });
  console.log("Checked.");
}
