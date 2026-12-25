// Small helpers for pages: making elements, times, money, and Markdown without any HTML in it.
const get = (id) => document.getElementById(id);
const el = (tag, options = {}, ...children) => {
  const { on, ...rest } = options;
  const made = Object.assign(document.createElement(tag), rest);
  for (const [name, does] of Object.entries(on ?? {})) made.addEventListener(name, does);
  made.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return made;
};
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const day = (at) => {
  const date = new Date(at);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return date.toLocaleDateString([], days < 7 ? { weekday: "long" } : { month: "long", day: "numeric" });
};
const lasted = (from, to = Date.now()) => {
  const minutes = Math.max(0, Math.round((new Date(to) - new Date(from)) / 60000));
  return minutes < 1 ? "under a minute" : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

const inline = (text) => {
  const parts = [];
  let rest = text;
  while (rest) {
    const found = rest.match(/`([^`]+)`|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|\[([^\]]+)\]\((https?:[^)\s]+)\)/);
    if (!found) break;
    if (found.index) parts.push(rest.slice(0, found.index));
    const [all, code, strong, soft, words, link] = found;
    parts.push(code ? el("code", { textContent: code }) : strong ? el("strong", {}, ...inline(strong))
      : soft ? el("em", { textContent: soft }) : el("span", { textContent: words === link ? link : `${words} (${link})` }));
    rest = rest.slice(found.index + all.length);
  }
  if (rest) parts.push(rest);
  return parts;
};
const markdown = (text) => {
  const made = el("div", { className: "text" });
  const lines = String(text ?? "").replace(/\r/g, "").split("\n");
  for (let at = 0; at < lines.length;) {
    const line = lines[at];
    if (/^\s*```/.test(line)) {
      const code = [];
      while (++at < lines.length && !/^\s*```/.test(lines[at])) code.push(lines[at]);
      at++;
      made.append(el("pre", {}, el("code", { textContent: code.join("\n") })));
    } else if (/^\s*#{1,6}\s/.test(line)) {
      made.append(el("p", { className: "heading" }, ...inline(line.replace(/^\s*#+\s*/, ""))));
      at++;
    } else if (/^\s*([-*+]|\d+[.)])\s/.test(line)) {
      const list = el(/^\s*\d/.test(line) ? "ol" : "ul");
      while (at < lines.length && /^\s*([-*+]|\d+[.)])\s|^\s{2,}\S/.test(lines[at])) {
        const item = lines[at].match(/^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/);
        if (item) list.append(el("li", { className: item[1].length > 1 ? "deep" : "" }, ...inline(item[2])));
        else list.lastElementChild?.append(" ", ...inline(lines[at].trim()));
        at++;
      }
      made.append(list);
    } else if (line.trim()) {
      const words = [];
      while (at < lines.length && lines[at].trim() && !/^\s*(```|#{1,6}\s|[-*+]\s|\d+[.)]\s)/.test(lines[at])) words.push(lines[at++].trim());
      if (words.length) made.append(el("p", {}, ...inline(words.join(" "))));
      else at++;
    } else at++;
  }
  return made;
};
/** Shows what went wrong, or nothing. */
const wrong = (error) => {
  get("wrong").textContent = error?.message ?? "";
  get("wrong").hidden = !error;
};
