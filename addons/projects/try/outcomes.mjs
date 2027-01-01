// Checks where a project's work goes and what it shows of it, on the pages themselves. GitHub only
// pretends in `evoker try`, so nothing real is made. All of it, side by side: node try/outcomes.mjs. One part: node try/outcomes.mjs repositories
// With PICTURES=folder it keeps pictures of the screens.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { browser } from "./browser.mjs";
import { dream, fill, know, maker } from "./scenes.mjs";
import { FOUND, RULES, another, keeper } from "./checks.mjs";
import "../checks.js";

// Older versions of Projects, by their commits. They are not in this repository: BEFORE is a folder with one that has them.
const LEFT_OUT = new Error("no BEFORE");
const archive = (version) => {
  if (!process.env.BEFORE) throw LEFT_OUT;
  return execFileSync("git", ["-C", process.env.BEFORE, "archive", version], { maxBuffer: 1e8 });
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (what, ok, more = "") => { console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : ` ${more}`}`); if (!ok) failed++; };
const until = async (what, f, ms = 40000) => {
  for (const stop = Date.now() + ms; Date.now() < stop; await wait(250)) { const r = await f().catch(() => null); if (r) return r; }
  throw new Error(`not in time: ${what}`);
};
const pictures = process.env.PICTURES;
if (pictures) mkdirSync(pictures, { recursive: true });
const HEADERS = { "content-type": "application/json", "x-evoker": "1" };
const api = (base, headers = {}) => async (query) => {
  const r = await (await fetch(`${base}/graphql`, { method: "POST", body: JSON.stringify({ query }), headers: { ...HEADERS, "x-evoker-add-on": "projects", ...headers } })).json();
  if (r.errors) throw new Error(r.errors[0].message);
  return r.data;
};
const everyLook = async (b, url, name, ready, height = 1000) => {
  for (const dark of [true, false]) {
    await fetch(`${new URL(url).origin}/own`, { method: "POST", headers: HEADERS, body: JSON.stringify({ do: "setTheme", theme: dark ? "dark" : "light" }) });
    await Promise.all([1280, 390].map(async (width) => {
      const p = await b.open(url, { width, height, dark, apart: true });
      await ready(p);
      await wait(400);
      check(`${name} does not scroll sideways, ${width} ${dark ? "dark" : "light"}`, await p.wide() <= 0);
      if (pictures) await p.picture(`${pictures}/${name}-${width}-${dark ? "dark" : "light"}.png`);
      await p.close();
    }));
  }
};
const copyOf = (folder) => {
  mkdirSync(folder);
  for (const f of readdirSync(".").filter((x) => x !== ".git")) cpSync(f, `${folder}/${f}`, { recursive: true });
  return folder;
};

const trying = (test, asleep = false) => async (n) => {
  const port = 8150 + n;
  const base = `http://127.0.0.1:${port}`;
  const folder = mkdtempSync(`${tmpdir()}/projects-`);
  // With `asleep`, Evoker never runs the program, so that the test can do it.
  const addOn = asleep ? copyOf(`${folder}/add-on`) : ".";
  if (asleep) writeFileSync(`${addOn}/evoker.json`, JSON.stringify({ ...JSON.parse(readFileSync("evoker.json", "utf8")), program: { run: ["node", "-e", "0"], wakesOn: [] } }));
  const evoker = spawn("evoker", ["try", addOn, "--port", String(port), "--agent", `node ${process.cwd()}/try/pretend.mjs`],
    { env: { ...process.env, TRY_PORT: String(port), TMPDIR: folder }, stdio: "ignore" });
  const b = await browser(9350 + n);
  const send = api(base);
  try {
    await until("evoker is up", () => send("{ __typename }"));
    const project = async (name) => (await send("{ projects_projects(first: 50) { nodes { id name repository { id name url } place { id owner name about state url problem triedAt } } } }")).projects_projects.nodes.filter((p) => p.name === name);
    const repositories = async () => (await send("{ repositories(first: 50) { nodes { id name url } } }")).repositories.nodes;
    let before; // A browser keeps only a few connections to one place, and each page of Evoker holds one.
    const form = async (name) => {
      await before?.close();
      const p = await b.open(`${base}/#/add-on/projects/`);
      await p.press("New project");
      await p.fill("Name", name);
      await p.pick("Start it now");
      before = p;
      return p;
    };
    const database = () => new DatabaseSync(`${folder}/${readdirSync(folder).find((f) => f.startsWith(".tmp"))}/evoker.db`);
    await test({ b, base, folder, send, project, repositories, form, database });
    check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
  } finally { evoker.kill(); b.close(); }
};

// The first version is 5c18b1d. The second, 960019f, made repositories itself and waited for the person to bring them in.
const updating = (version, test) => async (n) => {
  const second = version === "960019f";
  const base = `http://127.0.0.1:${8150 + n}`;
  const folder = mkdtempSync(`${tmpdir()}/projects-`);
  const [old, fresh, data] = ["old", "new", "data"].map((f) => `${folder}/${f}`);
  mkdirSync(old);
  execFileSync("tar", ["x", "-C", old], { input: archive(version) });
  copyOf(fresh);
  // This is an Evoker of its own, but it brings real agents, and those cost money. So three things keep them away: they
  // are paused, what it would run in their place only writes down that it was called, and its home holds no sign-in.
  const [bin, home, called] = ["bin", "home", "called"].map((f) => `${folder}/${f}`);
  mkdirSync(bin);
  mkdirSync(home);
  for (const name of ["claude", "codex"]) writeFileSync(`${bin}/${name}`, `#!/bin/sh\necho "${name} $*" >> ${called}\nexit 1\n`, { mode: 0o755 });
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(EVOKER_SOCKET|CLAUDE|ANTHROPIC|OPENAI|CODEX)/.test(name)));
  Object.assign(env, { HOME: home, PATH: `${bin}:${env.PATH}` });
  const evoker = (...args) => execFileSync("evoker", ["--data", data, ...args], { env, encoding: "utf8" });
  const serve = spawn("evoker", ["--data", data, "serve", "--listen", base.slice(7)], { env, stdio: "ignore" });
  const b = await browser(9350 + n);
  try {
    await until("evoker is up", () => fetch(base));
    const agents = new DatabaseSync(`${data}/evoker.db`);
    agents.exec("PRAGMA busy_timeout = 5000");
    agents.exec("UPDATE agents SET paused_until = '2099-01-01T00:00:00Z'");
    const invited = evoker("invite", "tester").match(/https?:\S+/)[0];
    const p = await b.open(base + new URL(invited).pathname + new URL(invited).search + new URL(invited).hash);
    await p.run("document.querySelector('form').submit()");
    await wait(2000);
    const own = (path, body, more = {}) => p.run(`fetch(${JSON.stringify(path)}, { method: "POST", headers: ${JSON.stringify({ ...HEADERS, ...more })}, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.json())`);
    const send = async (query, addOn = true) => {
      const r = await own("/graphql", { query }, addOn ? { "x-evoker-add-on": "projects" } : {});
      if (r.errors || !r.data) throw new Error(JSON.stringify(r));
      return r.data;
    };
    const yes = async () => {
      const { questions } = await send("{ questions(first: 5) { nodes { id text choices answer } } }", false);
      const q = questions.nodes.find((x) => x.answer === null);
      await own("/own", { do: "answer", question: Number(q.id), answer: q.choices[0] });
      return q.text;
    };
    if (test) return await test({ b, base, folder, data, old, fresh, send, evoker, yes });
    evoker("offer", old);
    await yes();
    await until("the old one is there", () => send("{ projects_projects(first: 1) { nodes { id } } }"));
    const put = async (type, input) => (await send(`mutation { it: projects_put${type}(input: { ${input} }) { id } }`)).it.id;
    const shop = await put("Project", 'name: "Old shop", about: "Sells bread", atOnce: 3, repository: 1, paused: true, removed: false');
    const talk = await put("Project", 'name: "Old answers", atOnce: 1, paused: true, removed: false');
    const o = await put("Objective", `project: ${shop}, text: "Open the shop", limitCents: 700, removed: false, starts: "schedule", every: "week", time: "09:00", day: 1, zone: "UTC"`);
    const work = [];
    for (const name of ["The till", "The door"]) work.push((await send(`mutation { it: startWork(input: { title: "${name}", ask: "x", may: CHANGE, repository: 1, limitCents: 50 }) { id } }`)).it.id);
    const d = new DatabaseSync(`${data}/evoker.db`);
    d.exec("PRAGMA busy_timeout = 5000");
    for (const id of work) d.exec(`UPDATE work SET state = 'DONE', answer = 'It is at https://example.com/${id}', spent_cents = 40, started_at = created_at, ended_at = created_at WHERE id = ${id}`);
    const f = [];
    for (const [i, name] of ["The till", "The door"].entries()) f.push(await put("Feature", `objective: ${o}, title: "${name}", task: "Do it", after: [], work: ${work[i]}`));
    const time = '"2026-12-01T09:00:00Z"';
    const runs = [];
    for (const i of [0, 1]) runs.push(await put("Run", `objective: ${o}, state: "met", why: "schedule", key: "k${i}", startedAt: ${time}, endedAt: ${time}, summary: "Run ${i} went well", leading: [], features: [${f[i]}], beforeCents: 0`));
    // The program makes one as soon as it sees the objective. Two of them would hide each other.
    const t = await until("its track", async () => (await send("{ projects_tracks(first: 5) { nodes { id } } }")).projects_tracks.nodes[0]?.id, 8000).catch(() => null);
    const track = `objective: ${o}, run: ${runs[1]}, earlier: [${runs[0]}]`;
    if (t) await send(`mutation { projects_putTrack(id: ${t}, input: { ${track} }) { id } }`); else await put("Track", track);
    const places = {};
    if (second) {
      // In every state that version could leave a new repository in. "here" was brought in, but not yet noticed.
      const here = (await send('mutation { it: newRepository(name: "here", about: "x") }')).it;
      d.exec(`INSERT INTO remotes (repository, url, branch, sends, fetched_at, error) VALUES (${here}, 'https://github.com/acme/here', 'main', 'PUSH', NULL, NULL)`);
      await put("Account", 'login: "me", orgs: ["acme"], checkedAt: ' + time);
      for (const [name, state, url] of [["waiting", "made"], ["here", "made"], ["wanted", "failed"], ["unsure", "unsure"], ["failed", "failed"]]) {
        const place = await put("Place", `owner: "acme", name: "${name}", about: "x", state: "${state}", triedAt: ${time}, problem: "Projects has no key for GitHub. Give one in Evoker's Settings, under Projects, then try again." ${state === "made" ? `, url: "https://github.com/acme/${name}"` : ""}`);
        places[name] = await put("Project", `name: "${name}", lead: null, atOnce: 1, place: ${place}, paused: true, removed: false`);
      }
    }
    const all = `{ projects_projects(first: 19) { nodes { id name about atOnce paused removed repository { id } } } projects_objectives(first: 9) { nodes { id text limitCents starts every time day zone project { id } } }
      projects_features(first: 9) { nodes { id title task ${second ? "made" : ""} work { id state answer } } } projects_runs(first: 9) { nodes { id state key summary features { id } } } projects_tracks(first: 9) { nodes { id run { id } earlier { id } } } }`;
    const before = JSON.stringify(await send(all));
    // The one that was in Evoker already may have got its repository by now, as it should.
    const same = (x) => JSON.stringify({ ...x, projects_projects: x.projects_projects.nodes.filter((p) => p.name !== "here") });

    evoker("offer", fresh);
    const text = await yes();
    check("the person is asked for the right to make repositories, and none to reach the internet", /make/.test(text) && /repositor/.test(text) && !text.includes("api.github.com"), text);
    await until("the new one is there", () => send("{ owners { name } }"));
    if ((await send("{ owners { name } }")).owners) throw new Error("GitHub is really connected here, so this test must not go on.");
    check("everything stored is as it was", same(await send(all)) === same(JSON.parse(before)), `${before}\n${JSON.stringify(await send(all))}`);
    const q = await b.open(`${base}/#/add-on/projects/project/${shop}`);
    await q.says("Run 1 went well");
    await q.says("What it made");
    const said = await q.text();
    check("an old project shows its repository", said.includes("Only in Evoker, so it has no web address"), said);
    const inside = await b.open(`${base}/#/add-on/projects/objective/${o}`, { apart: false });
    await inside.says("Run 1 went well");
    check("the address in an old answer can be opened", (await inside.ask("[...document.querySelectorAll('[data-key^=feature] a')].map((a) => a.href).join()")) === `https://example.com/${work[1]}`);
    await inside.close();
    if (pictures) await q.picture(`${pictures}/old-project-${version}.png`);
    await q.press("Go on");
    await until("the program works on the old things", async () => (await send(`{ projects_tracks(first: 5) { nodes { nextAt } } }`)).projects_tracks.nodes[0].nextAt);
    const it = await until("it goes on", async () => { const p = (await send(`{ it: projects_project(id: ${shop}) { paused repository { id } } }`)).it; return !p.paused && p; });
    check("an old project can go on, and keeps its repository", !it.paused && it.repository.id === "1");
    const a = await b.open(`${base}/#/add-on/projects/project/${talk}`);
    await a.says("no repository yet"); // It never had an objective, so it is an idea now.
    check("an old project without a repository stays that way", !(await a.ask("Boolean(document.querySelector('[data-key=needs]'))")));
    if (second) {
      const now = async (name) => (await send(`{ it: projects_project(id: ${places[name]}) { repository { url } place { state problem } } }`)).it;
      await until("the new version has looked at them all", async () => !/key/.test((await now("wanted")).place.problem) && !/key/.test((await now("failed")).place.problem));
      await wait(1500);
      // Only now, or the old version could still try to make this one itself. Something else then wakes the program.
      d.exec("UPDATE rows SET value = json_set(value, '$.state', 'wanted') WHERE type = 'projects_Place' AND value ->> 'name' = 'wanted'");
      await put("Ask", `owner: "x", name: "x", askedAt: ${time}`);
      const is = (name, state) => until(`${name} is ${state}`, async () => { const x = await now(name); return x.place.state === state && x; }, 20000);
      await is("here", "made");
      check("one brought in before the update is found by its address", (await until("it has it", async () => (await now("here")).repository)).url === "https://github.com/acme/here");
      check("one that waited to be brought in says why, and can go on", (await is("waiting", "failed")).place.problem.includes("Evoker is not connected to it"));
      check("one that was still wanted is asked of Evoker", (await is("wanted", "failed")).place.problem.includes("Sign in to GitHub in Evoker's Settings"), JSON.stringify(await now("wanted")));
      check("nobody is told to give a key any more", (await until("the text is new", async () => { const { place } = await now("failed"); return !/key/.test(place.problem) && place; })).state === "failed");
      await is("unsure", "unsure");
      const w = await b.open(`${base}/#/add-on/projects/project/${places.waiting}`);
      await w.says("Evoker is not connected to it");
      if (pictures) await w.picture(`${pictures}/waited-before.png`);
      await w.fill("Under which owner", "~here");
      await w.press("Try again");
      await w.says("Only in Evoker, so it has no web address");
      check("and then goes on with another", (await now("waiting")).repository !== null);
      const c = await b.open(`${base}/#/add-on/projects/project/${places.unsure}`);
      await c.press("Try again");
      await until("it is asked", async () => /not connected to Evoker/.test((await now("unsure")).place.problem));
      check("one that was not clear can be tried again", true);
      await Promise.all([w, c].map((x) => x.close()));
    }
    const c = await b.open(`${base}/#/add-on/projects/`);
    await c.press("New project");
    await c.pick("Start it now");
    await c.says("GitHub is not connected to Evoker yet.");
    check("without GitHub it says how to connect GitHub, and Evoker itself can still be chosen", (await c.field("Under which owner")).options.join() === "Choose…,None: keep it only in Evoker");
    if (pictures) await c.picture(`${pictures}/no-github.png`);
    check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
  } finally {
    serve.kill();
    b.close();
    const ran = existsSync(called) ? readFileSync(called, "utf8").split("\n").filter((x) => x && !/--version|status/.test(x)) : [];
    check("no agent was called, so nothing was spent", !ran.length, ran.map((x) => x.slice(0, 200)).join("\n"));
  }
};

// The question that Evoker itself asks, on its first screen, answered there as a person does.
const ON_SCREEN = (words) => `(async () => { for (let i = 0; i < 80; i++) { if (document.body?.innerText.includes(${JSON.stringify(words)})) return true; await new Promise((r) => setTimeout(r, 100)); } return false; })()`;
const PRESS = (word) => `(async () => { for (let i = 0; i < 80; i++) { const b = [...document.querySelectorAll("a, button")].find((x) => x.innerText.trim() === ${JSON.stringify(word)}); if (b) { b.click(); return true; } await new Promise((r) => setTimeout(r, 100)); } throw new Error("there is no " + ${JSON.stringify(word)}); })()`;
const answer = async (b, base, about, word, then) => {
  const p = await b.open(`${base}/`, { apart: true });
  const asked = await p.run(ON_SCREEN(`${about}?`));
  await p.run(PRESS(word));
  const said = !then || await p.run(ON_SCREEN(then));
  await wait(300);
  await p.close();
  return asked && said;
};
const own = (base) => async (query) => (await (await fetch(`${base}/graphql`, { method: "POST", headers: HEADERS, body: JSON.stringify({ query }) })).json()).data;
const openQuestions = async (base) => (await own(base)("{ questions(first: 50) { nodes { id text answer } } }")).questions.nodes.filter((q) => q.answer === null);

const parts = {
// With "Let me try it first", a change that is done waits for the person: the page says so, and lets them try it and put it in.
waiting: trying(async ({ b, base, send, database }) => {
  const project = (await send('mutation { it: projects_putProject(input: { name: "Shown first", lead: 1, atOnce: 1, repository: 1, paused: false, removed: false }) { id } }')).it.id;
  const objective = (await send(`mutation { it: projects_putObjective(input: { project: ${project}, text: "A bell", limitCents: 500, removed: false, starts: "once" }) { id } }`)).it.id;
  const d = database();
  d.exec("PRAGMA busy_timeout = 5000");
  const holds = () => d.prepare("SELECT hold FROM rules WHERE thing = ?").get(project)?.hold;
  await until("it has its rule", async () => holds() !== undefined);
  check("a change does not wait unless the person wants it", holds() === 0);
  const p = await b.open(`${base}/#/add-on/projects/project/${project}`, { width: 390, height: 1800 });
  await p.says("Settings");
  await until("the setting", async () => (await p.field("Before a change goes in")) || p.ask("[...document.querySelectorAll('summary')].forEach((s) => s.click())").then(() => null));
  await p.fill("Before a change goes in", "wait");
  await until("the rule follows", async () => holds() === 1);
  check("the setting has changes wait for the person", true);
  const done = await until("a feature is done", async () => d.prepare("SELECT w.id, w.title FROM work w JOIN rows r ON r.type = 'projects_Feature' WHERE w.state = 'DONE' AND w.title LIKE '%Feature 1%' LIMIT 1").get());
  d.prepare("UPDATE work SET state = 'HELD', stage = 'HOLD', ended_at = NULL WHERE id = ?").run(done.id);
  await p.close();
  const q = await b.open(`${base}/#/add-on/projects/project/${project}`, { width: 390, height: 1400 });
  await q.says("is done, and waits for your yes.");
  check("the project says that something is there to try", (await q.text()).includes("Something for you to try"));
  if (pictures) await q.picture(`${pictures}/waiting.png`);
  await q.press("Try it");
  await until("the app page", async () => (await q.run("location.hash")).startsWith(`#/app/1/change/${done.id}`));
  check("and Try it opens that change", true);
  const r = await b.open(`${base}/#/add-on/projects/objective/${objective}`, { width: 1280 });
  await r.says("Approve");
  check("what there is to know is beside it", (await r.ask("[...document.querySelectorAll('.approval dt')].map((x) => x.textContent).join()")) === "Changes,Checked,Goes");
  await r.press("Approve");
  await until("it goes in", async () => d.prepare("SELECT stage FROM work WHERE id = ?").get(done.id).stage !== "HOLD");
  check("and Approve lets it go in", true);
}),
// A repository that is only in Evoker, from the page of the project all the way onto GitHub, and what can go wrong.
github: trying(async ({ b, base, send, repositories }) => {
  const repository = async (name) => (await send(`mutation { it: newRepository(name: "${name}", about: "x") }`)).it;
  const make = async (name, repository, more = "") => (await send(`mutation { it: projects_putProject(input: { name: "${name}", lead: 1, atOnce: 1, repository: ${repository}, paused: false, removed: false ${more} }) { id } }`)).it.id;
  const url = async (id) => (await repositories()).find((r) => r.id === id).url;
  const asks = async () => (await send("{ projects_asks(first: 9) { nodes { owner name closed repository { id } } } }")).projects_asks.nodes;
  const [blog, watch] = [await repository("blog"), await repository("watched")];
  const id = await make("Blog", blog);
  // Something that would start, and cost money, on each change in it.
  const other = await make("Watcher", watch);
  await wait(3000); // Being made is a change as well. The program hears of that first.
  const o = (await send(`mutation { it: projects_putObjective(input: { project: ${other}, text: "Look with 1 features", limitCents: 200, removed: false, starts: "repository", repository: ${blog} }) { id } }`)).it.id;
  const p = await b.open(`${base}/#/add-on/projects/project/${id}`);
  await p.says("Only in Evoker, so it has no web address yet.");
  check("where the repository is can be seen without unfolding or scrolling", await p.ask("(() => { const r = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Only in Evoker').getBoundingClientRect(); return !document.querySelector('details[open]') && r.bottom < innerHeight; })()"));
  await p.click("#put-on-github");
  await until("the owners", async () => (await p.field("Under which owner")).options.includes("a-company"));
  const owner = await p.field("Under which owner");
  check("the owners are offered and none is chosen, and it cannot be kept where it is there", owner.value === "" && owner.options.join() === "Choose…,you (your own account),a-company,refuses,Another organisation…", owner.options.join());
  check("the name is filled in", (await p.field("What it is called on GitHub")).value === "blog");
  await everyLook(b, `${base}/#/add-on/projects/project/${id}`, "put-form", async (q) => { await q.press("Put it on GitHub"); await q.fill("Under which owner", "a-company"); });
  await p.press("Ask to put it there");
  await wait(600);
  check("without an owner nothing is asked", !(await openQuestions(base)).length && !(await asks()).length);

  await p.fill("Under which owner", "refuses");
  const pressTwice = `(() => { const x = [...document.querySelectorAll("button")].find((x) => x.textContent === "Ask to put it there"); x.click(); x.click(); x.form.requestSubmit(); })()`;
  await p.ask(pressTwice);
  await p.says("Waits for your yes");
  await wait(500);
  const all = async () => (await own(base)("{ questions(first: 50) { nodes { id } } }")).questions.nodes.length;
  check("pressed twice, it is asked once", await all() === 1 && (await asks()).length === 1);
  check("Evoker says at the top of the same screen that it asks, by the words the page uses", await p.run(ON_SCREEN("A question for you")));
  check("an owner that refuses is told there, and the page still offers to ask again", await answer(b, base, "refuses/blog", "Yes", "GitHub does not let you") && (await p.text()).includes("told you there that it did not work, ask again") && !(await url(blog)));
  await everyLook(b, `${base}/#/add-on/projects/project/${id}`, "waits", (q) => q.says("Waits for your yes"));

  await p.press("Ask again");
  await until("the owner is kept", async () => (await p.field("Under which owner")).value === "refuses");
  await p.fill("Under which owner", "you");
  await p.press("Ask to put it there");
  await p.says("you/blog");
  check("asking again takes the place of the question before", (await openQuestions(base)).length === 1 && (await openQuestions(base))[0].text.includes("you/blog") && (await asks()).length === 1);
  await answer(b, base, "you/blog", "No");
  await until("it is answered", async () => !(await openQuestions(base)).length);
  check("after a no nothing is on GitHub, and it can be asked again", !(await url(blog)) && await p.ask("Boolean(document.querySelector('#put-on-github'))"));
  await p.press("Leave it in Evoker");
  await p.says("Only in Evoker, so it has no web address yet.");
  const again = await b.open(`${base}/#/add-on/projects/project/${id}`);
  await again.says("Only in Evoker, so it has no web address yet.");
  await again.close();
  check("or it can be left as it was, also when the page is opened anew", true);

  // A name the person typed that Evoker refuses, and one that is in use.
  await p.ask(`(() => { const ask = evoker.ask; evoker.ask = (q, v) => (q.includes("putOnGithub") && !window.once ? (window.once = 1, ask(q, { ...v, name: "no name" })) : ask(q, v)); })()`);
  await p.press("Put it on GitHub");
  await p.fill("Under which owner", "~other");
  await p.fill("Which organisation", "typed-one");
  await p.press("Ask to put it there");
  await p.says("is no name for a repository on GitHub");
  check("what Evoker refuses is said beside the button, and is not shown as waiting", (await asks()).every((a) => a.closed));
  await p.press("Ask to put it there");
  await p.says("to go to typed-one/blog");
  await answer(b, base, "typed-one/blog", "Yes");
  await p.until("document.querySelector('[data-key=repository] a')?.href === 'https://github.com/typed-one/blog'");
  check("after a yes the link comes by itself, under a typed owner", !(await p.text()).includes("Waits for your yes"));
  await until("the program knew", async () => !(await asks()).length);
  await wait(2500);
  const begun = (await send("{ projects_tracks(first: 9) { nodes { objective { id } run { why key } } } }")).projects_tracks.nodes.find((t) => t.objective.id === o).run;
  check("going on GitHub is no change that starts an objective", !begun, JSON.stringify(begun));
  const w = await b.open(`${base}/#/add-on/projects/project/${other}`);
  await w.says("A change here starts: Look with 1 features");
  check("a repository that only starts an objective is shown as that, with its link", await w.ask("document.querySelector('[data-key^=watched-] a').href === 'https://github.com/typed-one/blog'"));
  await everyLook(b, `${base}/#/add-on/projects/project/${other}`, "watched", (q) => q.says("A change here starts"));
  await w.press("Put it on GitHub");
  await w.fill("Under which owner", "~other");
  await w.fill("Which organisation", "typed-one");
  await w.fill("What it is called on GitHub", "blog");
  await w.press("Ask to put it there");
  await w.says("typed-one already has a repository called blog on GitHub. Choose another name.");
  check("a name that Evoker knows to be taken is said before it asks", !(await openQuestions(base)).length);
  await w.press("Cancel");

  // Configure: what Evoker tells of it, and another one.
  await w.close();
  await p.press("Configure");
  await p.says("How changes are sent");
  check("it says where in Evoker that is changed", (await p.text()).includes("under “What you’ve made”"));
  await everyLook(b, `${base}/#/add-on/projects/project/${id}`, "configure", async (q) => { await q.press("Configure"); await q.says("How changes are sent"); });
  await p.fill("Where the work goes", watch);
  await p.says("What was built so far stays in blog.");
  await p.press("Use this");
  await p.says("Only in Evoker, so it has no web address yet.");
  check("another repository can be chosen from there", (await send(`{ it: projects_project(id: ${id}) { repository { id } } }`)).it.repository.id === watch);
  await p.press("Configure");
  await p.fill("Where the work goes", "new");
  await p.fill("Under which owner", "a-company");
  await p.press("Make repository");
  await p.until("document.querySelector('[data-key=repository] a')?.href === 'https://github.com/a-company/blog'");
  check("a new one can have a name that another owner uses, and has its link", true);
  const list = await b.open(`${base}/#/add-on/projects/`);
  await list.until("[...document.querySelectorAll('a')].some((a) => a.href === 'https://github.com/a-company/blog')");
  check("the list has the link too, and not inside a button", !(await list.ask("Boolean(document.querySelector('button a'))")));
  await everyLook(b, `${base}/#/add-on/projects/`, "list-links", (q) => q.says("github.com/a-company/blog"));
}),

// The project the person has, made and worked on by 0.4.0: only in Evoker, no place, finished work, an objective.
// What that version stored is put under this one, in an Evoker whose GitHub only pretends, and then all the way.
parley: async (n) => {
  const folder = mkdtempSync(`${tmpdir()}/projects-`);
  mkdirSync(`${folder}/old`);
  execFileSync("tar", ["x", "-C", `${folder}/old`], { input: archive("89f137d") });
  const start = async (addOn, port) => {
    const mine = mkdtempSync(`${folder}/data-`);
    const evoker = spawn("evoker", ["try", addOn, "--port", String(port), "--agent", `node ${process.cwd()}/try/pretend.mjs`], { env: { ...process.env, TRY_PORT: String(port), TMPDIR: mine }, stdio: "ignore" });
    const base = `http://127.0.0.1:${port}`;
    const send = api(base);
    await until("evoker is up", () => send("{ __typename }"));
    const d = new DatabaseSync(`${mine}/${readdirSync(mine).find((f) => f.startsWith(".tmp"))}/evoker.db`);
    d.exec("PRAGMA busy_timeout = 5000");
    await send('mutation { newRepository(name: "parley", about: "For the project Parley") }');
    return { base, send, d, stop: () => evoker.kill() };
  };
  const old = await start(`${folder}/old`, 8150 + n);
  const { it: { id } } = await old.send('mutation { it: projects_putProject(input: { name: "Parley", about: "A chat", lead: 1, atOnce: 2, repository: 2, paused: false, removed: false }) { id } }');
  await old.send(`mutation { projects_putObjective(input: { project: ${id}, text: "Chat app with 2 features", limitCents: 500, removed: false, starts: "once" }) { id } }`);
  await until("0.4.0 has done it", async () => (await old.send("{ projects_tracks(first: 5) { nodes { run { state } } } }")).projects_tracks.nodes[0]?.run?.state === "met");
  await until("no work goes on", async () => (await old.send("{ allWork(first: 9) { nodes { state } } }")).allWork.nodes.every((w) => w.state === "DONE"));
  const tables = ["work", "rows"];
  const kept = tables.map((t) => old.d.prepare(`SELECT rowid AS rowid, * FROM ${t}`).all());
  old.stop();
  const now = await start(".", 8180 + n);
  const b = await browser(9350 + n);
  try {
    now.d.exec("PRAGMA foreign_keys = OFF; DELETE FROM rows"); // Its own program may have written something already.
    for (const [i, t] of tables.entries()) for (const row of kept[i]) now.d.prepare(`INSERT INTO ${t} (${Object.keys(row).map((c) => `"${c}"`)}) VALUES (${Object.keys(row).map(() => "?")})`).run(...Object.values(row));
    const stored = () => JSON.stringify(now.d.prepare("SELECT rowid AS rowid, * FROM rows WHERE type <> 'projects_Upkeep' ORDER BY rowid").all()); // What it notes of its own upkeep is new.
    const before = stored();
    const p = await b.open(`${now.base}/#/add-on/projects/project/${id}`);
    await p.says("Only in Evoker, so it has no web address yet.");
    if (pictures) await p.picture(`${pictures}/parley-1.png`);
    await everyLook(b, `${now.base}/#/add-on/projects/project/${id}`, "parley", (q) => q.says("Only in Evoker"));
    await p.click("#put-on-github");
    await p.fill("Under which owner", "a-company");
    await p.press("Ask to put it there");
    await p.says("Waits for your yes");
    await p.run(ON_SCREEN("A question for you"));
    if (pictures) await p.picture(`${pictures}/parley-2.png`);
    await p.run(ON_SCREEN("a-company/parley?"));
    if (pictures) await p.picture(`${pictures}/parley-question.png`);
    await p.run(PRESS("Yes"));
    await until("it is on GitHub", async () => (await now.send("{ repository(id: 2) { url } }")).repository.url);
    await p.until("document.querySelector('[data-key=repository] a')?.href === 'https://github.com/a-company/parley'");
    if (pictures) await p.picture(`${pictures}/parley-3.png`);
    const tabs = (await b.addresses()).length;
    await p.click("[data-key=repository] a");
    await p.run(`(async () => { for (let i = 0; i < 40 && !document.body.innerText.includes("Open github.com?"); i++) await new Promise((r) => setTimeout(r, 100)); })()`);
    check("Evoker shows the whole address before it opens it", (await p.run("document.body.innerText")).includes("https://github.com/a-company/parley"));
    await p.run(`[...document.querySelectorAll("button")].find((x) => x.textContent === "Open it").click()`);
    await until("a new tab", async () => (await b.addresses()).length === tabs + 1);
    check("Parley goes the whole way: button, owner, yes, link, open", true);
    await until("the ask is cleared", async () => !(await now.send("{ projects_asks(first: 5) { nodes { id } } }")).projects_asks.nodes.length);
    check("nothing 0.4.0 stored is lost or different", stored() === before, `${before.length} ${stored().length}`);
    check("and no work was started by it", now.d.prepare("SELECT count(*) n FROM work").get().n === kept[0].length);
    check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
  } finally { now.stop(); b.close(); }
},

// The same version installed over 0.4.0 in the way the person gets it, in an Evoker that is not signed in to GitHub.
latest: updating("89f137d", async ({ b, base, data, old, fresh, send, evoker, yes }) => {
  evoker("offer", old);
  await yes();
  await until("it is there", () => send("{ projects_projects(first: 1) { nodes { id } } }"));
  const parley = (await send('mutation { it: newRepository(name: "parley", about: "x") }')).it;
  const d = new DatabaseSync(`${data}/evoker.db`);
  d.exec("PRAGMA busy_timeout = 5000");
  const ids = await fill({ send, database: d, agent: null });
  const { it: id } = await send(`mutation { it: projects_putProject(input: { name: "Only here", atOnce: 1, repository: ${parley}, paused: false, removed: false }) { id } }`);
  await wait(3000);
  const rows = () => JSON.stringify(d.prepare("SELECT * FROM rows WHERE type NOT IN ('projects_Idea', 'projects_Upkeep') ORDER BY rowid").all());
  const work = () => JSON.stringify(d.prepare("SELECT id, title, state, answer, spent_cents, limit_cents, once FROM work ORDER BY id").all());
  const before = [rows(), work()];
  evoker("offer", fresh);
  const text = await yes();
  console.log(`     from 0.4.0 the person is asked: ${text.replace(/\s+/g, " ").slice(0, 600)}`);
  await until("the new one is there", () => send("{ projects_asks(first: 1) { nodes { id } } }"));
  await wait(2000);
  check("0.4.0 to this: everything stored is the same, to the letter", rows() === before[0] && JSON.parse(before[0]).length > 40);
  check("0.4.0 to this: all work is the same, and none was started", work() === before[1]);
  if ((await send("{ owners { name } }")).owners) throw new Error("GitHub is really connected here, so this test must not go on.");
  const p = await b.open(`${base}/#/add-on/projects/project/${id.id}`);
  await p.press("Put it on GitHub");
  await p.says("GitHub is not connected to Evoker yet. Sign in to GitHub in Evoker's Settings");
  check("not signed in: it says where to do that, and nothing can be asked", !(await p.ask("[...document.querySelectorAll('button')].some((x) => x.textContent === 'Ask to put it there' && x.checkVisibility())")) && await p.ask("[...document.querySelectorAll('button')].some((x) => x.textContent === 'Look again' && x.checkVisibility())"));
  if (pictures) await p.picture(`${pictures}/put-not-signed-in.png`);
  const raw = await send(`mutation { putOnGithub(repository: ${parley}, owner: "x", name: "parley") }`).catch((e) => e.message);
  console.log(`     asked anyway without a sign-in, Evoker says: ${JSON.stringify(raw)}`);
  check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
}),

repositories: trying(async ({ b, base, send, project, repositories, form }) => {
  const at = async (url) => (await repositories()).filter((r) => r.url === url).length;
  const p = await form("My Shop!");
  await p.says("Nothing is made before you choose.");
  check("a new project makes a new repository unless told otherwise", (await p.field("Where the work goes")).value === "new");
  const owner = await p.field("Under which owner");
  check("the owners Evoker names are offered, and none is chosen", owner.value === "" && owner.options.join() === "Choose…,you (your own account),a-company,refuses,Another organisation…,None: keep it only in Evoker", owner.options.join());
  check("the name follows the project", (await p.field("What the repository is called")).value === "my-shop");
  const before = (await repositories()).length;
  await p.press("Make project");
  await wait(1500);
  check("without an owner nothing is made", !(await project("My Shop!")).length && (await repositories()).length === before);
  await p.fill("Under which owner", "a-company");
  await p.says("made on GitHub as a private repository");
  await p.ask(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent === "Make project"); b.click(); b.click(); b.form.requestSubmit(); })()`);
  await p.until("[...document.querySelectorAll('[data-key=repository] a')].some((a) => a.href === 'https://github.com/a-company/my-shop')");
  const [shop, ...more] = await project("My Shop!");
  check("pressed twice, there is one project and one repository, under the chosen owner", !more.length && await at("https://github.com/a-company/my-shop") === 1 && (await repositories()).length === before + 1);
  check("the project has it with no further step", shop.repository.url === "https://github.com/a-company/my-shop" && !(await p.ask("Boolean(document.querySelector('[data-key=needs]'))")));
  const o = (await send(`mutation { it: projects_putObjective(input: { project: ${shop.id}, text: "Shop with 1 features", limitCents: 200, removed: false, starts: "once" }) { id } }`)).it.id;
  await p.press("Pause");
  await p.press("Go on");
  const w = await until("work ends", async () => (await send("{ allWork(first: 9) { nodes { state may repository { url } } } }")).allWork.nodes.find((x) => x.may === "CHANGE" && x.state === "DONE"));
  check("work goes straight on in it", w.repository.url === "https://github.com/a-company/my-shop", o);

  const mine = await form("Mine");
  await mine.fill("Under which owner", "you");
  await mine.press("Make project");
  await until("Mine has it", async () => (await project("Mine"))[0].repository?.url === "https://github.com/you/mine");
  const typed = await form("Typed");
  await typed.fill("Under which owner", "~other");
  await typed.fill("Which organisation", "hidden");
  await typed.press("Make project");
  await until("Typed has it", async () => (await project("Typed"))[0].repository?.url === "https://github.com/hidden/typed");
  check("their own account and a typed organisation work too", true);

  const here = await form("Kept here");
  await here.fill("Under which owner", "~here");
  await here.press("Make project");
  await here.says("Only in Evoker, so it has no web address");
  const [kept] = await project("Kept here");
  check("it can be kept only in Evoker", kept.repository.name === "kept-here" && !kept.repository.url && !kept.place);

  const count = (await repositories()).length;
  const old = await form("Uses an old one");
  await old.fill("Where the work goes", "1");
  check("an existing repository asks for no owner", !(await old.field("Under which owner")));
  await old.press("Make project");
  await until("it is saved", async () => (await project("Uses an old one")).length);
  const none = await form("None");
  await none.fill("Where the work goes", "");
  await none.press("Make project");
  await none.says("no repository, only answers");
  check("an existing repository or none is used, and none is made", (await project("Uses an old one"))[0].repository.id === "1" && !(await project("None"))[0].repository && (await repositories()).length === count);

  await everyLook(b, `${base}/#/add-on/projects/`, "new", async (q) => { await q.press("New project"); await q.fill("Name", "A bakery"); await q.pick("Start it now"); await q.fill("Under which owner", "a-company"); }, 1500);
  await everyLook(b, `${base}/#/add-on/projects/project/${shop.id}`, "repository-made", (q) => q.says("github.com/a-company/my-shop"));
}),

// What goes wrong on the page.
failures: trying(async ({ b, base, project, repositories, form }) => {
  const l = await form("Refused");
  await l.fill("Under which owner", "refuses");
  await l.press("Make project");
  await l.says("GitHub does not let you make a repository under refuses.");
  const [t] = await project("Refused");
  await everyLook(b, `${base}/#/add-on/projects/project/${t.id}`, "not-made", async (q) => { await q.says("was not made"); await until("owners", async () => (await q.field("Under which owner")).value === "refuses"); });
  check("no permission says so, and nothing is made", (await repositories()).length === 1);
  await until("the owner chosen before is still chosen", async () => (await l.field("Under which owner")).value === "refuses");
  await l.fill("Under which owner", "a-company");
  await l.press("Try again");
  await until("it has one", async () => (await project("Refused"))[0].repository?.url === "https://github.com/a-company/refused");
  check("another owner then works, on the same project", (await project("Refused")).length === 1);

  const p = await form("Refused");
  await p.fill("Under which owner", "a-company");
  await p.press("Make project");
  await p.says("a-company already has a repository called refused on GitHub. Choose another name.");
  await until("the owner is kept", async () => (await p.field("Under which owner")).value === "a-company");
  await p.fill("What the repository is called", "refused-two");
  await p.press("Try again");
  await until("it has one", async () => (await project("Refused")).some((x) => x.repository?.url === "https://github.com/a-company/refused-two"));
  check("a taken name says so, and another name works", (await repositories()).length === 3);

  const h = await form("Here");
  await h.ask(`(() => { const ask = evoker.ask; evoker.ask = async (q, v) => { const r = await ask(q, v); if (q.includes("newRepository") && !window.lostOnce) { window.lostOnce = true; throw new Error("The answer was lost"); } return r; }; })()`);
  await h.fill("Under which owner", "~here");
  await h.press("Make project");
  await h.says("The answer was lost");
  await h.press("Make project");
  await until("it has one", async () => (await project("Here"))[0]?.repository?.name === "here");
  check("only in Evoker, with the answer lost: a second press takes the one that was made", (await repositories()).length === 4);

  // One in Evoker has the name already. A new one is empty, so the person is told, and may take the one there is.
  const s = await form("Here");
  await s.says("Evoker has a here already, with what was built in it.");
  await s.press("Use the here you have");
  const inside = (await repositories()).find((r) => r.name === "here").id;
  await until("it is chosen", async () => (await s.field("Where the work goes")).value === inside);
  check("one that is only in Evoker is offered instead of an empty one", !(await s.text()).includes("Evoker has a here already"));
  await s.fill("Where the work goes", "new");
  await s.fill("Under which owner", "a-company");
  await s.press("Make project");
  await until("both are there", async () => (await project("Here")).some((x) => x.repository?.url === "https://github.com/a-company/here"));
  check("or a new one is made on GitHub with the same name", (await repositories()).filter((r) => r.name === "here").length === 2);

  // One that could not be made: the project can take the one in Evoker from there.
  const n = await form("Here");
  await n.fill("Under which owner", "refuses");
  await n.press("Make project");
  await n.says("GitHub does not let you make a repository under refuses.");
  await n.press("Use the here you have");
  await until("it has that one", async () => (await project("Here")).filter((x) => x.repository?.id === inside).length === 2);
  check("a project whose repository was not made can take the one in Evoker", true);
}),

// What goes wrong between the program and GitHub. The test runs the program itself, with a stand-in for `evoker`.
lost: trying(async ({ b, base, folder, send, project, repositories }) => {
  const asked = `${folder}/asked`;
  writeFileSync(asked, "");
  mkdirSync(`${folder}/bin`);
  symlinkSync(`${process.cwd()}/try/evoker`, `${folder}/bin/evoker`);
  const run = () => { try { execFileSync("node", ["program.mjs"], { input: '{"wake":[]}', stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, BASE: base, ASKED: asked, PATH: `${folder}/bin:${process.env.PATH}` } }); return true; } catch { return false; } };
  const times = (name) => readFileSync(asked, "utf8").split("\n").filter((x) => x === `a-company/${name}`).length;
  const seed = async (name, state = "wanted", more = "") => {
    const place = (await send(`mutation { it: projects_putPlace(input: { owner: "a-company", name: "${name}", about: "For the project ${name}", state: "${state}" ${more} }) { id } }`)).it.id;
    return (await send(`mutation { it: projects_putProject(input: { name: "${name}", lead: 1, atOnce: 1, place: ${place}, paused: false, removed: false }) { id } }`)).it.id;
  };
  const one = async (name) => (await project(name))[0];
  const count = async (name) => (await repositories()).filter((r) => r.name === name).length;

  await seed("flaky");
  run();
  check("made, but the answer was lost: it is found and not made twice", (await one("flaky")).repository?.url === "https://github.com/a-company/flaky" && times("flaky") === 1 && await count("flaky") === 1);

  await seed("cut-off");
  check("the program was cut off", !run() || (await one("cut-off")).place.state !== "wanted");
  run();
  run();
  check("cut off halfway, it is found and not made twice", (await one("cut-off")).repository?.url === "https://github.com/a-company/cut-off" && times("cut-off") === 1);

  await seed("elsewhere");
  run();
  check("a name that is taken on GitHub says so", (await one("elsewhere")).place.problem === "a-company already has a repository called elsewhere on GitHub. Choose another name." && (await one("elsewhere")).place.state === "failed");
  await seed("signed-out");
  run();
  check("GitHub not connected says what to do", (await one("signed-out")).place.problem.includes("Sign in to GitHub in Evoker's Settings"));

  const id = await seed("lost");
  run();
  check("no clear answer is told as that", (await one("lost")).place.state === "unsure" && !(await one("lost")).repository);
  run();
  check("and it does not ask again by itself", times("lost") === 1);
  await everyLook(b, `${base}/#/add-on/projects/project/${id}`, "not-clear", (q) => q.says("It is not clear whether"));
  const p = await b.open(`${base}/#/add-on/projects/project/${id}`);
  await p.press("Try again");
  await until("it is asked for", async () => (await one("lost")).place.state === "again");
  run();
  await until("it is there", async () => (await one("lost")).repository?.url === "https://github.com/a-company/lost");
  check("trying again makes it, once", await count("lost") === 1);

  // Saved from a page that did not know of the repository yet.
  const f = await one("lost");
  await send(`mutation { projects_putProject(id: ${f.id}, input: { name: "lost", lead: 1, atOnce: 1, place: ${f.place.id}, paused: false, removed: false }) { id } }`);
  run();
  check("a project that lost sight of its repository gets it back", (await one("lost")).repository?.id === f.repository.id && await count("lost") === 1);

  const d = await b.open(`${base}/#/add-on/projects/`);
  await d.says("New project");
  await d.ask(`(() => { const ask = evoker.ask; evoker.ask = (q, v) => (q.includes("owners {") ? (window.down ??= 1, window.back ? ask(q, v) : Promise.reject(new Error("no answer"))) : ask(q, v)); })()`);
  await d.press("New project");
  await d.pick("Start it now");
  await d.says("GitHub could not be asked: no answer");
  await d.ask("window.back = true");
  await d.press("Look again");
  await until("the owners come", async () => (await d.field("Under which owner")).options.includes("a-company"));
  check("when the owners cannot be listed it says so, and looking again finds them", true);
}, true),

outcomes: trying(async ({ b, base, send, database }) => {
  const make = async (name, repository, text) => {
    const p = (await send(`mutation { it: projects_putProject(input: { name: "${name}", lead: 1, atOnce: 2, repository: ${repository}, paused: false, removed: false }) { id } }`)).it.id;
    const o = (await send(`mutation { it: projects_putObjective(input: { project: ${p}, text: "${text}", limitCents: 500, removed: false, starts: "once" }) { id } }`)).it.id;
    return { p, o };
  };
  const track = async ({ o }) => (await send("{ projects_tracks(first: 50) { nodes { objective { id } run { state features { made work { id state answer } } } } } }")).projects_tracks.nodes.find((t) => t.objective.id === o)?.run;
  const met = (x) => until("it is met", async () => { const r = await track(x); return r?.state === "met" && r; });
  const app = await make("An app", 1, "Build an app with 2 features");
  const answers = await make("Only answers", null, "Find out with 1 features");
  const run = await met(app);
  await met(answers);
  check("an address on the agent's own computer is refused", /cannot open an address on your own computer/.test(run.features[0].work.answer));
  check("what an agent hands in is kept", run.features[0].made.length === 2);

  const p = await b.open(`${base}/#/add-on/projects/project/${app.p}`);
  await p.says("What it made");
  await p.says("The running app");
  let links = await p.ask("[...document.querySelectorAll('a')].map((a) => a.href)");
  check("a repository without a web address says so, and has no link", (await p.text()).includes("Only in Evoker, so it has no web address") && !links.some((l) => l.includes("github")));
  check("the running app has a link, and what has no address says so", links.includes("https://example.com/app") && (await p.text()).includes("A command-line tool\nNo address"));
  const about = await b.open(`${base}/#/add-on/projects/objective/${app.o}`);
  await about.says("The running app");
  links = await about.ask("[...document.querySelectorAll('a')].map((a) => a.href)");
  await about.close();
  await wait(500);
  check("an address on the agent's computer is no link", links.includes("https://example.com/report") && !links.some((l) => l.includes("localhost")), links.join());
  const tabs = (await b.addresses()).length;
  await p.click("[data-key=made] a");
  await p.run(`(async () => { for (let i = 0; i < 40 && !document.body.innerText.includes("Open example.com?"); i++) await new Promise((r) => setTimeout(r, 100)); })()`);
  check("a plain click asks the first time, with the whole address", (await p.run("document.body.innerText")).includes("https://example.com/app"));
  if (pictures) await p.picture(`${pictures}/link.png`);
  await p.run(`[...document.querySelectorAll("button")].find((x) => x.textContent === "Open it").click()`);
  await until("a new tab", async () => (await b.addresses()).length === tabs + 1);
  check("and then opens it in a new tab", true);

  const q = await b.open(`${base}/#/add-on/projects/project/${answers.p}`);
  await q.says("no repository, only answers");
  check("a project that only answers shows the answers as what it made", await q.ask("[...document.querySelectorAll('[data-key=made] details')].some((d) => d.dataset.key.startsWith('answer-') && d.textContent.includes('I did it.'))"));

  // What only the real Evoker can make: a repository on GitHub, a pull request and a file.
  const d = database();
  d.exec("INSERT INTO remotes (repository, url, branch, sends, fetched_at, error) VALUES (1, 'https://github.com/acme/shop', 'main', 'PULL_REQUEST', NULL, NULL)");
  d.exec(`UPDATE work SET link = 'https://github.com/acme/shop/pull/7' WHERE id = ${run.features[0].work.id}`);
  d.exec(`INSERT INTO artifacts (work, name, bytes, created_at) SELECT id, 'report.pdf', 48213, ended_at FROM work WHERE id = ${run.features[1].work.id}`);
  d.close();
  const g = await b.open(`${base}/#/add-on/projects/project/${app.p}`);
  await g.says("report.pdf");
  links = await g.ask("[...document.querySelectorAll('a')].map((a) => a.href)");
  check("a repository on GitHub and a pull request have links", links.includes("https://github.com/acme/shop") && links.includes("https://github.com/acme/shop/pull/7"));
  check("a file can be opened", await g.ask("Boolean(document.querySelector('[aria-label=\"Open report.pdf\"]'))"));
  await everyLook(b, `${base}/#/add-on/projects/project/${app.p}`, "outcomes", (x) => x.says("report.pdf"));

  // The most that is kept of one objective: this time and ten before it, here with ten features each.
  const long = await make("A long history", null, "Look again with 1 features");
  await met(long);
  const t = (await send("{ projects_tracks(first: 50) { nodes { id objective { id } run { id features { work { id } } } } } }")).projects_tracks.nodes.find((x) => x.objective.id === long.o);
  const earlier = [];
  for (let i = 0; i < 10; i++) {
    const features = await Promise.all(Array.from({ length: 10 }, async (_, k) => (await send(`mutation { it: projects_putFeature(input: { objective: ${long.o}, title: "Part ${i}-${k}", task: "x", after: [], work: ${t.run.features[0].work.id}, made: [{ what: "Page ${i}-${k}", url: "https://example.com/${i}-${k}" }] }) { id } }`)).it.id));
    earlier.push((await send(`mutation { it: projects_putRun(input: { objective: ${long.o}, state: "met", why: "once", key: "e${i}", startedAt: "2026-12-01T09:00:00Z", summary: "ok", leading: [], features: [${features}], beforeCents: 0 }) { id } }`)).it.id);
  }
  await send(`mutation { projects_putTrack(id: ${t.id}, input: { objective: ${long.o}, run: ${t.run.id}, earlier: [${earlier}] }) { id } }`);
  const h = await b.open(`${base}/#/add-on/projects/project/${long.p}`);
  await h.until("document.body.textContent.includes('Page 9-9')");
  check("a long history can be shown, with what came out earlier", await h.ask("!document.querySelector('[data-key=wrong]')"));
}),

// Every setting and button of a project, with a real mouse and keyboard, and the program awake.
settings: trying(async ({ b, base, send, project }) => {
  const p = await b.open(`${base}/#/add-on/projects/`);
  const on = (id) => p.until(`document.activeElement?.id === "${id}"`, 5000).then(() => true, () => false);
  await p.says("New project");
  await p.click("#new");
  await p.until("document.activeElement?.tagName === 'INPUT'");
  await p.ask("[...document.querySelectorAll('button')].find((x) => x.textContent === 'Cancel').focus()");
  await p.key("Enter");
  check("Cancel by keyboard closes the form and goes back to its button", await on("new"));
  await p.key("Enter");
  await p.until("document.activeElement?.tagName === 'INPUT'");
  await p.type("Keyboard");
  await p.pick("Start it now");
  await p.fill("Where the work goes", "1");
  await p.ask("[...document.querySelectorAll('button')].find((x) => x.textContent === 'Make project').focus()");
  await p.key("Enter");
  await p.says("Add an objective: something");
  const now = async () => (await send("{ projects_projects(first: 9) { nodes { id name about atOnce paused lead { name } repository { id url } } } }")).projects_projects.nodes.at(0);
  const goals = async () => (await send("{ projects_objectives(first: 9) { nodes { id text limitCents starts every time day zone after { id } } } }")).projects_objectives.nodes;
  await p.press("Pause");
  await p.press("Go on");
  await p.press("Pause");
  await p.says("Nothing new starts until you go on.");
  await until("it is paused", async () => (await now()).paused);

  await p.ask("document.querySelector('[data-key=settings] summary').focus()");
  await p.key("Enter");
  check("the settings unfold by keyboard", await p.ask("document.querySelector('[data-key=settings]').open"));
  await p.click('[aria-label="More"]');
  await p.click('[aria-label="More"]');
  await p.click("#name");
  await p.ask("document.querySelector('#name').select()");
  await p.type("Renamed");
  await p.click("[data-key=brief-all] summary");
  await p.press("Write the brief");
  await p.type("What it is for");
  await p.key("Tab");
  await until("all are kept", async () => { const x = await now(); return x.atOnce === 4 && x.name === "Renamed" && x.about === "What it is for" && x.repository.id === "1" && x.paused; });
  await p.says("Saved");
  check("quick changes, one after the other, are all kept", (await p.ask("document.querySelector('h1').textContent")) === "Renamed");
  const lead = (await send("{ agents(first: 5) { nodes { id name } } }")).agents.nodes.find((a) => a.name !== "opus");
  await p.fill("Who leads", lead.id);
  await until("another lead", async () => (await now()).lead.name === lead.name);
  await p.fill("Name", " ");
  await p.says("It needs a name.");
  check("an empty name is refused beside the field", (await now()).name === "Renamed");
  await p.fill("Name", "Renamed");

  await p.press("Add objective");
  await p.fill("What should be reached", "quick look");
  await p.fill("When", "schedule");
  await p.fill("How often", "month");
  await p.fill("On day of the month", "12");
  await p.fill("Limit in dollars", "2.50");
  await p.press("Add");
  const [first] = await until("the objective", async () => { const g = await goals(); return g.length && g; });
  check("an objective gets its schedule and limit", first.starts === "schedule" && first.every === "month" && first.day === 12 && first.limitCents === 250 && Boolean(first.zone), JSON.stringify(first));
  await p.until(`Boolean(document.querySelector("[data-key=objective-${first.id}]"))`);
  await p.press("Add objective");
  await p.fill("What should be reached", "quick follow");
  await p.fill("When", "after");
  await p.press("Add");
  await until("two", async () => (await goals()).length === 2, 8000).catch(async (e) => { throw new Error(`${e.message}\n${await p.text()}`); });
  await p.until("document.querySelectorAll('[data-key=objectives] [data-key^=objective-]').length === 2");
  // Each has a page of its own, with the chat about it.
  await p.click(`[data-key=objective-${first.id}]`);
  await p.until("Boolean(document.querySelector('[data-key=change]'))");
  await p.ask("document.querySelector('[data-key=change]').open = true");
  await p.click(`#when-${first.id}`);
  await p.fill("When", "after");
  await p.press("Use this");
  await p.says("These objectives would wait for each other forever.");
  check("two that would wait for each other are refused", (await goals()).find((g) => g.id === first.id).starts === "schedule");
  for (const [often, more, words] of [["hour", ["Minutes past the hour", "7"], "Every hour at :07"], ["day", ["At", "07:30"], "Every day at 07:30"], ["week", ["On", "3"], "Every Wednesday at 07:30"]]) {
    if (often !== "hour") await p.click(`#when-${first.id}`);
    await p.fill("When", "schedule");
    await p.fill("How often", often);
    await p.fill(...more);
    await p.press("Use this");
    await until(`every ${often}`, async () => (await goals()).find((g) => g.id === first.id).every === often);
    await p.until(`Boolean(document.querySelector("#when-${first.id}")) && document.body.textContent.includes(${JSON.stringify(words)})`);
  }
  const g = (await goals()).find((x) => x.id === first.id);
  check("every hour, day and week can be chosen", g.every === "week" && g.day === 3 && g.time === "07:30", JSON.stringify(g));

  // Somebody types while something else changes.
  await p.click(`#text-${first.id}`);
  await p.type(" and half typed");
  await send(`mutation { projects_putObjective(id: ${first.id}, input: { project: ${(await now()).id}, text: "quick look", limitCents: 300, removed: false, starts: "schedule", every: "week", time: "07:30", day: 3, zone: "UTC" }) { id } }`);
  await p.until(`document.querySelector("#limit-${first.id}").value === "3.00"`);
  check("what somebody is typing stays, and what was open stays open", await p.ask(`document.querySelector("#text-${first.id}").value.includes("half typed") && document.activeElement.id === "text-${first.id}" && document.querySelector('[data-key=change]').open`));
  await p.fill("What should be reached", "quick look again");
  await until("the words are kept", async () => (await goals()).some((x) => x.text === "quick look again"));

  check("while paused, Start now cannot be pressed", await p.ask("[...document.querySelectorAll('button')].filter((x) => x.textContent === 'Start now').every((x) => x.disabled)"));
  const { id: its, name, atOnce, repository } = await now();
  await send(`mutation { projects_putProject(id: ${its}, input: { name: "${name}", lead: 1, atOnce: ${atOnce}, repository: ${repository.id}, paused: false, removed: false }) { id } }`);
  await p.press("Start now");
  await p.says("Nothing to do this time.");
  check("Start now starts it, and how it went is there", (await p.ask("document.querySelector('[data-key=words]').textContent")).includes("How it went"));

  await until("both are done", async () => (await send("{ projects_tracks(first: 9) { nodes { run { state } } } }")).projects_tracks.nodes.every((t) => t.run?.state === "met"));
  await wait(500); // So that the page stands still under the mouse.
  await p.click(`#remove-${first.id}`);
  await p.says("Remove this objective?");
  check("removing asks first, with the way back at hand", await on("keep-it"));
  await p.key("Enter");
  check("Keep it keeps it", await on(`remove-${first.id}`) && (await goals()).length === 2);
  await p.key("Enter");
  await p.press("Remove this objective");
  await until("one is gone", async () => (await goals()).length === 1);
  await p.says("The objective it waited for is gone.");
  check("what followed it now needs the person, and says so", await p.ask("document.querySelector('[data-key=needs] button').textContent === 'Choose when it starts'"));
  await p.press("Choose when it starts");
  check("and the button opens the choice", await p.until("document.activeElement?.tagName === 'SELECT' && Boolean(document.activeElement.offsetParent)", 5000).catch(() => false));
  await p.press("Cancel");

  await p.ask("document.querySelector('[data-key=settings]').open = true");
  await p.click("#change-where");
  await p.fill("Where the work goes", "");
  await p.press("Use this");
  await until("no repository", async () => !(await now()).repository);
  await p.click("#change-where");
  await p.fill("Where the work goes", "new");
  await p.fill("Under which owner", "a-company");
  await p.press("Make repository");
  await until("a new one", async () => (await now()).repository?.url === "https://github.com/a-company/renamed");
  check("where the work goes can be changed, also to a new repository", true);

  await p.click("#remove-project");
  await p.press("Remove Renamed");
  await until("it is gone", async () => !(await send("{ projects_projects(first: 9) { nodes { id } } }")).projects_projects.nodes.length);
  await p.says("Make a project and say");
  check("a project is removed after asking", true);
  const c = await b.open(`${base}/`);
  await c.press("New project");
  await c.says("A new project");
  check("the card leads to the form", true);
}),

// What needs the person, and the way to settle it right there.
needs: trying(async ({ b, base, send, database }) => {
  const make = async (name, text, limit) => {
    const p = (await send(`mutation { it: projects_putProject(input: { name: "${name}", lead: 1, atOnce: 2, repository: 1, paused: false, removed: false }) { id } }`)).it.id;
    const o = (await send(`mutation { it: projects_putObjective(input: { project: ${p}, text: "${text}", limitCents: ${limit}, removed: false, starts: "once" }) { id } }`)).it.id;
    return { p, o };
  };
  const track = async ({ o }) => (await send("{ projects_tracks(first: 9) { nodes { objective { id limitCents } run { id state leading { id state } } earlier { id } } } }")).projects_tracks.nodes.find((t) => t.objective?.id === o);
  const over = (x, state) => until(`${state}`, async () => { const t = await track(x); return t?.run?.state === state && !t.run.leading.some((w) => w.state !== "DONE") && t; }, 90000);
  const [money, silent, asks] = await Promise.all([make("Money", "greedy with 2 features", 100), make("Silent", "silent", 200), make("Asks", "Shop with 5 features", 500)]);
  await Promise.all([
    (async () => {
      const t = await over(money, "limit");
      const p = await b.open(`${base}/#/add-on/projects/project/${money.p}`, { apart: true });
      await p.says("has used up its money");
      await p.click(`#raise-${money.o}`);
      await p.type("1.01");
      await p.key("Enter");
      await p.says("That is not enough to go on. It takes at least");
      check("a limit that would change nothing is refused, with the least that helps", (await track(money)).objective.limitCents === 100);
      const least = Math.round(Number(/at least \$([\d.]+?)\.?(?:\n|$)/.exec(await p.text())[1]) * 100);
      const box = `document.querySelector("#raise-${money.o}")`;
      await p.ask(`${box}.blur()`);
      await p.click(`#raise-${money.o}-5`);
      check("a press adds to what is there", (await p.ask(`${box}.value`)) === "6.01", await p.ask(`${box}.value`));
      await p.ask(`${box}.focus()`);
      await p.ask(`${box}.select()`);
      await p.type(`+${((least - 100 + 50) / 100).toFixed(2)}-0.5`); // On top of the limit there is.
      await p.key("Enter");
      await until("it goes on", async () => (await track(money)).run.leading.length > t.run.leading.length);
      check("that least limit makes it go on where it stopped", (await track(money)).objective.limitCents === least && (await track(money)).run.id === t.run.id);
    })(),
    (async () => {
      await over(silent, "failed");
      const p = await b.open(`${base}/#/add-on/projects/project/${silent.p}`, { apart: true });
      await p.says("I had nothing to say.");
      await p.press("See what happened");
      await until("its page", () => p.run(`location.hash.endsWith("/objective/${silent.o}")`));
      check("See what happened opens its page", true);
      await p.press("Rework");
      await p.says("What should be different?");
      check("Rework asks first, and starts nothing by itself", (await track(silent)).earlier.length === 0);
      await p.press("Start");
      await until("a second time", async () => (await track(silent)).earlier.length === 1);
      check("with nothing to say, failed work begins anew", true);
    })(),
    (async () => {
      const work = await until("work", async () => (await track(asks))?.run?.leading[0]);
      const d = database();
      d.exec("PRAGMA busy_timeout = 5000");
      await until("it is met", async () => (await track(asks)).run.state === "met");
      d.prepare("UPDATE work SET state = 'ASKING', ended_at = NULL WHERE id = ?").run(work.id);
      d.prepare("INSERT INTO questions (work, by, text, choices, created_at) VALUES (?, 'agent:1', 'Red or blue?', '[]', ?)").run(work.id, new Date().toISOString());
      d.close();
      const p = await b.open(`${base}/#/add-on/projects/project/${asks.p}`, { apart: true });
      await p.says("Red or blue?");
      check("a question is shown first, and leads to the chat where it is asked", await p.ask("[...document.querySelectorAll('.need-box button')].some((x) => x.textContent === 'Answer it')"));
      check("there is at most one solid button", await p.ask("document.querySelectorAll('.button.solid').length <= 1"));
      const list = await b.open(`${base}/#/add-on/projects/`, { apart: true });
      await list.says("Asks you something");
      check("the list says so too, with that project before those that need nothing", (await list.ask("document.querySelector('.item .dot').className")).includes("need"));
    })(),
  ]);
}),

// What everybody in a project knows, as the person sees and changes it, and what they say to a lead.
knows: trying(async ({ b, base, folder, send, database }) => {
  const d = database();
  d.exec("PRAGMA busy_timeout = 5000");
  const ids = await fill({ send, database: d });
  Object.assign(ids, await know({ send, database: d }, ids));
  const notes = async () => (await send("{ projects_notes(first: 50) { nodes { id kind text words by over project { id } pictures { id } } } }")).projects_notes.nodes.filter((n) => n.project.id === ids.finished);
  const url = `${base}/#/add-on/projects/project/${ids.finished}`;
  const p = await b.open(url, { height: 3000 });
  await p.says("What everybody here knows");
  const unfold = (key) => p.ask(`document.querySelector('[data-key="${key}"]').open = true`);
  await unfold("knows");
  await unfold("page-decided");
  await p.says("You said “keep them a year, that is enough”, later, about “A chat");
  check("what is decided says in whose words, and where they are", true);
  check("what no longer holds is apart from it", !(await p.ask("document.querySelector('[data-key=page-decided]').textContent")).includes("for ever") && (await p.ask("document.querySelector('[data-key=page-gone]').textContent")).includes("Replaced: Pictures are kept for a year"));

  await p.click("#add-note");
  await p.fill("In your words", "- Only the family can write\n\n- No adverts, ever");
  await p.press("Add");
  await p.says("No adverts, ever");
  check("several lines become several entries", (await notes()).filter((n) => n.by === "person" && n.kind === "decided" && !n.over && /^(Only the family|No adverts)/.test(n.text)).length === 2);
  await unfold("page-open");
  await p.press("Decide this");
  await until("it is decided", async () => (await notes()).find((n) => n.text.startsWith("Pictures are not made smaller")).kind === "decided");
  check("what was open can be decided", true);

  await p.ask(`document.querySelectorAll('[data-key=made] details').forEach((x) => { x.open = true; })`);
  await p.press("Approve as the look");
  await until("it is approved", async () => (await notes()).some((n) => n.kind === "look" && n.pictures.some((a) => a.id === String(ids.other))));
  await p.until("![...document.querySelectorAll('[data-key=made] button')].some((x) => x.textContent === 'Approve as the look')");
  check("a picture can be approved as the look, once", true);
  await p.ask("window.went = []; evoker.openArtifact = (id) => went.push(id)");
  await p.ask("[...document.querySelectorAll('[data-key=page-look] button')].find((x) => x.textContent.startsWith('chat-on-a-phone')).click()");
  check("and is opened from the page", await p.ask("went.join()") === String(ids.picture));

  // A look that was made outside of the project.
  const w = Number(d.prepare("INSERT INTO work (title, ask, state, may, by, repository, limit_cents, created_at) VALUES ('Mocks from the chat', 'x', 'DONE', 'READ', 'lead', 1, 10, '2026-12-20T09:00:00Z')").run().lastInsertRowid);
  const mock = Number(d.prepare("INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, 'mock.png', 9, '2026-12-20T09:00:00Z')").run(w).lastInsertRowid);
  for (const name of ["another-way.png", "another-way-on-a-phone.png"]) d.prepare("INSERT INTO artifacts (work, name, bytes, created_at) VALUES (?, ?, 9, '2026-12-20T09:00:00Z')").run(w, name);
  // What waits lies over the end of the page until it is put off.
  await p.run(`[...document.querySelectorAll(".corner button")].find((x) => x.textContent === "Later")?.click()`);
  await p.click("#add-note");
  await p.fill("What it is", "look");
  await p.fill("In your words", "Like the mock");
  await p.press("Add");
  await p.says("Choose at least one picture.");
  await p.ask("[...document.querySelectorAll('.pictures .item')].find((x) => x.textContent.includes('mock.png')).querySelector('input').click()");
  await p.press("Add");
  await until("the mock is the look", async () => (await notes()).some((n) => n.text === "Like the mock" && n.pictures.length === 1 && n.pictures[0].id === String(mock)));
  check("a picture made outside of the project can be its look", true);

  // Saying more about an objective that was met: in the chat beside its page.
  await send(`mutation { openThread(input: { about: { type: "projects_Objective", id: ${ids.talk} }, title: "A chat for the family", page: "/objective/${ids.talk}", before: [] }) { id } }`);
  await p.click(`[data-key=objective-${ids.talk}]`);
  const box = "document.querySelector('.beside-chat textarea')";
  const comes = (what) => until(what, () => p.run(what));
  await comes(`Boolean(${box})`);
  const type = (words) => p.run(`(() => { const t = ${box}; t.focus(); t.value = ${JSON.stringify(words)}; t.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await type("And a dark one");
  await send(`mutation { projects_putObjective(id: ${ids.talk}, input: { project: ${ids.finished}, text: "A chat that works on every phone.", limitCents: 2600, removed: false, starts: "once" }) { id } }`);
  await p.says("of $26.00 spent");
  check("what is typed stays when something else changes", await p.run(`${box}.value`) === "And a dark one");
  await p.run("document.querySelector('.beside-chat form button[type=submit], .beside-chat .chat-box button.solid').click()");
  await comes("[...document.querySelectorAll('.beside-chat .said.mine')].some((x) => x.textContent.includes('And a dark one'))");
  const heard = (await send(`{ threadAbout(about: { type: "projects_Objective", id: ${ids.talk} }) { messages(first: 5) { nodes { text by } } } }`)).threadAbout.messages.nodes.at(-1);
  check("what is said to the lead is in the chat of that objective", heard.text === "And a dark one" && heard.by.startsWith("person:") && await p.run(`${box}.value`) === "", JSON.stringify(heard));
  await p.click(".back");
  await p.says("What everybody here knows");

  // Who checks.
  await unfold("settings");
  check("the lead's agent checks changes, unless the person says otherwise", (await p.field("Who checks changes")).options[0] === "Whoever leads");
  await p.fill("Who checks changes", "none");
  const now = async () => (await send(`{ it: projects_project(id: ${ids.finished}) { unreviewed reviewer { id } } }`)).it;
  await until("nobody checks", async () => (await now()).unreviewed);
  await p.fill("Who checks changes", "2");
  await until("sonnet checks", async () => { const x = await now(); return x.reviewer?.id === "2" && !x.unreviewed; });
  check("who checks can be chosen", true);
  await p.close();
  await everyLook(b, url, "knows", async (q) => { await q.says("What everybody here knows"); await q.ask("document.querySelector('[data-key=knows]').open = true"); await q.click("#add-note"); await q.fill("What it is", "look"); await q.ask("document.querySelectorAll('[data-key^=page-], [data-key^=\"objective-\"]').forEach((x) => { x.open = true; })"); }, 3600);
}, true),

// An older version, with things in it, and then this one over it, as the person gets it.
// This is the one the person has: every kind of project, and its program has seen them all before the update.
installed: updating("1d465c7", async ({ b, base, data, old, fresh, send, evoker, yes }) => {
  const config = readFileSync(`${old}/evoker.json`, "utf8");
  writeFileSync(`${old}/evoker.json`, JSON.stringify({ ...JSON.parse(config), version: "0.2.9", program: { run: ["node", "-e", "0"], wakesOn: [] } }));
  evoker("offer", old);
  await yes();
  await until("it is there", () => send("{ projects_projects(first: 1) { nodes { id } } }"));
  const d = new DatabaseSync(`${data}/evoker.db`);
  d.exec("PRAGMA busy_timeout = 5000");
  const ids = await fill({ send, database: d, agent: null });
  d.prepare("INSERT INTO remotes (repository, url, branch, sends, fetched_at, error) VALUES (1, 'https://github.com/acme/parley', 'main', 'PULL_REQUEST', NULL, NULL)").run();
  writeFileSync(`${old}/evoker.json`, config);
  evoker("offer", old);
  await yes();
  const poke = () => send(`mutation { projects_putProject(id: ${ids.empty}, input: { name: "Something new", atOnce: 2, repository: 1, paused: false, removed: false }) { id } }`);
  const { it: waiting } = await send(`mutation { it: projects_putObjective(input: { project: ${ids.empty}, text: "Begin with something", limitCents: 500, removed: false, starts: "once" }) { id } }`);
  await until("the installed program has begun it", async () => d.prepare("SELECT 1 FROM work WHERE title = 'Plan: Begin with something' AND state = 'WAITING'").get());
  await wait(1500);
  const rows = () => JSON.stringify(d.prepare("SELECT * FROM rows WHERE type NOT IN ('projects_Idea', 'projects_Upkeep') ORDER BY rowid").all());
  const work = () => JSON.stringify(d.prepare("SELECT id, title, state, answer, spent_cents, limit_cents, once FROM work ORDER BY id").all());
  const before = [rows(), work()];
  check("there is much to lose", JSON.parse(before[0]).length > 40, JSON.parse(before[0]).length);
  evoker("offer", fresh);
  const text = await yes();
  console.log(`     the person is asked: ${text.replace(/\s+/g, " ").slice(0, 400)}`);
  await wait(3000);
  check("every stored thing is the same after the update, to the letter", rows() === before[0]);
  check("work that runs or waits is still there, and none was started twice", work() === before[1], `${before[1]}\n${work()}`);

  const p = await b.open(`${base}/#/add-on/projects/project/${ids.finished}`);
  await p.says("What it made");
  let all = await p.ask("document.body.textContent");
  const links = await p.ask("[...document.querySelectorAll('a')].map((a) => a.href)");
  const its = (await send("{ projects_objectives(first: 50) { nodes { id project { id } } } }")).projects_objectives.nodes.filter((o) => o.project.id === ids.finished);
  for (const { id } of its) {
    const q = await b.open(`${base}/#/add-on/projects/objective/${id}`);
    await q.says("Settings");
    all += await q.ask("document.body.textContent");
    links.push(...await q.ask("[...document.querySelectorAll('a')].map((a) => a.href)"));
    await q.close();
  }
  const missing = ["Parley works.", "Send and receive messages", "Send pictures", "how-to-run.pdf", "A command to clean up old pictures", "The server was not there yet", "Two updates went in.", "Every Monday at 09:00", "Europe/Amsterdam",
    "$8.80 of $25.00 spent", "$9.60 spent", "A web app that everybody opens", "github.com/acme/parley", "Messages arrive at once", "Changes go there as pull requests", "After: Send and receive messages"].filter((x) => !all.includes(x));
  check("the finished project shows all it did: results, links, files, features, earlier times, money", !missing.length, missing.join(" | "));
  check("with every link", ["https://parley.example.com/", "https://github.com/acme/parley/pull/3", "https://github.com/acme/parley/pull/4", "https://github.com/acme/parley"].every((x) => links.includes(x)), links.join());
  if (pictures) await p.picture(`${pictures}/updated.png`);

  // What ran ends, and the new version goes on from there.
  d.exec("UPDATE work SET state = 'DONE', answer = 'It is there.', ended_at = created_at WHERE title = 'The page itself'");
  await poke();
  await until("the next feature starts", async () => d.prepare("SELECT 1 FROM work WHERE title = 'Print it on one sheet'").get());
  check("work that ran before the update goes on after it, with the next feature", true);
  check("and what waited was not planned again", d.prepare("SELECT count(*) n FROM work WHERE title = 'Plan: Begin with something'").get().n === 1, waiting.id);
  check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
}),
// From 0.10.1, with an objective at work, one that waits and one on a schedule, and projects without any.
today: updating("ce02692", async ({ b, base, data, old, fresh, send, evoker, yes }) => {
  evoker("offer", old);
  await yes();
  await until("it is there", () => send("{ projects_projects(first: 1) { nodes { id } } }"));
  const d = new DatabaseSync(`${data}/evoker.db`);
  d.exec("PRAGMA busy_timeout = 5000");
  const put = async (type, input) => (await send(`mutation { it: projects_put${type}(input: { ${input} }) { id } }`)).it.id;
  const long = `# A design\n\n${"Some words about cells and what they do.\n\n".repeat(400)}`;
  const busy = await put("Project", 'name: "Busy", about: "A chat", atOnce: 2, repository: 1, paused: false, removed: false, showFirst: true');
  const bare = await put("Project", `name: "Bare", about: ${JSON.stringify(long)}, atOnce: 1, repository: 1, paused: false, removed: false`);
  const held = await put("Project", 'name: "Held", atOnce: 1, paused: true, removed: false');
  const o = await put("Objective", `project: ${busy}, text: "Goes on", limitCents: 500, removed: false, starts: "once"`);
  await put("Objective", `project: ${busy}, text: "Comes after", limitCents: 500, removed: false, starts: "after", waitsFor: [${o}]`);
  await put("Objective", `project: ${busy}, text: "Each week", limitCents: 500, removed: false, starts: "schedule", every: "week", time: "09:00", day: 1, zone: "UTC"`);
  await put("Objective", `project: ${held}, text: "Later", limitCents: 500, removed: false, starts: "once"`);
  await until("it is at work", async () => d.prepare("SELECT 1 FROM work WHERE title = 'Plan: Goes on' AND state = 'WAITING'").get());
  await wait(1500);
  const rows = () => JSON.stringify(d.prepare("SELECT * FROM rows WHERE type NOT IN ('projects_Idea', 'projects_Upkeep') ORDER BY rowid").all());
  const work = () => JSON.stringify(d.prepare("SELECT id, title, state, answer, spent_cents, limit_cents, once FROM work ORDER BY id").all());
  const rest = () => JSON.stringify(["threads", "messages"].map((t) => d.prepare(`SELECT id FROM ${t} WHERE id <= ? ORDER BY id`).all(1e9).length));
  const before = [rows(), work(), rest()];
  evoker("offer", fresh);
  const text = await yes();
  const wants = (folder) => JSON.stringify(JSON.parse(readFileSync(`${folder}/evoker.json`, "utf8")).wants.map(({ why, ...want }) => want).filter((want) => want.permission !== "checks.set")); // Why may be said better.
  check("the only new right is the switch for formal checks", wants(old) === wants(fresh), text);
  const ideas = await until("it has looked at them", async () => { const x = await send("{ projects_ideas(first: 9) { nodes { project { id } } } projects_upkeeps(first: 9) { nodes { did } } }"); return x.projects_upkeeps.nodes.length && x.projects_ideas.nodes.map((i) => i.project.id); });
  await wait(2000);
  check("0.10.1 to this: every project, objective, run and setting is the same, to the letter", rows() === before[0]);
  check("0.10.1 to this: work that runs is the same, and none was started", work() === before[1]);
  check("only the project that never had an objective is an idea now", ideas.join() === bare, ideas.join());
  // The one at work goes on: its lead ends, and the program does what comes next.
  d.exec("UPDATE work SET state = 'DONE', answer = 'Planned.', ended_at = created_at WHERE title = 'Plan: Goes on'");
  await send(`mutation { projects_putProject(id: ${held}, input: { name: "Held", atOnce: 1, paused: false, removed: false }) { id } }`);
  await until("the one on hold goes on", async () => d.prepare("SELECT 1 FROM work WHERE title = 'Plan: Later'").get());
  await put("Addition", `objective: ${o}, text: "And more", at: "2026-12-01T09:00:00Z", by: "person"`);
  await until("the one at work goes on", async () => d.prepare("SELECT count(*) n FROM work WHERE title LIKE '%: Goes on'").get().n === 2);
  check("what was under way goes on after the update, without a question", true);
  await put("Objective", `project: ${bare}, text: "Not yet", limitCents: 500, removed: false, starts: "once"`);
  await wait(2500);
  check("and in the idea nothing starts", !d.prepare("SELECT 1 FROM work WHERE title LIKE '%Not yet'").get());
  check("its list of what became an idea is made once", (await send("{ projects_ideas(first: 9) { nodes { id } } }")).projects_ideas.nodes.length === 1);
  const p = await b.open(`${base}/#/add-on/projects/`);
  await p.says("Ideas");
  await p.says("Bare");
  check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
}),

// An idea on the pages, from the first words to its start.
begin: trying(async ({ b, base, send, project }) => {
  const works = async () => (await send("{ allWork(first: 20) { nodes { id } } }")).allWork.nodes.length;
  const p = await b.open(`${base}/#/add-on/projects/`);
  await p.press("New project");
  await p.fill("Name", "Bird table");
  check("a new project is an idea unless told otherwise, and asks for no repository", !(await p.field("Where the work goes")) && (await p.text()).includes("Keep the idea"));
  await p.press("Keep the idea");
  await p.says("Idea, not started");
  const [{ id }] = await project("Bird table");
  const about = async () => (await send(`{ it: projects_project(id: ${id}) { about } }`)).it.about ?? "";
  const save = (words) => send(`mutation { projects_putProject(id: ${id}, input: { name: "Bird table", about: ${JSON.stringify(words)}, lead: 1, atOnce: 2, paused: false, removed: false }) { id } }`);
  const use = (name, input) => fetch(`${base}/try/projects_${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }).then((r) => r.text());
  await p.press("Write the brief");
  await p.type("# Why\n\nFor the **small** birds.");
  await p.press("Done");
  await p.until("document.querySelector('.brief strong')?.textContent === 'small'");
  check("a brief is written and shown as Markdown", (await about()) === "# Why\n\nFor the **small** birds.");

  // The lead changes it while the person writes.
  await p.press("Edit");
  await p.type("MINE");
  await use("writeBrief", { project: id, text: "Not for pigeons." });
  await p.ask("document.querySelector('#brief-done').click()");
  await p.says("The lead changed the brief while you were writing.");
  check("what somebody else wrote meanwhile is not written over", (await about()).endsWith("Not for pigeons."));
  if (pictures) await p.picture(`${pictures}/brief-clash.png`);
  await p.press("Use mine");
  await until("theirs is used", async () => (await about()).includes("MINE"));
  await p.until("document.body.textContent.includes('Written by the lead')");
  check("the person chooses, and the other one is kept", !(await about()).includes("pigeons"));
  await p.click("[data-key=old-briefs] > summary");
  await p.ask("[...document.querySelectorAll('[data-key^=old-] details, details[data-key^=old-]')].forEach((x) => { x.open = true; })");
  await p.press("Bring it back");
  await until("it is back", async () => !(await about()).includes("MINE"));
  check("and can be brought back", true);

  const long = `# A long one\n\n${"Words and words about the birds and their table.\n\n".repeat(300)}## The end\n\nLAST LINE`;
  await save(long);
  await p.says("Read all of it");
  check("a long brief shows its beginning first", !(await p.text()).includes("LAST LINE"));
  await p.press("Read all of it");
  await p.says("LAST LINE");
  await p.press("Show less");

  await p.press("Add objective");
  await p.fill("What should be reached", "quick table");
  await p.press("Add");
  await p.says("Kept until you start the project");
  await wait(1500);
  check("an objective is kept, and starts nothing", await works() === 0);
  await use("startProject", { project: id });
  await p.says("Start Bird table?");
  check("the lead's question is on the page, and starts nothing", await works() === 0);
  await p.press("Not yet");
  await p.until("!document.querySelector('.need-box')");
  await p.press("Start project");
  await p.says("What you added already begins: quick table.");
  await p.fill("Where the work goes", "1");
  if (pictures) await p.picture(`${pictures}/start.png`);
  await p.ask("document.querySelector('form .solid').click()");
  await until("it runs", async () => await works() > 0);
  await p.until("[...document.querySelectorAll('button')].some((x) => x.textContent === 'Pause')");
  check("the person starts it, with a repository, and what was kept begins", (await project("Bird table"))[0].repository.id === "1");
}),
// The formal checks of a project's repository: every state, and never those of another.
checks: trying(async ({ b, base, send, database }) => {
  const { read, many, plain, took } = checks;
  const kinds = Object.fromEntries(Object.entries(FOUND).map(([name, text]) => [name, read(text)]));
  check("each way of failing is told apart", ["never", "stuck", "toothless", "ruleless", "unread", "unclear"].every((k) => kinds[k].kind === k) && kinds.broken.kind === "broken" && kinds.start.kind === "broken" && read(null).kind === "unclear");
  check("the steps are those of the checker, with what changed", kinds.broken.steps.length === 5 && kinds.broken.rule === "NotTooFull" && kinds.broken.steps[4].name === "LetIn" && JSON.stringify(kinds.broken.steps[4].changed) === '[["inside","4"],["told","{0, 1, 2, 3}"]]', JSON.stringify(kinds.broken));
  check("one that goes round, one broken at the start", kinds.never.steps.length === 3 && kinds.never.end.back === 2 && kinds.start.steps.length === 1 && kinds.start.steps[0].changed.length === 2);
  const lines = read("Error: Invariant X is violated.\nState 1: <Initial predicate>\n/\\ a = [x |-> 1,\n  y |-> 2]\n/\\ b = 1\n\nState 2: Stuttering\n");
  check("a value on two lines stays whole, and an end where nothing happens", lines.steps[0].changed[0][1] === "[x |-> 1, y |-> 2]" && lines.end.still, JSON.stringify(lines));
  check("numbers are said so that they can be read", many(9459625) === "9.5 million" && many(9999999) === "10 million" && many(1000000) === "1 million" && many(594852) === "594,852" && plain("HousecallVisits") === "Housecall visits" && took(200) === "3 minutes" && took(1) === "1 second", many(9459625));

  const d = database();
  d.exec("PRAGMA busy_timeout = 5000");
  const m = maker({ send, database: d });
  const add = keeper(d);
  const second = another(d, "second");
  const [mine, same, other] = [await m.project("Theatre"), await m.project("Box office"), await m.put("Project", `name: "Elsewhere", lead: 1, atOnce: 1, repository: ${second}, paused: false, removed: false`)];
  const without = await m.put("Project", 'name: "Only answers", lead: 1, atOnce: 1, paused: false, removed: false');
  const open = async (id, more) => { const p = await b.open(`${base}/#/add-on/projects/project/${id}`, { height: 2600, ...more }); await p.says("This project"); return p; };
  const none = await open(mine);
  await wait(600);
  check("a project with no checks yet has only the switch", (await none.text()).includes("No rules are written down for this one yet."));
  const poke = () => send(`mutation { projects_putUpkeep(input: { did: "x${Math.random()}", at: "2026-12-01T09:00:00Z" }) { id } }`);

  // It can be reached from the objective that made it.
  const o = await m.objective(mine, "Sell seats", 500, 'starts: "schedule", every: "week", time: "09:00", day: 1, zone: "UTC"');
  const w = await m.work(mine, "Seat model", "DONE", { may: "CHANGE", link: "https://github.com/acme/theatre/pull/9" });
  const t = await m.run(o, "met", { features: [await m.feature(o, "Seats", w)] });
  await m.track(o, t);
  const foreign = await m.work(other, "Secret work of another", "DONE");
  const first = add({ name: "OneSeat", rule: "No seat is given twice", states: 9459625, seconds: 209, work: w });
  await poke();
  await none.says("The one rule holds");
  check("one that holds shows by itself, with its rule, how much was tried and when", /No seat is given twice\s+Holds · 9.5 million situations tried · checked/.test(await none.text()), await none.text());
  await none.ask("document.querySelector('.check-item > summary').click()");
  await none.says("9,459,625");
  check("it says from which work it came, with a way there", (await none.text()).includes("Seat model") && await none.ask("Boolean([...document.querySelectorAll('.from-work button')].find((x) => x.textContent === 'Open its objective')) && document.querySelector('.from-work a').href === 'https://github.com/acme/theatre/pull/9'"));

  // Every other state, one after the other, on the page that is open.
  const set = async (state, found = null, more = "") => { d.prepare(`UPDATE formal_models SET state = ?, found = ? ${more} WHERE id = ?`).run(state, found, first); await poke(); };
  await set("CHECKING");
  await none.says("Being checked now");
  check("while it is checked, it does not claim what came out before", !(await none.text()).includes("million") && !(await none.text()).includes("holds"));
  check("what was open stays open", await none.ask("document.querySelector('.check-item').open"));
  await set("WAITING"); await none.says("Waits to be checked");
  await set("UNABLE", FOUND.unable); await none.says("Could not be checked");
  await none.says("What the checker wrote");
  check("one that could not be checked is not called broken, and says why", !(await none.text()).includes("not hold") && await none.ask("document.querySelector('.raw-found').textContent") === FOUND.unable);
  await set("FAILS", FOUND.broken); await none.says("Evoker found a way to break this rule in the model. It takes 4 steps");
  check("what was found is open at once, step by step, and nothing is lost", (await none.text()).includes("inside = 4") && await none.ask("document.querySelectorAll('.steps li').length") === 5 && await none.ask("document.querySelector('.raw-found').textContent") === FOUND.broken);
  check("it is said at the top of the page too", (await none.text()).includes("Formal checks: 1 does not hold"));
  for (const [kind, words] of [["never", "back at step 1"], ["stuck", "nothing more can happen"], ["toothless", "This check shows nothing yet"], ["ruleless", "does not say which rule"], ["unread", "could not read the model"], ["unclear", "What the checker wrote is below, as it is"], ["start", "already broken at the very start"]]) {
    await set("FAILS", FOUND[kind]);
    await none.says(words);
    const says = await none.text();
    check(`${kind}: ${["never", "stuck", "start"].includes(kind) ? "the rule does not hold" : "it is not said that the rule is broken"}`, ["never", "stuck", "start"].includes(kind) === says.includes("Does not hold") && says.includes("What the checker wrote"));
  }
  await set("FAILS", null);
  await none.says("The check did not pass");
  check("one that fails without a word says no more than that", !(await none.text()).includes("What the checker wrote\n") && !(await none.text()).includes("Does not hold"));

  // More than one page of them, in two repositories, with some of none.
  add({ name: "NoRule", states: 1, seconds: 0 });
  add({ name: "Lone", rule: "OF NOBODY", repository: null });
  add({ name: "Strange", rule: "Made elsewhere", states: 5, work: foreign });
  add({ name: "Draft", rule: "Not in yet", state: "FAILS", found: FOUND.broken, work: w, made: true });
  for (let i = 0; i < 70; i++) add({ name: `Mine${i}`, rule: `Rule of mine ${i}`, states: 10 });
  for (let i = 0; i < 60; i++) add({ name: `Theirs${i}`, rule: `RULE OF THEIRS ${i}`, states: 10, repository: second });
  await poke();
  await none.says("72 of 73 rules hold");
  const all = await none.ask("document.body.textContent");
  check("all of more than one page are there, each once", await none.ask("document.querySelectorAll('.check-item').length") === 74 && Array.from({ length: 70 }, (_, i) => `Rule of mine ${i}`).every((x) => all.includes(x)));
  check("none of another repository, and none that belongs to nobody", !all.includes("RULE OF THEIRS") && !all.includes("OF NOBODY"));
  check("work of another project is not named", !all.includes("Secret work") && all.includes("Made in another project"));
  check("one without a rule is there by its name", all.includes("No rule") && all.includes("its rule was not written down"));
  check("the one that fails comes first", await none.ask("document.querySelector('.check-item').classList.contains('fails')"));
  check("one still being made is told apart, and not counted", all.includes("1 check still being made") && all.includes("not counted above"));
  check("the bar has a piece for each", await none.ask("document.querySelectorAll('.checks-bar > span').length") === 73);
  check("another project with the same repository is named", all.includes("Box office uses it too"));
  await none.close();
  const [p2, p3, p4] = [await open(same), await open(other), await open(without)];
  await p2.says("72 of 73 rules hold");
  await p3.says("All 60 rules hold");
  await wait(600);
  check("each project shows its own", !(await p3.ask("document.body.textContent")).includes("ule of mine") && !(await p4.text()).includes("Formal checks") && !(await p2.ask("document.body.textContent")).includes("THEIRS"));
  const kept = d.prepare("SELECT count(*) n FROM formal_models").get().n;
  check("nothing was added or taken away by looking", kept === 135, kept);
}, true),
// The real checker of Evoker, on real small models, while the page is open.
checker: updating("5c18b1d", async ({ b, base, data, fresh, send, evoker, yes }) => {
  mkdirSync(`${fresh}/tla`);
  const model = (name, limit) => {
    writeFileSync(`${fresh}/tla/${name}.tla`, `---- MODULE ${name} ----\nEXTENDS Naturals\nCONSTANTS Max, Locks\nVARIABLE inside\nInit == inside = 0\nLetIn == inside ${limit} Max /\\ inside' = inside + 1\nPush == ~Locks /\\ inside' = Max + 1\nLeave == inside > 0 /\\ inside' = inside - 1\nNext == LetIn \\/ Push \\/ Leave\nNotTooFull == inside <= Max\n====\n`);
    for (const [file, locks] of [["", "TRUE"], [".broken", "FALSE"]]) writeFileSync(`${fresh}/tla/${name}${file}.cfg`, `INIT Init\nNEXT Next\nCONSTANTS\n  Max = 3\n  Locks = ${locks}\nINVARIANT NotTooFull\nCHECK_DEADLOCK FALSE\n`);
  };
  model("Door", "<"); model("Gate", "<");
  evoker("offer", fresh);
  await yes();
  await until("it is there", () => send("{ projects_projects(first: 1) { nodes { id } } }"));
  const id = (await send('mutation { it: projects_putProject(input: { name: "Really checked", atOnce: 1, repository: 1, paused: true, removed: false }) { id } }')).it.id;
  const p = await b.open(`${base}/#/add-on/projects/project/${id}`);
  await p.says("All 2 rules hold", 50000);
  check("what Evoker's own checker says is on the page by itself", !(await p.text()).includes("Landing"));
  model("Gate", "<=");
  const { version } = JSON.parse(readFileSync(`${fresh}/evoker.json`, "utf8"));
  writeFileSync(`${fresh}/evoker.json`, readFileSync(`${fresh}/evoker.json`, "utf8").replace(`"${version}"`, '"99.0.0"'));
  evoker("offer", fresh);
  await yes();
  const q = await b.open(`${base}/#/add-on/projects/project/${id}`);
  await q.says("It takes 4 steps from the start", 50000);
  check("and when a change breaks a rule, it says how, from the real words of the checker", (await q.text()).includes("inside = 4") && (await q.text()).includes("1 of 2 rules hold"));
  check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
}),
// From 0.11.0, the one the person has now, with checks that Evoker already keeps.
newest: updating("92a4ef0", async ({ b, base, data, old, fresh, send, evoker, yes }) => {
  // The programs sleep, so that all that can change something is the update.
  for (const folder of [old, fresh]) writeFileSync(`${folder}/evoker.json`, JSON.stringify({ ...JSON.parse(readFileSync(`${folder}/evoker.json`, "utf8")), program: { run: ["node", "-e", "0"], wakesOn: [] } }));
  evoker("offer", old);
  await yes();
  await until("it is there", () => send("{ projects_projects(first: 1) { nodes { id } } }"));
  const d = new DatabaseSync(`${data}/evoker.db`);
  d.exec("PRAGMA busy_timeout = 5000");
  const it = { send, database: d, agent: null };
  const ids = await fill(it);
  await know(it, ids);
  await dream(it);
  const add = keeper(d);
  const theatre = another(d, "theatre");
  await send(`mutation { projects_putProject(id: ${ids.finished}, input: { name: "Parley", about: "A chat", atOnce: 2, repository: ${theatre}, paused: false, removed: false }) { id } }`);
  for (const [name, rule, states, seconds] of RULES) add({ name, rule, states, seconds, repository: theatre });
  const all = () => JSON.stringify([d.prepare("SELECT * FROM rows ORDER BY rowid").all(), d.prepare("SELECT * FROM work ORDER BY id").all(), d.prepare(`SELECT * FROM formal_models WHERE repository = ${theatre} ORDER BY id`).all()]);
  const before = all();
  evoker("offer", fresh);
  await yes();
  const p = await b.open(`${base}/#/add-on/projects/project/${ids.finished}`);
  await p.says("All 9 rules hold");
  check("0.11.0 to this: every thing stored, all work and every check is the same, to the letter", JSON.parse(before)[0].length > 40 && all() === before);
  check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
}),
first: updating("5c18b1d"),
second: updating("960019f"),
};
const names = Object.keys(parts);
await Promise.all((process.argv[2] ? [process.argv[2]] : names).map((name) => parts[name](names.indexOf(name)).catch((error) => (error === LEFT_OUT ? console.log(`left out: ${name}, which updates from an older version and needs BEFORE`) : check(name, false, error.stack)))));
console.log(failed ? `\n${failed} failed` : "\nAll held.");
process.exit(failed ? 1 : 0);
