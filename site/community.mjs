// The add-ons of others: node community.mjs https://github.com/who/what "What it does, in a sentence"
//
// Reads the add-on there and puts it in ../addons/community.json, which the page about add-ons shows. The same again
// takes its newest version. With --check and an older list, it only looks whether what is new in the list is so.
// Evoker itself says whether it is an add-on. Nothing of it is run.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const LIST = join(import.meta.dirname, "../addons/community.json");
export const ADDRESS = /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/[\w-][\w.-]*\/[\w-][\w.-]*$/;
const LONGEST = 140;

/** What is wrong with an entry as it is written, if anything. */
export const wrong = ({ url, about, name, title, version, wants, ...more }) => {
  if (Object.keys(more).length) return `it does not have ${Object.keys(more)}`;
  if (![url, about, name, title, version].every((one) => typeof one === "string") || !Array.isArray(wants)) return "something is missing";
  if (!ADDRESS.test(url) || url.endsWith(".git")) return "its address must be like https://github.com/who/what";
  if (!about || about.length > LONGEST || about.includes("\n")) return `say what it does in one sentence, of at most ${LONGEST} letters`;
  if (!wants.every(({ permission, why }) => typeof permission === "string" && typeof why === "string")) return "what it wants is not right";
  return null;
};

const read = (url, about) => {
  const folder = mkdtempSync(join(tmpdir(), "evoker-community-"));
  try {
    const there = join(folder, "add-on");
    execFileSync("git", ["clone", "--quiet", "--depth", "1", "--", url, there], { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "ignore", "pipe"], timeout: 60_000 });
    execFileSync(process.env.EVOKER ?? "evoker", ["--data", join(folder, "data"), "offer", there], { stdio: ["ignore", "ignore", "pipe"] });
    const { name, title, version, wants } = JSON.parse(readFileSync(join(there, "evoker.json"), "utf8"));
    return { url, about, name, title: title || name, version: version ?? "", wants: (wants ?? []).map(({ permission, why, sites }) => ({ permission, ...(sites && { sites }), why })) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

if (import.meta.filename === process.argv[1]) {
  const [first, second] = process.argv.slice(2);
  const list = JSON.parse(readFileSync(LIST, "utf8"));
  const stop = (why) => { console.error(why); process.exit(1); };
  const get = (url, about) => {
    try { return read(url, about); } catch (error) { return stop(`${url}: ${String(error.stderr || error.message).trim()}`); }
  };
  if (first === "--check") {
    const old = second ? JSON.parse(readFileSync(second, "utf8")).map((one) => JSON.stringify(one)) : [];
    const urls = list.map(({ url }) => url?.toLowerCase());
    for (const one of list) {
      const why = wrong(one) ?? (urls.filter((url) => url === one.url.toLowerCase()).length > 1 ? "it is there twice" : null);
      if (why) stop(`${one.url}: ${why}`);
      if (old.includes(JSON.stringify(one))) continue;
      if (JSON.stringify(get(one.url, one.about)) !== JSON.stringify(one)) stop(`${one.url}: this is not what the add-on says. Run node site/community.mjs for it again.`);
      console.log(`${one.title} is as it says`);
    }
  } else {
    const url = (first ?? "").replace(/(?:\.git)?\/?$/, "");
    const about = second ?? list.find((one) => one.url === url)?.about ?? "";
    if (!ADDRESS.test(url)) stop('node community.mjs https://github.com/who/what "What it does, in a sentence"');
    const one = get(url, about);
    if (wrong(one)) stop(wrong(one));
    const all = [...list.filter((other) => other.url !== url), one].sort((a, b) => a.title.localeCompare(b.title));
    writeFileSync(LIST, `${JSON.stringify(all, null, 2)}\n`);
    console.log(`${one.title} is in addons/community.json. Now run node site/build.mjs, and send both as a pull request.`);
  }
}
