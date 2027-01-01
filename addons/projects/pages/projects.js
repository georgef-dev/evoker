// The list of projects.
let projects = null;
let wrong = null;
let formOpen = 0; // Which time the form for a new project is open, or 0.
let newForm = null;
let times = 0;

const render = () => {
  const start = () => button("New project", open, { id: "new" });
  const [begun, ideas] = [(projects ?? []).filter((p) => !p.idea), (projects ?? []).filter((p) => p.idea)];
  show(
    make("div", { className: "title", key: "title" }, make("h1", {}, "Projects"), projects?.length && !formOpen ? start() : null),
    ...(wrong ? [make("p", { className: "wrong", role: "alert", key: "wrong" }, wrong)] : []),
    ...(formOpen ? [make("section", { className: "group", key: "form" }, make("h2", {}, "A new project"), own(`new-${formOpen}`, () => newForm))] : []),
    ...(begun.length ? [make("section", { className: "group", key: "list" }, formOpen || ideas.length ? make("h2", {}, formOpen ? "Your projects" : "Started") : null, make("div", { className: "panel" }, begun.map(projectLine)))] : []),
    ...(ideas.length ? [make("section", { className: "group", key: "ideas" }, make("h2", {}, "Ideas"), make("p", { className: "meta" }, "Not started. Nothing begins in these before you start them."), make("div", { className: "panel" }, ideas.map(projectLine)))] : []),
    ...(projects && !projects.length && !formOpen ? [make("section", { className: "group", key: "none" }, make("div", { className: "panel" }, make("div", { className: "empty" },
      make("p", { className: "lede" }, "Make a project and say what you intend with it. Keep it as an idea for as long as you like. When you start it, a lead plans the work, and agents do it."), start())))] : []),
  );
};
const close = () => { formOpen = 0; newForm = null; render(); document.getElementById("new")?.focus(); };
async function open() {
  try {
    newForm = await projectForm((id) => evoker.open(`/project/${id}`, { instead: evoker.path === "/new" }), close);
    formOpen = ++times;
    render();
    newForm.querySelector("input").focus();
  } catch (error) { wrong = error.message; render(); }
}

overview((list) => { [projects, wrong] = [list, null]; render(); }, (error) => { wrong = error.message; render(); });
render();
if (evoker.path.startsWith("/new")) open();
