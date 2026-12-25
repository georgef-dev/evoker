// What changed in each version, from ../CHANGELOG.md. The page shows it, and a release takes its part:
// node changelog.mjs 0.1.2
import { readFileSync } from "node:fs";
import { join } from "node:path";

const HEAD = /^## (\d+\.\d+\.\d+) \((\d{4}-\d\d-\d\d)\)$/;

/** Every version that has a date, newest first: its number, date, first words, what is new, and what was fixed. */
export const versions = () => {
  const [, ...parts] = readFileSync(join(import.meta.dirname, "../CHANGELOG.md"), "utf8").split(/^(?=## )/m);
  return parts.filter((part) => part.trim().split("\n")[0] !== "## Next").map((part) => {
    const [first, ...rest] = part.trim().split("\n");
    const [, version, date] = first.match(HEAD) ?? [];
    if (!version) throw new Error(`CHANGELOG.md: write ${first} like "## 0.1.2 (2026-12-25)"`);
    const [news, fixed = ""] = rest.join("\n").split(/^### Fixes$/m);
    const items = (text) => text.split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2));
    const words = news.split("\n").filter((line) => line.trim() && !line.startsWith("- ")).join(" ");
    if (!items(news).length && !items(fixed).length) throw new Error(`CHANGELOG.md: nothing is said of ${version}`);
    return { version, date, words, news: items(news), fixes: items(fixed), text: rest.join("\n").trim() };
  });
};

export const changelog = ({ safe }) => {
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  // Only what the file uses: bold, code and links.
  const inline = (text) => safe(text)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/`(.+?)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
  const list = (items) => `<ul>${items.map((one) => `<li>${inline(one)}</li>`).join("")}</ul>`;
  return versions().map(({ version, date, words, news, fixes }) => `<section class="version" id="v${version}" aria-labelledby="h${version}">
<header><h2 id="h${version}"><a href="#v${version}">${version}</a></h2><time datetime="${date}">${day.format(new Date(date))}</time></header>
<div>${words ? `<p>${inline(words)}</p>` : ""}${news.length ? list(news) : ""}${fixes.length
    ? `<details><summary>${fixes.length === 1 ? "1 fix" : `${fixes.length} fixes`}</summary>${list(fixes)}</details>` : ""}</div>
</section>`).join("\n");
};

if (import.meta.filename === process.argv[1]) {
  const found = versions().find(({ version }) => version === process.argv[2]);
  if (!found) {
    console.error(`CHANGELOG.md says nothing of ${process.argv[2]}`);
    process.exit(1);
  }
  console.log(found.text);
}
