// Text of agents, which is Markdown, as elements. Nothing in it is ever taken as HTML.
const inline = (text) => {
  const parts = [];
  const found = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"'`)\]*]+)|(?<![\w*])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\w*])/g;
  let last = 0;
  for (const m of text.matchAll(found)) {
    let end = m.index + m[0].length;
    let node;
    if (m[1]) node = canOpen(m[1]) ? link(m[1], m[1]) : make("code", {}, m[1]);
    else if (m[2]) node = make("strong", {}, inline(m[2]));
    else if (m[3]) node = link(m[4], m[3]);
    else if (m[5]) {
      const url = m[5].replace(/[.,;:!?]+$/, "");
      end = m.index + url.length;
      node = link(url, url);
    } else node = make("em", {}, inline(m[6]));
    parts.push(text.slice(last, m.index), node);
    last = end;
  }
  return [...parts, text.slice(last)];
};

const blocks = (lines) => {
  const nodes = [];
  const BULLET = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    const bullet = BULLET.exec(line);
    if (!line.trim()) i++;
    else if (/^\s*```/.test(line)) {
      const code = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      nodes.push(make("pre", { tabIndex: 0 }, make("code", {}, code.join("\n"))));
    } else if (heading) { nodes.push(make("h3", {}, inline(heading[1]))); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { nodes.push(make("hr")); i++; }
    else if (/^\s*>/.test(line)) {
      const quote = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*> ?/, ""));
      nodes.push(make("blockquote", {}, blocks(quote)));
    } else if (line.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] ?? "") && lines[i + 1].includes("-")) {
      const rows = [make("tr", {}, cells(line).map((c) => make("th", {}, c)))];
      for (i += 2; i < lines.length && lines[i].includes("|"); i++) rows.push(make("tr", {}, cells(lines[i]).map((c) => make("td", {}, c))));
      nodes.push(make("div", { className: "table" }, make("table", {}, make("tbody", {}, rows))));
    } else if (bullet) {
      const ordered = /\d/.test(bullet[2]);
      const depth = bullet[1].length;
      const items = [];
      for (let m; i < lines.length; i++) {
        m = BULLET.exec(lines[i]);
        if (m && m[1].length <= depth) {
          if (m[1].length < depth || /\d/.test(m[2]) !== ordered) break;
          items.push([m[3]]);
        } else if (/^\s+\S/.test(lines[i])) items.at(-1).push(lines[i].slice(Math.min(depth + 2, /^\s*/.exec(lines[i])[0].length)));
        else if (!lines[i].trim() && /^\s+\S|^\s*([-*+]|\d+[.)])\s/.test(lines[i + 1] ?? "")) continue;
        else break;
      }
      const start = ordered ? { start: Number.parseInt(bullet[2], 10) } : {};
      nodes.push(make(ordered ? "ol" : "ul", start, items.map((x) => make("li", {}, x.length > 1 ? blocks(x) : inline(x[0])))));
    } else {
      const words = [line];
      for (i++; i < lines.length && lines[i].trim() && !/^(\s*([-*+]|\d+[.)])\s|#{1,6}\s|\s*>|\s*```)/.test(lines[i]); i++) words.push(lines[i]);
      nodes.push(make("p", { className: "raw" }, inline(words.join("\n"))));
    }
  }
  return nodes;
};
const markdown = (text) => make("div", { className: "markdown" }, blocks(String(text ?? "").replace(/\r/g, "").split("\n")));

// The same as one line without marks, for where there is room for little.
const plain = (text) => String(text ?? "").split("\n").filter((l) => !/^\s*(```|[-*_]{3,}\s*$|\|)/.test(l))
  .map((l) => l.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/, "").trim()).filter(Boolean).join(" ")
  .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").trim();
const cut = (text, most) => {
  const all = plain(text);
  if (all.length <= most) return all;
  const short = all.slice(0, most);
  return `${short.slice(0, Math.max(short.lastIndexOf(" "), most * 0.6))}…`;
};
// What it says first, and no more: for a name, or for a glance at a result.
const glance = (text, most) => {
  const parts = String(text ?? "").split(/\n\s*\n/).map(plain).filter(Boolean);
  let first = parts[0] ?? "";
  if (first.length < 25 && parts[1]) first += `${/[.:!?]$/.test(first) ? "" : ":"} ${parts[1]}`;
  return cut(first, most);
};
// The name its lead gave it, or else what it says first, up to a place where it can be cut.
const nameOf = (o) => {
  if (o.name) return o.name;
  const line = (plain(String(o.text).trim().split("\n")[0]) || plain(o.text)).replace(/^the person.s own words[:,]?\s*["“]?/i, "");
  const short = /^.{12,50}?[.!?](?=\s)/.exec(line);
  if (line.length > 50 && short) return short[0].replace(/\.$/, "");
  const part = line.length > 50 && /^.{12,50}?(?=[:;,(–])/.exec(line);
  if (part) return part[0].trim();
  const sentence = /^.{8,79}?[.!?](?=\s)/.exec(line);
  return (line.length > 80 && sentence ? sentence[0] : cut(line, 80)).replace(/(?<!\.)\.$/, "");
};
