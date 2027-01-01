// What the pages and the card share.

// ---- Elements. A page is described anew each time something changed, and `show` brings what is on the screen
// in line with that. So what is open stays open, and a field somebody types in is left alone.
const make = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name === "key") node.dataset.key = value;
    else if (name in node && name !== "list") node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  if (tag === "select" && props.value !== undefined && props.value !== null) node.value = props.value;
  return node;
};
// Something with a life of its own, like a form. It is made once, and then stays until it is no longer asked for.
const own = (key, fill) => {
  const node = make("div", { key });
  node.fill = fill;
  return node;
};
const HANDLERS = ["onclick", "onchange", "oninput", "onsubmit", "onkeydown"];
const become = (here, wanted) => {
  if (here.nodeType !== 1) { if (here.nodeValue !== wanted.nodeValue) here.nodeValue = wanted.nodeValue; return; }
  if (wanted.fill) return;
  // A part of Evoker's own draws what is in it by itself.
  if (here.tagName === "EVOKER-MARKDOWN") { if (here.text !== wanted.text) here.text = wanted.text; return; }
  for (const { name } of [...here.attributes]) if (!wanted.hasAttribute(name) && name !== "open") here.removeAttribute(name);
  for (const { name, value } of wanted.attributes) if (name !== "open" && here.getAttribute(name) !== value) here.setAttribute(name, value);
  for (const name of HANDLERS) here[name] = wanted[name];
  if (here.tagName !== "TEXTAREA") inside(here, wanted);
  if ("value" in wanted && /^(INPUT|TEXTAREA|SELECT)$/.test(here.tagName) && here !== document.activeElement && here.value !== wanted.value) here.value = wanted.value;
};
const place = (parent, node, before) => (node.isConnected && parent.moveBefore ? parent.moveBefore(node, before) : parent.insertBefore(node, before));
const inside = (here, wanted) => {
  const keys = new Set([...wanted.children].map((c) => c.dataset.key).filter(Boolean));
  for (const old of [...here.children]) if (old.dataset.key && !keys.has(old.dataset.key)) old.remove();
  const keyed = new Map([...here.children].filter((c) => c.dataset.key).map((c) => [c.dataset.key, c]));
  let at = here.firstChild;
  for (const next of [...wanted.childNodes]) {
    const key = next.dataset?.key;
    const old = key ? keyed.get(key) : at;
    if (old && old.nodeName === next.nodeName && old.dataset?.key === key) {
      if (old === at) at = at.nextSibling; else place(here, old, at);
      become(old, next);
    } else {
      if (next.fill) next.append(next.fill());
      for (const n of next.querySelectorAll?.("[data-key]") ?? []) if (n.fill) n.append(n.fill());
      for (const n of [next, ...next.querySelectorAll?.("details") ?? []]) if (n.tagName === "DETAILS" && wasOpen.get(n.dataset.key)) n.open = true;
      here.insertBefore(next, at);
    }
  }
  while (at) { const after = at.nextSibling; at.remove(); at = after; }
};
// At most one solid button is on the screen: that of what the person is doing, or else of the first thing that waits.
const wasOpen = new Map(); // What is unfolded, by its key, for when it moves to another part of the page.
let [showing, later] = [false, null];
const show = (...nodes) => {
  if (showing) { later = nodes; return; } // Taking a field away can keep what was typed in it, and that shows again.
  showing = true;
  try {
    for (const d of document.querySelectorAll("details[data-key]")) wasOpen.set(d.dataset.key, d.open);
    inside(document.body, make("div", {}, ...nodes));
  } finally { showing = false; }
  if (later) { const next = later; later = null; return show(...next); }
  const mains = [...document.querySelectorAll("[data-main]")].filter((b) => b.checkVisibility());
  const first = mains.reduce((a, b) => (a && Number(a.dataset.main) >= Number(b.dataset.main) ? a : b), null);
  for (const b of mains) b.classList.toggle("solid", b === first);
};

const dot = (kind) => make("span", { className: `dot ${kind}`.trim(), ariaHidden: "true" });
const button = (word, onclick, more = {}) => make("button", { className: "button", type: "button", onclick, ...more }, word);
const small = (word, onclick, more = {}) => button(word, onclick, { className: "text-control", ...more });
const facts = (...words) => words.filter(Boolean).join(" · ");
const unfold = (key, title, meta, ...more) => make("details", { key }, make("summary", { className: "item" }, make("span", { className: "item-words" },
  make("span", {}, title), meta ? make("span", { className: "meta" }, meta) : null)), ...more);

// ---- Words
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const date = (time) => new Date(time).toLocaleDateString([], { month: "short", day: "numeric" });
const clock = (time) => (new Date(time).toDateString() === new Date().toDateString() ? `at ${new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "tomorrow");

// ---- Links to other sites. Evoker opens them in a new tab.
const canOpen = (url) => {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) && !/^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\])$/i.test(hostname);
  } catch { return false; }
};
const bare = (url) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const link = (url, text = bare(url)) => make(canOpen(url) ? "a" : "span", canOpen(url) ? { href: url, title: url } : {}, text);
