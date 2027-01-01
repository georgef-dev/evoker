// The formal checks of a project's repository, as Evoker keeps them. They are only read here: Evoker checks, stores and
// checks again by itself. The first half knows nothing of the page, so that a test can load it alone.
globalThis.checks = {
  // Worst first. What holds needs nobody.
  ORDER: ["FAILS", "UNABLE", "CHECKING", "WAITING", "HOLDS"],
  // Those of one repository. One without a repository, or a project without one, has nothing to do with the other.
  of: (models, repository) => (repository ? models.filter((m) => m?.repository?.id === repository.id) : []),
  sort: (models) => [...models].sort((a, b) => checks.ORDER.indexOf(a.state) - checks.ORDER.indexOf(b.state) || b.id - a.id),
  many: (n) => {
    const large = (by, word) => `${Math.round(n / by * 10) / 10} ${word}`;
    return n >= 1e9 ? large(1e9, "billion") : n >= 1e6 ? large(1e6, "million") : n.toLocaleString("en-US");
  },
  tried: (n) => `${checks.many(n)} ${n === 1 ? "situation" : "situations"} tried`,
  took: (s) => (s < 1 ? "Under a second" : s < 90 ? `${s} ${s === 1 ? "second" : "seconds"}` : `${Math.round(s / 60)} minutes`),
  // SendEmail is said as "Send email".
  plain: (name) => { const s = name.replace(/_/g, " ").replace(/([a-z\d])([A-Z])/g, "$1 $2").trim(); return s.slice(0, 1).toUpperCase() + s.slice(1).replace(/ [A-Z](?=[a-z])/g, (x) => x.toLowerCase()); },

  // What the checker wrote, taken apart. Evoker calls it FAILS also when the model could not be read, or cannot catch
  // anything. That says nothing about the rule, so it is told apart. What is not recognised is `unclear`, never guessed.
  read: (found) => {
    const text = String(found ?? "").replace(/\r/g, "");
    if (/\.broken\.cfg some rule must fail, and none did/.test(text)) return { kind: "toothless", steps: [] };
    if (/names no INVARIANT or PROPERTY/.test(text)) return { kind: "ruleless", steps: [] };
    if (/\*\*\*\s*Parse Error|Parsing or semantic analysis failed/.test(text)) return { kind: "unread", steps: [] };
    const broken = /^Error: (?:Invariant|Action property) (\S+)(?: of module \S+)? is violated/m.exec(text);
    const kind = broken ? "broken" : /^Error: (?:Temporal properties were violated|Temporal property \S+ is violated)/m.test(text) ? "never" : /^Error: Deadlock reached/m.test(text) ? "stuck" : "unclear";
    const steps = [];
    let [step, end] = [null, null];
    if (kind !== "unclear") for (const line of text.split("\n")) {
      const head = /^State (\d+): ?<?(\w+)?/.exec(line);
      const back = /^Back to state (\d+)/.exec(line);
      if (head && /^State \d+: Stuttering/.test(line)) { end = { still: true }; step = null; }
      else if (head) steps.push(step = { name: /<Initial predicate>/.test(line) ? null : head[2] ?? null, lines: [] });
      else if (back) { end = { back: Number(back[1]) }; step = null; }
      else if (/violated by the initial state/.test(line)) steps.push(step = { name: null, lines: [] });
      else if (!line.trim()) { if (step?.lines.length) step = null; }
      else if (step) step.lines.push(line);
    }
    let before = new Map();
    for (const s of steps) {
      const values = new Map();
      let last = null;
      for (const line of s.lines) {
        const [, name, value] = /^(?:\/\\ )?([A-Za-z_]\w*) = ?(.*)$/.exec(line) ?? [];
        if (name && (line.startsWith("/\\") || !last)) values.set(last = name, value);
        else if (last) values.set(last, `${values.get(last)} ${line.trim()}`.trim());
      }
      s.changed = [...values].filter(([name, value]) => before.get(name) !== value);
      delete s.lines;
      before = values;
    }
    return { kind, rule: broken?.[1] ?? null, steps, end };
  },
};

// ---- On the page

const LAST_STEPS = 30;
const SHOWN_HOLDING = 5;
const lapsed = (m) => ["CHECKING", "WAITING"].includes(m.state);
// Whether the rule itself was found broken, or the check only came to nothing.
const broke = (m) => m.state === "FAILS" && ["broken", "never", "stuck"].includes(checks.read(m.found).kind);
const stateWord = (m) => ({ HOLDS: "Holds", CHECKING: "Being checked now", WAITING: "Waits to be checked", UNABLE: "Could not be checked" })[m.state] ?? (broke(m) ? "Does not hold" : "Did not pass the check");
const mark = (state) => make("span", { className: `mark ${state.toLowerCase()}`, ariaHidden: "true" });

const SAYS = {
  broken: ({ steps }) => (steps.length > 1 ? `Evoker found a way to break this rule in the model. It takes ${count(steps.length - 1, "step")} from the start.` : steps.length ? "In the model, this rule is already broken at the very start." : "Evoker found a way to break this rule in the model."),
  never: () => "Evoker found a way things can go in the model that ends up against this rule.",
  stuck: () => "In the model, things can come to a point where nothing more can happen.",
  toothless: () => "This check shows nothing yet. With its protection left out, the model should catch the mistake, and it did not. So it cannot tell whether the rule holds.",
  ruleless: () => "This check shows nothing yet. The model does not say which rule to check.",
  unread: () => "The checker could not read the model. That says nothing about the rule itself.",
  unclear: () => "The check did not pass. What the checker wrote is below, as it is.",
};
const stepList = ({ steps, end }) => {
  const shown = steps.slice(-LAST_STEPS);
  const first = steps.length - shown.length;
  return make("div", { className: "steps" },
    first ? make("p", { className: "meta" }, `The last ${shown.length} of ${steps.length}. All are in the checker's own words below.`) : null,
    make("ol", {}, shown.map((s, i) => make("li", {},
      make("span", { className: "step-name" }, s.name ? checks.plain(s.name) : first + i ? "A step without a name" : "At the start"),
      s.changed.length ? make("span", { className: "step-values" }, s.changed.map(([name, value]) => make("code", {}, `${name} = ${cut(value, 300)}`))) : make("span", { className: "meta" }, "Nothing changes"))).map((li, i) => { li.dataset.n = String(first + i); return li; })),
    end?.back ? make("p", {}, end.back === 1 ? "Then it is back at the start, and this can go on for ever." : `Then it is back at step ${end.back - 1}, and this can go on for ever.`) : end?.still ? make("p", {}, "After that, nothing more happens.") : null,
    make("p", { className: "meta" }, "The names and values are the model's own. Each step shows what changed."));
};
const plainFold = (key, title, ...more) => make("details", { key, className: "plain-fold" }, make("summary", {}, title), ...more);
const failure = (m) => {
  const it = checks.read(m.found);
  const parts = [make("p", {}, SAYS[it.kind](it))];
  const title = it.end?.back ? "How that goes, step by step" : "How it gets there, step by step";
  if (it.steps.length > 1) parts.push(it.steps.length <= 9 ? [make("p", { className: "meta" }, title), stepList(it)] : plainFold(`steps-${m.id}`, title, stepList(it)));
  else if (it.steps.length) parts.push(stepList(it));
  return parts.flat();
};

// The work it came from. An add-on can open only its own pages, so that leads to the objective, or to where the change is.
const fromWork = (m) => {
  const w = m.work;
  if (!w) return null;
  if (w.about?.id && w.about.id !== projectId) return make("p", { className: "meta" }, "Made in another project that uses this repository.");
  const ids = [w, w.partOf, w.partOf?.partOf].filter(Boolean).map((x) => x.id);
  const o = objectives.find((x) => { const t = trackOf(x); return [t.run, ...t.earlier].some((r) => [...(r?.leading ?? []), ...(r?.features ?? []).map((f) => f.work)].some((y) => y && ids.includes(y.id))); });
  const url = [w, w.partOf].find((x) => x?.link && canOpen(x.link))?.link;
  return make("div", { className: "from-work" }, make("p", {}, make("span", { className: "meta" }, `From work ${w.id}`), make("br"), w.title),
    o || url ? make("div", { className: "buttons" }, o ? button("Open its objective", () => openObjective(o), { ariaLabel: `Open the objective this came from: ${nameOf(o)}` }) : null, url ? Object.assign(link(url, "See the change"), { className: "button" }) : null) : null);
};

const checkItem = (m, open = false) => {
  const fact = (name, value) => (value ? make("div", {}, make("dt", {}, name), make("dd", {}, value)) : null);
  const rule = m.rule?.trim();
  const when = m.checkedAt ? `${lapsed(m) ? "last checked" : m.state === "UNABLE" ? "tried" : "checked"} ${day(m.checkedAt)}` : null;
  // While it is checked anew, what came out before says nothing.
  const states = m.state === "HOLDS" && m.states !== null ? m.states : null;
  return make("details", { key: `check-${m.id}-${m.state === "FAILS" ? "fails" : "is"}`, className: `check-item ${m.state.toLowerCase()}`, open },
    make("summary", { className: "item" }, mark(m.state), make("span", { className: "item-words" },
      make("span", { className: "rule" }, rule || checks.plain(m.name)),
      make("span", { className: "meta" }, facts(stateWord(m), states !== null && checks.tried(states), !rule && "its rule was not written down", when)))),
    make("div", { className: "item-more" },
      m.state === "HOLDS" ? make("p", {}, "Nothing that was tried breaks the rule. With its protection left out it does break, so the model can catch the mistake.") : null,
      m.state === "FAILS" ? failure(m) : null,
      m.state === "UNABLE" ? make("p", {}, "Evoker could not check this one here. That says nothing about the rule itself.") : null,
      m.state === "CHECKING" ? make("p", {}, "Evoker is checking this now. What comes out shows here by itself.") : null,
      m.state === "WAITING" ? make("p", {}, "Evoker checks this when its turn comes. What comes out shows here by itself.") : null,
      m.found && !lapsed(m) ? plainFold(`raw-${m.id}`, "What the checker wrote", make("pre", { className: "raw-found", tabIndex: 0 }, m.found)) : null,
      make("dl", { className: "facts" }, fact("Situations tried", states !== null && states >= 1e6 && states.toLocaleString("en-US")), fact("Checking took", !lapsed(m) && m.seconds !== null && checks.took(m.seconds)), fact("The model", m.name)),
      fromWork(m)));
};

// How many there are of each, with the same mark as in the list. It is also what explains the bar.
const tally = (models) => {
  const n = (test) => models.filter(test).length;
  return [["FAILS", n(broke), (x) => `${x === 1 ? "does" : "do"} not hold`], ["FAILS", n((m) => m.state === "FAILS" && !broke(m)), () => "did not pass the check"], ["UNABLE", n((m) => m.state === "UNABLE"), () => "could not be checked"],
    ["CHECKING", n((m) => m.state === "CHECKING"), () => "being checked"], ["WAITING", n((m) => m.state === "WAITING"), (x) => `${x === 1 ? "waits" : "wait"} to be checked`], ["HOLDS", n((m) => m.state === "HOLDS"), (x) => (x === 1 ? "holds" : "hold")]].filter(([, x]) => x).map(([state, x, word]) => ({ state, words: `${x} ${word(x)}` }));
};
const headline = (models) => {
  const [n, holds] = [models.length, models.filter((m) => m.state === "HOLDS").length];
  return n === 1 ? (holds ? "The one rule holds" : "One rule") : holds === n ? `All ${n} rules hold` : `${holds} of ${n} rules hold`;
};

// The same switch as in Evoker's Settings: one for everything. An Evoker from before it has none.
let checksLater;
let checksWrong = "";
let checksChoice; // One and the same all along, so that the keyboard stays on it.
const putOff = async (later) => {
  const before = checksLater;
  [checksLater, checksWrong] = [later, ""];
  render();
  try { await evoker.ask("mutation($later: Boolean!) { setChecksLater(later: $later) }", { later }); } catch (error) { [checksLater, checksWrong] = [before, error.message]; }
  render();
};
const checksSwitch = () => {
  if (checksLater === undefined) return null;
  checksChoice ??= choice("When rules are checked", [["now", "While building"], ["later", "Later"]], "", (value) => void putOff(value === "later"));
  for (const input of checksChoice.querySelectorAll("input")) input.checked = (input.value === "later") === checksLater;
  return make("div", { className: "item tall", key: "checks-switch" }, make("div", { className: "item-words" }, make("p", {}, "Check rules"),
    make("p", { className: "meta" }, checksLater ? "Agents build without them, in all projects. What is in place is checked when you choose “While building” again." : "Checks run beside the work, and agents don’t wait for them. This is for all projects.")),
  own("checks-when", () => checksChoice), checksWrong ? make("p", { className: "wrong", role: "alert" }, checksWrong) : null);
};

const inPlace = () => checks.sort(checks.of(models, project.repository).filter((m) => m.inPlace));
const checksGroup = () => {
  const r = project.repository;
  if (!r) return null;
  const head = [make("h2", {}, "Formal checks"), make("p", { className: "meta" }, "Rules that must never break, each tried out in a small model. This does not show that the app's code follows them.")];
  if (modelsWrong) return make("section", { className: "group", key: "checks" }, head, make("div", { className: "panel" }, make("p", { className: "item wrong", role: "alert" }, `The checks could not be read: ${modelsWrong}`)));
  const all = checks.sort(checks.of(models, r));
  const when = checksSwitch();
  if (!all.length) return when && make("section", { className: "group", key: "checks" }, head, make("div", { className: "panel" }, when, make("p", { className: "item meta", key: "checks-none" }, "No rules are written down for this one yet.")));
  const [there, made] = [all.filter((m) => m.inPlace), all.filter((m) => !m.inPlace)];
  const [holds, rest] = [there.filter((m) => m.state === "HOLDS"), there.filter((m) => m.state !== "HOLDS")];
  const fails = rest.filter((m) => m.state === "FAILS").length;
  const shown = holds.length > SHOWN_HOLDING + 1 ? holds.slice(0, SHOWN_HOLDING) : holds;
  const folded = holds.slice(shown.length);
  const tried = holds.reduce((a, m) => a + (m.states ?? 0), 0);
  const others = sharing.filter((p) => !p.removed && p.id !== projectId && p.repository?.id === r.id).map((p) => p.name);
  return make("section", { className: "group", key: "checks" }, head, make("div", { className: "panel" }, when,
    there.length ? make("div", { className: "checks-head", key: "checks-head" },
      make("p", { className: "checks-figure", role: "status" }, headline(there)),
      there.length > 1 ? make("div", { className: "checks-bar", ariaHidden: "true" }, there.map((m) => make("span", { className: m.state.toLowerCase(), title: `${stateWord(m)}: ${m.rule?.trim() || checks.plain(m.name)}` }))) : null,
      holds.length === there.length ? null : make("p", { className: "tally meta" }, tally(there).map(({ state, words }) => make("span", {}, mark(state), words))),
      holds.length > 1 && tried ? make("p", { className: "meta" }, `${checks.tried(tried)} in all${rest.length ? `, for the ${holds.length} rules that hold` : ""}`) : null) : null,
    rest.map((m) => checkItem(m, m.state === "FAILS" && fails < 3)),
    shown.map((m) => checkItem(m)),
    folded.length ? unfold("checks-more", `${count(folded.length, "more rule")} that ${folded.length === 1 ? "holds" : "hold"}`, null, make("div", { className: "inside" }, folded.map((m) => checkItem(m)))) : null,
    made.length ? unfold("checks-made", `${count(made.length, "check")} still being made`, facts("In changes that are not in yet, so not counted above", ...tally(made).map((t) => t.words)), make("div", { className: "inside" }, made.map((m) => checkItem(m)))) : null,
    others.length ? make("p", { className: "item meta", key: "checks-shared" }, `These belong to the repository ${r.name}. ${others.join(" and ")} ${others.length === 1 ? "uses" : "use"} it too, and ${others.length === 1 ? "shows" : "show"} the same.`) : null));
};
// The section is further down. What fails, or else when rules are checked, is said right under the name of the project, and leads there.
const checksLine = () => {
  const bad = tally(inPlace()).filter((t) => t.state === "FAILS");
  const line = (...words) => make("p", { className: "stands", key: "checks-line" }, make("button", { type: "button", className: "text-control checks-line", onclick: () => document.querySelector("[data-key=checks]").scrollIntoView({ block: "start" }) }, ...words));
  if (bad.length) return line(mark("FAILS"), `Formal checks: ${bad.map((t) => t.words).join(", ")}`);
  return project.repository && checksLater !== undefined ? line(checksLater ? "Formal checks are off for now" : "Formal checks run while building") : null;
};

let models = [];
let modelsWrong = null;
let sharing = []; // Every project, to tell which others use the same repository.
const readChecks = () => {
  liveList("formalModels", `id name rule state states seconds found checkedAt inPlace repository { id }
    work { id title link about { ... on projects_Project { id } } partOf { id link partOf { id } } }`, 50, (list) => { [models, modelsWrong] = [list, null]; render(); },
  // An Evoker from before there were formal models has nothing to show, which is not a mistake.
  (error) => { if (/unknown field/i.test(error.message)) return; modelsWrong = error.message; render(); });
  evoker.live("{ checksLater }", {}, (data) => { checksLater = data.checksLater; render(); }, () => {});
  liveList("projects_projects", "id name removed repository { id }", 100, (list) => { sharing = list; render(); }, tell);
};
