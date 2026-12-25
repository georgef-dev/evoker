// The card: what needs the person or runs comes first, and only as much as fits.
let projects = null;
let wrong = null;

const render = () => {
  const head = make("h2", {}, "Projects");
  const problem = wrong ? make("p", { className: "wrong", role: "alert" }, wrong) : null;
  if (!projects) return show(head, problem ?? "");
  if (!projects.length) return show(head, problem ?? "", make("p", { className: "lede" }, "Say what you want to reach. A lead plans it, and agents build it."),
    make("div", { className: "buttons" }, button("New project", () => evoker.open("/new"))));
  const fits = (n, short) => {
    show(head, problem ?? "", ...projects.slice(0, n).map((p) => projectItem(p, true, short)),
      n < projects.length ? small(`All ${projects.length} projects`, () => evoker.open("/")) : "");
    return document.body.scrollHeight <= innerHeight;
  };
  if (fits(projects.length, false)) return;
  for (let n = projects.length; !fits(n, true) && n > 1; n--);
};
overview((list) => { [projects, wrong] = [list, null]; render(); }, (error) => { wrong = error.message; render(); });
addEventListener("resize", render);
render();
