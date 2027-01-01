// The few that matter most, of what the person focuses on. The rest is on the page.
const fixing = { fixing: "Being fixed", maybe: "May be done", failed: "The fix did not work out" };
const render = () => {
  const head = make("h2", {}, "Loose ends");
  const wrong = here.wrong ? make("p", { className: "wrong", role: "alert" }, here.wrong) : null;
  if (!ready()) return show(head, wrong ?? "");
  const now = view();
  const list = [...now.shown].sort(loose.byWeight);
  const which = focusWords(now);
  const names = !now.focus.groups || now.focus.groups.length > 1;
  const unread = here.status?.unread && here.status.state !== "soon" ? `${count(here.status.unread, "report")} still to read` : null;
  const focus = facts(which && `Only ${which}`, now.hidden && `${now.hidden} hidden`, unread);
  const line = (e) => make("button", { type: "button", className: "thing", key: `end-${e.id}`, onclick: () => evoker.open("/") },
    make("i", { className: `mark ${e.kind}`, ariaHidden: "true" }), make("span", { className: "thing-words" }, make("span", {}, e.text),
      make("span", {}, facts(fixing[e.stand.state], names && e.group.key !== "none" && e.group.name, !now.focus.kind && loose.KINDS[e.kind]))));
  const draw = (n) => {
    show(head, wrong, focus ? make("p", { className: "meta" }, focus) : null, ...list.slice(0, n).map(line),
      list.length ? null : make("p", { className: "lede" }, now.hidden ? "Nothing is loose here." : unread || !here.status ? "The first ones come as the reports are read." : "Nothing is loose."),
      n < list.length || !list.length ? small(list.length ? `See all ${list.length}` : "Open", () => evoker.open("/")) : null);
    return document.documentElement.scrollHeight <= innerHeight;
  };
  for (let n = Math.min(list.length, 5); !draw(n) && n > 1; n--);
};
watch(render);
addEventListener("resize", render);
render();
