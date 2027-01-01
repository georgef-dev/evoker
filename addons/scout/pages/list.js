// All that goes on, each with its step, and what ended lately folded away below.
let known = null;
let wrong = null;

const SAY = "Lead: when I ask for something in the chat, start it with scout_start, so that I can follow its steps.";
const about = () => make("div", { className: "panel", key: "about" }, unfold("which", "Which work shows its steps", null, make("div", { className: "item-more" },
  make("p", {}, make("strong", {}, "Work your lead starts through Scout. "), "Its agent hands in a plan and says when a step is done."),
  make("p", {}, make("strong", {}, "Objectives in Projects. "), "Their steps are the features the lead planned. The agent of a feature cannot tell its own steps."),
  make("p", {}, make("strong", {}, "Other work "), "cannot tell its steps. You see what is known of it instead, such as time, cost, files and checks."),
  make("p", {}, "Your lead can choose Scout by itself. To make sure, put this under Settings, “What your agents should always know”:"),
  make("p", { className: "quote" }, SAY))));

const render = () => {
  const { on, lately } = known ?? { on: [], lately: [] };
  show(
    known ? make("h1", { className: "headline", key: "title" }, inShort(on)[0]) : make("div", { className: "title", key: "title" }, make("h1", {}, TITLE)),
    known && inShort(on)[1] ? make("p", { className: "lede", key: "also" }, inShort(on)[1]) : "",
    ...(wrong ? [make("p", { className: "wrong", role: "alert", key: "wrong" }, wrong)] : []),
    ...(!known ? [] : [
      make("section", { className: "group", key: "on" }, on.length ? lines(on) : make("p", { className: "lede" }, "When an agent works, you see its main steps here.")),
      ...(lately.length ? [make("section", { className: "group", key: "lately" }, make("div", { className: "panel" }, unfold("ended", "Ended lately", count(lately.length, "piece of work", "pieces of work"),
        make("div", { className: "list" }, lines(lately)))))] : []),
      make("section", { className: "group", key: "about" }, about()),
    ]),
  );
};
overview((x) => { [known, wrong] = [x, null]; render(); }, (error) => { wrong = error.message; render(); });
setInterval(render, 30e3);
render();
