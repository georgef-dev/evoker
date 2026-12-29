// Small helpers for pages: making elements, times and money.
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

// The mark beside a piece of work, as Evoker's own screens have it.
const mark = ({ state, waitsFor }) => el("span", { className: `dot ${state === "WORKING" ? "live" : state === "ASKING" || waitsFor === "RELEASE" ? "need" : state === "DONE" ? "done" : state === "WAITING" ? "wait" : ""}`.trim(), ariaHidden: "true" });
const SMALL = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
const some = (count, one, many) => `${SMALL[count] ?? count} ${count === 1 ? one : many}`;

// Evoker's own reader, from /add-on-parts.js.
const markdown = (text) => el("evoker-markdown", { className: "text", text });

/** Shows what went wrong, or nothing. */
const wrong = (error) => {
  get("wrong").textContent = error?.message ?? "";
  get("wrong").hidden = !error;
};
