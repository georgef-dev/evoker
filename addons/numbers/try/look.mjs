// Makes pictures of cards set up in different ways and of the window that sets one up, with made-up work:
// node try/look.mjs <folder>
import { mkdirSync } from "node:fs";
import { browser } from "./browser.mjs";
import { fill, others } from "./fill.mjs";
import { here, start, wait } from "./start.mjs";

const out = process.argv[2] ?? "/tmp/pictures";
mkdirSync(out, { recursive: true });
const web = await browser(9340);
const e = await start(7820);
try {
  await e.install(here(".."));
  await others(e);
  const { projects } = await fill(e);
  const [shop, garden] = [{ key: `p${projects[0]}`, name: "Bakery shop" }, { key: `p${projects[1]}`, name: "Garden planner" }];
  const set = (slot, items, title = "") => e.put("numbers", "Card", { slot, title, chart: items[0].chart, period: items[0].period, projects: items[0].projects, items });
  const on = (chart, projects = [], period = "7") => ({ chart, projects, period });
  await set("p1", [on("money", [shop]), on("money"), on("kinds", [shop], "30"), on("waits", [], "all")], "My shop");
  await set("p2", [on("reviews"), on("ends")]);
  await set("money", [on("money", [garden])]);
  const cards = [["p1", 46], ["p2", 30], ["money", 15], ["p3", 15]];
  let y = 0;
  const phone = cards.map(([n, h]) => { const c = { piece: `numbers/${n}`, x: 0, y, w: 12, h }; y += h; return c; });
  const wide = [["p1", 0, 0, 14, 34], ["p2", 14, 0, 10, 34], ["money", 0, 34, 8, 15], ["p3", 8, 34, 8, 15]].map(([n, x, y, w, h]) => ({ piece: `numbers/${n}`, x, y, w, h }));
  await e.own({ do: "arrange", device: "wide", page: "home", cards: wide });
  await e.own({ do: "arrange", device: "phone", page: "home", cards: phone });
  for (const theme of ["light", "dark"]) {
    await e.own({ do: "setTheme", theme });
    for (const [size, width, height] of [["phone", 440, 1760], ["computer", 1280, 860]]) {
      const tab = await web.open("about:blank", { width, height, dark: theme === "dark" });
      await tab.cookie(e.base, e.cookie);
      await tab.go(`${e.base}/#/`);
      await wait(3000);
      // Evoker's own box for a waiting question is put away, so that the cards show.
      await tab.run("[...document.querySelectorAll('button')].find((b) => b.textContent === 'Later')?.click()");
      await wait(500);
      await tab.picture(`${out}/cards-${size}-${theme}.png`);
      await tab.size(width, size === "phone" ? 956 : 900);
      await tab.go(`${e.base}/#/add-on/numbers/setup/p1`);
      await tab.until("document.querySelector('.setup .one')");
      await wait(500);
      await tab.picture(`${out}/setup-${size}-${theme}.png`);
      await tab.ask("scrollTo(0, 1e4)");
      await wait(300);
      await tab.picture(`${out}/setup-end-${size}-${theme}.png`);
      // The pencil, where cards are added.
      await tab.go(`${e.base}/#/`);
      await wait(1500);
      await tab.run("document.querySelector('[aria-label=\"Arrange this screen\"]').click()");
      await wait(1500);
      await tab.picture(`${out}/pencil-${size}-${theme}.png`);
      // The whole page, as long as it is, and one chart of it.
      await tab.size(width, size === "phone" ? 3400 : 1900);
      for (const [name, path] of [["page", ""], ["one", "money"]]) {
        await tab.go(`${e.base}/#/add-on/numbers/${path}`);
        await wait(1800);
        await tab.picture(`${out}/${name}-${size}-${theme}.png`);
      }
      await tab.close();
    }
  }
  console.log("errors in the pages:", web.wrong);
} finally { e.stop(); web.close(); }
process.exit();
