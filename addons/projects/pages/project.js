// The page of one project: what needs the person, what goes on, what came out, and then the rest, folded away.
const projectId = evoker.path.split("/")[2];
const get = (id) => document.getElementById(id);

let project; // Null when it is gone.
let objectives = [];
let trackIds = [];
const tracks = new Map(); // What is known of each objective, by its id.
const lives = new Map();
let agents = [];
let notes = []; // What is on the page of the project, oldest first.
let additions = []; // What the person added to objectives, oldest first.
const drafts = new Map(); // What is typed and not sent yet, by the name of the field.
let asks = []; // Repositories that Evoker was asked to put on GitHub.
let spent = null;
let wrong = null;
let open = null; // The form that is open: { kind, id, node, key }.
let removing = null; // What it asks about before removing it: "project" or the id of an objective.
const said = new Map(); // What was just kept, or could not be, by the name of the setting: { typed, word, wrong }.
let times = 0;
const placed = new Map(); // Whether each objective is among what goes on now.
const ready = { objectives: false, tracks: false, all: false };

// ---- Changing things

// One after the other, each from how it is by then. So two quick changes do not undo each other.
let line = Promise.resolve();
const inLine = (action) => { const mine = line.then(action); line = mine.catch(() => {}); return mine; };

const REPOSITORY = "id name url sends problem";
const OBJECTIVE = "id text limitCents removed starts every time day zone project { id } after { id text removed } repository { id name url sends problem }";
const changeProject = (changes) => inLine(async () => {
  const { it: p } = await evoker.ask("query($id: ID!) { it: projects_project(id: $id) { name about atOnce paused removed unreviewed reviewer { id } lead { id } repository { id } place { id } } }", { id: projectId });
  if (!p || p.removed) throw new Error("This project is gone.");
  await putProject(projectId, { name: p.name, about: p.about, atOnce: p.atOnce, paused: p.paused, removed: false, unreviewed: p.unreviewed, reviewer: p.reviewer?.id ?? null, lead: p.lead?.id ?? null, repository: p.repository?.id ?? null, place: p.place?.id ?? null, ...changes });
});
const changeObjective = (id, changes) => inLine(async () => {
  const { it: o } = await evoker.ask(`query($id: ID!) { it: projects_objective(id: $id) { ${OBJECTIVE} } }`, { id });
  if (!o || o.removed) throw new Error("This objective is gone.");
  await putObjective(id, { project: projectId, text: o.text, limitCents: o.limitCents, removed: false, starts: o.starts, every: o.every, time: o.time, day: o.day, zone: o.zone,
    after: o.after?.id ?? null, repository: o.repository?.id ?? null, ...changes });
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
const every = (o) => ({ hour: `Every hour at :${o.time.slice(3)}`, day: `Every day at ${o.time}`, week: `Every ${DAYS[o.day]} at ${o.time}`, month: `Every month on day ${o.day} at ${o.time}` })[o.every];
const when = (o) => {
  if (o.starts === "once") return "Once";
  if (lostTrigger(o)) return o.starts === "after" ? "The objective it followed is gone" : "Its repository is gone";
  if (o.starts === "after") return `Each time this is met: ${nameOf(o.after)}`;
  return o.starts === "repository" ? `Each time ${o.repository.name} changes` : every(o);
};
const next = (track) => (track.nextAt && !project.paused ? `next ${day(track.nextAt)}` : null);
const spentWords = (o, run) => `${money(spentOn(run))} of ${money(o.limitCents)} spent${o.starts === "once" ? "" : run ? " this time" : " each time"}`;
const isActive = (o) => {
  const { run } = trackOf(o);
  return run?.state === "going" || going(run) || (!run && o.starts === "once" && !project.paused);
};

// ---- What needs the person

const start = (o) => evoker.ask("mutation($id: ID!) { projects_putStart(input: { objective: $id, why: \"person\" }) { id } }", { id: o.id });
const mayStart = (o) => { const { run } = trackOf(o); return !(run && (run.state === "going" || going(run))) && !project.paused && !waitsForPlace(project); };

// The least limit with which it goes on. The program keeps some back for the lead, and starts nothing for less than 10 cents.
const enough = (o, run) => {
  const used = run.beforeCents + works(run).reduce((a, w) => a + (ended(w) ? w.spentCents : Math.max(w.limitCents, w.spentCents)), 0);
  for (let limit = Math.max(o.limitCents + 1, 100); ; limit++) if (limit - used - Math.max(10, Math.round(limit * 0.15)) >= 10) return limit;
};

const needBox = (need) => {
  const o = need.track?.objective;
  const run = need.track?.run;
  const name = `need-${o?.id ?? need.kind}`;
  const title = o && make("strong", {}, nameOf(o));
  const box = (...more) => make("div", { className: "need-box", key: name }, ...more, saying(name));
  const again = (word) => button(word, doing(name, () => start(o)), { "data-main": "1", disabled: !mayStart(o) });
  const paused = project.paused ? make("p", { className: "meta" }, "The project is paused. Nothing starts until you go on with it.") : null;
  if (need.kind === "place") return placeBox(box);
  if (need.kind === "repository") return box(make("p", {}, make("strong", {}, `Changes in ${project.repository.name} do not get to GitHub.`)), make("p", {}, project.repository.problem),
    make("p", { className: "meta" }, "The work is safe in Evoker. Settle it on Evoker's first screen, under “What you’ve made”."));
  if (need.kind === "Asks you something") return box(make("p", {}, title, " asks you something."),
    ...asking(run).flatMap((w) => (w.questions?.nodes ?? []).filter((q) => q.answer === null).map((q) => markdown(q.text))),
    make("p", { className: "meta" }, "Only Evoker itself can take the answer: it asks at the top of the screen. The work goes on by itself after that."));
  if (need.kind === "The money is used up") {
    const least = enough(o, run);
    const input = dollars(null, { ariaLabel: "New limit in dollars", placeholder: (o.limitCents / 100).toFixed(2), id: `raise-${o.id}` });
    const raise = doing(name, async () => {
      const cents = centsOf(get(input.id).value);
      if (cents < least) throw new Error(`That is not enough to go on. It takes at least ${money(least)}.`);
      await changeObjective(o.id, { limitCents: cents });
    });
    const press = button("Raise the limit", raise, { "data-main": "1", id: `raise-${o.id}-now` });
    input.onkeydown = ({ key }) => { if (key === "Enter") get(press.id).click(); };
    return box(make("p", {}, title, ` has used up its money: ${spentWords(o, run)}.`),
      make("p", {}, `Give it a new limit, and it goes on where it stopped.${o.starts === "once" ? "" : " The new limit then counts each time."}`), paused,
      make("div", { className: "buttons" }, input.wrapper, press));
  }
  if (need.kind === "Does not know when to start") return box(make("p", {}, title, ` will not start by itself any more. ${when(o)}.`),
    make("div", { className: "buttons" }, button("Choose when it starts", async () => { await openWhen(o)(); reveal(o); }, { "data-main": "1" })));
  if (need.kind === "Could not start") return box(make("p", {}, title, " has work that could not start."), make("p", {}, cut(run.problem, 300)), make("p", { className: "meta" }, "Evoker tries it again by itself within ten minutes."));
  const failed = need.kind === "Failed";
  return box(make("p", {}, title, failed ? " failed." : " ended, but is not met."), make("p", {}, cut(failed ? run.problem : run.summary, 300) || "Nothing more is known."), paused,
    make("div", { className: "buttons" }, again(o.starts === "once" ? "Start again" : "Start now"), button("See what happened", () => reveal(o))));
};
const reveal = (o) => {
  const fold = document.querySelector(`[data-key="objective-${o.id}"]`);
  if (!fold) return;
  if (fold.tagName === "DETAILS") fold.open = true;
  const change = open?.id === o.id && fold.querySelector(`[data-key="set-${o.id}"]`);
  if (change) change.open = true;
  (change ? open.node : fold).scrollIntoView({ block: "start" });
  (change ? open.node.querySelector("select") : fold.querySelector("summary"))?.focus({ preventScroll: true });
};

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

const openWhen = (o) => opening("when", o.id, (close) => whenForm(o, Boolean(trackOf(o).run) || project.paused, others(o), async (value) => { await changeObjective(o.id, value); close(); }, close), "select");

const featureItem = (run, f) => {
  const w = f.work;
  const failed = (id) => { const x = run.features.find((y) => y.id === id); return x?.work ? ["FAILED", "STOPPED"].includes(x.work.state) : x?.after.some((a) => failed(a.id)); };
  const over = run.state !== "going";
  const [word, kind] = !w ? [over || f.after.some((a) => failed(a.id)) ? "Not done" : "Not started", ""] : {
    WAITING: ["Waits for its turn", ""], HELD: [w.waitsFor === "REVIEW" ? "Being reviewed" : "Waits to go in", ""], WORKING: ["Working", "live"], ASKING: ["Asks you something", "need"],
    DONE: ["Done", ""], FAILED: ["Failed", ""], STOPPED: ["Stopped", ""],
  }[w.state];
  const more = w?.state === "WORKING" ? [w.agent?.name, w.startedAt && `since ${day(w.startedAt)}`] : w && ended(w) ? [money(w.spentCents)] : [!w && f.after.length && `after ${f.after.map((a) => a.title).join(", ")}`];
  return unfold(`feature-${f.id}`, f.title, [dot(kind), w?.state === "FAILED" ? make("span", { className: "wrong" }, word) : word, ...more.filter(Boolean).map((x) => ` · ${x}`)],
    make("div", { className: "item-more" },
      w && f.after.length ? make("p", { className: "meta" }, `After: ${f.after.map((a) => a.title).join(", ")}`) : null,
      markdown(w?.answer || f.task)));
};
const ENDED = { met: "Done", unmet: "Not met", limit: "The money was used up", failed: "Failed" };

const settingsOf = (o) => {
  const [text, limit] = [`text-${o.id}`, `limit-${o.id}`];
  const change = openWhen(o);
  return unfold(`set-${o.id}`, "Change it", "Its words, its limit and when it starts", make("div", { className: "inside" },
    setting(text, "What should be reached", make("textarea", { rows: 3, value: now(text, o.text), onchange: ({ target }) => keep(text, target.value, () => {
      if (!target.value.trim()) throw new Error("Say what should be reached.");
      return changeObjective(o.id, { text: target.value.trim() });
    }) }), "The lead reads it the next time it plans or checks.", true),
    setting(limit, "Limit", dollars(o.limitCents, { value: now(limit, (o.limitCents / 100).toFixed(2)), onchange: ({ target }) => keep(limit, target.value, () => changeObjective(o.id, { limitCents: centsOf(target.value) })) }),
      o.starts === "once" ? "The most that all work on it may cost." : "The most that all work on it may cost, each time."),
    opened("when", o.id) ?? make("div", { className: "item", key: "when" }, make("div", { className: "item-words" }, make("p", {}, "When it starts"),
      make("p", { className: "meta" }, facts(when(o), o.starts === "schedule" && `time in ${o.zone ?? "UTC"}`))), make("div", { className: "item-end" }, button("Change", change, { id: `when-${o.id}` })))));
};

// What the person and the lead said about it since it was written. The lead stays the same, so there is one place to say more.
const talk = (o) => {
  const name = `more-${o.id}`;
  const its = additions.filter((a) => a.objective?.id === o.id);
  const send = doing(name, async () => {
    const text = (drafts.get(name) ?? "").trim();
    if (!text) throw new Error("Say what you want first.");
    await putAddition({ objective: o.id, text, at: new Date().toISOString(), by: "person", heard: null });
    drafts.delete(name);
    get(name).value = "";
  });
  const words = make("textarea", { rows: 2, id: name, value: drafts.get(name) ?? "", placeholder: "Something more, or something to change", ariaLabel: "Tell the lead", oninput: ({ target }) => drafts.set(name, target.value) });
  const said = its.map((a) => make("div", { className: "item-more said-so", key: `added-${a.id}` },
    make("p", { className: "meta" }, facts(a.by === "chat" ? "You, in the chat" : "You", day(a.at))), markdown(a.text),
    a.heard && ended(a.heard) && a.heard.answer ? [make("p", { className: "meta" }, "The lead"), markdown(a.heard.answer)]
      : make("p", { className: "meta" }, a.heard ? [dot("live"), "The lead is on it"] : project.paused ? "The lead gets it when the project goes on" : "The lead gets it in a moment")));
  return [
    said.length > 2 ? unfold(`talk-${o.id}`, "Said earlier", null, make("div", { className: "inside" }, said.slice(0, -2))) : null,
    ...said.slice(-2),
    make("div", { className: "item tall", key: `tell-${o.id}` }, make("div", { className: "item-words" }, make("p", {}, "Tell the lead"), make("p", { className: "meta" }, "It is the same one all along, so it knows what came before.")),
      make("div", { className: "item-end wraps" }, words, button("Send", send, { id: `${name}-send` }))),
    saying(name),
  ];
};

const insideOf = (o, active) => {
  const { run, earlier } = trackOf(o);
  const full = plain(o.text).replace(/\.$/, "") !== nameOf(o);
  const features = run?.features ?? [];
  const words = [
    full ? markdown(o.text) : null,
    run?.problem && (run.state === "failed" || run.state === "going") ? make("div", { className: "wrong" }, markdown(run.problem)) : null,
    run?.summary ? [make("p", { className: "meta" }, facts(`How it went${run.state === "met" ? "" : ", though it is not met"}`, run.endedAt && day(run.endedAt))), markdown(run.summary)] : null,
    run?.understood ? [make("p", { className: "meta" }, "How the lead sees it"), markdown(run.understood)] : null,
  ].flat().filter(Boolean);
  const doneOnes = active && features.length > 6 ? features.filter(isDone) : [];
  return [
    ...(active ? features.filter((f) => !doneOnes.includes(f)).map((f) => featureItem(run, f)) : []),
    doneOnes.length ? unfold(`done-${o.id}`, `${count(doneOnes.length, "feature")} done`, null, make("div", { className: "inside" }, doneOnes.map((f) => featureItem(run, f)))) : null,
    words.length ? active ? unfold(`words-${o.id}`, "The objective in full", run?.understood ? "And how the lead sees it" : null, make("div", { className: "item-more" }, words)) : make("div", { className: "item-more" }, words) : null,
    !active && features.length ? unfold(`features-${o.id}`, count(features.length, "feature"), null, make("div", { className: "inside" }, features.map((f) => featureItem(run, f)))) : null,
    earlier.length ? unfold(`earlier-${o.id}`, "Earlier times", `${earlier.length} kept, the last on ${day(earlier[0].startedAt)}`, make("div", { className: "inside" }, earlier.map((r) =>
      unfold(`run-${r.id}`, day(r.startedAt), facts(ENDED[r.state] ?? "Not finished", r.features.length && `${r.features.filter(isDone).length} of ${count(r.features.length, "feature")} done`),
        make("div", { className: "item-more" }, r.summary || r.problem ? markdown(r.summary || r.problem) : make("p", { className: "meta" }, "Nothing was said about it."),
          r.features.length ? make("p", { className: "meta" }, `Features: ${r.features.map((f) => f.title).join(", ")}`) : null))))) : null,
    ...(run ? talk(o) : []),
    settingsOf(o),
    removing === o.id ? askRemove(o.id, "this objective", "Its work stops, and what is known about it is gone, also of earlier times. What was built stays where it is.", async () => { await changeObjective(o.id, { removed: true }); removing = null; }) : null,
    saying(`start-${o.id}`),
    make("div", { className: "panel-foot" }, make("span", { className: "meta" }, spentWords(o, run)), removeButton(o.id),
      !active && (run || o.starts !== "once") ? small(run && o.starts === "once" ? "Start again" : "Start now", doing(`start-${o.id}`, () => start(o)), { disabled: !mayStart(o) }) : null),
  ];
};

const BADGE = { schedule: { hour: "Every hour", day: "Every day", week: "Every week", month: "Every month" }, after: "After another", repository: "On a change" };
const activePanel = (o) => {
  const track = trackOf(o);
  const [word, kind] = standing(project, o, track);
  const far = progress([track]);
  const badge = o.starts === "schedule" ? BADGE.schedule[o.every] : BADGE[o.starts];
  return make("div", { className: "panel", key: `objective-${o.id}` },
    make("div", { className: "panel-head" }, make("div", {}, make("h2", {}, nameOf(o)), make("p", { className: "meta" }, dot(kind), facts(word, far.words)), meter(far)),
      badge ? make("span", { className: "badge" }, badge) : null),
    insideOf(o, true));
};
const restItem = (o) => {
  const track = trackOf(o);
  const [word, kind] = standing(project, o, track);
  const far = progress([track]);
  return unfold(`objective-${o.id}`, nameOf(o), [dot(kind), facts(word, far.words, o.starts !== "once" && when(o), next(track))], make("div", { className: "inside" }, insideOf(o, false)));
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

const MOST = 6; // How many results are shown at once. The rest is folded away.
const madeGroup = () => {
  const all = objectives.map(trackOf);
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
    for (const a of f.work?.artifacts?.nodes ?? []) things.push({ rank: 2, node: fileItem(a, facts(f.title, size(a.bytes))) });
  }
  // Without a repository, the answers are the result.
  if (!repositories.size) for (const f of features) if (isDone(f) && f.work.answer) things.push({ rank: 4, node: unfold(`answer-${f.id}`, f.title, make("span", { className: "short" }, glance(f.work.answer, 200)), make("div", { className: "item-more" }, markdown(f.work.answer))) });
  things.sort((a, b) => a.rank - b.rank);
  const last = latest(all);
    // The one it uses now is shown further up.
  const before = [...repositories.values()].filter((r) => r.id !== project.repository?.id);
  if (!before.length && !things.length && !last?.track) return null;
  const items = things.map((t) => t.node);
  return make("section", { className: "group", key: "made" }, make("h2", {}, "What it made"),
    given ? make("p", { className: "meta" }, "The agents gave the addresses. Evoker did not check them.") : null,
    make("div", { className: "panel" },
      last?.track ? unfold("latest", "Latest result", [make("span", {}, facts(day(last.at), all.length > 1 && nameOf(last.track.objective))), make("span", { className: "short" }, glance(last.text, 200))], make("div", { className: "item-more" }, markdown(last.text))) : null,
      before.map(repositoryItem),
      items.slice(0, MOST),
      items.length > MOST ? unfold("more", `${items.length - MOST} more`, null, make("div", { className: "inside" }, items.slice(MOST))) : null,
      !features.some(isDone) ? make("p", { className: "item meta" }, "No feature is done yet.") : null));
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
    its.length > 1 ? null : make("div", { className: "item-end" }, button("Change", async () => { await openWhen(o)(); reveal(o); }, { ariaLabel: `Change when it starts: ${nameOf(o)}` })));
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
  return make("section", { className: "group", key: "page" }, make("h2", {}, "What everybody here knows"),
    make("p", { className: "meta" }, "Every agent reads this before it begins. Leads add what you decide, in your words."),
    make("div", { className: "panel" }, parts.length ? parts : make("p", { className: "item meta" }, "Nothing yet, apart from what the project is about."),
      adding ?? make("div", { className: "panel-foot" }, button("Add", opening("note", "new", noteForm, "textarea"), { id: "add-note" }))));
};

// ---- The project itself

const projectSettings = () => {
  const p = project;
  const usable = agents.filter((a) => !a.retired || a.id === p.lead?.id);
  const atOnce = Number(now("at-once", p.atOnce));
  return make("section", { className: "group", key: "about" }, make("h2", {}, "This project"), make("div", { className: "panel" },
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
      atOnceItem(stepper("At the same time", atOnce, (n) => keep("at-once", n, () => changeProject({ atOnce: n })))), saying("at-once"),
      make("div", { className: "item", key: "where" }, make("div", { className: "item-words" }, make("p", {}, "Where the work goes"),
        make("p", { className: "meta" }, p.repository ? `To the repository ${p.repository.name}.` : p.place ? `To ${p.place.owner}/${p.place.name}, which is not there yet.` : "This project has no repository. Agents only give answers.")),
      make("div", { className: "item-end" }, button("Change", openWhere, { id: "change-where" }))),
      removing === "project" ? askRemove("project", cut(p.name, 40), "Its work stops, and its objectives and history are gone. Repositories and what is on the internet stay.", async () => { await changeProject({ removed: true }); evoker.open("/", { instead: true }); }) : null,
      removing === "project" ? null : make("div", { className: "panel-foot" }, removeButton("project"))))));
};

const back = () => make("button", { className: "back", type: "button", key: "back", onclick: () => evoker.back("/") }, evoker.from ?? "Projects");

function render() {
  const problem = wrong ? make("p", { className: "wrong", role: "alert", key: "wrong" }, wrong) : null;
  // Only the first time, or what is open would close whenever something new comes in.
  ready.all ||= project !== undefined && ready.objectives && ready.tracks && [...lives.values()].every((l) => l.told);
  if (project !== null && !ready.all) return show(...[back(), problem].filter(Boolean));
  if (!project) return show(back(), make("div", { className: "title", key: "title" }, make("h1", {}, "This project is gone")));
  const all = objectives.map(trackOf);
  const needs = needsOf(project, all);
  // An objective somebody types in stays where it is until they are done.
  const typing = document.activeElement?.matches("input, textarea") && document.activeElement.closest("[data-key^='objective-']")?.dataset.key;
  for (const o of objectives) if (typing !== `objective-${o.id}` || !placed.has(o.id)) placed.set(o.id, isActive(o));
  const active = objectives.filter((o) => placed.get(o.id));
  const rest = objectives.filter((o) => !placed.get(o.id));
  const [word, kind] = stands(project, all);
  const elsewhere = !project.paused && (needs.length > 0 || active.length > 0); // What it does is said right below.
  const adding = opened("objective", "new");
  const add = () => button("Add objective", opening("objective", "new", (close) => objectiveForm(projectId, others(), close, close), "textarea"), { id: "add" });
  show(...[
    back(),
    make("div", { className: "title", key: "title" }, make("h1", {}, project.name), make("div", { className: "buttons" },
      button(project.paused ? "Go on" : "Pause", doing("pause", () => changeProject({ paused: !project.paused })), { id: "pause" }), objectives.length && !adding ? add() : null)),
    make("p", { className: "meta stands", key: "stands" }, elsewhere ? null : dot(kind), facts(elsewhere ? null : word, !elsewhere || all.length > 1 ? progress(all).words : null, spent !== null && `${money(spent)} spent`)),
    project.paused ? make("p", { className: "meta stands", key: "paused" }, "Nothing new starts until you go on.") : null,
    make("div", { key: "said" }, saying("pause")),
    problem,
    adding ? make("section", { className: "group", key: "adding" }, make("h2", {}, "A new objective"), adding) : null,
    needs.length ? make("section", { className: "group", key: "needs", ariaLabel: "What needs you" }, needs.map(needBox)) : null,
    repositoryGroup(),
    active.length ? make("section", { className: "group", key: "now" }, make("h2", {}, project.paused && !active.some((o) => going(trackOf(o).run)) ? "Paused halfway" : "Going on now"),
      active.map(activePanel)) : null,
    !objectives.length && !adding ? make("section", { className: "group", key: "none" }, make("div", { className: "panel" }, make("div", { className: "empty" },
      make("p", { className: "lede" }, "Add an objective: something this project should reach. The lead then works out the features for it."), add()))) : null,
    pageGroup(),
    madeGroup(),
    rest.length ? make("section", { className: "group", key: "rest" }, make("h2", {}, active.length ? "Other objectives" : "Objectives"), make("div", { className: "panel" }, rest.map(restItem))) : null,
    projectSettings(),
  ].filter(Boolean));
}

// ---- Reading

const tell = (error) => { wrong = error.message; render(); };
const WORK = "id title state answer limitCents spentCents may link startedAt endedAt waitsFor agent { id name }";
const RESULT = `repository { ${REPOSITORY} } artifacts(first: 10) { nodes { id name bytes } }`;
const TRACK = `query($id: ID!) { projects_track(id: $id) { id nextAt objective { ${OBJECTIVE} }
  run { id state why startedAt endedAt understood summary problem beforeCents
    leading { id state answer limitCents spentCents questions(first: 5) { nodes { id text answer } } }
    features { id title task made after { id title } work { ${WORK} questions(first: 5) { nodes { id text answer } } ${RESULT} } } }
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
evoker.live(`query($id: ID!) { projects_project(id: $id) { id name about atOnce paused removed unreviewed reviewer { id } lead { id name } repository { ${REPOSITORY} } place { ${PLACE} } } }`, { id: projectId }, (data) => {
  wrong = null;
  project = data.projects_project?.removed ? null : data.projects_project;
  document.title = project?.name ?? "Project";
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
liveList("projects_additions", "id text at by objective { id } heard { id state answer }", 100, (list) => { additions = list.reverse(); render(); }, tell);
liveList("projects_asks", ASK, 100, (list) => { asks = list; render(); }, tell);
liveList("agents", "id name retired", 100, (list) => { agents = list; render(); }, tell);
render();
