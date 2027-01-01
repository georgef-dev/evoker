// The page about add-ons: ours, and those of others.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { LIST, wrong } from "./community.mjs";

// What each of ours does, in this order.
const OURS = {
  projects: "Give a project something to reach. A lead works out the steps, agents build them one by one, and you get told what came of it. Built by Evoker itself.",
  scout: "The main steps of work your lead starts through it: which are done, which one is being done now, and which are left.",
  looseends: "What finished work left open, in one list by project, with a way to have it fixed. An agent reads each new report for this, which costs money: at most $2 a day, and you can change that or turn it off.",
  numbers: "Charts of what your agents cost, how long things took, how often work was right the first time, and what waited. On as many cards as you like, each with its own projects and days.",
  today: "What was finished today and yesterday, as a card. Its page is a calm first page: what waits for you, what goes on, and what is done.",
  talk: "A chat with days and search, that shows work where you asked for it.",
  board: "All work in three lanes: now, next and finished.",
};
const PLACES = { chat: "the chat", repositories: "the list of what you’ve made", home: "the first page" };

export const addOns = ({ safe, stop, listing, permissions }) => {
  const folder = join(import.meta.dirname, "../addons");
  const there = readdirSync(folder, { withFileTypes: true }).filter((one) => one.isDirectory()).map(({ name }) => name);
  const missing = there.filter((name) => !OURS[name]), gone = Object.keys(OURS).filter((name) => !there.includes(name));
  if (missing.length || gone.length) stop(`add-ons.mjs: not described: ${missing}; no longer there: ${gone}`);

  // `projects.read` is what another add-on stores.
  const of = (permission) => {
    const [name] = permission.split(".");
    if (permissions[permission] || !permission.endsWith(".read")) return permissions[permission];
    return `Read what ${there.includes(name) ? JSON.parse(readFileSync(join(folder, name, "evoker.json"), "utf8")).title : name} stores`;
  };
  const wants = (all) => (all.length
    ? `<details><summary>What it asks for</summary><ul>${all.map(({ permission, sites, why }) => `<li><b>${safe(of(permission) ?? stop(`there is no permission ${permission}`))}${sites ? ` (${safe(sites.join(", "))})` : ""}</b> ${safe(why)}</li>`).join("")}</ul></details>`
    : "<p class=\"soft\">It asks for nothing beyond its own things.</p>");
  const ours = Object.entries(OURS).map(([name, about]) => {
    const manifest = JSON.parse(readFileSync(join(folder, name, "evoker.json"), "utf8"));
    const instead = [...manifest.cards ?? [], ...manifest.pages ?? []].map(({ replaces }) => replaces).filter(Boolean).map((place) => PLACES[place]);
    const pictures = ["dark", "light"].map((look) => {
      const file = `pictures/add-ons/${name}-${look}.webp`;
      if (!existsSync(join(import.meta.dirname, "public", file))) stop(`there is no ${file}`);
      return `<img class="${look}" src="${file}" alt="${safe(manifest.title)} with made-up work in it" loading="lazy">`;
    }).join("");
    return `<li id="${name}"><div class="shot">${pictures}</div>
<div class="words"><h3>${safe(manifest.title)}</h3><p>${about}${instead.length ? ` It can stand in for ${instead.join(" and ")}.` : ""}</p>
${listing(`evoker add ${name}`, "sh", "Install")}
${wants(manifest.wants ?? [])}
<p class="soft">Version ${safe(manifest.version)} · <a href="https://github.com/georgef-dev/evoker/tree/main/addons/${name}">Source</a></p></div></li>`;
  }).join("\n");

  const list = JSON.parse(readFileSync(LIST, "utf8"));
  for (const one of list) if (wrong(one)) stop(`community.json, ${one.url}: ${wrong(one)}`);
  const community = list.length
    ? `<ul class="theirs" role="list">${list.map(({ url, about, title, version, wants: all }) => {
      const [who, what] = new URL(url).pathname.slice(1).split("/");
      return `<li><h3>${safe(title)}</h3><p class="soft">By ${safe(who)}</p><p>${safe(about)}</p>
${listing(`evoker add ${new URL(url).host === "github.com" ? `${who}/${what}` : url}`, "sh", "Install")}
${wants(all)}
<p class="soft">${version ? `Version ${safe(version)} · ` : ""}<a href="${safe(url)}" rel="nofollow noopener">Source</a></p></li>`;
    }).join("\n")}</ul>`
    : '<p class="none">Nobody has added one yet. Yours can be the first.</p>';
  return { OURS: ours, COMMUNITY: community };
};
