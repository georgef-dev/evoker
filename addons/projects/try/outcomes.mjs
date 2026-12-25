// Checks where a project's work goes and what it shows of it, on the pages themselves. GitHub only
// pretends in `evoker try`, so nothing real is made. All of it, side by side: node try/outcomes.mjs. One part: node try/outcomes.mjs repositories
// With PICTURES=folder it keeps pictures of the screens.
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, symlinkSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { browser } from "./browser.mjs";
import { fill } from "./scenes.mjs";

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
  execFileSync("tar", ["x", "-C", old], { input: execFileSync("git", ["archive", version], { maxBuffer: 1e8 }) });
  copyOf(fresh);
  const { EVOKER_SOCKET, ...env } = process.env; // This is a Evoker of its own, without agents, so nothing can cost anything.
  const evoker = (...args) => execFileSync("evoker", ["--data", data, ...args], { env, encoding: "utf8" });
  const serve = spawn("evoker", ["--data", data, "serve", "--listen", base.slice(7)], { env, stdio: "ignore" });
  const b = await browser(9350 + n);
  try {
    await until("evoker is up", () => fetch(base));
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
    const t = await send("{ projects_tracks(first: 5) { nodes { id } } }").then((r) => r.projects_tracks.nodes[0]?.id);
    const track = `objective: ${o}, run: ${runs[1]}, earlier: [${runs[0]}]`;
    if (t) await send(`mutation { projects_putTrack(id: ${t}, input: { ${track} }) { id } }`); else await put("Track", track);
    const places = {};
    if (second) {
      // In every state that version could leave a new repository in. "here" was brought in, but not yet noticed.
      const here = (await send('mutation { it: newRepository(name: "here", about: "x") }')).it;
      d.exec(`INSERT INTO remotes VALUES (${here}, 'https://github.com/acme/here', 'main', 'PUSH', NULL, NULL)`);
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
    // Written past the old version, or it would try to make this one itself.
    if (second) d.exec("UPDATE rows SET value = json_set(value, '$.state', 'wanted') WHERE type = 'projects_Place' AND value ->> 'name' = 'wanted'");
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
    check("the address in an old answer can be opened", (await q.ask("[...document.querySelectorAll('[data-key^=feature] a')].map((a) => a.href).join()")) === `https://example.com/${work[1]}`);
    if (pictures) await q.picture(`${pictures}/old-project-${version}.png`);
    await q.press("Go on");
    await until("the program works on the old things", async () => (await send(`{ projects_tracks(first: 5) { nodes { nextAt } } }`)).projects_tracks.nodes[0].nextAt);
    const { it } = await send(`{ it: projects_project(id: ${shop}) { paused repository { id } } }`);
    check("an old project can go on, and keeps its repository", !it.paused && it.repository.id === "1");
    const a = await b.open(`${base}/#/add-on/projects/project/${talk}`);
    await a.says("no repository, only answers");
    check("an old project without a repository stays that way", !(await a.ask("Boolean(document.querySelector('[data-key=needs]'))")));
    if (second) {
      const now = async (name) => (await send(`{ it: projects_project(id: ${places[name]}) { repository { url } place { state problem } } }`)).it;
      const is = (name, state) => until(`${name} is ${state}`, async () => { const x = await now(name); return x.place.state === state && x; }, 20000);
      await is("here", "made");
      check("one brought in before the update is found by its address", (await until("it has it", async () => (await now("here")).repository)).url === "https://github.com/acme/here");
      check("one that waited to be brought in says why, and can go on", (await is("waiting", "failed")).place.problem.includes("Evoker is not connected to it"));
      check("one that was still wanted is asked of Evoker", (await is("wanted", "failed")).place.problem.includes("Sign in to GitHub in Evoker's Settings"));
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
    await c.says("GitHub is not connected to Evoker yet.");
    check("without GitHub it says how to connect GitHub, and Evoker itself can still be chosen", (await c.field("Under which owner")).options.join() === "Choose…,None: keep it only in Evoker");
    if (pictures) await c.picture(`${pictures}/no-github.png`);
    check("no page had an error", !b.wrong.length, b.wrong.join("\n"));
  } finally { serve.kill(); b.close(); }
};

const parts = {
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
  await p.says("What it made");
  await p.until("[...document.querySelectorAll('[data-key=made] a')].some((a) => a.href === 'https://github.com/a-company/my-shop')");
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

  await everyLook(b, `${base}/#/add-on/projects/`, "new", async (q) => { await q.press("New project"); await q.fill("Name", "A bakery"); await q.fill("Under which owner", "a-company"); }, 1500);
  await everyLook(b, `${base}/#/add-on/projects/project/${shop.id}`, "made", (q) => q.says("What it made"));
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
  await p.says("Evoker already has a repository called refused. Choose another name.");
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
  d.exec("INSERT INTO remotes VALUES (1, 'https://github.com/acme/shop', 'main', 'PULL_REQUEST', NULL, NULL)");
  d.exec(`UPDATE work SET link = 'https://github.com/acme/shop/pull/7' WHERE id = ${run.features[0].work.id}`);
  d.exec(`INSERT INTO artifacts (work, name, bytes, created_at) SELECT id, 'report.pdf', 48213, ended_at FROM work WHERE id = ${run.features[1].work.id}`);
  d.close();
  const g = await b.open(`${base}/#/add-on/projects/project/${app.p}`);
  await g.says("report.pdf");
  links = await g.ask("[...document.querySelectorAll('a')].map((a) => a.href)");
  check("a repository on GitHub and a pull request have links", links.includes("https://github.com/acme/shop") && links.includes("https://github.com/acme/shop/pull/7"));
  check("a file says where to open it", (await g.text()).includes("open it in Evoker, under Work"));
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
  await p.click("#words");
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
  await p.until("document.querySelectorAll('[data-key=rest] [data-key^=objective-]').length === 2");
  await p.ask(`document.querySelectorAll('[data-key="objective-${first.id}"], [data-key="set-${first.id}"]').forEach((d) => { d.open = true; })`);
  await p.click(`#when-${first.id}`);
  await p.fill("When", "after");
  await p.press("Use this");
  await p.says("These objectives would start each other forever.");
  check("two that would start each other are refused", (await goals()).find((g) => g.id === first.id).starts === "schedule");
  for (const [often, more] of [["hour", ["Minutes past the hour", "7"]], ["day", ["At", "07:30"]], ["week", ["On", "3"]]]) {
    if (often !== "hour") await p.click(`#when-${first.id}`);
    await p.fill("When", "schedule");
    await p.fill("How often", often);
    await p.fill(...more);
    await p.press("Use this");
    await until(`every ${often}`, async () => (await goals()).find((g) => g.id === first.id).every === often);
    await p.until(`Boolean(document.querySelector("#when-${first.id}"))`);
  }
  const g = (await goals()).find((x) => x.id === first.id);
  check("every hour, day and week can be chosen", g.every === "week" && g.day === 3 && g.time === "07:30", JSON.stringify(g));

  // Somebody types while something else changes.
  await p.click(`#text-${first.id}`);
  await p.type(" and half typed");
  await send(`mutation { projects_putObjective(id: ${first.id}, input: { project: ${(await now()).id}, text: "quick look", limitCents: 300, removed: false, starts: "schedule", every: "week", time: "07:30", day: 3, zone: "UTC" }) { id } }`);
  await p.until(`document.querySelector("#limit-${first.id}").value === "3.00"`);
  check("what somebody is typing stays, and what was open stays open", await p.ask(`document.querySelector("#text-${first.id}").value.includes("half typed") && document.activeElement.id === "text-${first.id}" && document.querySelector('[data-key="set-${first.id}"]').open`));
  await p.fill("What should be reached", "quick look again");
  await until("the words are kept", async () => (await goals()).some((x) => x.text === "quick look again"));

  check("while paused, Start now cannot be pressed", await p.ask("[...document.querySelectorAll('button')].filter((x) => x.textContent === 'Start now').every((x) => x.disabled)"));
  await p.press("Go on");
  await p.press("Start now");
  await p.says("Nothing to do this time.");
  check("Start now starts it, and its result is on top of what it made", (await p.ask("document.querySelector('[data-key=made] details').dataset.key")) === "latest");

  await until("both are done", async () => (await send("{ projects_tracks(first: 9) { nodes { run { state } } } }")).projects_tracks.nodes.every((t) => t.run?.state === "met"));
  await p.until("!document.querySelector('[data-key=now]')");
  await wait(500); // So that the page stands still under the mouse.
  await p.click(`#remove-${first.id}`);
  await p.says("Remove this objective?");
  check("removing asks first, with the way back at hand", await on("keep-it"));
  await p.key("Enter");
  check("Keep it keeps it", await on(`remove-${first.id}`) && (await goals()).length === 2);
  await p.key("Enter");
  await p.press("Remove this objective");
  await until("one is gone", async () => (await goals()).length === 1);
  await p.says("The objective it followed is gone.");
  check("what followed it now needs the person, and says so", await p.ask("document.querySelector('[data-key=needs] button').textContent === 'Choose when it starts'"));
  await p.press("Choose when it starts");
  check("and the button opens the choice", await p.until("document.activeElement?.tagName === 'SELECT' && Boolean(document.activeElement.offsetParent)", 5000).catch(() => false));
  await p.press("Cancel");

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
  const over = (x, state) => until(`${state}`, async () => { const t = await track(x); return t?.run?.state === state && !t.run.leading.some((w) => w.state !== "DONE") && t; });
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
      await p.ask(`document.querySelector("#raise-${money.o}").select()`);
      await p.type((least / 100).toFixed(2));
      await p.key("Enter");
      await until("it goes on", async () => (await track(money)).run.leading.length > t.run.leading.length);
      check("that least limit makes it go on where it stopped", (await track(money)).objective.limitCents === least && (await track(money)).run.id === t.run.id);
    })(),
    (async () => {
      await over(silent, "failed");
      const p = await b.open(`${base}/#/add-on/projects/project/${silent.p}`, { apart: true });
      await p.says("I had nothing to say.");
      await p.press("See what happened");
      check("See what happened unfolds it", await p.ask(`document.querySelector('[data-key="objective-${silent.o}"]').open`));
      await p.press("Start again");
      await until("a second time", async () => (await track(silent)).earlier.length === 1);
      check("failed work can be started again right there", true);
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
      check("a question is shown first, and says where to answer", (await p.text()).includes("asks at the top of the screen"));
      check("there is at most one solid button", await p.ask("document.querySelectorAll('.button.solid').length <= 1"));
      const list = await b.open(`${base}/#/add-on/projects/`, { apart: true });
      await list.says("Asks you something");
      check("the list says so too, with that project before those that need nothing", (await list.ask("document.querySelector('.item .dot').className")).includes("need"));
    })(),
  ]);
}),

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
  d.prepare("INSERT INTO remotes VALUES (1, 'https://github.com/acme/parley', 'main', 'PULL_REQUEST', NULL, NULL)").run();
  writeFileSync(`${old}/evoker.json`, config);
  evoker("offer", old);
  await yes();
  const poke = () => send(`mutation { projects_putProject(id: ${ids.empty}, input: { name: "Something new", atOnce: 2, repository: 1, paused: false, removed: false }) { id } }`);
  const { it: waiting } = await send(`mutation { it: projects_putObjective(input: { project: ${ids.empty}, text: "Begin with something", limitCents: 500, removed: false, starts: "once" }) { id } }`);
  await until("the installed program has begun it", async () => d.prepare("SELECT 1 FROM work WHERE title = 'Plan: Begin with something' AND state = 'WAITING'").get());
  await wait(1500);
  const rows = () => JSON.stringify(d.prepare("SELECT * FROM rows ORDER BY rowid").all());
  const work = () => JSON.stringify(d.prepare("SELECT id, title, state, answer, spent_cents, limit_cents, once FROM work ORDER BY id").all());
  const before = [rows(), work()];
  check("there is much to lose", JSON.parse(before[0]).length > 40, JSON.parse(before[0]).length);
  evoker("offer", fresh);
  const text = await yes();
  console.log(`     the person is asked: ${text.replace(/\s+/g, " ").slice(0, 400)}`);
  await wait(3000);
  check("every stored thing is the same after the update, to the letter", rows() === before[0]);
  check("work that runs or waits is still there, and none was started twice", work() === before[1]);

  const p = await b.open(`${base}/#/add-on/projects/project/${ids.finished}`);
  await p.says("What it made");
  const all = await p.ask("document.body.textContent");
  const missing = ["Parley works.", "Send and receive messages", "Send pictures", "how-to-run.pdf", "A command to clean up old pictures", "The server was not there yet", "Two updates went in.", "Every Monday at 09:00", "Europe/Amsterdam",
    "$8.80 of $25.00 spent", "$9.60 spent", "A web app that everybody opens", "github.com/acme/parley", "Messages arrive at once", "Changes go there as pull requests", "After: Send and receive messages"].filter((x) => !all.includes(x));
  check("the finished project shows all it did: results, links, files, features, earlier times, money", !missing.length, missing.join(" | "));
  const links = await p.ask("[...document.querySelectorAll('a')].map((a) => a.href)");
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
first: updating("5c18b1d"),
second: updating("960019f"),
};
const names = Object.keys(parts);
await Promise.all((process.argv[2] ? [process.argv[2]] : names).map((name) => parts[name](names.indexOf(name)).catch((error) => check(name, false, error.stack))));
console.log(failed ? `\n${failed} failed` : "\nAll held.");
process.exit(failed ? 1 : 0);
