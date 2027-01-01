// The page of one objective. Evoker puts the chat about it beside this, or on a phone on a tab before it.
const id = evoker.path.split("/")[2];

let threads = []; // What is wrong with what is opened goes to the chat of this objective.
liveList("threads", "id about { ... on projects_Objective { id } }", 100, (list) => { threads = list; });
const section = (key, title, ...inside) => make("section", { className: "group", key }, make("h2", {}, title), make("div", { className: "panel" }, inside));
const goBack = () => make("button", { className: "back", type: "button", key: "back", onclick: () => evoker.back(projectId ? `/project/${projectId}` : "/") }, evoker.from ?? project?.name ?? "Projects");

const featuresOf = (run) => {
  const features = run?.features ?? [];
  if (!features.length) return null;
  const done = features.length > 6 ? features.filter(isDone) : [];
  return section("features", "Features", features.filter((f) => !done.includes(f)).map((f) => featureItem(run, f)),
    done.length ? unfold("done", `${count(done.length, "feature")} done`, null, make("div", { className: "inside" }, done.map((f) => featureItem(run, f)))) : null);
};
const wordsOf = (o, run) => {
  const full = plain(o.text).replace(/\.$/, "") !== nameOf(o);
  const words = [
    run?.problem && ["failed", "going"].includes(run.state) ? make("div", { className: "wrong" }, markdown(run.problem)) : null,
    run?.summary && run.state !== "going" ? [make("p", { className: "meta" }, facts(`How it went${run.state === "met" ? "" : ", though it is not met"}`, run.endedAt && day(run.endedAt))), markdown(run.summary)] : null,
    run?.understood ? [make("p", { className: "meta" }, "When it is met"), markdown(run.understood)] : null,
    full ? [make("p", { className: "meta" }, "In your words"), markdown(o.text)] : null,
  ].flat().filter(Boolean);
  return words.length ? section("words", "How the lead sees it", make("div", { className: "words" }, words)) : null;
};
const earlierOf = (earlier) => (earlier.length ? unfold("earlier", "Earlier times", `${earlier.length} kept, the last on ${day(earlier[0].startedAt)}`, make("div", { className: "inside" }, earlier.map((r) =>
  unfold(`run-${r.id}`, day(r.startedAt), facts(ENDED[r.state] ?? "Not finished", r.features.length && `${r.features.filter(isDone).length} of ${count(r.features.length, "feature")} done`),
    make("div", { className: "item-more" }, r.summary || r.problem ? markdown(r.summary || r.problem) : make("p", { className: "meta" }, "Nothing was said about it."),
      r.features.length ? make("p", { className: "meta" }, `Features: ${r.features.map((f) => f.title).join(", ")}`) : null))))) : null);

function render() {
  const o = objectives.find((x) => x.id === id);
  const problem = wrong ? make("p", { className: "wrong", role: "alert", key: "wrong" }, wrong) : null;
  if (project !== null && !isReady()) return show(...[goBack(), problem].filter(Boolean));
  if (!project || !o) return show(goBack(), make("div", { className: "title", key: "title" }, make("h1", {}, "This objective is gone")));
  document.title = nameOf(o);
  const track = trackOf(o);
  const { run, earlier } = track;
  const [stood, kind] = standing(project, o, track);
  const [word, starts] = beginning(o, stood);
  const active = isActive(o);
  const thread = threads.find((t) => t.about?.id === o.id)?.id;
  const opens = canTry && project.repository && [run, ...earlier].some((r) => r?.features.some((f) => isDone(f) && f.work.may === "CHANGE"));
  const needs = needsOf(project, [track]).filter((n) => n.track);
  // What needs the person has the button already.
  const again = active ? button("Stop", doing("start", () => stop(o)), { id: "stop" })
    : needs.length || run?.state === "limit" || (!run && o.starts === "once") ? null
    : reworks(o) ? reworkButton(o) : button("Start now", doing("start", () => start(o)), { id: "start", disabled: !mayStart(o) });
  show(...[
    goBack(),
    make("div", { className: "title", key: "title" }, make("h1", {}, nameOf(o)), again || opens ? make("div", { className: "buttons" }, opens ? button("Open it", () => openIt(thread), { id: "open-it" }) : null, again) : null),
    make("p", { className: "meta stands", key: "stands" }, dot(kind), facts(word, progress([track]).words, spentWords(o, run), starts, next(track))),
    project.idea ? make("p", { className: "meta stands", key: "idea" }, `${project.name} is still an idea. This begins when you start the project, on its page.`) : null,
    make("div", { key: "said" }, saying("start")),
    problem,
    needs.length ? null : opened("rework", o.id),
    needs.map(needBox),
    featuresOf(run),
    madeGroup([o]),
    wordsOf(o, run),
    make("section", { className: "group", key: "settings" }, make("h2", {}, "Settings"), make("div", { className: "panel" },
      earlierOf(earlier),
      unfold("change", "Change it", "Its words, its limit and when it starts", make("div", { className: "inside" }, settingsOf(o),
        removing === o.id ? askRemove(o.id, "this objective", "Its work stops, and what is known about it is gone, also of earlier times. What was built stays where it is.", async () => { await changeObjective(o.id, { removed: true }); evoker.open(`/project/${projectId}`, { instead: true }); })
          : make("div", { className: "panel-foot" }, removeButton(o.id)))))),
  ].flat().filter(Boolean));
}

evoker.ask("query($id: ID!) { it: projects_objective(id: $id) { project { id } } }", { id }).then(({ it }) => {
  if (it?.project) return read(it.project.id);
  project = null;
  render();
}, tell);
render();
