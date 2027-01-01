// The whole list, by project, with the filter above it.
const said = new Map(); // What went wrong with a loose end, by its id.
const busy = new Set();
const settledNow = new Set(); // Settled since the page was opened: these stay in their place, with a way back.
let agents = [];
let saved = null; // Which setting was just kept.
let settingWrong = null;

const save = (type, id, input) => evoker.ask(`mutation($id: ID, $input: looseends_${type}Input!) { it: looseends_put${type}(id: $id, input: $input) { id } }`, { id: id ?? null, input });

// ---- What the person does

const act = (end, does) => async () => {
  if (busy.has(end.id)) return;
  busy.add(end.id);
  said.delete(end.id);
  render();
  try { await does(); } catch (error) { said.set(end.id, error.message); }
  busy.delete(end.id);
  render();
};
const choose = (end, state, more = {}) => act(end, async () => {
  if (state === "done" || state === "never") settledNow.add(end.id); else settledNow.delete(end.id);
  const input = { end: end.id, state, at: new Date().toISOString(), ...more };
  const { it } = await save("Choice", null, input);
  // Shown at once, before it comes back by itself.
  if (!here.choices.some((c) => c.id === it.id)) here.choices = [{ ...input, id: it.id, end: { id: end.id }, work: null }, ...here.choices];
});

// Starts the work once: the name in `once` is the same for a second press, here or on another device, and Evoker
// gives the same work for the same name. Only after a fix ended can the next one start.
const fix = (end) => act(end, async () => {
  const report = (await evoker.ask("query($id: ID!) { it: work(id: $id) { answer } }", { id: end.sources[0].work })).it?.answer;
  let project = null;
  let repository = end.repository;
  if (end.group.key.startsWith("p")) {
    const id = end.group.key.slice(1);
    ({ project } = await evoker.ask("query($id: ID!) { project: projects_project(id: $id) { id name about unreviewed showFirst reviewer { id retired } lead { id retired } repository { id name } } }", { id }));
    const notes = [];
    for (let after = null; ;) {
      const { page } = await evoker.ask("query($after: ID) { page: projects_notes(first: 100, after: $after) { nodes { kind text words over project { id } pictures { id name } } next } }", { after });
      notes.push(...page.nodes.filter((n) => n?.project?.id === id));
      if (!(after = page.next)) break;
    }
    project = { ...project, notes: notes.reverse() };
    repository ??= project.repository;
  }
  const change = end.kind !== "you" && repository;
  const about = { type: "looseends_End", id: end.id };
  // A change goes in the way the person set for the project.
  if (change && project) {
    const reviewer = project.unreviewed ? null : [project.reviewer, project.lead].find((a) => a && !a.retired);
    await evoker.ask("mutation($about: ThingInput!, $reviewers: [ID!], $hold: Boolean) { setRule(about: $about, reviewers: $reviewers, hold: $hold) }",
      { about, reviewers: reviewer ? [reviewer.id] : [], hold: Boolean(project.showFirst) });
  }
  const { it } = await evoker.ask(`mutation($input: StartWork!) { it: startWork(input: $input) { ${WORK} } }`, { input: {
    title: `Loose end: ${end.text}`.slice(0, 90), ask: loose.fixAsk({ end, report, project, repository }),
    may: change ? "CHANGE" : "READ", repository: repository?.id ?? null, about, once: `fix-${end.id}-${end.stand.tries + 1}`,
  } });
  const { it: { id } } = await save("Choice", null, { end: end.id, state: "fix", work: it.id, at: new Date().toISOString() });
  if (!here.choices.some((c) => c.id === id)) here.choices = [{ id, state: "fix", end: { id: end.id }, work: it }, ...here.choices];
});

const focusOn = async (change) => {
  here.focus = { ...here.focus, ...change };
  focusing++;
  render();
  try {
    const { id } = (await save("Focus", here.focus.id, { groups: here.focus.groups, kind: here.focus.kind })).it;
    here.focus = { ...here.focus, id };
  } catch (error) { here.wrong = error.message; }
  focusing--;
  render();
};

const set = (name, change) => async () => {
  settingWrong = null;
  const { id, ...now } = { ...here.settings, ...change };
  here.settings = { id, ...now };
  render();
  try {
    const { it } = await save("Settings", id, { ...now, reader: now.reader?.id ?? null });
    here.settings.id = it.id;
    saved = name;
    setTimeout(() => { if (saved === name) { saved = null; render(); } }, 2000);
  } catch (error) { settingWrong = [name, error.message]; }
  render();
};

// ---- What it looks like

const first = (text) => plainLine(text ?? "").slice(0, 220);
const plainLine = (text) => text.replace(/[*`#>]/g, "").replace(/\s+/g, " ").trim();
const report = (id, words) => make("button", { type: "button", className: "from", onclick: () => evoker.open(`/report/${id}`) }, words);

const act3 = (end, again) => make("div", { className: "buttons" },
  button(again ?? "Fix it", fix(end), { disabled: busy.has(end.id), ariaLabel: `Fix it: ${end.text}` }),
  small("Done", choose(end, "done"), { disabled: busy.has(end.id), ariaLabel: `Done: ${end.text}` }),
  small("Doesn't matter", choose(end, "never"), { disabled: busy.has(end.id), ariaLabel: `Doesn't matter: ${end.text}` }));

const below = (end) => {
  const { state, by, words, fix: fixed, work } = end.stand;
  if (state === "maybe") return [
    make("div", { className: "says" },
      make("p", {}, make("strong", {}, fixed ? "The fix has ended. " : "This may be done. "), fixed ? first(by?.answer) : `“${plainLine(words ?? "")}”`),
      by ? report(by.id, fixed ? "Read all it said" : `${by.title} · ${date(by.endedAt)}`) : null),
    make("div", { className: "buttons" },
      button("Tick it off", choose(end, "done"), { disabled: busy.has(end.id), ariaLabel: `Tick it off: ${end.text}` }),
      button("Still open", choose(end, "open", { against: end.settledBy?.id ?? null }), { disabled: busy.has(end.id), ariaLabel: `Still open: ${end.text}` }))];
  if (state === "fixing") {
    const release = work.state === "HELD" && work.waitsFor === "RELEASE";
    const asks = work.state === "ASKING";
    return [make("div", { className: "says" },
      make("p", {}, dot(release || asks ? "need" : "live"), release ? "The fix is ready, and waits for your yes" : asks ? "The fix asks you something" : work.state === "WAITING" ? "The fix waits for its turn" : "Being fixed now"),
      release && work.approval ? make("dl", { className: "approval" }, make("div", {}, make("dt", {}, "Changes"), make("dd", {}, work.approval.changes)), make("div", {}, make("dt", {}, "Checked"), make("dd", {}, work.approval.checked))) : null),
    release ? make("div", { className: "buttons" }, button("Approve", act(end, () => evoker.ask("mutation($id: ID!) { release(id: $id) { id } }", { id: work.id })), { disabled: busy.has(end.id) })) : null,
    asks && evoker.openNeeds ? make("div", { className: "buttons" }, button("Answer it", () => evoker.openNeeds())) : null];
  }
  if (state === "failed") return [make("div", { className: "says" }, make("p", { className: "wrong" }, work.state === "STOPPED" ? "The fix was stopped." : "The fix did not work out."), work.answer ? make("p", {}, first(work.answer)) : null), act3(end, "Fix it again")];
  return [act3(end)];
};

const item = (end) => {
  if (loose.closed(end.stand.state)) return make("div", { className: "end gone", key: `end-${end.id}` },
    make("p", {}, `${end.stand.state === "done" ? "Done" : "Doesn't matter"}: ${end.text}`), small("Put back", choose(end, "open"), { disabled: busy.has(end.id), ariaLabel: `Put back: ${end.text}` }));
  const [source, ...more] = end.sources;
  return make("div", { className: "end", key: `end-${end.id}` },
    make("p", {}, end.text),
    report(source.work, `${source.title} · ${date(source.at)}${more.length ? ` · and ${count(more.length, "earlier report")}` : ""}`),
    ...below(end),
    said.has(end.id) ? make("p", { className: "wrong", role: "alert" }, said.get(end.id)) : null);
};

// How many there are of each kind in each project. The picture is also what chooses: a press on a project shows only that
// one, more can come with it, and a press on a kind shows only that kind.
const filter = ({ groups, focus, open, shown, hidden }) => {
  const most = Math.max(1, ...groups.map((g) => g.count));
  const there = groups.filter((g) => g.count || focus.groups?.includes(g.key));
  const byKind = (kind) => open.filter((e) => loose.passes({ groups: focus.groups }, e.group.key) && e.kind === kind).length;
  return make("section", { className: "group", key: "filter", ariaLabel: "Choose what to show" },
    make("div", { className: "kinds" }, loose.ORDER.map((k) => make("button", { type: "button", className: `kind-choice${focus.kind && focus.kind !== k ? " is-off" : ""}`, ariaPressed: String(focus.kind === k), onclick: () => focusOn({ kind: focus.kind === k ? null : k }) },
      make("i", { className: `mark ${k}`, ariaHidden: "true" }), make("b", {}, String(byKind(k))), make("span", {}, loose.KINDS[k])))),
    make("div", { className: "bars" }, there.map((g) => make("button", { type: "button", className: `bar${focus.groups && !focus.groups.includes(g.key) ? " is-off" : ""}`, key: `bar-${g.key}`, ariaPressed: String(Boolean(focus.groups?.includes(g.key))),
      ariaLabel: `${g.name}: ${facts(...g.kinds.map((n, i) => n && `${n} ${loose.KINDS[loose.ORDER[i]].toLowerCase()}`)) || "none"}`, onclick: () => focusOn({ groups: loose.toggle(focus.groups, g.key) }) },
      make("span", { className: "bar-name" }, g.name),
      make("span", { className: "bar-room" }, make("span", { className: "bar-all", style: `width: ${(100 * g.count) / most}%` },
        g.kinds.map((n, i) => (n ? make("i", { className: `${loose.ORDER[i]}${focus.kind && focus.kind !== loose.ORDER[i] ? " is-off" : ""}`, style: `flex-grow: ${n}` }) : null)))),
      make("span", { className: "bar-count" }, String(g.count))))),
    groups.length > there.length && !focus.groups ? make("p", { className: "meta" }, `Nothing loose in ${groups.filter((g) => !there.includes(g) && g.key !== "none").map((g) => g.name).join(", ") || "work without a project"}.`) : null,
    focus.groups || focus.kind ? make("div", { className: "hidden-line" },
      make("p", { className: "meta", role: "status" }, `Showing ${shown.length} of ${open.length}. ${hidden ? `${hidden} hidden, not gone.` : "Nothing is hidden."}`),
      small("Show all", () => focusOn({ groups: null, kind: null }))) : null);
};

const reading = () => {
  const s = here.status;
  if (!s) return make("p", { className: "meta reading", key: "reading" }, "The first reports are about to be read.");
  const all = s.read + s.unread;
  const why = {
    reading: "Reading now.",
    soon: `The next ones are read ${s.nextAt ? clock(s.nextAt) : "soon"}.`,
    limit: `Today's limit of ${money(here.settings.limitCents)} is used up. It goes on tomorrow.`,
    off: "Reading is off, as the daily limit is $0.00.",
    nobody: "There is no Sonnet agent to read them. Choose who reads, at the bottom of this page.",
    trouble: `Reading went wrong. It tries again ${s.nextAt ? clock(s.nextAt) : "later"}.`,
    stopped: "You stopped the reading. It goes on tomorrow.",
  }[s.state] ?? "";
  if (!s.unread) return null;
  return make("div", { className: "reading", key: "reading" },
    make("p", { className: "meta" }, dot(s.state === "reading" ? "live" : ["nobody", "trouble"].includes(s.state) ? "need" : ""), `${s.read} of ${count(all, "report")} read, so this list is not complete yet. ${why}`),
    make("div", { className: "meter-bar", ariaHidden: "true" }, Object.assign(make("span"), { style: `width: ${Math.round((100 * s.read) / Math.max(1, all))}%` })));
};

const keptWord = (name) => (saved === name ? make("span", { className: "kept", role: "status" }, "Saved") : settingWrong?.[0] === name ? make("span", { className: "wrong", role: "alert" }, settingWrong[1]) : null);
const settings = () => {
  const { limitCents, checks, reader } = here.settings;
  const s = here.status;
  const sonnet = agents.find((a) => /sonnet/i.test(a.model));
  return make("section", { className: "group", key: "settings" }, make("h2", {}, "Reading the reports"),
    make("p", { className: "meta" }, "An agent reads each finished report once. New ones are read in small groups, after half an hour or so."),
    make("div", { className: "panel" },
      make("div", { className: "item" },
        make("div", { className: "item-words" }, make("p", {}, "Most to spend in a day"), make("p", { className: "meta" }, "For reading only. A fix you start is not part of it."), keptWord("limit")),
        make("div", { className: "item-end" }, make("div", { className: "stepper", style: "grid-template-columns: var(--tap) 3.75rem var(--tap)" },
          make("button", { type: "button", ariaLabel: "Less", disabled: limitCents <= 0, onclick: () => set("limit", { limitCents: Math.max(0, here.settings.limitCents - 50) })() }, "−"),
          make("output", {}, money(limitCents)),
          make("button", { type: "button", ariaLabel: "More", disabled: limitCents >= 2000, onclick: () => set("limit", { limitCents: here.settings.limitCents + 50 })() }, "+")))),
      make("div", { className: "item" },
        make("div", { className: "item-words" }, make("p", {}, "Also read the checks of Projects"), make("p", { className: "meta" }, "Work called “Check: …”. These often say what is left for you, but there are many."), keptWord("checks")),
        make("div", { className: "item-end" }, make("label", { className: "switch" }, make("input", { type: "checkbox", role: "switch", ariaLabel: "Also read the checks of Projects", checked: Boolean(checks), onchange: ({ target }) => set("checks", { checks: target.checked })() }), make("span")))),
      make("div", { className: "item tall" },
        make("div", { className: "item-words" }, make("p", {}, "Who reads"), keptWord("reader")),
        make("div", { className: "item-end" }, make("select", { ariaLabel: "Who reads", value: reader?.id ?? "", onchange: ({ target }) => set("reader", { reader: target.value ? { id: target.value } : null })() },
          make("option", { value: "" }, sonnet ? `Sonnet, which costs less (${sonnet.name})` : "Sonnet (there is none yet)"), ...agents.map((a) => make("option", { value: a.id }, a.name))))),
      s ? make("dl", { className: "facts", style: "border-top: 1px solid var(--line)" },
        ...[["Reports read", `${s.read} of ${s.read + s.unread}`], ["Spent today", money(s.spentToday)], ["Spent in all", money(s.spentInAll)]].map(([dt, dd]) => make("div", {}, make("dt", {}, dt), make("dd", {}, dd)))) : null,
      s?.gaveUp ? make("div", { className: "item" }, make("div", { className: "item-words" }, make("p", {}, `${count(s.gaveUp, "report")} could not be read`), keptWord("retry")),
        make("div", { className: "item-end" }, button("Try again", set("retry", { retry: new Date().toISOString() })))) : null));
};

const past = ({ all, focus }) => {
  const gone = all.filter((e) => loose.closed(e.stand.state) && !settledNow.has(e.id) && loose.passes(focus, e.group.key, e.kind)).sort((a, b) => Number(b.stand.choice.id) - Number(a.stand.choice.id));
  if (!gone.length) return null;
  return make("section", { className: "group", key: "past" }, make("div", { className: "panel", style: "padding: 0" },
    unfold("past", "Settled by you", count(gone.length, "loose end"), make("div", {}, ...gone.slice(0, 60).map(item)))));
};

const MOST = 6; // Of each project at first. More than that is a wall.
const whole = new Set();
const render = () => {
  const { open = [], shown = [], hidden = 0 } = ready() ? view() : {};
  const n = open.length;
  const title = ready() ? make("h1", { className: "headline", key: "title" }, n ? `${hidden ? `${shown.length} of ` : ""}${count(n, "loose end")}.` : "Nothing is loose.")
    : make("div", { className: "title", key: "title" }, make("h1", {}, "Loose ends"));
  const wrong = here.wrong ? make("p", { className: "wrong", role: "alert", key: "wrong" }, here.wrong) : null;
  if (!ready()) return show(title, wrong ?? "");
  const now = view();
  const visible = now.all.filter((e) => loose.passes(now.focus, e.group.key, e.kind) && (!loose.closed(e.stand.state) || settledNow.has(e.id)));
  const none = !now.all.length
    ? here.status?.state === "done" && !here.status.gaveUp ? "New reports are read as they come in." : "Agents often end with what is not tested, not done, or left to you. This page keeps those lines, so that they are not forgotten."
    : now.hidden ? "Nothing is loose here." : "New reports are read as they come in.";
  show(title, wrong, reading(), now.all.length ? filter(now) : null,
    ...now.groups.map((g) => {
      const its = visible.filter((e) => e.group.key === g.key).sort(loose.byKind);
      const few = its.length > MOST + 1 && !whole.has(g.key) ? its.slice(0, MOST) : its;
      return its.length ? make("section", { className: "group ends", key: `group-${g.key}` }, make("h2", {}, g.name), make("div", {},
        ...few.flatMap((e, i) => [e.kind !== its[i - 1]?.kind && !now.focus.kind ? make("p", { className: "kind", key: `kind-${g.key}-${e.kind}` }, make("i", { className: `mark ${e.kind}`, ariaHidden: "true" }), loose.KINDS[e.kind]) : null, item(e)])),
        few.length < its.length ? small(`All ${its.length} of ${g.name}`, () => { whole.add(g.key); render(); }) : null) : null;
    }),
    visible.length ? null : make("p", { className: "lede", key: "none" }, none),
    past(now), settings());
};

watch(render);
evoker.live("{ agents(first: 50) { nodes { id name model retired } } }", {}, ({ agents: { nodes } }) => { agents = nodes.filter((a) => !a.retired); render(); }, () => {});
render();
// The day of the limit is that of the person, so the program must know where they are.
const zoned = setInterval(() => {
  if (!ready()) return;
  clearInterval(zoned);
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  if (timeZone && here.settings.zone !== timeZone) set("zone", { zone: timeZone })();
}, 500);
