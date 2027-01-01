// The card: what needs the person or runs comes first, and only as much as fits.
let projects = null;
let wrong = null;

const render = () => {
  const head = make("h2", {}, "Projects");
  const problem = wrong ? make("p", { className: "wrong", role: "alert" }, wrong) : null;
  if (!projects) return show(head, problem ?? "");
  if (!projects.length) return show(head, problem ?? "", make("p", { className: "meta" }, "Say what you want to reach. A lead plans it, and agents build it."),
    make("div", { className: "buttons" }, button("New project", () => evoker.open("/new"))));
  const line = (p, short) => make("button", { type: "button", className: p.kind === "need" ? "thing is-needs-you" : "thing", key: `project-${p.id}`, onclick: () => evoker.open(`/project/${p.id}`) },
    dot(p.kind), make("span", { className: "thing-words" }, make("span", {}, p.name), make("span", {}, facts(p.word, !p.idea && money(p.spent))),
      short || !p.last ? null : make("span", {}, glance(p.last.text, 140))),
    p.far.total ? make("span", { className: "thing-end" }, `${p.far.done} of ${p.far.total}`) : null);
  const fits = (n, short) => {
    show(head, problem ?? "", ...projects.slice(0, n).map((p) => line(p, short)),
      n < projects.length ? small(`All ${projects.length} projects`, () => evoker.open("/")) : "");
    return document.body.scrollHeight <= innerHeight;
  };
  if (fits(projects.length, false)) return;
  for (let n = projects.length; !fits(n, true) && n > 1; n--);
};
overview((list) => { [projects, wrong] = [list, null]; render(); }, (error) => { wrong = error.message; render(); });
addEventListener("resize", render);
render();
