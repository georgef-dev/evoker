// Pictures of the pages and the card with things in them, for looking at: node try/look.mjs <folder>
import { mkdirSync } from "node:fs";
import { browser } from "./browser.mjs";
import { start, wait } from "./start.mjs";
const out = process.argv[2] ?? "/tmp/look";
mkdirSync(out, { recursive: true });
const t = await start(8470);
const w = await browser(9470);
try {
  const repo = Object.fromEntries((await t.all("repositories", "id name")).map((r) => [r.name, r.id]));
  const p = {};
  for (const name of ["Bakery shop", "Garden planner", "Walking club", "Recipes"]) p[name] = await t.put("Project", { name, removed: false, repository: name === "Bakery shop" ? Object.values(repo)[0] : null });
  const things = [
    ["Bakery shop", "Paying online", [
      ["you", 3, "Paying with a real card is untried: it needs your own account with the bank.", "I could only try it with made-up cards, as a real one needs an account in your name."]]],
    ["Bakery shop", "Plan: orders for the weekend", [
      ["before", 3, "Have somebody check the list of allergens before customers see it.", "I took the allergens from your recipes. Have somebody who knows them look at the list first."]]],
    ["Bakery shop", "Orders by email", [
      ["before", 3, "The page with all orders has no sign-in, so it must not be put on the open internet.", "Only the shop itself is open to all, never the page with the orders, because it has no sign-in yet."],
      ["you", 2, "Orders after six o'clock count for the next day. This was decided for you.", "An order after six counts for the next day."]]],
    ["Bakery shop", "Cakes with a name on them", [
      ["gap", 2, "A name longer than twenty letters does not fit on the small cake, and nobody is told.", "a name of more than twenty letters runs over the edge of the small cake."]]],
    ["Bakery shop", "A shop in two languages", [
      ["gap", 2, "The opening hours are still in English on the French page.", "the opening hours are still in English on the French page until you write them."]]],
    ["Garden planner", "First version", [["you", 2, "The app needs a developer account in your name before it can go in the store.", "You need a developer account in your own name first."]]],
    ["Walking club", "A page to write to us", [["gap", 1, "The form was never tried with a long message.", "I did not try the form with a long message."]]],
    [null, "Tidy the photos", [["gap", 2, "Photos without a date were left where they are.", "I left 31 photos without a date where they are."]]],
  ];
  const made = {};
  await t.set({ limitCents: 200 });
  await Promise.all(things.map(async ([name, title, list]) => {
    const id = await t.report(title, `I finished this and submitted it. All tests pass.\n\n**What is left**\n\n${list.map((l) => `- ${l[3]}`).join("\n")}\n\nThe pictures are attached.`, { project: name && p[name] });
    for (const [kind, matters, text, quote] of list) made[text.slice(0, 12)] = await t.put("End", { text, kind, matters, project: name && p[name], repository: null, saidAt: new Date().toISOString(), sources: [{ work: id, title, quote, at: new Date().toISOString() }] });
  }));
  await t.set({});
  await t.calm("done", things.length);
  const later = await t.report("Opening hours in French", "The opening hours are in French on the French page now.", { project: p["Bakery shop"] });
  const old = (await t.ends()).find((e) => e.text.includes("opening hours"));
  await t.put("End", { ...old, id: undefined, repository: null, settledBy: later, settledWords: "The opening hours are in French on the French page now." }, old.id);
  await t.set({});
  await t.calm("done", things.length + 1);
  const page = `${t.base}/#/add-on/looseends/`;
  // On its own on the screen for cards, on both kinds of device.
  for (const [device, w] of [["wide", 8], ["phone", 12]]) await fetch(`${t.base}/own`, { method: "POST", headers: { "content-type": "application/json", "x-evoker": "1" }, body: JSON.stringify({ do: "arrange", device, page: "home", cards: [{ piece: "looseends/looseends", x: 0, y: 0, w, h: 30 }] }) });
  // Tall enough for all of the page to be on it.
  const snap = async (s, name, width) => { await wait(500); const wide = await s.wide(); if (wide > 0) console.log("SIDEWAYS", name, wide); await s.picture(`${out}/${name}.png`); };
  // Evoker's theme is a choice of the person's, in its Settings.
  const theme = async (name) => {
    const s = await w.open(`${t.base}/#/settings`, { width: 1280, apart: true });
    for (let n = 0; n < 40 && !(await s.run(`(() => { const x = [...document.querySelectorAll("input[name=theme]")].find((y) => y.parentElement.textContent.trim() === "${name}"); x?.click(); return Boolean(x); })()`)); n++) await wait(200);
    await wait(600);
    await s.close();
  };
  const chip = (s, name) => s.until(`(() => { const x = [...document.querySelectorAll(".bar")].find((y) => y.textContent.startsWith("${name}")); x?.click(); return Boolean(x); })()`);
  const phone = { width: 440, apart: true }, computer = { width: 1280, apart: true };
  const report = (await t.ends()).find((e) => e.text.includes("after six")).sources[0].work;
  for (const name of ["Dark", "Light"]) {
    const tag = name.toLowerCase();
    await theme(name);
    const [p1, c1, n1, h1, h2, r1] = await Promise.all([w.open(page, { ...phone, height: 2700 }), w.open(page, { ...computer, height: 2350 }), w.open(page, { ...phone, width: 390, height: 2700 }),
      w.open(`${t.base}/#/`, { ...computer, height: 700 }), w.open(`${t.base}/#/`, { ...phone, height: 900 }), w.open(`${page}report/${report}`, { ...phone, height: 900 })]);
    await Promise.all([...[p1, c1, n1].map((s) => s.says("after six")), ...[h1, h2].map((s) => s.says("no sign-in")), r1.says("marked")]);
    await snap(p1, `all-phone-${tag}`); await snap(c1, `all-computer-${tag}`); await snap(n1, `all-390-${tag}`); await snap(r1, `report-phone-${tag}`);
    await snap(h1, `card-all-computer-${tag}`); await snap(h2, `card-all-phone-${tag}`);
    await chip(p1, "Bakery shop");
    await Promise.all([p1, c1].map((s) => s.says("hidden, not gone")));
    await Promise.all([h1, h2].map((s) => s.says("Only Bakery shop")));
    await snap(p1, `bakery-phone-${tag}`); await snap(c1, `bakery-computer-${tag}`); await snap(h1, `card-bakery-computer-${tag}`); await snap(h2, `card-bakery-phone-${tag}`);
    await p1.press("Show all");
    await c1.says("The form was never tried");
    if (name === "Light") {
      await c1.ask(`[...document.querySelectorAll("button")].find((x) => x.textContent === "Fix it").click()`);
      await c1.says("The fix has ended", 20000);
      await c1.press("Doesn't matter"); await c1.says("Put back");
      await snap(c1, "states-computer-light");
    }
  }
  if (w.wrong.length) console.log("ERRORS", w.wrong);
} finally { t.stop(); w.close(); }
