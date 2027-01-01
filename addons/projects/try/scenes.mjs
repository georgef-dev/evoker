// Fills a throwaway Evoker, whose program sleeps, with made-up projects in every state a person can meet, and takes
// pictures of each screen beside Evoker's own. Usage: node try/scenes.mjs folder. With KEEP=1 it stays up.
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { browser } from "./browser.mjs";
import "../brief.js";

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HEADERS = { "content-type": "application/json", "x-evoker": "1" };

export const throwaway = async (port, chrome) => {
  const folder = mkdtempSync(`${tmpdir()}/projects-`);
  const addOn = `${folder}/add-on`;
  mkdirSync(addOn);
  for (const f of readdirSync(".").filter((x) => x !== ".git")) cpSync(f, `${addOn}/${f}`, { recursive: true });
  writeFileSync(`${addOn}/evoker.json`, JSON.stringify({ ...JSON.parse(readFileSync("evoker.json", "utf8")), program: { run: ["node", "-e", "0"], wakesOn: [] } }));
  const evoker = spawn("evoker", ["try", addOn, "--port", String(port), "--agent", "echo ok"], { env: { ...process.env, TMPDIR: folder }, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  const send = async (query) => {
    const r = await (await fetch(`${base}/graphql`, { method: "POST", body: JSON.stringify({ query }), headers: { ...HEADERS, "x-evoker-add-on": "projects" } })).json();
    if (r.errors) throw new Error(`${r.errors[0].message}\n${query.slice(0, 300)}`);
    return r.data;
  };
  for (let i = 0; i < 80; i++) if (await send("{ __typename }").catch(() => null)) break; else await wait(250);
  const database = new DatabaseSync(`${folder}/${readdirSync(folder).find((f) => f.startsWith(".tmp"))}/evoker.db`);
  database.exec("PRAGMA busy_timeout = 5000");
  const b = await browser(chrome);
  const theme = (name) => fetch(`${base}/own`, { method: "POST", headers: HEADERS, body: JSON.stringify({ do: "setTheme", theme: name }) });
  return { base, send, database, b, theme, stop: () => { evoker.kill(); b.close(); } };
};

const text = (s) => JSON.stringify(s);
export const maker = ({ send, database, agent = 1 }) => {
  const put = async (type, input) => (await send(`mutation { it: projects_put${type}(input: { ${input} }) { id } }`)).it.id;
  const at = (hours) => new Date(Date.now() - hours * 3600000).toISOString();
  const project = (name, more = "") => put("Project", `name: ${text(name)}, lead: ${agent}, atOnce: 2, repository: 1, paused: false, removed: false ${more}`);
  // Written past Evoker, so that no agent has to do it first.
  const work = (p, title, state, { cents = 40, answer = null, hours = 1, may = "READ", link = null, limit = 200 } = {}) => Number(database.prepare(`INSERT INTO work
    (title, ask, state, may, by, agent, repository, about_type, about, limit_cents, spent_cents, answer, created_at, started_at, ended_at, link) VALUES (?, 'x', ?, ?, 'add-on:projects', ?, ?, 'projects_Project', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(title, state, may, agent, may === "CHANGE" ? 1 : null, p, limit, cents, answer, at(hours), state === "WAITING" ? null : at(hours), ["DONE", "FAILED", "STOPPED"].includes(state) ? at(hours - 0.5) : null, link).lastInsertRowid);
  const objective = (p, words, cents, more = 'starts: "once"') => put("Objective", `project: ${p}, text: ${text(words)}, limitCents: ${cents}, removed: false, ${more}`);
  const run = async (o, state, { leading = [], features = [], hours = 5, ended = true, summary, understood, problem, before = 0, why = "once" } = {}) => put("Run",
    `objective: ${o}, state: "${state}", why: "${why}", key: "k${Math.random()}", startedAt: "${at(hours)}", ${ended ? `endedAt: "${at(hours - 1)}",` : ""} leading: [${leading}], features: [${features}], beforeCents: ${before}
     ${summary ? `, summary: ${text(summary)}` : ""} ${understood ? `, understood: ${text(understood)}` : ""} ${problem ? `, problem: ${text(problem)}` : ""}`);
  const feature = (o, title, w, { made, after = [], task = "Do it well, and say how to tell that it is done." } = {}) => put("Feature",
    `objective: ${o}, title: ${text(title)}, task: ${text(task)}, after: [${after}], work: ${w ?? null} ${made ? `, made: [${made.map((m) => `{ what: ${text(m.what)}, url: ${m.url ? text(m.url) : "null"} }`)}]` : ""}`);
  const track = (o, r, { earlier = [], next } = {}) => put("Track", `objective: ${o}, run: ${r ?? null}, earlier: [${earlier}] ${next ? `, nextAt: "${next}"` : ""}`);
  return { put, at, project, work, objective, run, feature, track };
};

// Everything, one of each kind.
export const fill = async (evoker) => {
  const m = maker(evoker);
  const { send, database, agent = 1 } = evoker;
  const ids = {};

  // Finished work with a history, like a real one.
  const c = ids.finished = await m.project("Parley", ', about: "A small chat app for the family. It runs on our own server."');
  const o1 = await m.objective(c, "A chat that works on every phone in the family.\n\nMessages arrive within a second. Pictures can be sent. Nobody needs an account anywhere else.", 2500);
  const answer = "The chat is there.\n\n- Messages arrive at once\n- Pictures up to **10 MB**\n\nI checked it with two browsers. See https://parley.example.com/status.";
  const f1 = await m.feature(o1, "Send and receive messages", await m.work(c, "Send and receive messages", "DONE", { cents: 412, answer, hours: 30, may: "CHANGE", link: "https://github.com/acme/parley/pull/3" }), { made: [{ what: "Parley, running", url: "https://parley.example.com" }] });
  const w2 = await m.work(c, "Send pictures", "DONE", { cents: 305, answer: "Pictures work.", hours: 27, may: "CHANGE", link: "https://github.com/acme/parley/pull/4" });
  const f2 = await m.feature(o1, "Send pictures", w2, { after: [f1], made: [{ what: "A command to clean up old pictures" }] });
  database.prepare("INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, 'how-to-run.pdf', 48213, ?)").run(w2, m.at(26));
  const r0 = await m.run(o1, "unmet", { leading: [await m.work(c, "Plan", "DONE", { cents: 55, hours: 60 })], hours: 60, summary: "The server was not there yet, so nothing could be put on it." });
  const r1 = await m.run(o1, "met", { leading: [await m.work(c, "Plan", "DONE", { cents: 60, hours: 31 }), await m.work(c, "Check", "DONE", { cents: 48, hours: 26 })], features: [f1, f2], hours: 31, before: 55,
    understood: "A web app that everybody opens on their phone. It is met when two phones can write to each other and send a picture.",
    summary: "**Parley works.** Two phones can write to each other and send pictures.\n\n1. Open https://parley.example.com\n2. Type a name\n\nOld pictures are kept for a year. Making them smaller could come next." });
  await m.track(o1, r1, { earlier: [r0] });
  Object.assign(ids, { talk: o1, sent: w2 });
  const o2 = await m.objective(c, "Look for security updates and put them in", 300, 'starts: "schedule", every: "week", time: "09:00", day: 1, zone: "Europe/Amsterdam"');
  const f3 = await m.feature(o2, "Update two packages", await m.work(c, "Update two packages", "DONE", { cents: 80, hours: 90, may: "CHANGE", answer: "Two packages are newer." }));
  const r3 = await m.run(o2, "met", { features: [f3], hours: 90, summary: "Two updates went in.", why: "schedule" });
  await m.track(o2, r3, { next: new Date(Date.now() + 3 * 86400000).toISOString() });

  // Running.
  const g = ids.running = await m.project("Garden planner", ', about: "Says what to sow and when"');
  const o4 = await m.objective(g, "A page that shows what to sow this month", 1500);
  const g1 = await m.feature(o4, "List of plants", await m.work(g, "List of plants", "DONE", { cents: 120, answer: "60 plants.", hours: 3 }));
  const g2 = await m.feature(o4, "Calendar for each month", await m.work(g, "Calendar for each month", "DONE", { cents: 95, answer: "Done.", hours: 2 }));
  const g3 = await m.feature(o4, "The page itself", await m.work(g, "The page itself", "WORKING", { cents: 30, hours: 0.2 }));
  const g4 = await m.feature(o4, "Print it on one sheet", null, { after: [g3] });
  ids.steered = o4;
  await m.track(o4, await m.run(o4, "going", { ended: false, features: [g1, g2, g3, g4], leading: [await m.work(g, "Plan", "DONE", { cents: 40, hours: 4 })], understood: "One page, made for a phone in the garden.", hours: 4 }));

  // Everything that can need the person.
  const s = ids.needs = await m.project("Bakery website");
  const o5 = await m.objective(s, "Customers can order bread", 500);
  const h1 = await m.feature(o5, "Order form", await m.work(s, "Order form", "DONE", { cents: 210, answer: "Works.", hours: 9 }));
  const h2 = await m.feature(o5, "Send a mail for each order", null);
  await m.track(o5, await m.run(o5, "limit", { leading: [await m.work(s, "Plan", "DONE", { cents: 240, hours: 10 })], features: [h1, h2], hours: 10 }));
  const o6 = await m.objective(s, "The shop is on the map", 400);
  const q = await m.work(s, "Plan: the map", "ASKING", { cents: 20, hours: 0.1 });
  database.prepare("INSERT INTO questions (work, by, text, choices, created_at) VALUES (?, 'agent:1', 'Which map should the shop be on: **the one by Google**, or the open one?', '[\"Google\",\"The open one\"]', ?)").run(q, m.at(0.05));
  await m.track(o6, await m.run(o6, "going", { ended: false, leading: [q], hours: 1 }));

  // Failed.
  const x = ids.failed = await m.project("Old photos");
  const o7 = await m.objective(x, "Sort the photos of the last ten years by place", 800);
  const i1 = await m.feature(o7, "Read where each photo was taken", await m.work(x, "Read places", "FAILED", { cents: 130, answer: "The folder with photos could not be opened.", hours: 20 }));
  await m.track(o7, await m.run(o7, "failed", { features: [i1], leading: [await m.work(x, "Plan", "DONE", { cents: 30, hours: 21 })], hours: 21, problem: "The lead ended without saying what comes next.\nThe folder with photos could not be opened." }));
  const place = await m.put("Place", 'owner: "a-company", name: "holiday", about: "x", state: "failed", problem: "a-company already has a repository called holiday on GitHub. Choose another name."');
  ids.place = await m.put("Project", `name: "Holiday house", lead: ${agent}, atOnce: 1, place: ${place}, paused: false, removed: false`);

  // Paused.
  const p = ids.paused = await m.put("Project", `name: "Newsletter", lead: ${agent}, atOnce: 3, repository: 1, paused: true, removed: false`);
  const o8 = await m.objective(p, "Write the letter of January", 600);
  const j1 = await m.feature(o8, "Collect what happened", await m.work(p, "Collect", "DONE", { cents: 70, answer: "Six stories.", hours: 48 }));
  await m.track(o8, await m.run(o8, "going", { ended: false, features: [j1, await m.feature(o8, "Write it", null, { after: [j1] })], hours: 49 }));

  // Only answers, with long names, and nothing yet.
  const l = ids.long = await m.put("Project", `name: "A very long name for a project that somebody really gave, with Donaudampfschifffahrtsgesellschaft", about: "Compares", lead: ${agent}, atOnce: 1, paused: false, removed: false`);
  const o9 = await m.objective(l, "Find out which of the forty electric bicycles that were tested this year is best for somebody who is two metres tall and rides twenty kilometres every day in the rain", 900);
  const k1 = await m.feature(o9, "Compare the forty bicycles by frame size, range, weight and price, in one table", await m.work(l, "Compare", "DONE", { cents: 333, hours: 12, answer: "| Bicycle | Range | Price |\n| --- | --- | --- |\n| Longrider_with_a_long_name_XL | 120 km | $2,900 |\n| Tall One | 95 km | $2,400 |\n\nThe **Longrider** is best." }));
  await m.track(o9, await m.run(o9, "met", { features: [k1], hours: 13, summary: "The Longrider XL is best: the frame is large enough, and it goes 120 km." }));
  ids.empty = await m.project("Something new");
  await send("{ __typename }");
  return ids;
};

// What the finished one knows, and what was said to its lead. Older versions cannot keep that.
export const know = async (evoker, { finished, talk, sent }) => {
  const m = maker(evoker);
  const { database } = evoker;
  const picture = Number(database.prepare("INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, 'chat-on-a-phone.png', 91213, ?)").run(sent, m.at(26)).lastInsertRowid);
  const other = Number(database.prepare("INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, 'chat-on-a-computer.png', 191213, ?)").run(sent, m.at(26)).lastInsertRowid);
  const noted = (kind, words, more = "") => m.put("Note", `project: ${finished}, kind: "${kind}", text: ${text(words)}, at: "${m.at(20)}" ${more || ', by: "person"'}`);
  await noted("decided", "Nobody needs an account");
  await noted("decided", "Pictures are kept for a year", ', by: "lead", words: "keep them a year, that is enough", from: "later, about “A chat that works on every phone in the family.”"');
  await noted("look", "Round bubbles, green for your own", `, by: "lead", words: "Love the green one", from: "when asked: Which of the two?", pictures: [${picture}]`);
  await noted("open", "Pictures are not made smaller: an agent chose this", ', by: "agent"');
  await noted("decided", "Pictures are kept for ever", ', by: "person", over: "Replaced: Pictures are kept for a year"');
  await m.put("Addition", `objective: ${talk}, text: "Can the bubbles be a bit larger on a phone?", at: "${m.at(25)}", by: "person", heard: ${await m.work(finished, "More", "DONE", { cents: 30, hours: 25, answer: "They are larger now, and still fit on a small phone." })}`);
  return { picture, other };
};

// Ideas: projects that were not started, with a brief of every length. Older versions do not know of them.
export const dream = async (evoker) => {
  const m = maker(evoker);
  const idea = async (name, about, wish) => {
    const p = await m.put("Project", `name: ${text(name)}, ${about ? `about: ${text(about)},` : ""} lead: ${evoker.agent === undefined ? 1 : evoker.agent}, atOnce: 2, paused: false, removed: false`);
    await m.put("Idea", `project: ${p}, at: "${m.at(30)}" ${wish ? `, wish: "${m.at(0.2)}"` : ""}`);
    return p;
  };
  const chapters = ["Who it is for", "The beds", "What it asks each week", "Trading seeds", "What it must never do", "Later, perhaps"];
  const long = `# A garden that neighbours share\n\nEverybody in the street gets a bed. The app says **who waters today**, and nothing more than that on its first screen.\n\n- No accounts: a name and a bed number are enough\n- It works in the sun, so large and dark letters\n- *Nobody* is ever blamed for a dry plant\n\n${chapters.map((c) => `## ${c}\n\n${"The first years taught us that people help when the question is small. One thing to do, and a button that says it is done. ".repeat(4)}\n\n| Month | Beds | Hours |\n| --- | --- | --- |\n| May | 12 | 9 |\n| June | 14 | 11 |\n\n1. Ask one person\n2. Ask the next when nobody says yes`).join("\n\n")}`;
  const ids = { ideaLong: await idea("Shared garden", long), ideaAsked: await idea("Bird table", "A table for the small birds, with a roof.\n\nIt matters that pigeons cannot reach the food.", true), ideaEmpty: await idea("Something with maps", null) };
  await m.objective(ids.ideaAsked, "Find out which roof keeps pigeons away", 1000);
  await m.put("OldBrief", `project: ${ids.ideaAsked}, text: "A table for birds.", by: "person", at: "${m.at(3)}", became: ${text(globalThis.briefs.mark("A table for the small birds, with a roof.\n\nIt matters that pigeons cannot reach the food."))}`);
  return ids;
};

// A chat about an objective, with something of each kind in it.
export const speak = async (evoker, { steered, running }) => {
  const m = maker(evoker);
  const { send, database } = evoker;
  const chat = (await send(`mutation { openThread(input: { about: { type: "projects_Objective", id: ${steered} }, title: "A page that shows what to sow this month", page: "/objective/${steered}",
    before: [{ mine: true, text: "A page that shows what to sow this month", at: "${m.at(4.2)}" }] }) { id } }`)).openThread.id;
  const say = (by, words, hours, { did = [], from = 0 } = {}) => database.prepare("INSERT INTO messages (by, text, thread, from_chat, did, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(by, words, chat, from, JSON.stringify(did), m.at(hours));
  const works = database.prepare("SELECT id, title FROM work WHERE about = ? ORDER BY id").all(running);
  database.prepare("UPDATE work SET thread = ? WHERE about = ?").run(chat, running);
  const plan = works.find((w) => w.title === "Plan").id;
  database.prepare("UPDATE work SET says = 1 WHERE id = ?").run(plan);
  say(`work:${plan}`, "I split it in four: the plants, the calendar, the page and a sheet to print. The plants come first.", 3.9);
  say("person:1", "Leave out what does not grow outside here", 3.2, { from: 1 });
  say("lead", "Good, only what grows outside. The agent for the plants hears it now and goes on with what it has.", 3.1, { did: [{ text: "Told “List of plants”", open: null }, { text: "Noted under Decided", open: null }] });
  const page = works.find((w) => w.title === "The page itself").id;
  database.prepare("INSERT INTO questions (work, by, text, choices, thread, created_at) VALUES (?, 'agent:1', 'Should it begin with this month, or with today?', '[\"This month\",\"Today\"]', ?, ?)").run(page, chat, m.at(0.05));
  return chat;
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const [folder = "pictures", only] = process.argv.slice(2);
  mkdirSync(folder, { recursive: true });
  const evoker = await throwaway(8330, 9530);
  const { base, b, theme } = evoker;
  const page = (path) => `${base}/#/add-on/projects${path}`;
  let queue = [];
  const looks = (name, url, ready = () => {}, height = 1100) => { if (!only || name.startsWith(only)) queue.push({ name, url, ready, height }); };
  // Everything asked for so far. The theme is one for the whole Evoker, so first all in the dark, then all in the light.
  const take = async () => {
    for (const dark of [true, false]) {
      await theme(dark ? "dark" : "light");
      const todo = queue.flatMap((q) => [1280, 390].map((width) => ({ ...q, width })));
      await Promise.all(Array.from({ length: 5 }, async () => {
        for (let q; (q = todo.shift());) {
          const p = await b.open(q.url, { width: q.width, height: q.height, dark, apart: true });
          await wait(900);
          await q.ready(p);
          await wait(300);
          await p.picture(`${folder}/${q.name}-${q.width}-${dark ? "dark" : "light"}.png`);
          if (q.url.includes("add-on") && await p.ask("[...document.querySelectorAll('.panel')].some((x) => !x.innerText.trim())")) console.log(`EMPTY BOX: ${q.name} ${q.width}`);
          if (q.url.includes("add-on") && await p.wide() > 0) console.log(`SCROLLS SIDEWAYS: ${q.name} ${q.width}`);
          await p.close();
        }
      }));
    }
    queue = [];
  };
  try {
    looks("none", page("/"));
    looks("card-none", `${base}/`, undefined, 800);
    await take();
    const ids = await fill(evoker);
    const { talk, sent, steered, ...projects } = ids;
    await know(evoker, ids);
    await speak(evoker, ids);
    Object.assign(projects, await dream(evoker));
    console.log(ids);
    if (process.env.KEEP) { await new Promise(() => {}); }
    looks("list", page("/"), undefined, 1300);
    looks("card", `${base}/`, undefined, 800);
    for (const [name, id] of Object.entries(projects)) looks(name, page(`/project/${id}`), undefined, 1500);
    looks("objective", page(`/objective/${steered}`));
    looks("objective-page", page(`/objective/${steered}`), (p) => p.run("document.querySelectorAll('.beside input')[1].click()"));
    looks("objective-ended", page(`/objective/${talk}`), undefined, 1500);
    const unfoldAll = (p) => p.ask("document.querySelectorAll('details').forEach((d) => { d.open = true; })");
    looks("finished-open", page(`/project/${ids.finished}`), unfoldAll, 4200);
    looks("brief-edit", page(`/project/${projects.ideaLong}`), (p) => p.press("Edit"));
    looks("brief-started", page(`/project/${ids.finished}`), (p) => p.click("[data-key=brief-all] > summary"));
    looks("brief-start", page(`/project/${projects.ideaLong}`), (p) => p.press("Start project"));
    looks("form-idea", page("/new"), (p) => p.fill("Name", "A bakery"), 1000);
    looks("form-project", page("/new"), async (p) => { await p.fill("Name", "A bakery"); await p.pick("Start it now"); await p.fill("Under which owner", "a-company"); await unfoldAll(p); }, 1300);
    looks("form-objective", page(`/project/${ids.empty}`), async (p) => { await p.press("Add objective"); await p.fill("When", "schedule"); }, 1300);
    looks("remove", page(`/project/${ids.empty}`), async (p) => { await unfoldAll(p); await p.press("Remove"); }, 1300);
    looks("agents", `${base}/#/agents`);
    looks("settings", `${base}/#/settings`, undefined, 1500);
    await take();
    if (b.wrong.length) console.log("ERRORS", b.wrong);
  } catch (error) { console.log(error, b.wrong); } finally { evoker.stop(); }
}
