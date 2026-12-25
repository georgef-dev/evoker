const get = (id) => document.getElementById(id);
const projectId = evoker.path.split("/")[2];
const tell = (error) => { get("wrong").textContent = error?.message ?? ""; get("wrong").hidden = !error; };
const doing = (action) => async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  tell(null);
  try { await action(); } catch (error) { tell(error); }
  button.disabled = false;
};
// Removing takes two presses.
const removing = (word, sure, action) => {
  const button = make("button", { className: "button", type: "button" }, word);
  button.onclick = () => {
    button.textContent = sure;
    button.onclick = doing(action);
    setTimeout(() => { button.textContent = word; button.onclick = null; button.replaceWith(removing(word, sure, action)); }, 5000);
  };
  return button;
};

let project = null;
const panels = new Map(); // One for each objective, by its id.

const OBJECTIVE = "id text limitCents removed starts every time day zone project { id } after { id text removed } repository { id name }";
const objectiveInput = (o, changes) => ({
  project: projectId, text: o.text, limitCents: o.limitCents, removed: o.removed, starts: o.starts, every: o.every, time: o.time, day: o.day, zone: o.zone,
  after: o.after?.id ?? null, repository: o.repository?.id ?? null, ...changes,
});

const projectInput = () => {
  const p = project;
  return { name: p.name, about: p.about, lead: p.lead?.id ?? null, atOnce: p.atOnce, repository: p.repository?.id ?? null, place: p.place?.id ?? null, paused: p.paused, removed: false };
};

const showHead = () => {
  const p = project;
  const input = projectInput();
  const about = [p.lead ? `Led by ${p.lead.name}` : "Nobody leads it: choose who does", `at most ${p.atOnce} at the same time`,
    p.repository ? `work goes to ${p.repository.name}` : p.place ? "its repository is not there yet" : "no repository, only answers"].join(" · ");
  get("head").replaceChildren(
    make("h1", {}, p.name),
    ...(p.about ? [make("p", { className: "text" }, p.about)] : []),
    make("p", { className: "meta" }, about),
    ...(p.paused ? [make("p", {}, "Paused. Nothing new starts until you go on.")] : []),
    make("div", { className: "bar" },
      make("button", { className: "button", type: "button", onclick: doing(() => putProject(p.id, { ...input, paused: !p.paused })) }, p.paused ? "Go on" : "Pause"),
      make("button", { className: "button", type: "button", onclick: doing(async () => {
        const close = () => { get("edit").hidden = true; };
        get("edit").replaceChildren(await projectForm(project, close, close));
        get("edit").hidden = false;
      }) }, "Change"),
      removing("Remove", "Remove it and stop its work?", async () => { await putProject(p.id, { ...input, removed: true }); evoker.open("/"); })),
  );
};

// ---- Where a new repository stands that is not there yet

let placeShown = null;
let asked = null; // The fields to try again with, if they are open.
const again = (place, changes) => putPlace(place.id, { owner: place.owner, name: place.name, about: place.about, url: place.url, problem: null, triedAt: place.triedAt, ...changes });

const showPlace = () => {
  const { place } = project;
  const waits = waitsForPlace(project);
  get("place").hidden = !waits;
  const key = waits ? JSON.stringify(place) : null;
  if (key === placeShown) return; // So that nothing is written over what somebody is typing.
  placeShown = key;
  asked?.stop();
  asked = null;
  if (!waits) return;
  const full = `${place.owner}/${place.name}`;
  const button = (word, action, solid = true) => make("button", { className: `button${solid ? " solid" : ""}`, type: "button", onclick: doing(action) }, word);
  const show = {
    failed: () => {
      asked = newPlace({ value: project.name, addEventListener() {}, removeEventListener() {} }, place);
      const mine = asked;
      return [
        make("h2", {}, place.url ? "This project needs another repository" : "The repository was not made"),
        make("p", { className: "text" }, place.problem),
        make("p", { className: "meta" }, `${place.url ? "" : `It was to be ${full}. `}Nothing of this project starts before it has its repository.`),
        form([mine.node], async () => {
          const where = await mine.save();
          // With a place it is that same one, and the program goes on with it. Without, it is in Evoker only.
          if (where.repository) await putProject(project.id, { ...projectInput(), ...where });
        }, "Try again"),
      ];
    },
    unsure: () => [
      make("h2", {}, "It is not clear whether the repository was made"),
      make("p", { className: "text" }, place.problem),
      make("p", { className: "meta" }, full),
      make("div", { className: "bar" }, button("Try again", () => again(place, { state: "again" }))),
    ],
  }[place.state] ?? (() => [make("p", {}, `Making the repository ${full} on GitHub…`)]);
  get("place").replaceChildren(...show());
};

// ---- What came out

const repositoryRow = (r) => make("li", {},
  make("p", { className: "text" }, make("strong", {}, r.name), r.url ? [" · ", link(r.url)] : null),
  make("p", { className: "meta" }, r.url && canOpen(r.url)
    ? { PULL_REQUEST: "Changes go there as pull requests.", PUSH: "Changes go straight in there.", HERE: "Changes stay in Evoker and do not go there. You can change that in Evoker, under “What you’ve made”." }[r.sends] ?? ""
    : "Only in Evoker, so it has no web address. Find it on Evoker's first screen, under “What you’ve made”. There you can download it or put it on GitHub."),
  r.problem ? make("p", { className: "text wrong" }, r.problem) : null);

const size = (bytes) => (bytes < 1000 ? `${bytes} bytes` : bytes < 1e6 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

// What one feature made: things handed in, a pull request, files. Each a line.
const outcomes = (f) => {
  const w = f.work;
  if (!w) return [];
  return [
    ...(f.made ?? []).map((m) => (m.url && canOpen(m.url) ? [`${m.what}: `, link(m.url)] : [m.what, make("span", { className: "meta" }, " · no address")])),
    ...(w.link ? [["Pull request: ", link(w.link)]] : []),
    ...(w.artifacts?.nodes ?? []).map((a) => [`File: ${a.name}`, make("span", { className: "meta" }, ` · ${size(a.bytes)} · open it in Evoker, under Work, at “${w.title}”`)]),
  ];
};
const outcomeList = (features) => {
  const lines = features.flatMap((f) => outcomes(f).map((line) => make("li", {}, make("span", { className: "meta" }, `${f.title} · `), line)));
  return lines.length ? make("ul", { className: "outcomes" }, lines) : null;
};
const allFeatures = (track) => (track ? [track.run, ...track.earlier] : []).filter(Boolean).flatMap((r) => r.features);

const showMade = () => {
  const p = project;
  const features = [...panels.values()].flatMap((x) => allFeatures(x.track));
  const repositories = new Map();
  if (p.repository) repositories.set(p.repository.id, p.repository);
  // Before it was changed, the work may have gone somewhere else.
  for (const f of features) if (f.work?.repository && f.work.may === "CHANGE" && f.work.state === "DONE" && !repositories.has(f.work.repository.id)) repositories.set(f.work.repository.id, f.work.repository);
  const open = new Map(features.flatMap((f) => (f.made ?? []).filter((m) => m.url && canOpen(m.url)).map((m) => [m.url, m])));
  const done = features.filter((f) => f.work?.state === "DONE").length;
  const here = get("made");
  const text = JSON.stringify([[...repositories.values()], [...open.values()], done, waitsForPlace(p)]);
  if (here.dataset.shown === text) return; // So that a link does not go away while somebody presses it.
  here.dataset.shown = text;
  here.hidden = false;
  here.replaceChildren(...[
    make("h2", {}, "What it made"),
    repositories.size ? make("ul", { className: "rows" }, [...repositories.values()].map(repositoryRow)) : null,
    !repositories.size ? make("p", {}, waitsForPlace(p) ? "Its repository is not there yet." : "This project has no repository. What comes out is in the answers below.") : null,
    open.size ? make("ul", { className: "outcomes" }, [...open.values()].map((m) => make("li", {}, `${m.what}: `, link(m.url)))) : null,
    open.size ? make("p", { className: "meta" }, "The agents gave these addresses. Evoker did not check them.") : null,
    done ? null : make("p", {}, "No feature is done yet, so there is nothing to see so far."),
  ].filter(Boolean));
};

const when = (o, nextAt) => {
  if (o.starts === "once") return "Once";
  if (o.starts === "after") return o.after && !o.after.removed ? `Each time this is met: ${o.after.text}` : "The objective it followed is gone. Change when it starts.";
  if (o.starts === "repository") return o.repository ? `Each time ${o.repository.name} changes` : "Its repository is gone. Change when it starts.";
  const at = { hour: `Every hour at :${o.time.slice(3)}`, day: `Every day at ${o.time}`, week: `Every ${DAYS[o.day]} at ${o.time}`, month: `Every month on day ${o.day} at ${o.time}` }[o.every];
  return nextAt && !project.paused ? `${at} · next ${day(nextAt)}` : at;
};

const featureRow = (run, f, open) => {
  const w = f.work;
  const failed = (id) => { const x = run.features.find((y) => y.id === id); return x?.work ? ["FAILED", "STOPPED"].includes(x.work.state) : x?.after.some((a) => failed(a.id)); };
  const over = run.state !== "going";
  const [word, kind] = !w ? [over || f.after.some((a) => failed(a.id)) ? "Not done" : "Not started", ""] : {
    WAITING: ["Waits", ""], HELD: ["Waits", ""], WORKING: ["Working", "live"], ASKING: ["Asks you", "need"], DONE: ["Done", ""], FAILED: ["Failed", "need"], STOPPED: ["Stopped", ""],
  }[w.state];
  const details = make("details", { className: "feature" },
    make("summary", {}, dot(kind), make("span", { className: "grow" }, f.title), make("span", { className: `meta${w?.state === "FAILED" ? " wrong" : ""}` }, word)),
    f.after.length ? make("p", { className: "meta" }, `After: ${f.after.map((a) => a.title).join(", ")}`) : null,
    make("p", { className: "text" }, w?.answer ? withLinks(w.answer) : f.task));
  details.dataset.key = f.id;
  details.open = open.has(f.id);
  return details;
};

const WORK = "id state answer limitCents spentCents";
const REPOSITORY = "id name url sends problem";
const MADE = `title made work { id title state may link repository { ${REPOSITORY} } artifacts(first: 10) { nodes { id name bytes } } }`;
const TRACK = `query($id: ID!) { projects_track(id: $id) { id nextAt objective { ${OBJECTIVE} }
  run { id state why startedAt endedAt understood summary problem beforeCents leading { ${WORK} } features { id title task made after { id title } work { ${WORK} title may link repository { ${REPOSITORY} } artifacts(first: 10) { nodes { id name bytes } } } } }
  earlier { id state startedAt summary problem features { id ${MADE} } } } }`;

const showObjective = (panel) => {
  const { objective: o, track, node } = panel;
  if (panel.editing) return;
  const run = track?.run;
  const open = new Set([...node.querySelectorAll("details[open]")].map((d) => d.dataset.key));
  const busy = run && (run.state === "going" || going(run));
  const [word, kind] = !run && o.starts !== "once" && !project.paused ? ["Waits for its time", ""] : waitsForPlace(project) && !going(run) && (!run || run.state === "going") ? ["Waits for the repository", ""] : standing(run, project.paused);
  const spent = run ? works(run).reduce((a, w) => a + w.spentCents, run.beforeCents) : 0;
  const edit = async () => {
    const close = () => { panel.editing = false; showObjective(panel); };
    const others = [...panels.values()].map((x) => x.objective).filter((x) => x.id !== o.id);
    const f = await objectiveForm(projectId, o, others, close, close);
    panel.editing = true;
    node.replaceChildren(f);
  };
  const earlier = make("details", {}, make("summary", {}, "Earlier times"),
    make("ul", { className: "rows" }, (track?.earlier ?? []).map((r) => make("li", {}, make("p", { className: "meta" }, `${day(r.startedAt)} · ${{ met: "Done", unmet: "Not met", limit: "Limit reached", failed: "Failed" }[r.state] ?? r.state}`),
      make("p", { className: "text" }, withLinks(r.summary || r.problem || "")), outcomeList(r.features)))));
  earlier.dataset.key = "earlier";
  earlier.open = open.has("earlier");
  node.replaceChildren(...[
    make("h2", {}, o.text),
    make("p", { className: "state" }, dot(kind), make("span", {}, run?.features.length ? `${word} · ${doneOf(run)}` : word)),
    make("p", { className: "meta" }, when(o, track?.nextAt)),
    make("p", { className: "meta" }, `${money(spent)} spent of ${money(o.limitCents)}${o.starts === "once" ? "" : " each time"}`),
    run?.state === "limit" ? make("p", {}, "Raise its limit to go on.") : null,
    run?.problem ? make("p", { className: "text wrong" }, run.problem) : null,
    run?.summary ? make("p", { className: "text" }, withLinks(run.summary)) : null,
    run ? outcomeList(run.features) ?? (run.features.some((f) => f.work?.state === "DONE")
      ? make("p", { className: "meta" }, project.repository ? `No link of its own. The work is in ${project.repository.name}, and each feature below says what was done.` : "No link of its own. Each feature below holds its answer.")
      : make("p", { className: "meta" }, "No outcome yet.")) : null,
    run?.understood && !run.summary ? make("p", { className: "text" }, `How the lead sees it: ${run.understood}`) : null,
    run?.features.length ? make("div", {}, run.features.map((f) => featureRow(run, f, open))) : null,
    track?.earlier.length ? earlier : null,
    make("div", { className: "bar" },
      run || o.starts !== "once" ? make("button", { className: "button", type: "button", disabled: busy || project.paused || waitsForPlace(project), onclick: doing(() =>
        evoker.ask("mutation($id: ID!) { projects_putStart(input: { objective: $id, why: \"person\" }) { id } }", { id: o.id })) }, run && o.starts === "once" ? "Start again" : "Start now") : null,
      make("button", { className: "button", type: "button", onclick: doing(edit) }, "Change"),
      removing("Remove", "Remove it and stop its work?", () => putObjective(o.id, objectiveInput(o, { removed: true })))),
  ].filter(Boolean));
};

const showObjectives = (objectives, tracks) => {
  const mine = objectives.filter((o) => o.project?.id === projectId && !o.removed).reverse();
  for (const [id, panel] of panels) if (!mine.some((o) => o.id === id)) { panel.stop?.(); panel.node.remove(); panels.delete(id); }
  for (const o of mine) {
    let panel = panels.get(o.id);
    if (!panel) {
      panel = { node: make("section", { className: "panel objective" }), track: null };
      panels.set(o.id, panel);
      get("objectives").append(panel.node);
    }
    panel.objective = o;
    const track = tracks.find((t) => t.objective?.id === o.id);
    if (track && !panel.stop) panel.stop = evoker.live(TRACK, { id: track.id }, ({ projects_track: t }) => { if (t) { panel.track = t; showObjective(panel); showMade(); } }, tell);
    showObjective(panel);
  }
  get("none").hidden = mine.length > 0;
};

evoker.live(`query($id: ID!) {
  projects_project(id: $id) { id name about atOnce paused removed lead { id name } repository { ${REPOSITORY} } place { ${PLACE} } }
  projects_objectives(first: 100) { nodes { ${OBJECTIVE} } }
  projects_tracks(first: 100) { nodes { id objective { id } } }
}`, { id: projectId }, (data) => {
  tell(null);
  project = data.projects_project;
  if (!project || project.removed) {
    get("head").replaceChildren(make("p", { className: "lede" }, "This project is gone."));
    get("objectives").replaceChildren();
    get("add").hidden = get("place").hidden = get("made").hidden = true;
    return;
  }
  if (get("form").hidden) get("add").hidden = false;
  showHead();
  showPlace();
  showObjectives(data.projects_objectives.nodes, data.projects_tracks.nodes);
  showMade();
}, tell);

get("add").onclick = doing(async () => {
  const close = () => { get("form").hidden = true; get("add").hidden = false; };
  const f = await objectiveForm(projectId, null, [...panels.values()].map((p) => p.objective), close, close);
  get("form").replaceChildren(f);
  get("form").hidden = false;
  get("add").hidden = true;
  f.querySelector("textarea").focus();
});
