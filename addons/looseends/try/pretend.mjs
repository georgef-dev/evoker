// Plays the agents for `evoker try`.
// - Seed work, whose ask has a text between SEED and DEES, answers with that: so a test can make any report.
// - The reader hands in each line "Loose <kind> <matters>: <words>" and "Settles: <words of the loose end>".
// - Everything else is a fix.
import { readFileSync } from "node:fs";
const { work, ask } = JSON.parse(readFileSync(0, "utf8"));
const id = work?.id ?? work;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const note = async (input) => {
  const r = await fetch(`http://127.0.0.1:${process.env.TRY_PORT ?? 8123}/try/looseends_note?work=${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  return r.text();
};
// Evoker puts words of its own around what was asked.
const seed = /SEED\n([\s\S]*)\nDEES/.exec(ask);
if (seed) console.log(seed[1]);
else if (ask.includes("You read reports that agents wrote")) {
  const listed = [...ask.matchAll(/^\[(\d+)\] .*$/gm)];
  const out = [];
  for (const [, report, text] of ask.matchAll(/^----- report (\d+) .*\n([\s\S]*?)\n----- end of report \1 -----/gm)) {
    if (text.includes("MUTE")) continue;
    if (text.includes("LIE")) out.push(await note({ report, finished: "x", loose: [{ text: "Made up", kind: "gap", matters: 1, quote: "these words are nowhere in it" }] }));
    out.push(await note({
      report, finished: text.split("\n")[0].slice(0, 200),
      loose: [...text.matchAll(/^Loose (\w+) (\d): (.*)$/gm)].map(([, kind, matters, words]) => ({ text: words.slice(0, 170), kind, matters: Number(matters), quote: words })),
      settles: [...text.matchAll(/^Settles: (.*)$/gm)].map(([quote, words]) => ({ item: listed.find((l) => l[0].includes(words))?.[1], quote })).filter((s) => s.item),
    }));
    if (text.includes("TWICE")) out.push(await note({ report, finished: "again", loose: [{ text: "Something else entirely new here", kind: "gap", matters: 1, quote: text.split("\n")[0] }] }));
  }
  console.log(`Done.\n${out.join("\n")}`);
} else {
  if (process.env.SLOW_FIX || ask.includes("SLOW")) await wait(4000);
  console.log("It is tied off. I looked at it in the running app, and it works.");
}
