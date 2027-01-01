// Plays the agents for `evoker try`. What it does depends on a word in what was asked.
import { readFileSync } from "node:fs";
const { work, ask } = JSON.parse(readFileSync(0, "utf8"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const use = async (name, input) => (await fetch(`http://127.0.0.1:${process.env.TRY_PORT}/try/scout_${name}?work=${work}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) })).text();
const long = Number(process.env.LONG ?? 0);
if (!work) { console.log("Hello."); process.exit(); }
if (ask.includes("SILENT")) { await wait(ask.includes("stopped") ? 8000 : long); console.log("Done, without a plan."); process.exit(); }
if (ask.includes("BREAKS")) {
  await use("steps", { steps: ["Read what there is", "Write it", "Check it"] });
  await use("move", { done: [1], doing: 2 });
  process.exit(1);
}
if (ask.includes("LEAVES")) { await use("steps", { steps: ["One", "Two", "Three"] }); await use("move", { done: [1], doing: 2 }); console.log("That was all."); process.exit(); }
await use("steps", { steps: ["Look at how trips are kept now", "Draw the page for a phone", "Build the page", "Add a map", "Try it with real trips"] });
await use("move", { done: [1], doing: 2 });
await use("change", { drop: [4], why: "You said maps can wait" });
await use("change", { add: ["Make old trips fit the new page"], before: 5, why: "Old trips have no dates" });
await use("move", { done: [2], doing: 3, note: "The list works. The page of one trip is next." });
if (long) await wait(long);
await use("move", { done: [3, 6, 5] });
console.log("The page of trips is there.\n\n- It lists **every** trip\n- It was tried on a phone");
