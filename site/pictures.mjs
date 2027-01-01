// Takes the pictures of our add-ons for the website, in the dark and in the light, from one throwaway Evoker with
// made-up work in it: node pictures.mjs [name ...]. It needs `evoker`, `chromium` and `cwebp` on the path.
// Their programs sleep, so that what is shown here stays as it is.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browser } from "../addons/numbers/try/browser.mjs";
import { start, wait } from "../addons/numbers/try/start.mjs";

const ADD_ONS = ["projects", "looseends", "numbers", "scout", "today", "talk", "board"];
const only = process.argv.slice(2);
const out = join(import.meta.dirname, "public/pictures/add-ons");
const made = mkdtempSync(`${tmpdir()}/pictures-`);

// A real agent signed in on this computer would answer the made-up chat, and that costs money. So none is found.
process.env.PATH = process.env.PATH.split(":").filter((folder) => !["claude", "codex"].some((name) => existsSync(join(folder, name)))).join(":");
process.env.HOME = made;

const e = await start(8610);
const web = await browser(9610);
try {
  const agent = Object.fromEntries(["opus", "sonnet"].map((name, i) => [name, e.row("agents", { name, runtime: "claude", model: name, at_once: 3, leads: i ? 0 : 1, paused_until: 9999999999 })]));
  for (const name of ADD_ONS) {
    const folder = join(made, name);
    cpSync(join(import.meta.dirname, "../addons", name), folder, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(folder, "evoker.json"), "utf8"));
    if (manifest.program) manifest.program = { run: ["node", "-e", "0"], wakesOn: [] };
    writeFileSync(join(folder, "evoker.json"), JSON.stringify(manifest));
    await e.install(folder);
  }
  e.db("DELETE FROM messages");

  // ---- What is there: a map for walkers, a box of recipes, and small things asked for in the chat.
  const now = Date.now();
  const at = (hours) => new Date(now - hours * 3600e3).toISOString();
  const repository = (name) => e.row("repositories", { owner: "core", name, inside: 1, about: "", created_at: at(200) });
  const [map, recipes] = [repository("trail-map"), repository("recipe-box")];
  const work = (title, state, hours, lasts, cents, more = {}) => {
    const id = e.row("work", { title, ask: `${title}, please.`, state, may: "CHANGE", by: "lead", agent: agent.opus, limit_cents: 2500, spent_cents: cents, created_at: at(hours), started_at: state === "WAITING" ? null : at(hours), ended_at: lasts === null ? null : at(hours - lasts), ...more });
    if (cents) e.row("turns", { work: id, agent: more.agent ?? agent.opus, spent_cents: cents, started_at: at(hours), ended_at: at(hours - (lasts ?? 0)) });
    return id;
  };
  const project = (name, repository, about) => e.put("projects", "Project", { name, about, repository, lead: agent.opus, atOnce: 2, paused: false, removed: false });
  const [trail, box] = [await project("Trail map", map, "Walks near home, and how they are today"), await project("Recipe box", recipes, "Every recipe of the family")];
  const of = (p, more = {}) => ({ by: "add-on:projects", about_type: "projects_Project", about: p, ...more });
  const objective = async (p, text, state, features, { hours, summary = null, understood = null, leading = [] }) => {
    const id = await e.put("projects", "Objective", { project: p, text, limitCents: 2000, removed: false, starts: "once" });
    const all = [];
    for (const [title, its] of features) all.push(await e.put("projects", "Feature", { objective: id, title, task: title, after: its ? [] : all.slice(-1), work: its }));
    const run = await e.put("projects", "Run", { objective: id, state, why: "once", key: `k${id}`, startedAt: at(hours), endedAt: state === "going" ? null : at(hours - 3), understood, summary, leading, features: all, beforeCents: 0 });
    await e.put("projects", "Track", { objective: id, run, earlier: [] });
    return id;
  };
  const review = (to, hours) => work("Review", "DONE", hours, 0.2, 18, { may: "READ", part_of: to, reviews: to, agent: agent.sonnet });

  const printed = work("Print recipes on one page", "DONE", 28, 0.8, 142, of(box, { repository: recipes, answer: "Every recipe fits on one page now. I printed three long ones to check." }));
  const scaled = work("Cook for more people", "DONE", 51, 1.2, 205, of(box, { repository: recipes, answer: "Amounts follow the number of people." }));
  review(printed, 27.3); review(scaled, 50); review(scaled, 49.7);
  await objective(box, "Recipes that work in a real kitchen", "met", [["Cook for more people", scaled], ["Print recipes on one page", printed]], { hours: 52, summary: "Both are in place.", leading: [work("Plan", "DONE", 52, 0.3, 44, of(box, { may: "READ" }))] });
  const rain = work("Fetch the rain of the last three days", "DONE", 5, 0.7, 61, of(trail, { repository: map, answer: "The rain of each path is read every hour." }));
  const dry = work("Learn how fast each path dries", "DONE", 4.1, 1.1, 134, of(trail, { repository: map, answer: "Clay takes two days to dry, and sand takes two hours." }));
  review(rain, 4.4); review(dry, 3.1);
  const colour = work("Colour the paths on the map", "WORKING", 0.6, null, 38, of(trail, { repository: map }));
  const mud = await objective(trail, "Show walkers which paths will be muddy this weekend", "going", [["Fetch the rain of the last three days", rain], ["Learn how fast each path dries", dry], ["Colour the paths on the map", colour], ["Check it against old walks", null]],
    { hours: 5.5, understood: "Colour each path by how wet it will be, and check that against walks from last month.", leading: [work("Plan", "DONE", 5.5, 0.3, 40, of(trail, { may: "READ" }))] });

  const plan = async (title, state, hours, lasts, cents, marks, steps, more) => {
    const id = work(title, state, hours, lasts, cents, { by: "add-on:scout", ...more });
    await e.put("scout", "Plan", { work: id, steps: steps.map((text, i) => ({ id: i + 1, text, state: { d: "done", n: "now", l: "left" }[marks[i]] })), note: null, madeAt: at(hours), updatedAt: at(0.05), told: true });
    return id;
  };
  await plan("Photos of last Sunday", "WORKING", 0.4, null, 27, "ddnl", ["Find the photos", "Take out the blurred ones", "Put them on the map", "Show you the result"], { agent: agent.sonnet });
  await plan("Settle up after a trip", "WORKING", 0.9, null, 88, "dnll", ["Look at how costs are kept", "Draw the page for a phone", "Build it", "Try it with an old trip"]);
  const avoid = await plan("Walks that avoid the rain", "DONE", 3, 0.9, 121, "ddd", ["Read the forecast", "Leave out wet walks", "Say when it stops"], { answer: "Walks where rain is likely in the next two hours are no longer shown. When it rains everywhere, the page says when it stops." });
  work("Tidy up the old photos", "DONE", 75, 0.6, 72, { answer: "1,204 photos are in folders by year." });
  work("Compare three tents", "WAITING", 0.1, null, 0, { may: "READ" });

  for (const [text, kind, matters, p, from, quote] of [
    ["The map was never tried without a connection.", "gap", 3, trail, dry, "I did not try it offline."],
    ["Have somebody who walks there look at the paths by the river.", "before", 2, trail, dry, "I do not know how the river behaves after rain."],
    ["The forecast needs a free account in your name after the first month.", "you", 2, trail, rain, "After a month it asks for an account."],
    ["Recipes with two photos print on two pages.", "gap", 1, box, printed, "With two photos it takes a second page."],
  ]) await e.put("looseends", "End", { text, kind, matters, project: p, sources: [{ work: from, title: "", quote, at: at(3) }].map((s) => ({ ...s, title: e.db("SELECT title FROM work WHERE id = ?", from)[0].title })), saidAt: at(3) });
  await e.put("looseends", "Status", { read: 9, unread: 0, gaveUp: 0, state: "done", spentToday: 11, spentInAll: 64 });
  await e.ask("projects", `mutation { setGoing(going: [{ key: "1", title: "Trail map", text: "Colour the paths on the map", page: "/project/${trail}", done: 2, of: 4, about: [{ type: "projects_Project", id: ${trail} }] }]) }`);

  const say = (by, text, hours) => e.row("messages", { by, text, created_at: at(hours) });
  say("person:1", "Can recipes fit on one page?", 28.5);
  say("lead", "They do now. I printed three long ones to check.", 27);
  say("person:1", "When it rains, show me only walks where I stay dry", 3.1);
  say("lead", "Walks where rain is likely in the next two hours are no longer shown. When it rains everywhere, the page says when it stops.", 2.1);
  say("person:1", "Find the photos of last Sunday and put them on the map", 0.45);
  say("lead", "On it. I take out the blurred ones first.", 0.4);

  // All of it was answered.
  e.row("turns", { agent: agent.opus, message: 1e6, spent_cents: 0, started_at: at(1), ended_at: at(1) });
  await e.own({ do: "setScreen", place: "chat", addOn: "talk" });

  // Each chart of Pulse that is shown, on one card.
  const week = (chart) => ({ chart, projects: [], period: "7" });
  await e.put("numbers", "Card", { slot: "p1", title: "", chart: "money", period: "7", projects: [], items: [week("money"), week("kinds")] });

  // ---- The pictures: a page, or a card alone on the home. As wide as it is, and as high as it is shown.
  const PICTURES = {
    projects: { path: `/add-on/projects/project/${trail}`, says: "muddy", width: 760, ratio: 4 / 5 },
    scout: { path: "/add-on/scout/", says: "Photos of last Sunday" },
    looseends: { path: "/add-on/looseends/", says: "without a connection" },
    numbers: { card: "numbers/p1", says: "Money" },
    today: { path: "/add-on/today/", says: "avoid the rain" },
    talk: { card: "chat", says: "blurred", rows: 27 },
    board: { card: "board/work", says: "Colour the paths", width: 1000 },
  };
  for (const [name, { path, card, says, width = 800, rows = 60, ratio = 9 / 16 }] of Object.entries(PICTURES)) {
    if (only.length && !only.includes(name)) continue;
    if (card) await e.own({ do: "arrange", device: "wide", page: "home", cards: [{ piece: card, x: 0, y: 0, w: 24, h: rows }] });
    for (const theme of ["dark", "light"]) {
      await e.own({ do: "setTheme", theme });
      const tab = await web.open("about:blank", { width, height: 1400, dark: theme === "dark", apart: true });
      await tab.cookie(e.base, e.cookie);
      await tab.go(`${e.base}/#${path ?? "/"}`);
      await tab.says(says);
      for (const hide of [tab.run, tab.ask]) await hide("document.head.append(Object.assign(document.createElement('style'), { textContent: '* { scrollbar-width: none !important; }' }))");
      await wait(1200);
      const from = await tab.run(`(() => { const f = [...document.querySelectorAll('iframe')].find((x) => x.checkVisibility() && x.src.includes('/${name}/')).getBoundingClientRect(); return [f.x, f.y, f.width, f.height]; })()`);
      // A card lies right on the page, so some of the page is around it.
      if (card) { from[0] = Math.max(0, from[0] - 20); from[1] -= 14; from[2] = width - 2 * from[0]; from[3] += 28; }
      const high = Math.round(from[2] * ratio);
      if (from[3] < high) console.log(`${name}: only ${Math.round(from[3])} of ${high} high`);
      await tab.picture(join(made, `${name}-${theme}.png`), { x: from[0], y: from[1], width: from[2], height: high, scale: 1200 / from[2] });
      execFileSync("cwebp", ["-quiet", "-q", "82", "-resize", "1200", "0", join(made, `${name}-${theme}.png`), "-o", join(out, `${name}-${theme}.webp`)]);
      await tab.close();
    }
  }
  if (web.wrong.length) console.log("errors in the pages:", web.wrong);
} finally { e.stop(); web.close(); }
process.exit();
