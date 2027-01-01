// What the page of a project and that of an objective share: what is known, how it is changed, and how it is shown.
// Each says in `render` what it shows, and begins with `read`.
let projectId;
const get = (id) => document.getElementById(id);

let project; // Null when it is gone. Its `idea` is there as long as it has not been started.
let ideas = [];
let oldBriefs = []; // What was in the brief before somebody else changed it, newest first.
let objectives = [];
let trackIds = [];
const tracks = new Map(); // What is known of each objective, by its id.
const lives = new Map();
let agents = [];
let notes = []; // What is on the page of the project, oldest first.
let asks = []; // Repositories that Evoker was asked to put on GitHub.
let spent = null;
let wrong = null;
let open = null; // The form that is open: { kind, id, node, key }.
let removing = null; // What it asks about before removing it: "project" or the id of an objective.
const said = new Map(); // What was just kept, or could not be, by the name of the setting: { typed, word, wrong }.
let times = 0;
const ready = { objectives: false, tracks: false, ideas: false, all: false };

// ---- Changing things

// One after the other, each from how it is by then. So two quick changes do not undo each other.
let line = Promise.resolve();
const inLine = (action) => { const mine = line.then(action); line = mine.catch(() => {}); return mine; };

const REPOSITORY = "id name url sends problem";
const OBJECTIVE = "id name text limitCents removed starts every time day zone project { id } after { id name text removed } waitsFor { id name text removed } repository { id name url sends problem }";
const changeProject = (changes) => inLine(async () => {
  const { it: p } = await evoker.ask("query($id: ID!) { it: projects_project(id: $id) { name about atOnce paused removed unreviewed showFirst reviewer { id } lead { id } repository { id } place { id } } }", { id: projectId });
  if (!p || p.removed) throw new Error("This project is gone.");
  await putProject(projectId, { name: p.name, about: p.about, atOnce: p.atOnce, paused: p.paused, removed: false, unreviewed: p.unreviewed, showFirst: p.showFirst, reviewer: p.reviewer?.id ?? null, lead: p.lead?.id ?? null, repository: p.repository?.id ?? null, place: p.place?.id ?? null, ...changes });
});
const changeObjective = (id, changes) => inLine(async () => {
  const { it: o } = await evoker.ask(`query($id: ID!) { it: projects_objective(id: $id) { ${OBJECTIVE} } }`, { id });
  if (!o || o.removed) throw new Error("This objective is gone.");
  if ("limitCents" in changes) await setLimit(id, changes.limitCents);
  await putObjective(id, { project: projectId, name: o.name, text: o.text, limitCents: o.limitCents, removed: false, starts: o.starts, every: o.every, time: o.time, day: o.day, zone: o.zone,
    after: o.after?.id ?? null, waitsFor: (o.waitsFor ?? []).map((x) => x.id), repository: o.repository?.id ?? null, ...changes });
});

// What a button does. What goes wrong is said beside it, by its name.
const doing = (name, action) => async (event) => {
  const pressed = event.currentTarget;
  if (pressed.ariaBusy) return;
  pressed.ariaBusy = "true";
  pressed.disabled = true;
  said.delete(name);
  try { await action(); } catch (error) { said.set(name, { wrong: error.message }); }
  pressed.ariaBusy = null;
  pressed.disabled = false;
  render();
};
const saying = (name) => {
  const it = said.get(name);
  return make("p", { className: "said-line" }, it?.wrong ? make("span", { className: "wrong", role: "alert" }, it.wrong)
    : make("span", { className: "kept", role: "status" }, it?.word ? [make("span", { className: "check done" }), it.word] : null));
};
// A setting is kept as soon as it is changed. Until the change is back here, what was typed is shown.
const keep = async (name, typed, action) => {
  const mine = { typed };
  said.set(name, mine);
  render();
  try { await action(); mine.word = "Saved"; } catch (error) { mine.wrong = error.message; }
  render();
  if (!mine.wrong) setTimeout(() => { if (said.get(name) === mine) { said.delete(name); render(); } }, 3000);
};
const now = (name, stored) => said.get(name)?.typed ?? stored;
const setting = (name, label, input, hint, tall) => {
  input.id = name;
  return [field(label, input, hint, tall), saying(name)];
};

const opening = (kind, id, build, focus = "input:not([disabled]), textarea, select") => async () => {
  const from = document.activeElement?.id;
  const close = () => { open = null; render(); if (from) get(from)?.focus(); };
  const node = await build(close);
  open = { kind, id, node, key: `${kind}-${id}-${++times}` };
  render();
  node.querySelector(focus)?.focus();
};
const opened = (kind, id) => (open?.kind === kind && open.id === id ? own(open.key, () => open.node) : null);

const askRemove = (what, title, words, action) => make("div", { className: "need-box", key: "removing" },
  make("p", {}, make("strong", {}, `Remove ${title}?`)), make("p", {}, words),
  make("div", { className: "buttons" },
    button(`Remove ${title}`, doing("removing", action), { "data-main": "3" }),
    button("Keep it", () => { removing = null; said.delete("removing"); render(); get(`remove-${what}`)?.focus(); }, { id: "keep-it" })),
  saying("removing"));
const removeButton = (what) => (removing === what ? null : small("Remove", () => { removing = what; render(); get("keep-it").focus(); }, { id: `remove-${what}` }));

// ---- What an objective is, in words

const others = (o) => objectives.filter((x) => x.id !== o?.id);
const trackOf = (o) => tracks.get(o.id) ?? { objective: o, run: null, earlier: [], nextAt: null };
const isMet = (o) => trackOf(o).run?.state === "met";
const repeats = (o) => comesBack(o, objectives);
const every = (o) => ({ hour: `Every hour at :${o.time.slice(3)}`, day: `Every day at ${o.time}`, week: `Every ${DAYS[o.day]} at ${o.time}`, month: `Every month on day ${o.day} at ${o.time}` })[o.every];
const when = (o) => {
  if (o.starts === "once") return "Once";
  if (lostTrigger(o)) return o.starts === "after" ? "The objective it waited for is gone" : "Its repository is gone";
  if (o.starts === "after") return `${repeats(o) ? "Each time" : "When"} ${waitsOn(o).map((x) => `“${nameOf(x)}”`).join(" and ")} ${waitsOn(o).length > 1 ? "are" : "is"} met`;
  return o.starts === "repository" ? `Each time ${o.repository.name} changes` : every(o);
};
// How it stands and when it starts, without saying twice that it waits for others.
const beginning = (o, word) => (word === "Waits for another objective" ? [`Waits for ${waitsOn(o).map((x) => `“${nameOf(x)}”`).join(" and ")}`, repeats(o) && "each time"] : [word, o.starts !== "once" && when(o)]);
const next = (track) => (track.nextAt && !project.paused && !project.idea ? `next ${day(track.nextAt)}` : null);
const spentWords = (o, run) => `${o.limitCents === null ? `${money(spentOn(run))} spent, no limit` : `${money(spentOn(run))} of ${money(o.limitCents)} spent`}${!repeats(o) ? "" : run ? " this time" : " each time"}`;
const isActive = (o) => {
  const { run } = trackOf(o);
  return run?.state === "going" || going(run) || (!run && o.starts === "once" && !project.paused && !project.idea);
};

// ---- What needs the person

const start = (o) => evoker.ask("mutation($id: ID!) { projects_putStart(input: { objective: $id, why: \"person\" }) { id } }", { id: o.id });
const stop = (o) => evoker.ask("mutation($id: ID!) { projects_putStart(input: { objective: $id, why: \"stop\" }) { id } }", { id: o.id });
// It waits for the person no more, and stays as it is.
const leaveIt = async (run) => {
  const { it } = await evoker.ask("query($id: ID!) { it: projects_run(id: $id) { objective { id } state why key startedAt endedAt understood summary problem leading { id } features { id } beforeCents stop } }", { id: run.id });
  await evoker.ask("mutation($id: ID!, $input: projects_RunInput!) { projects_putRun(id: $id, input: $input) { id } }",
    { id: run.id, input: { ...it, objective: it.objective.id, leading: it.leading.map((w) => w.id), features: it.features.map((f) => f.id), settled: true } });
};
// Has the lead go on with what has ended, or begin with it once more. What should be different can be said first.
const openRework = (o) => opening("rework", o.id, (close) => {
  const { run } = trackOf(o);
  const stopped = run.state === "stopped";
  const words = make("textarea", { rows: 3, placeholder: stopped ? "Nothing: go on as it was" : "Leave it empty to have it looked at anew" });
  const free = o.limitCents === null;
  const left = Math.max(0, o.limitCents - spentOn(run));
  const least = free ? 0 : enough(o, run, o.limitCents);
  const limit = !free && least > o.limitCents ? limitInput(least + 500) : null;
  return form([field("What should be different?", words, `The lead gets it in your words. ${limit ? `Only ${money(left)} of the limit is left, so it needs a new one.` : free ? "It has no limit." : `It costs at most the ${money(left)} that is left.`}`, true),
    limit && field("New limit", limit, `At least ${money(least)}. ${NO_LIMIT}`)].filter(Boolean), async () => {
    const cents = limit && limitOf(limit.value, o.limitCents);
    if (limit && cents !== null && cents < least) throw new Error(`It takes at least ${money(least)} to go on.`);
    if (limit) await changeObjective(o.id, { limitCents: cents });
    const text = words.value.trim() || (stopped ? "Go on with it where it was stopped." : "");
    if (text) await putAddition({ objective: o.id, text, at: new Date().toISOString(), by: "person", heard: null });
    else await start(o);
    close();
  }, "Start", close);
}, "textarea");
const reworks = (o) => ["met", "unmet", "failed", "stopped"].includes(trackOf(o).run?.state) && (!repeats(o) || trackOf(o).run.state === "stopped");
const reworkButton = (o, more = {}) => button(trackOf(o).run.state === "stopped" ? "Go on" : "Rework", openRework(o), { id: `rework-${o.id}`, disabled: !mayStart(o), ...more });
const mayStart = (o) => { const { run } = trackOf(o); return !(run && (run.state === "going" || going(run))) && !project.idea && !project.paused && !waitsForPlace(project); };

// The least limit with which it goes on. The program keeps some back for the lead, and starts nothing for too little.
const enough = (o, run, from = Math.max(o.limitCents + 1, 100)) => {
  const used = run.beforeCents + works(run).reduce((a, w) => a + (ended(w) ? w.spentCents : Math.max(w.limitCents ?? 0, w.spentCents)), 0);
  for (let limit = from; ; limit++) {
    const least = Math.max(10, Math.min(100, Math.round(limit * 0.1)));
    if (limit - used - Math.max(least, Math.round(limit * 0.15)) >= least) return limit;
  }
};

const raising = new Map(); // What is typed as a new limit, by objective: the page may be drawn anew meanwhile.
const onObjective = document.title === "Objective"; // There, the chat is beside it.
const needBox = (need) => {
  const o = need.track?.objective;
  const run = need.track?.run;
  const name = `need-${o?.id ?? need.kind}`;
  const title = o && make("strong", {}, nameOf(o));
  const box = (...more) => make("div", { className: "need-box", key: name }, ...more, saying(name));
  const again = () => (reworks(o) ? reworkButton(o, { "data-main": "1" }) : button("Start now", doing(name, () => start(o)), { "data-main": "1", disabled: !mayStart(o) }));
  const leave = () => button("Leave it", doing(name, () => leaveIt(run)), { ariaLabel: `Leave ${nameOf(o)} as it is` });
  const paused = project.paused ? make("p", { className: "meta" }, "The project is paused. Nothing starts until you go on with it.") : null;
  if (need.kind === "place") return placeBox(box);
  if (need.kind === "repository") return box(make("p", {}, make("strong", {}, `Changes in ${project.repository.name} do not get to GitHub.`)), make("p", {}, project.repository.problem),
    make("p", { className: "meta" }, "The work is safe in Evoker. Settle it on Evoker's first screen, under “What you’ve made”."));
  if (need.kind === "Asks you something") return box(make("p", {}, title, " asks you something."),
    ...asking(run).flatMap((w) => (w.questions?.nodes ?? []).filter((q) => q.answer === null).map((q) => markdown(q.text))),
    onObjective ? make("p", { className: "meta" }, "Answer it in the chat. The work goes on by itself after that.")
      : make("div", { className: "buttons" }, button("Answer it", () => openObjective(o), { "data-main": "1" })));
  if (need.kind === "Something for you to try") return box(...waiting(run).map((f) => make("div", { key: `try-${f.id}` }, make("p", {}, make("strong", {}, f.title), " is done, and waits for your yes."), evidence(f.work.approval),
    make("div", { className: "buttons" }, canTry ? button("Try it", () => tryIt(f), { id: `try-now-${f.id}`, ariaLabel: `Try ${f.title}` }) : null,
      button("Approve", doing(name, () => evoker.ask("mutation($id: ID!) { release(id: $id) { id } }", { id: f.work.id })), { "data-main": "1", ariaLabel: `Approve ${f.title}` })))));
  if (need.kind === "The money is used up") {
    const least = enough(o, run);
    const input = limitInput(o.limitCents, { value: raising.get(o.id) ?? (o.limitCents / 100).toFixed(2), oninput: ({ target }) => raising.set(o.id, target.value), inputMode: "text", ariaLabel: "New limit in dollars", id: `raise-${o.id}`, onfocus: ({ target }) => setTimeout(() => target.select()) });
    const raise = doing(name, async () => {
      const cents = limitOf(get(input.id).value, o.limitCents);
      if (cents !== null && cents < least) throw new Error(`That is not enough to go on. It takes at least ${money(least)}.`);
      await changeObjective(o.id, { limitCents: cents });
      raising.delete(o.id);
    });
    const press = button("Raise the limit", raise, { "data-main": "1", id: `raise-${o.id}-now` });
    // On a phone it is quicker to press than to write.
    const adds = [1, 5, 10].map((more) => button(`+${more}`, () => {
      const box = get(input.id);
      let cents = o.limitCents;
      try { cents = centsOf(box.value, cents); } catch { /* What is there is no amount: begin with the limit there is. */ }
      box.value = ((cents + more * 100) / 100).toFixed(2);
      raising.set(o.id, box.value);
    }, { ariaLabel: `Add $${more}`, id: `raise-${o.id}-${more}` }));
    adds.push(button("No limit", () => { get(input.id).value = ""; raising.set(o.id, ""); }, { id: `raise-${o.id}-none` }));
    input.onkeydown = ({ key }) => { if (key === "Enter") get(press.id).click(); };
    return box(make("p", {}, title, ` has used up its money: ${spentWords(o, run)}.`),
      make("p", {}, `Give it a new limit, and it goes on where it stopped. You can write a sum, such as +10.${!repeats(o) ? "" : " The new limit then counts each time."}`), paused,
      make("div", { className: "buttons" }, input.wrapper, ...adds), make("div", { className: "buttons" }, press, leave()));
  }
  if (need.kind === "Does not know when to start") return box(make("p", {}, title, ` will not start by itself any more. ${when(o)}.`),
    opened("when", o.id) ?? make("div", { className: "buttons" }, button("Choose when it starts", openWhen(o), { "data-main": "1" })));
  if (need.kind === "Could not start") return box(make("p", {}, title, " has work that could not start."), make("p", {}, cut(run.problem, 300)), make("p", { className: "meta" }, "Evoker tries it again by itself within ten minutes."));
  const failed = need.kind === "Failed";
  return box(make("p", {}, title, failed ? " failed." : " ended, but is not met."), make("p", {}, cut(failed ? run.problem : run.summary, 300) || "Nothing more is known."), paused,
    opened("rework", o.id) ?? make("div", { className: "buttons" }, again(), leave(), onObjective ? null : button("See what happened", () => openObjective(o))));
};
// What there is to know before a change goes in, as Evoker says it everywhere, since 0.1.6.
const evidence = (it) => (it ? make("dl", { className: "approval" }, [["Changes", it.changes], ["Checked", it.checked], ["Goes", it.goes]]
  .map(([name, words]) => make("div", {}, make("dt", {}, name), make("dd", {}, it.unchecked && name === "Checked" ? dot("need") : null, words)))) : null);
// Evoker opens what is built itself, since 0.1.5.
const canTry = typeof evoker.openApp === "function";
const tryIt = (f) => evoker.openApp({ repository: (f.work.repository ?? project.repository).id, work: f.work.id });
const openIt = (thread) => evoker.openApp({ repository: project.repository.id, thread });
const openObjective = (o) => evoker.open(`/objective/${o.id}`);

// A new repository that is not there yet.
const placeBox = (box) => {
  const p = project.place;
  const full = `${p.owner}/${p.name}`;
  if (p.state === "unsure") return box(make("p", {}, make("strong", {}, `It is not clear whether the repository ${full} was made.`)), make("p", {}, p.problem),
    make("div", { className: "buttons" }, button("Try again", doing("need-place", () => putPlace(p.id, { owner: p.owner, name: p.name, about: p.about, url: p.url, triedAt: p.triedAt, problem: null, state: "again" })), { "data-main": "1" })));
  return box(make("p", {}, make("strong", {}, p.url ? "This project needs another repository." : `The repository ${full} was not made.`)), make("p", {}, p.problem),
    make("p", { className: "meta" }, "Nothing of this project starts before it has its repository."),
    own(`place-${JSON.stringify(p)}`, () => {
      const its = newPlace({ value: project.name }, p, undefined, undefined, (one) => changeProject({ repository: one.id, place: null }));
      return form(its.nodes, async () => {
        const where = await its.save();
        // With a place it is that same one, and the program goes on with it. Without, it is in Evoker only.
        if (where.repository) await changeProject(where);
      }, "Try again");
    }));
};

// ---- One objective, as it unfolds

// One that is not at work begins anew when what it is to wait for now is met. The program sees to that.
const openWhen = (o) => opening("when", o.id, (close) => whenForm(o, () => isActive(o) || project.paused || project.idea, others(o), isMet, async (value) => {
  await changeObjective(o.id, value);
  if (value.starts === "after" && trackOf(o).run && !isActive(o)) await evoker.ask("mutation($id: ID!) { projects_putStart(input: { objective: $id, why: \"wait\" }) { id } }", { id: o.id });
  close();
}, close), "select");

const featureItem = (run, f) => {
  const w = f.work;
  const failed = (id) => { const x = run.features.find((y) => y.id === id); return x?.work ? ["FAILED", "STOPPED"].includes(x.work.state) : x?.after.some((a) => failed(a.id)); };
  const over = run.state !== "going";
  const [word, kind] = !w ? (over || f.after.some((a) => failed(a.id)) ? ["Not done", ""] : ["Not started", "wait"]) : asking(run).some((x) => w.parts?.nodes.some((y) => y?.id === x.id)) ? ["Its review asks you something", "need"] : {
    WAITING: [pausedWord(w) ?? "Waits for its turn", "wait"], HELD: w.waitsFor === "RELEASE" ? ["Waits for your yes", "need"] : [pausedWord(w) ?? (w.waitsFor === "REVIEW" ? "Being reviewed" : "Waits to go in"), "wait"], WORKING: ["Working", "live"], ASKING: ["Asks you something", "need"],
    DONE: ["Done", "done"], FAILED: ["Failed", ""], STOPPED: ["Stopped", ""],
  }[w.state];
  const more = w?.state === "WORKING" ? [w.agent?.name, w.startedAt && `since ${day(w.startedAt)}`] : w && ended(w) ? [money(w.spentCents)] : [!w && f.after.length && `after ${f.after.map((a) => a.title).join(", ")}`];
  return unfold(`feature-${f.id}`, f.title, [dot(kind), w?.state === "FAILED" ? make("span", { className: "wrong" }, word) : word, ...more.filter(Boolean).map((x) => ` · ${x}`)],
    make("div", { className: "item-more" },
      w && f.after.length ? make("p", { className: "meta" }, `After: ${f.after.map((a) => a.title).join(", ")}`) : null,
      markdown(w?.answer || f.task),
      canTry && w?.state === "HELD" && w.may === "CHANGE" ? make("div", { className: "buttons" }, button("Try it", () => tryIt(f), { ariaLabel: `Try ${f.title}` })) : null));
};
const ENDED = { met: "Done", unmet: "Not met", limit: "The money was used up", failed: "Failed", stopped: "Stopped" };

const settingsOf = (o) => {
  const [text, limit] = [`text-${o.id}`, `limit-${o.id}`];
  const change = openWhen(o);
  const name = `name-${o.id}`;
  return [
    setting(name, "Name", make("input", { maxLength: 50, value: now(name, o.name ?? ""), placeholder: nameOf(o), onchange: ({ target }) => keep(name, target.value, () => changeObjective(o.id, { name: target.value.trim() || null })) }), "A few words. The lead gives it one if you do not.", true),
    setting(text, "What should be reached", make("textarea", { rows: 3, value: now(text, o.text), onchange: ({ target }) => keep(text, target.value, () => {
      if (!target.value.trim()) throw new Error("Say what should be reached.");
      return changeObjective(o.id, { text: target.value.trim() });
    }) }), "The lead reads it the next time it plans or checks.", true),
    setting(limit, "Limit", limitInput(o.limitCents, { value: now(limit, o.limitCents === null ? "" : (o.limitCents / 100).toFixed(2)), onchange: ({ target }) => keep(limit, target.value, () => changeObjective(o.id, { limitCents: limitOf(target.value, o.limitCents) })) }),
      `The most that all work on it may cost${repeats(o) ? ", each time" : ""}. ${NO_LIMIT} It holds at once, also for what is being worked on.`),
    (lostTrigger(o) ? null : opened("when", o.id)) ?? make("div", { className: "item", key: "when" }, make("div", { className: "item-words" }, make("p", {}, "When it starts"),
      make("p", { className: "meta" }, facts(when(o), o.starts === "schedule" && `time in ${o.zone ?? "UTC"}`))), make("div", { className: "item-end" }, button("Change", change, { id: `when-${o.id}` }))),
  ];
};

// ---- What came out

const size = (bytes) => (bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const result = (key, title, meta, url) => {
  const opens = url && canOpen(url);
  return make(opens ? "a" : "div", { className: "item", key, ...(opens && { href: url, title: url }) },
    make("span", { className: "item-words" }, make("span", {}, title), make("span", { className: "meta" }, meta)));
};
// Checked in Evoker 0.1.0: this is where it lists the repositories, and where the choice of how changes are sent is.
const IN_EVOKER = "Evoker lists it under “What you’ve made”, on its first screen. If that is not there, add it with the pencil at the top.";
const repositoryItem = (r) => (r.url && canOpen(r.url)
  ? result(`repository-${r.id}`, r.name, facts(bare(r.url), SENDS[r.sends]), r.url)
  : result(`repository-${r.id}`, r.name, `Repository. Only in Evoker, so it has no web address. ${IN_EVOKER}`));

const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const isLook = (id) => notes.some((n) => !n.over && n.pictures?.some((a) => a.id === id));
const fileItem = (a, meta) => make("div", { className: "item wraps", key: `file-${a.id}` },
  make("div", { className: "item-words" }, make("p", {}, a.name), make("p", { className: "meta" }, facts(meta, isLook(a.id) && "you approved this look"))),
  make("div", { className: "item-end" },
    PICTURE.test(a.name) && !isLook(a.id) ? small("Approve as the look", doing(`look-${a.id}`, () => putNote(null, { project: projectId, kind: "look", text: `Like ${a.name}.`, words: null, from: null, pictures: [a.id], by: "person", at: new Date().toISOString(), over: null }))) : null,
    button("Open", () => evoker.openArtifact(a.id), { ariaLabel: `Open ${a.name}` })), saying(`look-${a.id}`));

const MOST = 4; // How many results are shown at once. The rest is folded away.
const madeGroup = (its) => {
  const all = its.map(trackOf);
  const features = all.flatMap((t) => [t.run, ...t.earlier]).filter(Boolean).flatMap((r) => r.features)
    .sort((a, b) => Date.parse(b.work?.endedAt ?? 0) - Date.parse(a.work?.endedAt ?? 0));
  const repositories = new Map();
  if (project.repository) repositories.set(project.repository.id, project.repository);
  // Before it was changed, the work may have gone somewhere else.
  for (const { work: w } of features) if (w?.repository && w.may === "CHANGE" && w.state === "DONE" && !repositories.has(w.repository.id)) repositories.set(w.repository.id, w.repository);
  const [things, seen] = [[], new Set()];
  const add = (rank, key, ...rest) => { if (!seen.has(key)) { seen.add(key); things.push({ rank, node: result(key, ...rest) }); } };
  let given = false;
  for (const f of features) {
    for (const m of f.made ?? []) {
      const opens = m.url && canOpen(m.url);
      given ||= opens;
      if (opens) add(0, `made-${m.url}`, m.what, facts(bare(m.url), f.title), m.url); else add(3, `made-${f.id}-${m.what}`, m.what, facts("No address", f.title));
    }
    if (f.work?.link) add(1, `pull-${f.work.link}`, `Pull request: ${f.title}`, bare(f.work.link), f.work.link);
    // Many files of one feature are one line, that unfolds.
    const files = f.work?.artifacts?.nodes ?? [];
    if (files.length < 2) for (const a of files) things.push({ rank: 2, node: fileItem(a, facts(f.title, size(a.bytes))) });
    else things.push({ rank: 2, node: unfold(`files-${f.id}`, f.title, count(files.length, files.every((a) => PICTURE.test(a.name)) ? "picture" : "file"), make("div", { className: "inside" }, files.map((a) => fileItem(a, size(a.bytes))))) });
  }
  // Without a repository, the answers are the result.
  if (!repositories.size) for (const f of features) if (isDone(f) && f.work.answer) things.push({ rank: 4, node: unfold(`answer-${f.id}`, f.title, make("span", { className: "short" }, glance(f.work.answer, 200)), make("div", { className: "item-more" }, markdown(f.work.answer))) });
  things.sort((a, b) => a.rank - b.rank);
  const last = onObjective ? null : latest(all); // There, how it went is shown by itself.
    // The one it uses now is shown further up.
  const before = [...repositories.values()].filter((r) => r.id !== project.repository?.id);
  if (!before.length && !things.length && !last?.track) return null;
  const items = things.map((t) => t.node);
  return make("section", { className: "group", key: "made" }, make("h2", {}, "What it made"),
    given ? make("p", { className: "meta" }, "The agents gave the addresses. Evoker did not check them.") : null,
    make("div", { className: "panel" },
      last?.track ? unfold("latest", "Latest result", [make("span", {}, day(last.at)), make("span", { className: "short" }, glance(last.text, 200))], make("div", { className: "item-more" }, markdown(last.text))) : null,
      before.map(repositoryItem),
      items.slice(0, MOST),
      items.length > MOST ? unfold("more", `${items.length - MOST} more`, null, make("div", { className: "inside" }, items.slice(MOST))) : null,
      !features.some(isDone) ? make("p", { className: "item meta" }, "No feature is done yet.") : null));
};

// ---- Reading

// Only the first time, or what is open would close whenever something new comes in.
const isReady = () => (ready.all ||= project !== undefined && ready.objectives && ready.tracks && ready.ideas && [...lives.values()].every((l) => l.told));

const tell = (error) => { wrong = error.message; render(); };
const WORK = "id title state answer limitCents spentCents may link startedAt endedAt waitsFor agent { id name }" + PAUSED + (typeof evoker.openNeeds === "function" ? " approval { changes checked unchecked goes }" : "");
const RESULT = `repository { ${REPOSITORY} } artifacts(first: 10) { nodes { id name bytes } }`;
const TRACK = `query($id: ID!) { projects_track(id: $id) { id nextAt objective { ${OBJECTIVE} }
  run { id state settled why startedAt endedAt understood summary problem beforeCents
    leading { id state answer limitCents spentCents${PAUSED} questions(first: 5) { nodes { id text answer } } }
    features { id title task made after { id title } work { ${WORK} questions(first: 5) { nodes { id text answer } } parts(first: 5) { nodes { id state questions(first: 5) { nodes { id text answer } } } } ${RESULT} } } }
  earlier { id state startedAt endedAt summary problem features { id title made work { id title state answer may link endedAt ${RESULT} } } } } }`;

const cost = async () => { try { spent = (await spending()).get(projectId) ?? 0; render(); } catch (error) { tell(error); } };
const follow = () => {
  const mine = trackIds.filter((t) => objectives.some((o) => o.id === t.objective));
  for (const [key, live] of lives) if (!mine.some((t) => t.id === key.id)) { live.stop(); lives.delete(key); tracks.delete(key.objective); }
  for (const t of mine) if (!lives.has(t)) {
    const live = { told: false };
    lives.set(t, live);
    live.stop = evoker.live(TRACK, { id: t.id }, ({ projects_track: it }) => { live.told = true; if (it) tracks.set(t.objective, it); cost(); render(); }, (error) => { live.told = true; tell(error); });
  }
};
const read = (id) => {
  projectId = id;
  const mark = () => { if (project) project.idea = ideas.find((i) => i.project?.id === projectId) ?? null; };
  liveList("projects_ideas", "id at wish project { id }", 100, (list) => { ready.ideas = true; ideas = list; mark(); render(); }, tell);
  evoker.live(`query($id: ID!) { projects_project(id: $id) { id name about atOnce paused removed unreviewed showFirst reviewer { id } lead { id name } repository { ${REPOSITORY} } place { ${PLACE} } } }`, { id: projectId }, (data) => {
    wrong = null;
    project = data.projects_project?.removed ? null : data.projects_project;
    mark();
    cost();
    render();
  }, tell);
  liveList("projects_objectives", OBJECTIVE, 100, (list) => { ready.objectives = true; objectives = list.filter((o) => o.project?.id === projectId && !o.removed).reverse(); follow(); render(); }, tell);
  liveList("projects_tracks", "id objective { id }", 100, (list) => {
    ready.tracks = true;
    const before = new Map(trackIds.map((t) => [t.id, t]));
    trackIds = list.filter((t) => t.objective).map((t) => before.get(t.id) ?? { id: t.id, objective: t.objective.id });
    follow();
    render();
  }, tell);
  addEventListener("focusout", () => setTimeout(render));
  liveList("projects_notes", "id kind text words from by at over project { id } pictures { id name }", 100, (list) => { notes = list.filter((n) => n.project?.id === projectId).reverse(); render(); }, tell);
  liveList("projects_asks", ASK, 100, (list) => { asks = list; render(); }, tell);
  liveList("agents", "id name retired", 100, (list) => { agents = list; render(); }, tell);
  render();
};
