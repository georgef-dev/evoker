// Made-up formal checks, for the pictures and the tests. What the checker says when one fails is what Evoker 0.2.0
// really stored for small models made for this. Nothing here runs a check.
const FOOT = (n) => `\n${n} states generated, ${n - 3} distinct states found, 0 states left on queue.\nFinished in 00s at (2026-12-29 18:10:34)`;
const HEAD = (name) => `${name}: not every rule holds, or the tool could not read it\n\nTLC2 Version 2.19 of 08 August 2024 (rev: 5a47802)\nStarting... (2026-12-29 18:10:34)\nComputing initial states...\nFinished computing initial states: 1 distinct state generated at 2026-12-29 18:10:34.\n`;
const gate = [["Initial predicate", 0, "{}"], ["LetIn", 1, "{0}"], ["LetIn", 2, "{0, 1}"], ["LetIn", 3, "{0, 1, 2}"], ["LetIn", 4, "{0, 1, 2, 3}"]];
const state = ([name, inside, told], i) => `State ${i + 1}: <${name}${i ? " line 6, col 10 to line 6, col 76 of module Gate" : ""}>\n/\\ inside = ${inside}\n/\\ told = ${told}\n`;
export const FOUND = {
  broken: `${HEAD("Gate")}Error: Invariant NotTooFull is violated.\nError: The behavior up to this point is:\n${gate.map(state).join("\n")}${FOOT(11)}`,
  start: `${HEAD("Gate")}Error: Invariant NotTooFull is violated by the initial state:\n/\\ inside = 9\n/\\ told = {}\n\nFinished in 00s at (2026-12-29 18:10:34)`,
  never: `${HEAD("Turn")}Error: Temporal properties were violated.\n\nError: The following behavior constitutes a counter-example:\n\nState 1: <Initial predicate>\nmail = [a |-> "waits", b |-> "waits"]\n\nState 2: <Send line 7, col 12 to line 7, col 67 of module Turn>\nmail = [a |-> "waits", b |-> "sent"]\n\nState 3: <Send line 7, col 12 to line 7, col 67 of module Turn>\nmail = [a |-> "sent", b |-> "sent"]\n\nBack to state 2: <Lose line 8, col 9 to line 8, col 62 of module Turn>\n${FOOT(7)}`,
  stuck: `${HEAD("Stuck")}Error: Deadlock reached.\nError: The behavior up to this point is:\nState 1: <Initial predicate>\nmail = [a |-> "waits"]\n\nState 2: <Send line 7, col 12 to line 7, col 67 of module Stuck>\nmail = [a |-> "sent"]\n${FOOT(5)}`,
  toothless: `Toothless: with Toothless.broken.cfg some rule must fail, and none did, so this model does not show that its rules can catch anything\n\nModel checking completed. No error has been found.\n16 states generated, 10 distinct states found, 0 states left on queue.`,
  ruleless: "Norule: Norule.cfg names no INVARIANT or PROPERTY",
  unread: `Broken: not every rule holds, or the tool could not read it\n\n***Parse Error***\nWas expecting "Expression or Instance"\nEncountered "Beginning of definition" at line 4, column 9 and token "==" \n\nError: Parsing or semantic analysis failed.\nFinished in 00s at (2026-12-29 18:10:30)`,
  unclear: "Odd: not every rule holds, or the tool could not read it\n\nSomething nobody has seen before",
  unable: "checking formal models needs Java, and this computer has none",
};

// Written past Evoker, as only its own checker makes them.
export const keeper = (database) => {
  const add = database.prepare("INSERT INTO formal_models (place, name, repository, work, rule, hash, state, states, seconds, found, checked_at) VALUES (?, ?, ?, ?, ?, 'x', ?, ?, ?, ?, ?)");
  return ({ name, repository = 1, work = null, rule = null, state = "HOLDS", states = null, seconds = null, found = null, hours = 1, made = false }) => Number(add.run(made ? `work:${work}` : repository ? `repository:${repository}` : "evoker", name, repository, work, rule, state, states, seconds, found,
    hours === null ? null : new Date(Date.now() - hours * 3600000).toISOString()).lastInsertRowid);
};
export const another = (database, name) => {
  const { name: table, sql } = database.prepare("SELECT name, sql FROM sqlite_master WHERE name = 'repositories'").get();
  const row = { ...database.prepare(`SELECT * FROM ${table} WHERE id = 1`).get(), name };
  delete row.id;
  const its = Object.keys(row);
  return Number(database.prepare(`INSERT INTO ${table} (${its.join()}) VALUES (${its.map(() => "?").join()})`).run(...Object.values(row)).lastInsertRowid) || sql;
};

export const RULES = [
  ["OneSeat", "Nobody gets a seat that somebody else already has.", 74, 1],
  ["Reminder", "A visitor is reminded at most once, and never after they cancelled.", 9459625, 209],
  ["Refund", "Money goes back only for a ticket that was paid, only once, and never more than what was paid for it, also when two people at the desk press the button at the same moment or the bank answers twice.", 7809337, 200],
  ["DoorCount", "There are never more people inside than fit.", 594852, 96],
  ["Waitlist", "When a seat comes free, the first who still wants it gets it.", 5930496, 90],
  ["NightMail", "No mail goes out at night", 760, 86],
  ["Season_Pass", null, 1560884, 90],
  ["Closing", "The last ticket of the day is sold before the door closes.", 57, 1],
  ["Lockers", "A locker is never given to two visitors.", 4960006, 220],
];

// Pictures of the section, with made-up checks. Usage: node try/checks.mjs folder
if (import.meta.url === `file://${process.argv[1]}`) {
  const { mkdirSync } = await import("node:fs");
  const { maker, throwaway, wait } = await import("./scenes.mjs");
  const [folder = "pictures"] = process.argv.slice(2);
  mkdirSync(folder, { recursive: true });
  const evoker = await throwaway(8331, 9531);
  const { base, b, database, theme } = evoker;
  try {
    const m = maker(evoker);
    const add = keeper(database);
    const scene = async (name, models) => {
      const repository = another(database, `theatre-${name}`);
      const p = await m.put("Project", `name: "Theatre (made-up data)", about: "Sells seats for a small theatre.", lead: 1, atOnce: 2, repository: ${repository}, paused: false, removed: false`);
      const o = await m.objective(p, "Visitors can book a seat", 900);
      const w = await m.work(p, "Seats that cannot be sold twice", "DONE", { cents: 210, may: "CHANGE", link: "https://github.com/acme/theatre/pull/4" });
      await m.track(o, await m.run(o, "met", { features: [await m.feature(o, "Seats", w)], summary: "Seats can be booked, and nobody gets one that is taken." }));
      for (const x of models) add({ repository, work: w, ...x });
      return p;
    };
    const nine = RULES.map(([name, rule, states, seconds], i) => ({ name, rule, states, seconds, hours: i / 3 }));
    const but = (changes) => nine.map((x) => (changes[x.name] ? { ...x, states: null, ...changes[x.name] } : x));
    const thirty = Array.from({ length: 30 }, (_, i) => ({ ...nine[i % 9], name: `${nine[i % 9].name}${i}` }));
    const scenes = {
      "all-hold": await scene("a", nine),
      "one-fails": await scene("b", but({ DoorCount: { state: "FAILS", found: FOUND.broken, seconds: 1 } })),
      "being-checked": await scene("c", but({ Refund: { state: "CHECKING", seconds: null }, Closing: { state: "WAITING", seconds: null, hours: null } })),
      one: await scene("d", nine.slice(2, 3)),
      three: await scene("e", but({ OneSeat: { state: "UNABLE", found: FOUND.unable, seconds: null } }).slice(0, 3)),
      thirty: await scene("f", [...thirty.slice(0, 26), { ...thirty[26], state: "FAILS", found: FOUND.toothless }, { ...thirty[27], state: "FAILS", found: FOUND.never }, { ...thirty[28], state: "FAILS", found: FOUND.unread }, thirty[29], { name: "Draft", rule: "A refund that waits is never forgotten.", state: "CHECKING", made: true }]),
    };
    for (const dark of [true, false]) {
      await theme(dark ? "dark" : "light");
      const todo = Object.entries(scenes).flatMap(([name, id]) => [1280, 390].map((width) => [name, id, width]));
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let q; (q = todo.shift());) {
          const [name, id, width] = q;
          const p = await b.open(`${base}/#/add-on/projects/project/${id}`, { width, height: 1700, dark, apart: true });
          await p.says("Formal checks");
          if (name === "one") await p.ask("document.querySelector('.check-item').open = true");
          await wait(500);
          await p.picture(`${folder}/${name}-${width}-${dark ? "dark" : "light"}.png`);
          if (await p.wide() > 0) console.log(`SCROLLS SIDEWAYS: ${name} ${width}`);
          await p.close();
        }
      }));
    }
    if (b.wrong.length) console.log("ERRORS", b.wrong);
  } catch (error) { console.log(error, b.wrong); } finally { evoker.stop(); }
}
