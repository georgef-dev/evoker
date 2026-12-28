// The page of one project: what needs the person, what goes on, what came out, and then the rest, folded away. Each
// objective has a page of its own, with the chat about it.

const objectiveItem = (o) => {
  const track = trackOf(o);
  const [word, kind] = standing(project, o, track);
  const far = progress([track]);
  return make("button", { type: "button", className: "item", key: `objective-${o.id}`, onclick: () => openObjective(o) },
    make("span", { className: "item-words" }, make("span", {}, nameOf(o)),
      make("span", { className: "meta" }, dot(kind), facts(word, far.words, o.starts !== "once" && when(o), next(track))), isActive(o) ? meter(far) : null));
};

// ---- Its repository

// The one place where it is shown and changed. Other parts of the page lead here.
const openWhere = async () => {
  await opening("where", "project", (close) => whereForm(project, async (where) => { await changeProject(where); close(); }, close), "select")();
  document.querySelector("[data-key=repository]")?.scrollIntoView({ block: "nearest" });
};
const address = (r) => (r.url ? make("p", {}, Object.assign(link(r.url), { className: "goes" })) : null);
const askOf = (r) => asks.find((a) => a.repository?.id === r.id && !a.closed);

const whereItem = () => {
  const r = project.repository;
  const configure = open?.kind === "where" ? null : button("Configure", openWhere, { id: "configure" });
  const item = (title, state, more, ...buttons) => make("div", { className: "item wraps", key: "where-now" },
    make("div", { className: "item-words" }, make("p", {}, title), make("p", { className: "meta", role: "status" }, state), more), make("div", { className: "item-end" }, buttons, configure));
  if (!r && project.place) {
    const full = `${project.place.owner}/${project.place.name}`;
    return making(project) ? item(full, [dot("live"), "It is being made on GitHub. Work starts after that."]) : item("No repository yet", [dot("need"), `${full} is not there. Work waits for it.`]);
  }
  if (!r) return item("No repository", "Agents only give answers in this project.");
  if (r.url) return item(r.name, [r.problem ? dot("need") : null, facts(site(r.url), SENDS[r.sends], r.problem && "Right now they do not get there")], address(r));
  const asked = askOf(r);
  const put = (word) => (open?.kind === "github" ? null : button(word, opening("github", r.id, (close) => githubForm(r, asked, close, close), "select"), { id: "put-on-github" }));
  if (!asked) return item(r.name, "Only in Evoker, so it has no web address yet.", null, put("Put it on GitHub"));
  return [
    make("div", { className: "item", key: "where-now" }, make("div", { className: "item-words" }, make("p", {}, r.name),
      make("p", { className: "meta", role: "status" }, dot("need"), `Waits for your yes, to go to ${asked.owner}/${asked.name}. Asked ${day(asked.askedAt)}.`),
      make("p", {}, "Press “A question for you” at the top of the screen, and answer there. On a phone it is a dot with a number. After a yes the link comes here by itself."),
      make("p", { className: "meta" }, "If you said no, or Evoker told you there that it did not work, ask again. You can choose another owner or name."))),
    open?.kind === "github" ? null : make("div", { className: "panel-foot", key: "where-foot" },
      small("Leave it in Evoker", doing("leave", () => putAsk(asked.id, { ...askInput(asked), closed: true }))), configure, put("Ask again")),
  ];
};

// What only starts an objective is not where the work goes, but the person chose it, so it is shown too.
const watched = () => {
  const by = new Map();
  for (const o of objectives) if (o.starts === "repository" && o.repository && o.repository.id !== project.repository?.id) by.set(o.repository.id, [...by.get(o.repository.id) ?? [], o]);
  return [...by.values()].map((its) => {
    const [o] = its;
    const r = o.repository;
    return make("div", { className: "item wraps", key: `watched-${r.id}` }, make("div", { className: "item-words" }, make("p", {}, r.name),
      make("p", { className: "meta" }, `A change here starts: ${its.map(nameOf).join(", ")}`), make("p", { className: "meta" }, r.problem ? [dot("need"), `${site(r.url)} · Out of step with Evoker: ${r.problem}`] : r.url ? site(r.url) : "Only in Evoker, so it has no web address."), address(r)),
    its.length > 1 ? null : make("div", { className: "item-end" }, button("Change", () => openObjective(o), { ariaLabel: `Change when it starts: ${nameOf(o)}` })));
  });
};

const repositoryGroup = () => {
  const r = project.repository;
  if (open?.kind === "github" && (open.id !== r?.id || r.url)) open = null; // It got there, or another one is used now.
  const configuring = opened("where", "project");
  return make("section", { className: "group", key: "repository" }, make("h2", {}, "Repository"), make("div", { className: "panel" },
    whereItem(),
    saying("leave"),
    r ? opened("github", r.id) : null,
    configuring && r?.url ? make("div", { className: "item", key: "sends" }, make("div", { className: "item-words" }, make("p", {}, "How changes are sent"),
      make("p", { className: "meta" }, `${SENDS[r.sends] ?? "Evoker does not say"}. Only Evoker itself can change that. ${IN_EVOKER} Press ${r.name} there and choose.`))) : null,
    configuring,
    watched()));
};

// ---- The page of the project: what all its agents read before they begin

const change = (n, changes) => putNote(n.id, { project: projectId, kind: n.kind, text: n.text, words: n.words, from: n.from, pictures: (n.pictures ?? []).map((a) => a.id), by: n.by, at: n.at, over: n.over, ...changes });
const noteItem = (n, ...buttons) => make("div", { className: "item wraps", key: `note-${n.id}` },
  make("div", { className: "item-words" }, make("p", {}, n.text),
    n.words && n.words !== n.text ? make("p", { className: "meta" }, `You said “${n.words}”${n.from ? `, ${n.from}` : ""}`) : null,
    make("p", { className: "meta" }, facts(n.over || ({ person: "You wrote this", lead: "A lead wrote this", agent: "An agent wrote this" })[n.by], day(n.at)))),
  make("div", { className: "item-end" }, (n.pictures ?? []).map((a) => button(cut(a.name, 24), () => evoker.openArtifact(a.id), { ariaLabel: `Open ${a.name}` })), buttons), saying(`note-${n.id}`));
// Pictures that work in its repository made, also work from before or from the chat.
const picturesOf = async () => {
  if (!project.repository) return [];
  const { it } = await evoker.ask("query($id: ID!) { it: repository(id: $id) { work(first: 40) { nodes { title artifacts(first: 30) { nodes { id name } } } } } }", { id: project.repository.id });
  return it.work.nodes.flatMap((w) => (w?.artifacts?.nodes ?? []).filter((a) => PICTURE.test(a.name)).map((a) => ({ ...a, from: w.title }))).slice(0, 60);
};
const noteForm = async (close) => {
  const all = (await picturesOf()).filter((a) => !isLook(a.id));
  const kind = select([["decided", "Decided"], ...(all.length ? [["look", "The look I approve"]] : []), ["open", "Still open"]]);
  const chosen = new Set();
  const pick = make("div", { className: "pictures", hidden: true }, all.map((a) => make("div", { className: "item wraps" },
    make("label", { className: "item-words" }, make("input", { type: "checkbox", onchange: ({ target }) => (target.checked ? chosen.add(a.id) : chosen.delete(a.id)) }), make("span", {}, a.name), make("span", { className: "meta" }, a.from)),
    make("div", { className: "item-end" }, button("Open", () => evoker.openArtifact(a.id), { ariaLabel: `Open ${a.name}` })))));
  kind.onchange = () => { pick.hidden = kind.value !== "look"; };
  const text = make("textarea", { rows: 4, required: true });
  return form([field("What it is", kind, "What is decided, agents keep to. What is still open, they know of."), pick, field("In your words", text, "One on each line.", true)], async () => {
    const lines = text.value.split("\n").map((l) => l.replace(/^\s*[-*•]\s+/, "").trim()).filter(Boolean);
    if (!lines.length) throw new Error("Write at least one line.");
    if (kind.value === "look" && !chosen.size) throw new Error("Choose at least one picture.");
    if (kind.value === "look" && lines.length > 1) throw new Error("Say it on one line, for all the pictures you chose.");
    if (lines.some((l) => l.length > 400)) throw new Error("Keep each line under 400 letters, as every agent reads all of it.");
    for (const line of lines) await putNote(null, { project: projectId, kind: kind.value, text: line, words: null, from: null, pictures: kind.value === "look" ? [...chosen] : [], by: "person", at: new Date().toISOString(), over: null });
    close();
  }, "Add", close, false);
};
const pageGroup = () => {
  const now = (kind) => notes.filter((n) => !n.over && n.kind === kind);
  const gone = notes.filter((n) => n.over).reverse();
  const off = (n, word, over) => small(word, doing(`note-${n.id}`, () => change(n, { over })));
  const part = (key, title, list, item) => (list.length ? unfold(`page-${key}`, title, count(list.length, "thing"), make("div", { className: "inside" }, list.map(item))) : null);
  const adding = opened("note", "new");
  const parts = [
    part("decided", "Decided", now("decided"), (n) => noteItem(n, off(n, "No longer so", "You took it off"))),
    part("look", "The look you approved", now("look"), (n) => noteItem(n, off(n, "No longer so", "You took it off"))),
    part("open", "Still open", now("open"), (n) => noteItem(n, off(n, "Drop it", "You dropped it"), small("Decide this", doing(`note-${n.id}`, () => change(n, { kind: "decided", by: "person" }))))),
    part("gone", "No longer so", gone, (n) => noteItem(n, small("Bring it back", doing(`note-${n.id}`, () => change(n, { over: null }))))),
  ].filter(Boolean);
  const says = [[now("decided"), "decided"], [now("look"), "approved look"], [now("open"), "still open"]].filter(([list]) => list.length).map(([list, word]) => `${list.length} ${word}`);
  return unfold("knows", "What everybody here knows", facts(...says) || "Nothing yet, apart from what the project is about", make("div", { className: "inside" },
    make("p", { className: "item meta" }, "Every agent reads this before it begins. Leads add what you decide, in your words."), parts,
    adding ?? make("div", { className: "panel-foot" }, button("Add", opening("note", "new", noteForm, "textarea"), { id: "add-note" }))));
};

// ---- The project itself

const projectSettings = () => {
  const p = project;
  const usable = agents.filter((a) => !a.retired || a.id === p.lead?.id);
  const atOnce = Number(now("at-once", p.atOnce));
  return make("section", { className: "group", key: "about" }, make("h2", {}, "This project"), make("div", { className: "panel" },
    pageGroup(),
    unfold("settings", "Settings", facts(p.lead ? `${p.lead.name} leads` : "Nobody leads it: choose who does", `${count(atOnce, "thing")} at the same time`,
      p.repository ? `work goes to ${p.repository.name}` : p.place ? "its repository is not there yet" : "no repository, only answers"),
    make("div", { className: "inside" },
      setting("name", "Name", make("input", { maxLength: 80, value: now("name", p.name), onchange: ({ target }) => keep("name", target.value, () => {
        if (!target.value.trim()) throw new Error("It needs a name.");
        return changeProject({ name: target.value.trim() });
      }) }), null, true),
      setting("words", "What it is about", make("textarea", { rows: 2, value: now("words", p.about ?? ""), onchange: ({ target }) => keep("words", target.value, () => changeProject({ about: target.value.trim() || null })) }),
        "The lead and the agents read this.", true),
      setting("lead", "Who leads", make("select", { value: now("lead", p.lead?.id ?? ""), onchange: ({ target }) => keep("lead", target.value, () => changeProject({ lead: target.value || null })) },
        [...(p.lead ? [] : [["", "Choose…"]]), ...usable.map((a) => [a.id, a.name])].map(([value, text]) => make("option", { value }, text))), "The lead works out the features and checks them."),
      setting("reviewer", "Who checks changes", make("select", { value: now("reviewer", p.unreviewed ? "none" : p.reviewer?.id ?? ""), onchange: ({ target }) => keep("reviewer", target.value, () => changeProject({ unreviewed: target.value === "none", reviewer: /^\d+$/.test(target.value) ? target.value : null })) },
        [["", "Whoever leads"], ["none", "Nobody"], ...agents.filter((a) => !a.retired || a.id === p.reviewer?.id).map((a) => [a.id, a.name])].map(([value, text]) => make("option", { value }, text))), "A second agent looks at each change before it goes in, and at screens beside the look you approved."),
      project.repository && canTry ? setting("show-first", "Before a change goes in", make("select", { value: now("show-first", p.showFirst ? "wait" : "go"), onchange: ({ target }) => keep("show-first", target.value, () => changeProject({ showFirst: target.value === "wait" })) },
        [["go", "Do not wait for me"], ["wait", "Let me try it first"]].map(([value, text]) => make("option", { value }, text))), "If it waits, you try each change on a copy of your data and then put it in, or say what should be different.") : null,
      atOnceItem(stepper("At the same time", atOnce, (n) => keep("at-once", n, () => changeProject({ atOnce: n })))), saying("at-once"),
      make("div", { className: "item", key: "where" }, make("div", { className: "item-words" }, make("p", {}, "Where the work goes"),
        make("p", { className: "meta" }, p.repository ? `To the repository ${p.repository.name}.` : p.place ? `To ${p.place.owner}/${p.place.name}, which is not there yet.` : "This project has no repository. Agents only give answers.")),
      make("div", { className: "item-end" }, button("Change", openWhere, { id: "change-where" }))),
      removing === "project" ? askRemove("project", cut(p.name, 40), "Its work stops, and its objectives and history are gone. Repositories and what is on the internet stay.", async () => { await changeProject({ removed: true }); evoker.open("/", { instead: true }); }) : null,
      removing === "project" ? null : make("div", { className: "panel-foot" }, removeButton("project"))))));
};

// Where it is, right under its name. How that is changed is further down.
const whereLine = () => {
  const r = project.repository;
  if (!r) return null;
  return make("p", { className: "stands", key: "where-line" }, r.url ? Object.assign(link(r.url), { className: "goes" })
    : small("Only in Evoker", () => document.querySelector("[data-key=repository]").scrollIntoView({ block: "center" }), { ariaLabel: `The repository ${r.name} is only in Evoker` }));
};

// Whether some change of it is in, so that there is something to open.
const built = (track) => [track.run, ...track.earlier].some((r) => r?.features.some((f) => isDone(f) && f.work.may === "CHANGE"));

const back = () => make("button", { className: "back", type: "button", key: "back", onclick: () => evoker.back("/") }, evoker.from ?? "Projects");

function render() {
  document.title = project?.name ?? "Project";
  const problem = wrong ? make("p", { className: "wrong", role: "alert", key: "wrong" }, wrong) : null;
  if (project !== null && !isReady()) return show(...[back(), problem].filter(Boolean));
  if (!project) return show(back(), make("div", { className: "title", key: "title" }, make("h1", {}, "This project is gone")));
  const all = objectives.map(trackOf);
  const needs = needsOf(project, all);
  const inOrder = [...objectives.filter(isActive), ...objectives.filter((o) => !isActive(o))];
  const [word, kind] = stands(project, all);
  const adding = opened("objective", "new");
  const add = () => button("Add objective", opening("objective", "new", (close) => objectiveForm(projectId, others(), isMet, close, close), "textarea"), { id: "add" });
  show(...[
    back(),
    make("div", { className: "title", key: "title" }, make("h1", {}, project.name), make("div", { className: "buttons" },
      canTry && project.repository && all.some(built) ? button("Open it", () => openIt(), { id: "open-it" }) : null,
      button(project.paused ? "Go on" : "Pause", doing("pause", () => changeProject({ paused: !project.paused })), { id: "pause" }))),
    make("p", { className: "meta stands", key: "stands" }, dot(kind), facts(word, spent !== null && `${money(spent)} spent`)),
    whereLine(),
    project.paused ? make("p", { className: "meta stands", key: "paused" }, "Nothing new starts until you go on.") : null,
    make("div", { key: "said" }, saying("pause")),
    problem,
    adding ? make("section", { className: "group", key: "adding" }, make("h2", {}, "A new objective"), adding) : null,
    needs.length ? make("section", { className: "group", key: "needs", ariaLabel: "What needs you" }, needs.map(needBox)) : null,
    objectives.length ? make("section", { className: "group", key: "objectives" }, make("h2", {}, "Objectives"),
      make("div", { className: "panel" }, inOrder.map(objectiveItem), adding ? null : make("div", { className: "panel-foot" }, add()))) : null,
    !objectives.length && !adding ? make("section", { className: "group", key: "none" }, make("div", { className: "panel" }, make("div", { className: "empty" },
      make("p", { className: "lede" }, "Add an objective: something this project should reach. The lead then works out the features for it."), add()))) : null,
    madeGroup(objectives),
    repositoryGroup(),
    projectSettings(),
  ].filter(Boolean));
}

read(evoker.path.split("/")[2]);
render();
