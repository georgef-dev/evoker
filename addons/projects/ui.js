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
const day = (time) => (new Date(time).toDateString() === new Date().toDateString() ? `today at ${new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
  : new Date(time).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }));
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

// ---- How things stand
const ended = (work) => ["DONE", "FAILED", "STOPPED"].includes(work.state);
const works = (run) => (run ? [...run.leading, ...run.features.map((f) => f.work)].filter(Boolean) : []);
// Also what is asked by a part of the work, such as its review: until that is answered, all of it stands still.
const asking = (run) => works(run).filter((w) => !ended(w)).flatMap((w) => [w, ...w.parts?.nodes ?? []]).filter((w) => w?.state === "ASKING");
// Changes that are done, and wait for the person to let them in.
const waiting = (run) => (run?.features ?? []).filter((f) => f.work?.state === "HELD" && f.work.waitsFor === "RELEASE");
// Agents whose account is at its limit go on by themselves. An Evoker before 0.2.0 does not tell of it.
const PAUSED = typeof evoker.time === "function" ? " pausedUntil" : "";
const pausedWord = (w) => (w?.pausedUntil ? `Agents are at their limit until ${evoker.time(w.pausedUntil)}` : null);
const allPaused = (run) => {
  const left = works(run).filter((w) => !ended(w));
  return left.length && left.every((w) => w.pausedUntil) ? left.reduce((a, b) => (b.pausedUntil < a.pausedUntil ? b : a)) : null;
};
const going = (run) => works(run).some((w) => !ended(w));
const isDone = (f) => f.work?.state === "DONE";
const spentOn = (run) => (run ? works(run).reduce((a, w) => a + w.spentCents, run.beforeCents) : 0);

// Its new repository is not there yet, and until then its work waits.
const waitsForPlace = (project) => Boolean(project.place && !project.repository);
const making = (project) => waitsForPlace(project) && !["failed", "unsure"].includes(project.place.state);
// What has to be met first. Before 0.10 it could be only one, in `after`.
const waitsOn = (o) => (o.starts !== "after" ? [] : o.waitsFor?.length ? o.waitsFor : [o.after]).filter((x) => x && !x.removed);
const lostTrigger = (o) => (o.starts === "after" && !waitsOn(o).length) || (o.starts === "repository" && !o.repository);

// Where an objective stands, in words, and the dot that goes with it.
const standing = (project, o, track) => {
  const run = track?.run;
  if (asking(run).length) return ["Asks you something", "need"];
  if (waiting(run).length) return ["Something for you to try", "need"];
  // What the person left as it is waits for them no more.
  const need = run?.settled ? "" : "need";
  if (run?.state === "limit") return ["The money is used up", need];
  if (run?.state === "unmet") return ["Ended, but not met", need];
  if (run?.state === "failed") return ["Failed", need];
  if (run?.state === "going" && run.problem) return ["Could not start", "need"];
  if (lostTrigger(o)) return ["Does not know when to start", "need"];
  if (run?.state === "met") return ["Done", "done"];
  if (run?.state === "stopped") return [going(run) ? "Stopping" : "Stopped", ""];
  if (allPaused(run)) return [pausedWord(allPaused(run)), "wait"];
  if (going(run)) {
    const lead = run.leading.at(-1);
    if (lead && !ended(lead)) return [run.leading.length === 1 ? "The lead is planning" : "The lead is checking", "live"];
    return ["Being worked on", "live"];
  }
  if (project.idea) return ["Kept until you start the project", "wait"];
  if (project.paused) return ["Paused", "wait"];
  if (waitsForPlace(project)) return ["Waits for the repository", "wait"];
  if (run) return ["Waits for its turn", "wait"];
  return [o.starts === "once" ? "Starts in a moment" : o.starts === "schedule" ? "Waits for its time" : o.starts === "after" ? "Waits for another objective" : "Waits for a change", "wait"];
};

// All that waits for the person, the most pressing first.
const needsOf = (project, tracks) => {
  const needs = [];
  if (waitsForPlace(project) && !making(project)) needs.push({ kind: "place", word: project.place.state === "unsure" ? "Not clear whether the repository was made" : "The repository was not made" });
  for (const track of tracks) {
    const [word, dotted] = standing(project, track.objective, track);
    if (dotted === "need") needs.push({ kind: word, word, track });
  }
  if (project.repository?.problem) needs.push({ kind: "repository", word: "Changes do not get to GitHub" });
  return needs.sort((a, b) => (b.kind === "Asks you something") - (a.kind === "Asks you something"));
};

// How far it is. What the lead no longer needed for an objective that is met does not count.
const progress = (tracks) => {
  let [done, total] = [0, 0];
  for (const { run } of tracks) if (run) {
    const n = run.features.filter(isDone).length;
    done += n;
    total += run.state === "met" ? n : run.features.length;
  }
  return { done, total, words: !total ? null : done === total ? `${count(total, "feature")} done` : `${done} of ${total} features done` };
};
const meter = ({ done, total }) => (total && done < total ? make("span", { className: "meter-bar", ariaHidden: "true" }, make("span", { style: `width: ${Math.round((done / total) * 100)}%` })) : null);

// What a whole project does.
const stands = (project, tracks) => {
  const needs = needsOf(project, tracks);
  if (project.idea) return needs.length ? [`Idea, not started · ${needs[0].word}`, "need"] : project.idea.wish ? ["Idea, waits for you to start it", "need"] : ["Idea, not started", "wait"];
  if (needs.length) return [needs.length === 1 ? needs[0].word : `${needs.length} things need you`, "need"];
  if (tracks.some((t) => going(t.run))) {
    if (project.paused) return ["Paused, but what runs is finished first", "live"];
    const live = tracks.filter((t) => going(t.run)).map((t) => standing(project, t.objective, t));
    return live.every(([word]) => word === live[0][0]) ? live[0] : ["Being worked on", "live"];
  }
  if (project.paused) return ["Paused", "wait"];
  if (making(project)) return ["Its repository is being made", "live"];
  if (!tracks.length) return ["No objectives yet", "wait"];
  const idle = tracks.filter((t) => t.run?.state !== "met");
  if (idle.length) {
    const words = idle.map((t) => standing(project, t.objective, t)[0]);
    const turn = words.find((w) => ["Waits for its turn", "Starts in a moment"].includes(w));
    if (turn) return [turn, "wait"];
  }
  const next = tracks.map((t) => t.nextAt).filter(Boolean).sort()[0];
  if (next) return [`${idle.length ? "Starts" : "Done for now, next"} ${day(next)}`, "wait"];
  return idle.length ? standing(project, idle[0].objective, idle[0]) : ["Done", "done"];
};

// The newest thing it can tell: how an objective ended, or else a feature that got done.
const latest = (tracks) => {
  const newest = (list) => list.sort((a, b) => Date.parse(b.at ?? 0) - Date.parse(a.at ?? 0))[0] ?? null;
  return newest(tracks.flatMap((t) => [t.run, ...t.earlier].filter((r) => r?.summary).map((r) => ({ text: r.summary, at: r.endedAt ?? r.startedAt, track: t }))))
    ?? newest(tracks.flatMap((t) => (t.run?.features ?? []).filter(isDone).map((f) => ({ text: `${f.title} is done`, at: f.work.endedAt, feature: true }))));
};

// ---- Links to other sites. Evoker opens them in a new tab.
const canOpen = (url) => {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) && !/^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\])$/i.test(hostname);
  } catch { return false; }
};
const bare = (url) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");
const link = (url, text = bare(url)) => make(canOpen(url) ? "a" : "span", canOpen(url) ? { href: url, title: url } : {}, text);

// ---- Reading

// Every page of a list, once.
const everything = async (list, fields) => {
  const found = [];
  for (let after = null; ;) {
    const { page } = await evoker.ask(`query($after: ID) { page: ${list}(first: 100, after: $after) { nodes { ${fields} } next } }`, { after });
    found.push(...page.nodes);
    if (!(after = page.next)) return found;
  }
};
// Every page of a list, and again whenever something in it is different.
const liveList = (list, fields, first, shown, failed) => {
  const pages = [];
  const from = (i, after) => {
    if (pages[i] && pages[i].after === after) return;
    for (const p of pages.splice(i)) p.stop();
    const page = { after, nodes: null };
    pages[i] = page;
    page.stop = evoker.live(`query($after: ID) { page: ${list}(first: ${first}, after: $after) { nodes { ${fields} } next } }`, { after }, ({ page: { nodes, next } }) => {
      if (pages[i] !== page) return;
      page.nodes = nodes;
      if (next) from(i + 1, next); else for (const p of pages.splice(i + 1)) p.stop();
      if (pages.every((p) => p.nodes)) shown(pages.flatMap((p) => p.nodes));
    }, failed);
  };
  from(0, null);
};

// What each project cost: all work ever started for it. Runs are not enough, as only the newest are kept. Work that
// ended costs no more, so what is older than all that still goes is added up once.
const settled = { upTo: 0, spent: new Map() };
const spending = async () => {
  const found = [];
  for (let after = null; ;) {
    const { page } = await evoker.ask("query($after: ID) { page: allWork(first: 100, after: $after) { nodes { id state spentCents partOf { id } about { ... on projects_Project { id } } } next } }", { after });
    const fresh = page.nodes.filter((w) => w && Number(w.id) > settled.upTo);
    found.push(...fresh);
    if (!(after = page.next) || fresh.length < page.nodes.length) break;
  }
  const add = (map, w) => { if (w.about?.id && !w.partOf) map.set(w.about.id, (map.get(w.about.id) ?? 0) + w.spentCents); };
  const all = new Map();
  let still = true;
  for (const w of found.sort((a, b) => a.id - b.id)) {
    if (Number(w.id) <= settled.upTo) continue;
    if ((still &&= ended(w))) { add(settled.spent, w); settled.upTo = Number(w.id); } else add(all, w);
  }
  for (const [id, cents] of settled.spent) all.set(id, (all.get(id) ?? 0) + cents);
  return all;
};

// All projects, for the list and the card. `shown` gets them with those that need the person first, then what runs.
const overview = (shown, failed) => {
  let [projects, tracks, ideas, spent] = [null, null, null, new Map()];
  let asked = 0;
  const tell = async () => {
    if (!projects || !tracks || !ideas) return;
    const mine = ++asked;
    try { const now = await spending(); if (mine !== asked) return; spent = now; } catch (error) { failed(error); }
    const rank = { need: 0, live: 1 };
    shown(projects.filter((p) => !p.removed).map((it) => {
      const p = { ...it, idea: ideas.find((i) => i.project?.id === it.id) ?? null };
      const its = tracks.filter((t) => t.objective?.project?.id === p.id && !t.objective.removed).reverse();
      const [word, kind] = stands(p, its);
      return { ...p, word, kind, objectives: its.length, far: progress(its), last: latest(its), spent: spent.get(p.id) ?? 0 };
    }).sort((a, b) => (rank[a.kind] ?? (a.idea ? 3 : 2)) - (rank[b.kind] ?? (b.idea ? 3 : 2))));
  };
  liveList("projects_ideas", "id at wish project { id }", 100, (x) => { ideas = x; tell(); }, failed);
  liveList("projects_projects", "id name about paused removed place { id state } repository { id name url problem }", 50, (x) => { projects = x; tell(); }, failed);
  liveList("projects_tracks", `id nextAt objective { id removed starts after { id removed } waitsFor { id removed } repository { id } project { id } }
    run { id state settled problem summary startedAt endedAt beforeCents leading { id state spentCents${PAUSED} } features { id title work { id state endedAt spentCents waitsFor${PAUSED} parts(first: 5) { nodes { id state } } } } }
    earlier { id summary startedAt endedAt }`, 10, (x) => { tracks = x; tell(); }, failed);
};

// How changes in a repository get to where else it is, as Evoker tells it.
const SENDS = { PULL_REQUEST: "Changes go there as pull requests", PUSH: "Changes go straight in there", HERE: "Changes stay in Evoker and do not go there" };
const site = (url) => { const { hostname } = new URL(url); return hostname === "github.com" ? "On GitHub" : `At ${hostname}`; };

// In the list, the link to its repository is below the project, as a link cannot be inside a button.
const projectLine = (p) => {
  const url = p.repository?.url;
  return make("div", { className: "line-of-one", key: `line-${p.id}` }, projectItem(p),
    url && canOpen(url) ? make("a", { className: "goes", href: url, title: url, ariaLabel: `Repository of ${p.name}: ${bare(url)}` }, bare(url)) : null);
};
const projectItem = (p) => make("button", { type: "button", className: "item", key: `project-${p.id}`, onclick: () => evoker.open(`/project/${p.id}`) },
  make("span", { className: "item-words" },
    make("span", {}, p.name),
    make("span", { className: "meta" }, dot(p.kind), facts(p.word, p.far.words, p.objectives > (p.idea ? 0 : 1) && count(p.objectives, "objective")), (p.spent || !p.idea) ? make("span", { className: "on-narrow" }, ` · ${money(p.spent)} spent`) : null),
    meter(p.far),
    p.idea && p.about ? make("span", { className: "meta short" }, glance(p.about, 200)) : null,
    p.last ? make("span", { className: "meta short" }, `Latest: ${glance(p.last.text, 200)}`) : null),
  p.idea && !p.spent ? null : make("span", { className: "item-end meta on-wide" }, `${money(p.spent)} spent`));
