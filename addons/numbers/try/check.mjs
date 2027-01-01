// Installs the version before (0.1.1, In numbers), puts its card on the screen, updates, and uses the new one as a person does, in
// throwaway Evokers: node try/check.mjs. The parts do not need each other and run side by side. One alone: ... update
import { spawn } from "node:child_process";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { browser } from "./browser.mjs";
import { fill, others } from "./fill.mjs";
import { here, start, wait } from "./start.mjs";

let failed = 0;
const check = (what, ok, more = "") => { console.log(ok ? "ok  " : "FAIL", what, ok ? "" : more); if (!ok) failed++; };
const json = JSON.stringify;

const READY = ["now", "money", "kinds", "waits", "reviews", "ends"];
const SLOTS = Array.from({ length: 12 }, (_, i) => `p${i + 1}`);
// Versions 0.2.0 and 0.3.0 were never in this repository. Who has them can try the update from them too, with
// BEFORE=<a repository with their commits>. Without it those two parts are left out, and this says so.
const BEFORE = process.env.BEFORE;
const present = (commit) => {
  const folder = mkdtempSync(`${tmpdir()}/numbers-before-`);
  execFileSync("tar", ["-x", "-C", folder], { input: execFileSync("git", ["-C", BEFORE, "archive", commit], { maxBuffer: 1e8 }) });
  return folder;
};
const column = (names, heights = {}) => { let y = 0; return names.map((n) => { const h = heights[n] ?? 14; const c = { piece: `numbers/${n}`, x: 0, y, w: 12, h }; y += h; return c; }); };
const grid = (names) => names.map((n, i) => ({ piece: `numbers/${n}`, x: (i % 3) * 8, y: Math.floor(i / 3) * 19, w: 8, h: n === "kinds" ? 19 : 14 }));
const same = (a, b) => isDeepStrictEqual(a, b);

// The columns are really there, and not only the words above them.
const drawn = async (tab, names) => {
  let bars;
  for (let i = 0; i < 40; i++, await wait(150)) { bars = await tab.cards("document.querySelectorAll('.plot svg path, .plot svg circle').length"); if (names.every((n) => bars[n] > 0)) break; }
  check(`the drawings are there on ${names.join(", ")}`, names.every((n) => bars[n] > 0), json(bars));
};

const parts = {
  // From the version with six fixed cards, all of them on the screen.
  upgrade: async (e, open) => {
    await e.install(present("940919e"));
    await others(e);
    await fill(e);
    // As large as each is when added.
    const wide = [{ piece: "numbers/now", x: 0, y: 0, w: 16, h: 13 }, ...grid(READY.slice(1)).map((c) => ({ ...c, y: c.y + 13 }))];
    const phone = column(READY, { now: 20, kinds: 19 });
    await e.own({ do: "arrange", device: "wide", page: "home", cards: wide });
    await e.own({ do: "arrange", device: "phone", page: "home", cards: phone });
    const figuresOf = (all) => Object.fromEntries(Object.entries(all).map(([name, text]) => [name, (text.match(/\$[\d.,]+|\d+ of \d+|\d+%|\d+ (h|min)|^\d+$/gm) ?? []).sort()]));
    const before = await open("/#/");
    // The old one draws only what is in sight.
    await before.size(1280, 1800);
    const was = await before.cardsUntil((c) => Object.keys(c).length === 6 && /finished/.test(c.now) && /today/.test(c.money) && /building/.test(c.kinds) && /first review/.test(c.reviews) && /open/.test(c.ends) && /min/.test(c.waits));
    await e.install(here(".."));
    const after = await open("/#/");
    const is = await after.cardsUntil((c) => Object.keys(c).length === 6 && /finished/.test(c.now) && ["money", "waits", "reviews", "ends"].every((n) => /All projects, last 7 days/.test(c[n])) && /Building/.test(c.kinds));
    const [a, b] = [figuresOf(was), figuresOf(is)];
    // The sum over the bars of the kinds is now said by the bar alone.
    for (const one of [a, b]) one.kinds = [...new Set(one.kinds)];
    check("all six cards show the same figures as before", same(a, b), json([a, b]));
    check("and none is empty or asks to be set up", Object.values(is).every((t) => !/Set up|Choose|Loading/.test(t)), json(is));
    await drawn(after, ["money", "waits", "reviews", "ends"]);
    check("they are where they were", same((await e.me()).canvases.home, { phone, wide }));
    const over = "document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight";
    for (const [device, width] of [["computer", 1280], ["phone", 440]]) {
      await after.size(width, 1800);
      await wait(800);
      const tall = await after.cards(over);
      check(`none has to be scrolled at its size, on a ${device}`, Object.values(tall).every((n) => n <= 0), json(tall));
    }
  },

  // From the version with one chart on a card, as installed now, with cards set up and placed.
  saved: async (e, open) => {
    await e.install(present("8545a2e"));
    await others(e);
    const { projects } = await fill(e);
    const [shop, garden] = [{ key: `p${projects[0]}`, name: "Bakery shop" }, { key: `p${projects[1]}`, name: "Garden planner" }];
    const keep = (slot, chart, more = {}) => e.put("numbers", "Card", { slot, chart, projects: [], period: "7", title: "", ...more });
    await keep("p1", "money", { projects: [shop] });
    await keep("p2", "kinds", { projects: [shop, garden], period: "30", title: "Both shops" });
    await keep("p3", "now", { title: "Today" });
    await keep("money", "waits", { period: "all" });
    const names = ["p1", "p2", "p3", "money", "reviews", "p4"];
    const wide = grid(names);
    const phone = column(names, { p2: 19, p3: 20 });
    await e.own({ do: "arrange", device: "wide", page: "home", cards: wide });
    await e.own({ do: "arrange", device: "phone", page: "home", cards: phone });
    const full = (c) => /\$[\d.]+/.test(c.p1) && /Building/.test(c.p2) && /finished in 7 days/.test(c.p3) && /min/.test(c.money) && /first review/.test(c.reviews) && c.p4;
    const before = await open("/#/");
    const was = await before.cardsUntil(full);
    const rows = () => e.db("SELECT count(*) AS n FROM rows WHERE type LIKE 'numbers%'")[0].n;
    await e.install(here(".."));
    check("the update itself changes nothing stored", rows() === 4);
    const after = await open("/#/");
    const is = await after.cardsUntil(full);
    // Only the card that was never set up asks for something else now.
    // A card too small for what it shows now says that there is more.
    for (const name of names.slice(0, 5)) check(`${name} shows what it showed: title, projects, days and figures`, is[name].replace(/\s*More below ↓$/, "") === was[name], json([was[name], is[name]]));
    check("the card not set up yet asks for charts", /Add the charts you want/.test(is.p4), is.p4);
    check("they are where they were", same((await e.me()).canvases.home, { phone, wide }));
    await drawn(after, ["p1", "money", "reviews"]);

    // A saved setup gets a second chart.
    await after.cards(`document.documentElement.dataset.card === "p1" && document.querySelector(".gear").click()`);
    await after.until("document.querySelector('.setup .one')");
    check("a saved setup opens as one chart with its project", /Money per day[\s\S]*Projects: Bakery shop/.test(await after.text()) && (await after.ask("document.querySelectorAll('.one').length")) === 1, await after.text());
    await after.press("+ Right the first time");
    await after.says("Saved");
    await after.press("Done");
    const both = await after.cardsUntil((c) => /Right the first time/.test(c.p1) && /Money per day/.test(c.p1) && full(c));
    check("and holds both, the new one with the same project", both.p1.match(/Bakery shop, last 7 days/g)?.length === 2 && both.p2 === was.p2 && rows() === 4, both.p1);
  },

  // The same card placed twice, each known by the id Evoker gave it.
  many: async (e, open) => {
    await e.install(here(".."));
    await others(e);
    await fill(e);
    await e.own({ do: "arrange", device: "wide", page: "home", cards: grid(["now#a1", "now#b2"]) });
    const tab = await open("/#/");
    await tab.cardsUntil((c) => /Add charts/.test(c.a1) && /Add charts/.test(c.b2));
    await tab.cards("document.documentElement.dataset.card === 'b2' && document.querySelector('.buttons button').click()");
    await tab.until("document.querySelector('.setup .adds')");
    await tab.press("+ Money per day");
    await tab.says("Saved");
    await tab.press("Done");
    const c = await tab.cardsUntil((x) => /^Money per day[\s\S]*today/.test(x.b2));
    check("of two of the same card, only the one set up changed", /Add charts/.test(c.a1), json(c));
    check("and there is one card to add, not many numbered ones", (await e.me()).addOns.find((a) => a.name === "numbers").cards.length === 1);
  },

  cards: async (e, open) => {
    await e.install(here(".."));
    await others(e);
    const { projects } = await fill(e);
    const on = ["p1", "p2", "money"];
    const layout = (names) => e.own({ do: "arrange", device: "wide", page: "home", cards: grid(names) });
    await layout(on);
    const tab = await open("/#/");
    let c = await tab.cardsUntil((c) => /Add charts/.test(c.p1) && /Add charts/.test(c.p2) && /today/.test(c.money));
    check("an empty card invites, a ready-made one holds its chart", /Add the charts you want/.test(c.p1) && /All projects, last 7 days/.test(c.money), json(c));
    const untouched = c.money;

    const press = (card, selector, n = 0) => tab.cards(`document.documentElement.dataset.card === "${card}" && document.querySelectorAll("${selector}")[${n}].click()`);
    const opened = () => tab.until("document.querySelector('.setup .adds')");
    const titles = () => tab.ask("[...document.querySelectorAll('.one h3')].map((h) => h.textContent).join()");
    const tick = (i, name) => tab.ask(`[...document.querySelectorAll(".one")[${i}].querySelectorAll(".tick")].find((t) => t.textContent === "${name}").firstChild.click()`);
    const days = (i, value) => tab.ask(`(() => { const s = document.querySelectorAll(".one")[${i}].querySelector("select"); s.value = "${value}"; s.dispatchEvent(new Event("change")); })()`);
    const done = async () => { await tab.press("Done"); for (let i = 0; i < 50 && (await tab.run("Boolean(document.querySelector('dialog.over'))")); i++) await wait(100); };
    const rows = () => e.db("SELECT count(*) AS n FROM rows WHERE type LIKE 'numbers%'")[0].n;

    await press("p1", ".buttons button");
    await opened();
    await tab.press("+ Money per day");
    await tick(0, "Bakery shop");
    await tab.press("+ Money per day");
    check("an added chart starts as the one before it", /Projects: Bakery shop[\s\S]*Projects: Bakery shop/.test(await tab.text()), await tab.text());
    await tick(1, "All projects");
    await tab.press("+ At a glance");
    await tab.press("+ Where the money goes");
    await days(3, "30");
    await done();
    const four = (c) => /Pulse[\s\S]*Money per day\s+Bakery shop, last 7 days[\s\S]*Money per day\s+All projects, last 7 days[\s\S]*At a glance[\s\S]*finished in 7 days[\s\S]*Where the money goes\s+All projects, last 30 days[\s\S]*Building/.test(c.p1);
    c = await tab.cardsUntil((c) => four(c) && /today/.test(c.money));
    check("four charts on one card, the same one twice and each set its own way", c.money === untouched && /Add charts/.test(c.p2) && rows() === 1, json(c));
    await drawn(tab, ["p1"]);
    const hint = () => tab.cards("!document.querySelector('.below').hidden");
    check("a card too small for its charts says there is more", (await hint()).p1 === true && (await hint()).money === false, json(await hint()));

    await press("p2", ".buttons button");
    await opened();
    await tab.press("+ Waiting for you");
    await done();
    c = await tab.cardsUntil((x) => /^Waiting for you\s+All projects, last 7 days/.test(x.p2) && four(x));
    check("a card with one chart is headed by it, beside one with four", !(await tab.cards("Boolean(document.querySelector('h3'))")).p2);

    // Reorder, remove and take back.
    await press("p1", ".gear");
    await opened();
    await tab.ask("document.querySelectorAll('.one')[2].querySelector('.up').click()");
    check("a chart moves up", (await titles()) === "Money per day,At a glance,Money per day,Where the money goes", await titles());
    check("the keyboard stays with what was moved", (await tab.ask("document.activeElement.getAttribute('aria-label')")) === "Move up: At a glance, chart 2");
    await tab.ask("document.querySelectorAll('.one')[0].querySelector('.down').click()");
    await tab.ask("document.querySelectorAll('.one')[3].querySelector('.remove').click()");
    check("a chart is removed", (await titles()) === "At a glance,Money per day,Money per day", await titles());
    await tab.press("Undo");
    check("and taken back, as it was set", (await titles()) === "At a glance,Money per day,Money per day,Where the money goes" && (await tab.ask("document.querySelectorAll('.one')[3].querySelector('select').value")) === "30");
    await tab.ask("document.querySelectorAll('.one')[0].querySelector('.remove').click()");
    await done();
    const three = (x) => /Money per day\s+Bakery shop[\s\S]*Money per day\s+All projects[\s\S]*Where the money goes/.test(x.p1) && !/At a glance/.test(x.p1);
    let now = await tab.cardsUntil(three);
    check("only that card changed", now.p2 === c.p2 && now.money === untouched, json(now));

    await press("p1", ".open", 1);
    await tab.until("/in (the last|these|all)|today/.test(document.querySelector('.head')?.innerText ?? '')");
    check("pressing a chart opens it with its own projects and days", (await tab.run("location.hash")) === "#/add-on/numbers/view/p1/1" && (await tab.ask("[document.querySelector('h1').textContent, document.querySelector('select').value, document.querySelectorAll('select')[1].value].join('|')")) === "Money per day||7");
    await tab.go(e.base + "/#/");
    await tab.cardsUntil(three);
    await press("p1", ".open", 0);
    await tab.until("/in (the last|these|all)|today/.test(document.querySelector('.head')?.innerText ?? '')");
    check("and the other one with its project", (await tab.ask("document.querySelector('select').selectedOptions[0].textContent")) === "Bakery shop");
    await tab.go(e.base + "/#/");
    await tab.cardsUntil(three);

    // A title, and as many charts as a card holds.
    await press("p1", ".gear");
    await opened();
    await tab.press("+ Loose ends over time");
    await tab.press("+ Right the first time");
    await tab.press("+ At a glance");
    check("a full card says so and takes no more", (await tab.ask("[...document.querySelectorAll('.adds button')].every((b) => b.disabled)")) && /holds up to 6 charts, and this one is full/.test(await tab.text()), await tab.text());
    await tab.ask(`(() => { const i = document.querySelector(".setup input:not([type])"); i.value = "The shop"; })()`);
    await done();
    const six = (x) => /^The shop/.test(x.p1) && /Loose ends over time[\s\S]*Right the first time[\s\S]*At a glance[\s\S]*finished/.test(x.p1);
    now = await tab.cardsUntil((x) => six(x) && x.p2 === c.p2 && x.money === untouched);
    check("the title is kept by Done", true);

    const again = await open("/#/");
    check("the same after loading anew", same(await again.cardsUntil(six), now));
    await e.own({ do: "arrange", device: "phone", page: "home", cards: column(on, { p1: 40 }) });
    const phone = await open("/#/");
    await phone.size(440, 1600);
    await phone.cardsUntil(six);
    const sideways = await phone.cards("document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth");
    check("on a phone, the same, and nothing sideways", Object.values(sideways).every((n) => n === 0), json(sideways));
    const spill = await phone.cards("Math.max(0, ...[...document.querySelectorAll('.block')].map((b) => Math.round(Math.max(...[...b.querySelectorAll('p, li, .plot, .meter-bar, dl')].map((x) => x.getBoundingClientRect().bottom)) - b.getBoundingClientRect().bottom)))");
    check("no chart reaches into the next", Object.values(spill).every((n) => n <= 1), json(spill));
    await drawn(phone, ["p1", "p2"]);

    await layout(["p1", "money"]);
    await tab.run("location.reload()");
    let less = await tab.cardsUntil((x) => Object.keys(x).length === 2 && six(x) && /today/.test(x.money));
    check("removing a card leaves the others", less.p1 === now.p1 && less.money === now.money);
    await layout(on);
    await tab.run("location.reload()");
    less = await tab.cardsUntil((x) => six(x) && /Waiting for you\s+\S/.test(x.p2));
    check("put back, it is set up as before", less.p2 === now.p2, less.p2);

    // The project of one chart goes away.
    await e.ask("projects", "mutation($id: ID, $input: projects_ProjectInput!) { it: projects_putProject(id: $id, input: $input) { id } }", { id: projects[0], input: { name: "Bakery shop", atOnce: 2, paused: false, removed: true } });
    less = await tab.cardsUntil((x) => /not there any more/.test(x.p1));
    check("a removed project is said on its chart, and the others go on", less.p1.match(/not there any more/g).length === 1 && /Money per day\s+All projects, last 7 days[\s\S]*today/.test(less.p1) && less.p2 === now.p2, less.p1);
    await press("p1", ".gear");
    await opened();
    check("the window says which, unfolded", /“Bakery shop” is not there any more/.test(await tab.text()));
    await tick(0, "Garden planner");
    await done();
    await tab.cardsUntil((x) => /Garden planner, last 7 days/.test(x.p1) && !/not there/.test(x.p1));
    check("chosen again, it works", true);

    // Emptied, also a ready-made card stays empty.
    await press("money", ".gear");
    await opened();
    await tab.ask("document.querySelector('.one .remove').click()");
    await done();
    less = await tab.cardsUntil((x) => /Add charts/.test(x.money));
    check("a card with every chart removed invites again", /^Pulse\s/.test(less.money), less.money);

    // By keyboard.
    const small = await open("/#/");
    await small.size(440, 900);
    await wait(800); // The home changes to that of a phone, with new cards.
    await small.cardsUntil((x) => /Add charts/.test(x.money));
    await small.cards("document.documentElement.dataset.card === 'money' && document.querySelector('.buttons button').click()");
    await small.until("document.querySelector('.setup .adds')");
    await small.ask("document.querySelector('.adds button:nth-child(2)').focus()");
    await small.key("Enter");
    await small.until("document.querySelector('.one')");
    await small.key("Tab");
    check("added by keyboard, and Tab stays in the window", (await small.ask("document.activeElement.closest('.setup') !== null")));
    check("the window fits a phone", (await small.wide()) === 0 && (await small.run("(() => { const r = document.querySelector('dialog.over').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()")));
    await small.key("Escape");
    const there = () => small.run("Boolean(document.querySelector('dialog.over'))");
    for (let i = 0; i < 50 && (await there()); i++) await wait(100);
    check("Escape closes it", !(await there()));
  },

  update: async (e, open) => {
    await e.install(here("./before"));
    await others(e);
    await fill(e);
    const wide = [{ piece: "chat", x: 0, y: 0, w: 8, h: 30 }, { piece: "numbers/now", x: 8, y: 0, w: 16, h: 13 }];
    const phone = [{ piece: "numbers/now", x: 0, y: 0, w: 12, h: 20 }];
    await e.own({ do: "arrange", device: "wide", page: "home", cards: wide });
    await e.own({ do: "arrange", device: "phone", page: "home", cards: phone });
    await e.own({ do: "limitAddOn", name: "numbers", cents: 321 });
    const old = (await e.me()).addOns.find((a) => a.name === "numbers");
    check("before: the old version and its name", old.title === "In numbers" && old.cards.length === 1 && old.pages.length === 0, json(old));
    const question = await e.install(here(".."));
    const me = await e.me();
    const mine = me.addOns.filter((a) => a.name === "numbers" || /numbers|pulse/i.test(a.title));
    check("after: one add-on, the same one, with the new name", mine.length === 1 && mine[0].name === "numbers" && mine[0].title === "Pulse" && me.addOns.length === 3, json(mine));
    check("the card that was placed stays where it was, on both screens", isDeepStrictEqual(me.canvases.home, { phone, wide }), json(me.canvases.home));
    check("what was set for it stays", mine[0].dayCents === 321 && mine[0].on, json(mine[0]));
    check("one card, for any number of times, which keeps the ones before it", mine[0].cards.length === 1 && mine[0].cards[0].many && same(["now", ...mine[0].cards[0].was].sort(), [...SLOTS, ...READY, "timespent/top"].sort()), json(mine[0].cards));
    check("each permission has its reason, and none starts or changes anything", mine[0].wants.length === 5 && !mine[0].startsWork, json(mine[0].wants));
    check("the question names it anew", question.includes("**Pulse**") && !question.includes("In numbers"), question);
    const tab = await open("/#/");
    check("the old card still works", /finished in 7 days, 5 today\s*37/.test(await tab.until("/finished/.test(document.body.innerText) && document.body.innerText")), await tab.text());
    const around = await tab.run("document.body.innerText");
    // What Evoker said in the chat when the old one was installed stays said.
    check("no old name on the screen, but in what the chat said back then", around.split("In numbers").length === 2 && around.includes("In numbers is installed"), around);
    const rows = e.db("SELECT count(*) AS n FROM rows WHERE type LIKE 'numbers%'")[0].n;
    check("the update itself stores nothing", rows === 0);
  },

  use: async (e, open) => {
    await e.install(here(".."));
    await others(e);
    await fill(e);
    await e.own({ do: "arrange", device: "wide", page: "home", cards: [{ piece: "numbers/money", x: 0, y: 0, w: 8, h: 13 }] });
    const tab = await open("/#/");
    await tab.says("today");
    const today = (await tab.text()).match(/\$[\d.]+/)[0];
    await tab.click(".open");
    await tab.until("/in (the last|these|all)|today/.test(document.querySelector('.head')?.innerText ?? '')");
    check("pressing a card opens its bigger chart", (await tab.run("location.hash")) === "#/add-on/numbers/view/money/0" && /Money per day/.test(await tab.text()));
    const total = () => tab.ask("document.querySelector('.head strong').textContent");
    const cents = (s) => Math.round(Number(s.replace(/[$,]/g, "")) * 100);
    const parted = e.db("SELECT sum(spent_cents) AS n FROM work WHERE part_of IS NULL")[0].n;
    const all = cents(await total());
    check("the money is that of all work, and none twice", all === parted, `${all} and ${parted}`);
    await tab.fillSelect(1, "1");
    check("only today is what the card says", (await total()) === today, `${await total()} ${today}`);
    await tab.fillSelect(1, "7");
    let sum = 0;
    for (const key of await tab.ask("[...document.querySelectorAll('select')[0].options].map((o) => o.value).filter(Boolean)")) { await tab.fillSelect(0, key); sum += (await tab.ask("document.querySelector('.head .lede') === null")) ? cents(await total()) : 0; }
    check("the projects, and work without one, add up to all", sum === all, `${sum} and ${all}`);
    await tab.fillSelect(0, "none");
    check("work without a project has its own place", /No project/.test(await tab.ask("document.querySelector('.rows').innerText")) && cents(await total()) === 320, await total());
    await tab.fillSelect(0, "");
    await tab.fillSelect(1, "own");
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString("en-CA");
    await tab.ask(`(() => { for (const i of document.querySelectorAll("input[type=date]")) { i.value = "${yesterday}"; i.dispatchEvent(new Event("change")); } })()`);
    check("days of one's own choice", (await tab.ask("document.querySelectorAll('.plot .column').length")) === 1 && cents(await total()) < all);
    await tab.press("All charts");
    await tab.says("Loose ends over time");
    check("all six are on the page", (await tab.ask("document.querySelectorAll('.drawing').length")) === 6);
    await tab.until("document.querySelectorAll('.head strong').length === 6");
    const waited = await tab.ask("document.querySelectorAll('.head strong')[3].textContent");
    check("a question nobody answered yet is still waiting", /1 waiting for you now/.test(await tab.text()), waited);
    // Something new comes in while the page is open.
    e.db("UPDATE questions SET answer = 'Points', answered_at = ? WHERE text = 'Stamps or points?'", new Date().toISOString());
    e.row("work", { title: "New", ask: "", state: "DONE", may: "CHANGE", by: "lead", agent: 1, limit_cents: 100, spent_cents: 100, created_at: new Date().toISOString(), ended_at: new Date().toISOString() });
    await e.put("looseends", "End", { text: "New", kind: "gap", matters: 1, sources: [], saidAt: new Date().toISOString() });
    await tab.until("!/waiting for you now/.test(document.body.innerText)");
    await tab.until(`document.querySelector('.head strong').textContent === ${json(`$${((all + 100) / 100).toFixed(2)}`)}`);
    check("the open page follows what changes", true);
    // Where the time went, and which work it was.
    const time = "[...document.querySelectorAll('.chart')].find((c) => c.querySelector('h2')?.textContent === 'Time spent')";
    check("time spent says the work and the waiting", /agents at work · .* waiting/.test(await tab.ask(`${time}.querySelector('.head').innerText`)), await tab.ask(`${time}.innerText`));
    await tab.ask(`${time}.querySelector('summary[data-kind=build]').click()`);
    await tab.until(`/Bakery shop · /.test(${time}.querySelector('details[open] .inner')?.innerText ?? '')`);
    const added = await tab.ask(`${time}.querySelector('.head strong').textContent`);
    await tab.ask(`${time}.querySelector('input[value=clock]').click()`);
    await tab.until(`${time}.querySelector('.head strong').textContent !== ${json(added)}`);
    check("on the clock it is another sum, and what was unfolded stays so", await tab.ask(`Boolean(${time}.querySelector('details[open] .inner .item'))`));
  },

  // Two hundred and fifty pieces of work, and one from long ago that is still waiting.
  many: async (e, open) => {
    await e.install(here(".."));
    e.row("agents", { name: "sonnet", runtime: "claude", model: "sonnet", at_once: 2, leads: 1 });
    const old = new Date(Date.now() - 40 * 86400000).toISOString();
    const goes = e.row("work", { title: "Long ago", ask: "", state: "ASKING", may: "CHANGE", by: "lead", agent: 1, limit_cents: 100, spent_cents: 5, created_at: old, started_at: old });
    e.row("questions", { work: goes, by: `work:${goes}`, text: "Which one?", created_at: old });
    const now = new Date().toISOString();
    for (let i = 0; i < 250; i++) e.row("work", { title: `Work ${i}`, ask: "", state: "DONE", may: "CHANGE", by: "lead", agent: 1, limit_cents: 100, spent_cents: 10, created_at: now, started_at: now, ended_at: now });
    await e.own({ do: "arrange", device: "wide", page: "home", cards: [{ piece: "numbers/now", x: 0, y: 0, w: 16, h: 13 }, { piece: "timespent/top", x: 0, y: 13, w: 8, h: 21 }] });
    const card = await open("/#/");
    const both = await card.cardsUntil((x) => /finished in 7 days/.test(x.now) && /Waiting for you/.test(x.top));
    check("the card of the add-on Time spent is this one now, with its chart", /^Time spent\s+All (projects|repositories), last 7 days/.test(both.top), json(both));
    check("more than a hundred are all counted on the old card too", /finished in 7 days, 250 today\s*250/.test(both.now), json(both));
    const tab = await open("/#/add-on/numbers/");
    await tab.until("/in (the last|these|all)|today/.test(document.querySelector('.head')?.innerText ?? '')");
    check("and on the page", (await tab.ask("document.querySelector('.head strong').textContent")) === "$25.00");
    check("a question from long ago is still waiting", /1 waiting for you now/.test(await tab.text()));
    check("without Projects it says why, and the rest works", /Projects is not installed/.test(await tab.text()) && /All repositories/.test(await tab.ask("document.querySelector('select').innerText")));
    check("without Loose ends only that chart is empty, and says why", /Loose ends is not installed/.test(await tab.text()) && (await tab.ask("[...document.querySelectorAll('.drawing')].filter((d) => d.querySelector('.lede')).length")) === 2, await tab.text());
    await tab.fillSelect(1, "all");
    check("a long time goes by weeks", /Week by week/.test(await tab.text()) && (await tab.ask("document.querySelector('.head strong').textContent")) === "$25.05");
  },
};

const run = async (name) => {
  const n = Object.keys(parts).indexOf(name);
  const e = await start(7830 + n);
  const web = await browser(9350 + n);
  const open = async (path) => {
    const tab = await web.open("about:blank", { apart: true });
    await tab.cookie(e.base, e.cookie);
    await tab.go(e.base + path);
    tab.fillSelect = (i, value) => tab.ask(`(() => { const s = document.querySelectorAll("select")[${i}]; s.value = ${json(value)}; s.dispatchEvent(new Event("change")); return s.value; })()`);
    return tab;
  };
  try { await parts[name](e, open); } catch (error) { check(`${name}: ${error.message}`, false); }
  check(`${name}: no errors in the pages`, !web.wrong.length, web.wrong.join("\n"));
  e.stop(); web.close();
  process.exit(failed ? 1 : 0);
};
if (!BEFORE) for (const name of ["upgrade", "saved"]) { delete parts[name]; if (!process.argv[2]) console.log(`left out: ${name}, which needs BEFORE`); }
if (process.argv[2]) await run(process.argv[2]);
else await Promise.all(Object.keys(parts).map((name) => new Promise((done) => {
  let out = "";
  const it = spawn(process.execPath, [fileURLToPath(import.meta.url), name]);
  for (const s of [it.stdout, it.stderr]) s.on("data", (d) => { out += d; });
  it.on("exit", (code) => { console.log(`\n${name}\n${out.trim()}`); if (code) process.exitCode = 1; done(); });
})));
