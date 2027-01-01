// One piece of work, or one objective of Projects: its steps first, then what else is known.
const [, kind, id] = /^\/(work|objective)\/(\d+)/.exec(evoker.path) ?? [];
let [work, plans, tracks, waits, needs, wrong] = [undefined, null, null, null, [], null];

const HOW = { TESTS: "Tested", REVIEW: "Reviewed", MODEL: "Proven", NONE: "Not checked" };
const group = (key, title, ...inside) => make("section", { className: "group", key }, title ? make("h2", {}, title) : null, ...inside);

const stepLine = (s) => {
  const inside = [make("span", { className: `mark ${s.mark}`, ariaHidden: "true" }),
    make("span", { className: "item-words" }, make("span", {}, s.text), s.more ? make("span", { className: "meta" }, s.more) : null), make("span", { className: "item-end meta" }, s.word)];
  return make("li", { key: s.key, className: `is-${s.mark}` }, s.open ? make("button", { type: "button", className: "item", onclick: () => evoker.open(s.open) }, inside) : make("div", { className: "item" }, inside));
};
const QUIET = 30 * 60e3; // After this long without a word, it says so.
const planPanel = (e) => {
  const { plan } = e;
  const old = e.kind === "live" && plan.unit === "step" && Date.now() - Date.parse(plan.updatedAt) > QUIET;
  const left = plan.total - plan.done;
  return make("div", { className: "way" },
    make("div", { className: "way-head" },
      make(e.objective ? "p" : "h2", { className: "far" }, far(plan)),
      plan.note ? make("p", {}, plan.note) : null,
      plan.updatedAt ? make("p", { className: "meta" }, facts(plan.unit === "step" ? `The agent last updated this ${ago(plan.updatedAt)}` : `Last change ${ago(plan.updatedAt)}`, old && "it may be further by now")) : null,
      !e.on && left ? make("p", {}, plan.unit === "step" ? `It ended with ${count(left, "step")} not marked as done.` : `It ended with ${count(left, "feature")} not done.`) : null),
    make("ol", { className: "steps", role: "list" }, plan.steps.map(stepLine)),
    plan.dropped.length ? make("div", { className: "panel" }, unfold("dropped", `${count(plan.dropped.length, "step")} dropped from the plan`, null, make("div", { className: "item-more" },
      make("ul", { className: "dropped" }, plan.dropped.map((s) => make("li", {}, make("span", {}, s.text), s.why ? make("span", { className: "meta" }, ` · ${s.why}`) : null)))))) : null);
};
const noPlan = (e) => make("div", { className: "panel" }, make("div", { className: "item" }, make("div", { className: "item-words" },
  make("p", {}, nothing(e)),
  make("p", { className: "meta" }, e.objective ? "Its lead has not planned features yet." : e.mine ? "Its agent was asked for one. What is known is below."
    : "Only work started through Scout has an agent that can. What is known is below."))));

const fact = (name, value) => (value ? make("div", {}, make("dt", {}, name), make("dd", {}, value)) : null);
const numbers = (e, ...more) => group("facts", null, make("div", { className: "panel" }, make("dl", { className: "facts" },
  e.startedAt ? fact(e.on ? "Time so far" : "Time it took", lasted(e.startedAt, e.endedAt ?? undefined)) : null, fact(e.on ? "Cost so far" : "Cost", e.limit ? `${money(e.spent)} of ${money(e.limit)}` : money(e.spent)), ...more)));

// Evoker has its own list of what waits for the person. This only leads there.
const needBox = (works) => needs.filter((n) => works.some((w) => w.id === (n.work ?? n.question?.work)?.id)).map((n) => make("div", { className: "need-box", key: `need-${n.id}` },
  make("p", {}, make("strong", {}, n.question ? "Asks you: " : "Waits for your yes"), n.question ? cut(n.text, 300) : null),
  make("div", { className: "buttons" }, button(n.question ? "Answer" : "Look at it", () => evoker.openNeeds(n.id), { "data-main": "1" }))));

const workLine = (w) => make("button", { type: "button", className: "item", key: `part-${w.id}`, onclick: () => evoker.open(`/work/${w.id}`) },
  make("span", { className: "item-words" }, make("span", {}, w.title), make("span", { className: "meta" }, dot(standing(w)[1]), facts(standing(w)[0], w.startedAt && lasted(w.startedAt, w.endedAt ?? undefined), money(w.spentCents)))));
const text = (key, title, meta, value) => (value ? make("div", { className: "panel" }, unfold(key, title, meta, make("div", { className: "item-more" }, markdown(value)))) : null);

const pageOf = (e, ...more) => [
  make("div", { className: "title", key: "title" }, make("h1", {}, e.title)),
  make("p", { className: "meta stands", key: "stands" }, dot(e.kind || (e.on ? "wait" : e.word === "Done" ? "done" : "")), facts(e.word, e.of && `Project ${e.of}`)),
  ...more.flat().filter(Boolean),
];

const showWork = () => {
  const e = { ...workEntry(work, plans.get(work.id), waits), limit: work.limitCents };
  const within = tracks?.map((t) => objectiveEntry(t, waits)).find((o) => o.works.some((w) => w.id === work.id));
  const [parts, proof, files] = [work.parts.nodes, work.proof.nodes, work.artifacts.nodes].map((all) => [...all].reverse());
  const known = [
    proof.length ? make("div", { className: "panel" }, unfold("proof", "What it says it checked", count(proof.length, "point"), make("div", { className: "item-more" },
      proof.map((p) => make("div", {}, make("p", {}, make("strong", { className: p.held === false ? "wrong" : "" }, `${HOW[p.how] ?? p.how}${p.held === false ? ", and it did not hold" : ""}: `), p.claim), p.evidence ? make("p", { className: "meta" }, p.evidence) : null))))) : null,
    files.length ? make("div", { className: "panel" }, unfold("files", "Files it attached", count(files.length, "file"), make("div", {}, files.map((f) => make("button", { type: "button", className: "item", onclick: () => evoker.openArtifact(f.id) }, make("span", { className: "item-words" }, make("span", {}, f.name))))))) : null,
    text("answer", work.state === "FAILED" ? "How it failed" : "What it answered", null, work.answer),
    text("ask", "What was asked", "What the agent was given, not its plan", work.ask.split(MARK)[0]),
  ].filter(Boolean);
  const up = within ?? (work.partOf && { title: work.partOf.title, path: `/work/${work.partOf.id}` });
  return pageOf(e,
    needBox([work, ...parts]),
    // A review looks at what another made, and has no plan of its own.
    work.reviews ? null : group("plan", e.plan ? null : "Steps", e.plan ? planPanel(e) : noPlan(e)),
    parts.length ? group("parts", parts.every((p) => p.reviews) ? "Reviews" : parts.some((p) => p.reviews) ? "Parts and reviews" : "Parts", make("div", { className: "panel" }, parts.map(workLine))) : null,
    numbers(e, fact("Who", work.agent?.name), fact("Repository", work.repository?.name)),
    known.length ? group("known", "What else is known", ...known) : null,
    up ? group("up", null, make("div", { className: "panel" }, make("button", { type: "button", className: "item", onclick: () => evoker.open(up.path) },
      make("span", { className: "item-words" }, make("span", {}, up.title), make("span", { className: "meta" }, within ? facts("The objective this is for", far(within.plan)) : work.reviews ? "The work this looks at" : "The work this is a part of"))))) : null);
};

const showObjective = () => {
  const track = tracks.find((t) => t.objective.id === id);
  if (!track) return null;
  const e = objectiveEntry(track, waits);
  const { run } = e;
  return pageOf(e,
    run.problem ? make("p", { className: "wrong", key: "problem" }, run.problem) : null,
    needBox(e.works),
    group("plan", "Features, as its lead planned them", e.plan ? planPanel(e) : noPlan(e)),
    numbers(e),
    group("known", "What else is known", ...[text("understood", "How the lead understood it", null, run.understood), text("summary", "How it went", null, run.summary), text("ask", "What was asked", null, track.objective.text),
      run.leading.length ? make("div", { className: "panel" }, unfold("leading", "Planning and checks by the lead", count(run.leading.length, "time"), make("div", {}, run.leading.map(workLine)))) : null].filter(Boolean)));
};

const render = () => {
  const ready = waits && (kind === "work" ? work !== undefined && plans : tracks);
  const body = !ready ? [] : (kind === "work" ? work && showWork() : showObjective()) ?? [make("div", { className: "panel", key: "none" }, make("div", { className: "empty" }, make("p", { className: "lede" }, "This is not there any more.")))];
  show(make("button", { type: "button", className: "back", key: "back", onclick: () => evoker.back("/") }, evoker.from ?? TITLE),
    ...(wrong ? [make("p", { className: "wrong", role: "alert", key: "wrong" }, wrong)] : []), ...body);
};
const failed = (error) => { wrong = error.message; render(); };
if (kind === "work") {
  evoker.live(`query($id: ID!) { work(id: $id) { ${WORK} ask answer agent { name } repository { name } partOf { id title } reviews { id }
    parts(first: 50) { nodes { ${WORK} reviews { id } } } proof(first: 50) { nodes { claim how held evidence } } artifacts(first: 50) { nodes { id name } } } }`, { id }, (x) => { [work, wrong] = [x.work, null]; render(); }, failed);
  readPlans((x) => { plans = x; render(); }, failed);
}
readObjectives((x) => { tracks = x; render(); }, failed);
readWaits((x) => { waits = x; render(); }, failed);
if (typeof evoker.openNeeds === "function") evoker.live("{ needs { id text question { id work { id } } work { id } } }", {}, (x) => { needs = x.needs; render(); }, failed);
setInterval(render, 30e3);
render();
