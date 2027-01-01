// One report, whole, with the words marked that a loose end rests on.
const id = /\/report\/(\d+)/.exec(evoker.path)?.[1];
let work = null;
let problem = null;
const flat = (text) => text.toLowerCase().replace(/[*_`#>|“”"'’‘]/g, "").replace(/\s+/g, " ").trim();
// The words are there once Evoker's reader has drawn them.
const mark = (node, quotes) => { setTimeout(() => rest(quotes), 50); return node; };
const rest = (quotes) => {
  for (const part of document.querySelectorAll(".words :is(p, li, td, h2, h3, h4, blockquote)")) {
    const words = flat(part.textContent);
    if (words && !part.querySelector("p, li, td") && quotes.some((q) => words.includes(q) || (words.length > 14 && q.includes(words)))) part.classList.add("rests");
  }
};
const render = () => {
  const back = make("button", { type: "button", className: "back", onclick: () => evoker.back("/") }, evoker.from ?? "Loose ends");
  const wrong = problem || here.wrong ? make("p", { className: "wrong", role: "alert" }, problem ?? here.wrong) : null;
  if (!work || !ready()) return show(back, make("div", { className: "title" }, make("h1", {}, "Report")), wrong ?? "");
  const mine = here.ends.filter((e) => e.sources.some((s) => String(s.work) === id));
  const settles = here.ends.filter((e) => e.settledBy?.id === id);
  const quotes = [...mine.flatMap((e) => e.sources.filter((s) => String(s.work) === id).map((s) => flat(s.quote))), ...settles.map((e) => flat(e.settledWords ?? ""))].filter(Boolean);
  const unproven = (work.proof?.nodes ?? []).filter((p) => p.how === "NONE");
  show(back, make("div", { className: "title" }, make("h1", {}, work.title)),
    make("p", { className: "meta" }, facts(work.repository?.name, work.endedAt && date(work.endedAt), `work ${work.id}`, quotes.length && "the words it is about are marked")), wrong,
    make("section", { className: "group", key: "text" }, make("div", { className: "words" }, mark(make("evoker-markdown", { text: work.answer || "It said nothing." }), quotes))),
    unproven.length ? make("section", { className: "group", key: "unproven" }, make("h2", {}, "Marked as not checked"),
      make("div", { className: "words" }, mark(make("ul", { style: "margin: 0; padding-left: var(--space-5)" }, ...unproven.map((p) => make("li", {}, p.claim))), quotes))) : null);
};
evoker.live("query($id: ID!) { work(id: $id) { id title answer endedAt repository { name } proof { nodes { claim how } } } }", { id }, (data) => { work = data.work; problem = work ? null : "This report is no longer there."; render(); }, (error) => { problem = error.message; render(); });
watch(render);
render();
