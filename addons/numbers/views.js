// The six charts: what each says, in short on its card and in full on the page. The numbers come from figures.js.
const INK = "color-mix(in srgb, var(--ink) 45%, var(--page))";
const PALE = "color-mix(in srgb, var(--ink-soft) 50%, var(--page))";
const SLOTS = 5; // Projects with a colour of their own. Each keeps it, whatever is chosen.

// Each project that ever cost anything keeps its colour. More than can be told apart are taken together.
const seriesOf = ({ work, groups }) => {
  const own = figures.ownCents(work);
  const used = new Set(work.filter((w) => own.get(w.id)).map((w) => groups.of(w.id)));
  const keys = [...groups.names.keys()].filter((k) => k !== figures.NONE && used.has(k)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const list = keys.slice(0, SLOTS).map((key, i) => ({ key, keys: [key], name: groups.names.get(key), color: `var(--series-${i + 1})` }));
  if (keys.length > SLOTS) list.push({ key: "rest", keys: keys.slice(SLOTS), name: keys[0].startsWith("p") ? "Other projects" : "Other repositories", color: "var(--ink-soft)" });
  list.push({ key: figures.NONE, keys: [figures.NONE], name: groups.names.get(figures.NONE), color: PALE });
  return list;
};
const legend = (list) => make("ul", "legend", list.map(({ name, color }) => { const dot = make("i"); dot.style.background = color; return make("li", "", dot, name); }));
const withoutProjects = (have) => (have.projects ? null : `${have.why.projects ?? "The add-on Projects is not there."} So this goes by repository.`);
const perWhat = (buckets) => (buckets[0]?.week ? "week" : "day");
const lines = (list) => list.map(([name, more, end, dot]) => make("div", "item", make("div", "item-words", make("p", "", dot && make("span", `dot ${dot}`), name), more && make("p", "meta", more)), make("div", "item-end", end)));

const CHARTS = {
  money: {
    title: "Money per day",
    needs: ["work", "projects"],
    about: "What work by agents cost, by project.",
    counts: "Evoker keeps one sum for each piece of work, so it counts on the day that work began. Reviews and other parts are counted once, on their own day. What talking with your lead costs is not in here, as Evoker does not tell that by day.",
    show(have, { groups, over, project, during = "in these days" }) {
      const m = figures.money({ work: have.work, groups, over, project });
      const series = seriesOf({ work: have.work, groups }).map((s) => ({ ...s, cents: s.keys.reduce((n, k) => n + (m.by[k] ?? 0), 0) })).filter((s) => s.cents);
      const value = (b, key) => series.find((s) => s.key === key).keys.reduce((n, k) => n + (b.by[k] ?? 0), 0);
      const today = m.buckets.at(-1);
      return {
        empty: m.total ? null : have.work.length ? "No work cost anything in these days." : "Nothing here yet. It fills by itself once agents work.",
        small: [words.money(today.total), "today"],
        value: words.money(m.total), label: during, series,
        plot: { buckets: m.buckets, up: series, value, unit: "money" },
        tell: (b) => [words.money(b.total), ...series.filter((s) => value(b, s.key)).map((s) => `${s.name} ${words.money(value(b, s.key))}`)],
        rows: series.map((s) => [s, words.money(s.cents), words.share(s.cents, m.total)]),
        table: [["", ...series.map((s) => s.name), "In all"], m.buckets.map((b) => [...series.map((s) => words.money(value(b, s.key))), words.money(b.total)])],
        note: withoutProjects(have),
      };
    },
  },
  kinds: {
    title: "Where the money goes",
    needs: ["work", "projects"],
    about: "The same money, by kind of work.",
    counts: "Building is work that may change a repository, and the features of your projects. Planning and final checks are what the lead of an objective does. Other is all that only reads or tries things: looking something up, a mock-up, reading for Loose ends.",
    show(have, { groups, over, project }) {
      const k = figures.byKind({ work: have.work, groups, over, project, kindOf: figures.kinds(have) });
      const list = Object.entries(figures.KINDS).map(([key, name]) => ({ key, name, ...k.by[key] }));
      const [most] = [...list].sort((a, b) => b.cents - a.cents);
      return {
        empty: k.total ? null : have.work.length ? "No work cost anything in these days." : "Nothing here yet. It fills by itself once agents work.",
        small: [words.share(most.cents, k.total), `went to ${most.name.toLowerCase()}`],
        value: words.share(most.cents, k.total), label: `went to ${most.name.toLowerCase()}`,
        bars: list.map((x) => ({ ...x, part: k.total ? x.cents / k.total : 0, share: words.share(x.cents, k.total), money: words.money(x.cents), pieces: words.many(x.count, "piece of work", "pieces of work") })),
        note: null,
      };
    },
  },
  time: {
    title: "Time spent",
    needs: ["work", "questions", "models", "projects"],
    about: "What agents worked on, and what work waited for.",
    counts: "Evoker keeps when work was asked for, started and ended, what it asked you, its parts and reviews, and the last run of each formal model. It keeps no steps inside a piece of work, so time goes by what the work was for: coding, tests and thinking are all in Building. An account at its limit counts as work once that work has ended. Only the last run of each formal model is known, so more was really spent on those.",
    ways: [["added", "Added up"], ["clock", "On the clock"]],
    show(have, { groups, over, project, now, way = "added" }) {
      const all = Sums.tasks({ works: have.work, questions: have.questions, models: have.models }, +now);
      const t = Sums.sum(all, { since: +over.from, now: Math.min(+now, +over.to), how: way, belongs: (work) => figures.passes(project, groups.of(work.id)) });
      const kinds = Sums.KINDS.filter(({ key }) => t.kinds[key] > 0).sort((a, b) => t.kinds[b.key] - t.kinds[a.key]);
      const sum = (group) => kinds.filter((k) => k.group === group).reduce((ms, { key }) => ms + t.kinds[key], 0);
      const left = t.missing ? `${words.many(t.missing, "piece of work has", "pieces of work have")} times missing and ${t.missing === 1 ? "is" : "are"} left out.` : null;
      const [work, wait] = [sum("work"), sum("wait")];
      const row = (key) => (one) => [one.work.title, [groups.names.get(groups.of(one.work.id)), words.date(one.work.createdAt), `${words.time(one.total)} in all`, !one.work.endedAt && "not finished"].filter(Boolean).join(" · "), make("span", "", words.time(one.own[key]))];
      return {
        empty: kinds.length ? null : left ?? "Agents did no work in these days.",
        value: words.time(work || wait), label: work ? `agents at work${wait ? ` · ${words.time(wait)} waiting` : ""}` : "waiting",
        bars: kinds.map(({ key, name, includes }) => ({ key, name, part: t.kinds[key] / t.total, share: words.time(t.kinds[key]), pieces: includes,
          inside: t.rows.filter((one) => one.own[key] > 0).sort((a, b) => b.own[key] - a.own[key]).map(row(key)) })),
        note: [way === "clock" ? "Each minute counts once, and those at work share it. It is waiting only when nobody worked." : "Work that ran side by side is added up.",
          way === "added" && t.parts ? `Not counted twice: ${words.time(t.parts)} that work waited for its own parts and reviews.` : null, left].filter(Boolean).join(" "),
      };
    },
  },
  waits: {
    title: "Waiting for you",
    needs: ["work", "questions", "projects"],
    about: "How long work stood still until you answered.",
    counts: "Only questions that held up a piece of work count. If two pieces waited at once, both count. A wait over midnight is shared between the days.",
    show(have, { groups, over, project, now }) {
      const w = figures.waits({ ...have, groups, over, project, now });
      const row = (one) => [one.work.title, `${groups.names.get(groups.of(one.work.id))} · asked ${words.when(one.from)}`, make("span", "", one.open ? `${words.time(one.ms)} so far` : words.time(one.ms)), one.open && "need"];
      const now1 = w.open ? `${w.open} waiting for you now` : null;
      return {
        empty: w.list.length ? null : "No work had to wait for you in these days.",
        small: [words.time(w.ms), now1 ?? `in ${words.many(w.list.length, "wait")}, the longest ${words.time(w.list[0]?.ms ?? 0)}`], need: w.open > 0,
        value: words.time(w.ms), label: `in ${words.many(w.list.length, "wait")}${now1 ? ` · ${now1}` : ""}`,
        plot: { buckets: w.buckets, up: [{ key: "ms", name: "Waited", color: "var(--need)" }], value: (b) => b.ms, unit: "time" },
        tell: (b) => [b.ms ? words.time(b.ms) : "No waits"],
        items: ["The longest waits", w.list.map(row)],
        table: [["", "Waited"], w.buckets.map((b) => [words.time(b.ms)])],
        note: w.others && !project?.length ? `${words.many(w.others, "other question")} in these days held no work up, such as whether to install an add-on.` : null,
      };
    },
  },
  reviews: {
    title: "Right the first time",
    needs: ["work", "projects"],
    about: "Of the work that was reviewed, how much passed at its first review.",
    counts: "Work counts on the day it was done. Work that is still going on, or that nobody reviewed, is not in here. Several reviewers of the same change are one review.",
    show(have, { groups, over, project }) {
      const r = figures.reviews({ work: have.work, groups, over, project });
      const series = [{ key: "first", name: "First time", color: "var(--live)" }, { key: "again", name: "Took more reviews", color: INK }];
      return {
        empty: r.total ? null : "No reviewed work was finished in these days.",
        small: [`${r.first} of ${r.total}`, "passed at the first review"],
        value: `${r.first} of ${r.total}`, label: "passed at the first review", series,
        plot: { buckets: r.buckets, up: series, value: (b, key) => b[key], unit: "count" },
        tell: (b) => (b.first + b.again ? [`${b.first} of ${b.first + b.again}`, "passed at the first review"] : ["No reviewed work"]),
        items: r.again.length ? ["Took more than one review", r.again.map(({ work, rounds }) => [work.title, `${groups.names.get(groups.of(work.id))} · done ${words.date(work.endedAt)}`, make("span", "", `${rounds} reviews`)])] : null,
        table: [["", "First time", "More reviews"], r.buckets.map((b) => [b.first, b.again])],
        note: r.total && r.total < 5 ? `That is only ${words.many(r.total, "piece of work", "pieces of work")}, too few to say much.` : null,
      };
    },
  },
  ends: {
    title: "Loose ends over time",
    needs: ["work", "projects", "ends"],
    about: "What reports left open, and whether it gets closed faster than new ones come.",
    counts: "A loose end is new on the day a report first said it. It is closed when you press “Done” or “Doesn’t matter”, and open again when you put it back. Reports nobody read yet are not in here.",
    show(have, { groups, over, project, now }) {
      if (!have.ends) return { empty: `${have.why.ends} This chart needs it. The others do not.` };
      const e = figures.ends({ ...have, groups, over, project, now });
      const [fresh, closed] = [{ key: "fresh", name: "New", color: INK }, { key: "closed", name: "Closed", color: "var(--live)" }];
      const pace = e.fresh === e.closed ? (e.fresh ? "As many closed as new" : "None new, none closed") : e.closed > e.fresh ? "Closed faster than new ones come" : "New ones come faster than they are closed";
      return {
        empty: e.any ? null : "No loose ends are noted yet.",
        small: [String(e.open), `open · ${e.fresh} new, ${e.closed} closed`],
        value: String(e.open), label: +over.to > +now ? "open now" : `open on ${words.date(figures.later(over.to, -1))}`,
        before: { title: "Open at the end of each day", plot: { buckets: e.buckets, up: [{ key: "open", color: "var(--ink-soft)" }], value: (b) => b.open, unit: "count", line: true }, tell: (b) => [`${b.open} open`] },
        middle: `${pace}: ${e.closed} closed, ${e.fresh} new.`,
        series: [fresh, closed],
        plot: { buckets: e.buckets, up: [fresh], down: [closed], value: (b, key) => b[key], unit: "count" },
        tell: (b) => [`${b.fresh} new, ${b.closed} closed`],
        table: [["", "New", "Closed", "Open after"], e.buckets.map((b) => [b.fresh, b.closed, b.open])],
        note: null,
      };
    },
  },
};

const unfolded = new Set(); // Bars whose work is shown on the page.
const bars = (list, big) => make("ul", big ? "kinds big" : "kinds", list.map((x) => {
  const fill = make("span");
  fill.style.width = `${x.part * 100}%`;
  const [name, meter] = [make("p", "", make("span", "", x.name), make("span", "meta", big && x.money ? `${x.money} · ${x.share}` : x.share)), make("div", "meter-bar", fill)];
  if (!big || !x.inside) return make("li", "", name, meter, big && make("p", "meta", x.pieces));
  // A press shows which work it was, the longest first.
  const FEW = 12;
  const fold = make("details", "", make("summary", "", name, meter), make("p", "meta", x.pieces),
    make("div", "inner", lines(x.inside.slice(0, FEW)), x.inside.length > FEW ? make("p", "item meta", `And ${x.inside.length - FEW} more`) : null));
  fold.open = unfolded.has(x.key);
  fold.addEventListener("toggle", () => { if (fold.open) unfolded.add(x.key); else unfolded.delete(x.key); });
  fold.firstChild.dataset.kind = x.key;
  return make("li", "", fold);
}));
// What a drawing shows, for who cannot see it. The numbers of each day are in the table.
const spoken = (chart, view) => `${chart.title}: ${view.value} ${view.label}`;

// ---- On a card
// At a glance: how things stand now. It has nothing to choose, so it looks at everything.
const glance = (box, have) => {
  const DAYS = 7;
  const { agents, needs, questions } = have.glance;
  const figure = (value, label, { dot, need, more } = {}) => {
    const extra = typeof more === "string" ? make("dd", "more", more) : more ?? null;
    return make("div", need ? "figure need" : "figure", make("dt", "", label), make("dd", "value", dot ? make("span", `dot ${dot}`) : null, value), extra);
  };
  // How many days ago, by the calendar here: 0 is today.
  const ago = (time) => figures.daysBetween(time, Date.now());
  const columnsOf = (days) => {
    const most = Math.max(1, ...days);
    const node = make("dd", "bars", days.map((n) => { const bar = make("i"); bar.style.height = `${(n / most) * 100}%`; return bar; }));
    node.setAttribute("role", "img");
    node.setAttribute("aria-label", `Each day, today last: ${days.join(", ")}`);
    return node;
  };
  const running = have.work.filter(({ state }) => state === "WORKING");
  const waiting = have.work.filter(({ state }) => state === "WAITING").length;
  const names = [...new Set(running.map(({ agent }) => agent?.name).filter(Boolean))];
  const asks = needs ? needs.length : questions.nodes.filter(({ answer }) => answer === null).length;
  const days = Array(DAYS).fill(0);
  for (const { state, endedAt } of have.work) if (state === "DONE" && ago(endedAt) < DAYS) days[DAYS - 1 - ago(endedAt)] += 1;
  const finished = days.reduce((sum, n) => sum + n, 0);
  const today = days[DAYS - 1];
  const spent = agents.nodes.reduce((sum, { spentWeekCents }) => sum + spentWeekCents, 0);
  box.replaceChildren(make("dl", "figures",
    figure(String(running.length), running.length === 1 ? "thing being done" : "things being done", { dot: running.length ? "live" : null, more: names.join(", ") || (waiting ? `${waiting} waiting` : "Nobody works now") }),
    figure(String(asks), needs ? "for you" : "for you to answer", { need: asks > 0, more: asks ? "Waits for your word" : "Nothing waits for you" }),
    figure(String(finished), `finished in ${DAYS} days${today ? `, ${today} today` : ""}`, { more: finished ? columnsOf(days) : "Nothing yet" }),
    figure(words.money(spent), `spent in ${DAYS} days, with chats`),
  ));
};

// One card. `slot` is the id Evoker gave it, and what it shows is what was set for that id.
const card = (slot) => {
  const setUp = () => evoker.openWindow(`/setup/${slot}`, { title: "Set up this card" });
  const button = (text, does) => { const b = make("button", "button", text); b.type = "button"; b.addEventListener("click", does); return b; };
  const heading = make("h2");
  const list = make("div", "blocks");
  const wrong = make("p", "wrong");
  wrong.setAttribute("role", "alert");
  const below = make("p", "below", "More below ↓");
  below.setAttribute("aria-hidden", "true");
  below.hidden = true;
  const gear = make("button", "gear");
  gear.type = "button";
  gear.title = "Set up this card";
  gear.addEventListener("click", setUp);
  const icon = svg("svg", { width: 18, height: 18, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", "stroke-width": 1.7, "stroke-linecap": "round", "aria-hidden": "true" });
  icon.append(svg("path", { d: "M3 6h8M15 6h2M3 14h2M9 14h8" }), svg("circle", { cx: 13, cy: 6, r: 2 }), svg("circle", { cx: 7, cy: 14, r: 2 }));
  gear.append(icon);
  document.body.append(heading, list, wrong, below, gear);

  // What does not fit in the card as large as it is, is said to be there.
  const more = () => { const page = document.scrollingElement; below.hidden = page.scrollTop + page.clientHeight >= page.scrollHeight - 8; };
  addEventListener("scroll", more);
  addEventListener("resize", more);

  let set;
  let blocks = [];
  let watching = null;

  // One chart of the card, with room for what it says.
  const block = (item, i, several) => {
    const name = item.chart === "now" ? "At a glance" : CHARTS[item.chart].title;
    const [line, body, plot] = [make("p", "meta set"), make("div"), make("div", "plot")];
    const open = make("button", "open");
    open.type = "button";
    open.hidden = true;
    open.addEventListener("click", () => evoker.open(`/view/${slot}/${i}`));
    const root = make("section", "block", several ? make("h3", "", name) : null, line, body, plot, open);
    line.hidden = plot.hidden = true;
    return { item, name, root, line, body, plot, open };
  };

  const show = ({ item, name, line, body, plot, open }, have, groups) => {
    const nothing = (text, action) => { plot.hidden = true; plot.replaceChildren(); body.replaceChildren(make("p", "lede", text), action ? make("div", "buttons", button(action, setUp)) : ""); };
    if (item.chart === "now") {
      if (have.glance) glance(body, have);
      return;
    }
    const chart = CHARTS[item.chart];
    const lost = cards.lost(item, groups);
    line.textContent = cards.words(item, groups);
    line.hidden = false;
    open.hidden = Boolean(lost.length);
    open.setAttribute("aria-label", `${name}, ${line.textContent}: see more`);
    if (lost.length) {
      const names = lost.map((p) => `“${p.name}”`).join(" and ");
      return nothing(have.projects || !lost[0].key.startsWith("p") ? `${names} ${lost.length > 1 ? "are" : "is"} not there any more.` : `${have.why.projects ?? "Projects is not there."} This card cannot show ${names}.`, "Choose again");
    }
    const now = new Date();
    const over = figures.range(cards.days(item.period), now, figures.firstOf(have.work));
    const view = chart.show(have, { groups, over, now, project: item.projects.length ? item.projects.map((p) => p.key) : null });
    if (view.empty) return nothing(view.empty);
    plot.hidden = false;
    // With bars the first of them says what the sum would.
    if (view.bars) {
      body.replaceChildren();
      plot.replaceChildren(bars(view.bars.filter((x) => x.part).slice(0, 5), false));
      return;
    }
    // Over a week or less, money says what today cost; over longer, what it all came to.
    const [value, label] = item.chart === "money" && !["1", "7"].includes(item.period) ? [view.value, view.label] : view.small;
    body.replaceChildren(make("p", "figure", make("strong", view.need ? "need" : "", value), " ", make("span", "meta", label)));
    if (view.series?.length > 1) body.append(legend(view.series));
    columns(plot, { ...view.plot, label: spoken(chart, view), big: false });
  };

  let have = null;
  const draw = () => {
    wrong.textContent = have?.wrong ?? "";
    if (!have?.work) return;
    const groups = figures.grouping(have);
    for (const one of blocks) show(one, have, groups);
    more();
  };

  const build = () => {
    const several = set.items.length > 1;
    heading.textContent = document.title = set.title || (set.items.length === 1 ? (set.items[0].chart === "now" ? "At a glance" : CHARTS[set.items[0].chart].title) : "Pulse");
    document.body.classList.toggle("several", several);
    gear.hidden = !set.items.length;
    gear.setAttribute("aria-label", `Set up this card: ${heading.textContent}`);
    blocks = set.items.map((item, i) => block(item, i, several));
    list.replaceChildren(...(blocks.length ? blocks.map((b) => b.root) : [make("section", "block", make("p", "lede", "Add the charts you want on this card."), make("div", "buttons", button("Add charts", setUp)))]));
    more();
    if (!blocks.length) return;
    const needs = [...new Set(set.items.flatMap((item) => (item.chart === "now" ? ["work", "glance"] : CHARTS[item.chart].needs)))];
    if (!watching) watching = watch(needs, (all) => { have = all; draw(); });
    else watching.need(needs);
    watching.draw();
  };

  cards.watch((rows) => {
    const next = cards.of(rows, slot);
    if (JSON.stringify(next) === JSON.stringify(set)) return;
    set = next;
    build();
  }, (error) => { wrong.textContent = error.message; });
};

// ---- On the page
// How the chosen days are said beside a sum.
const DURING = { 1: "today", 7: "in the last 7 days", 30: "in the last 30 days", 90: "in the last 90 days", all: "in all" };
const RANGES = [["7", "Last 7 days"], ["1", "Today"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["all", "All days"], ["own", "Choose days"]];
const chosen = { project: "", range: "7", from: "", to: "" };

const section = (name, alone) => {
  const chart = CHARTS[name];
  const parts = Object.fromEntries(["head", "beforeTitle", "before", "middle", "plot", "legend", "rows", "note"].map((k) => [k, make("div", k)]));
  const table = make("details", "", make("summary", "item", make("span", "item-words", make("span", "", "Day by day"))), make("div", "item-more"));
  const how = make("details", "", make("summary", "item", make("span", "item-words", make("span", "", "What is counted"))), make("div", "item-more", make("p", "meta", chart.counts)));
  const items = make("details", "", make("summary", "item", make("span", "item-words", make("span"))), make("div", "inner"));
  const more = make("div", "more-of", items, table, how);
  items.open = alone;
  // The ways to count, where there is more than one.
  let [way, last] = [chart.ways?.[0][0], null];
  const ways = chart.ways && make("fieldset", "choice", make("legend", "sr-only", "How it is counted"), chart.ways.map(([key, text]) => {
    const input = make("input");
    Object.assign(input, { type: "radio", name: `way-${name}`, value: key, checked: key === way });
    input.addEventListener("change", () => { way = key; if (last) update(...last); });
    return make("label", "", input, make("span", "", text));
  }));
  const drawing = make("div", "drawing", parts.head, ways, parts.beforeTitle, parts.before, parts.middle, parts.legend, parts.plot, parts.rows, parts.note);
  const root = make("section", "chart", alone ? null : make("h2", "", chart.title), make("p", "meta", chart.about), drawing, more);

  const update = (have, at) => {
    last = [have, at];
    const view = chart.show(have, { ...at, way });
    const gone = Boolean(view.empty);
    for (const k of ["beforeTitle", "before", "middle", "plot", "legend", "rows", "note"]) parts[k].hidden = gone;
    if (ways) ways.hidden = gone;
    items.hidden = gone || !view.items;
    table.hidden = gone || !view.table;
    if (gone) { parts.head.replaceChildren(make("p", "lede", view.empty)); return; }
    // Above the drawing stands the sum, and while a day is chosen what that day was.
    const headline = (value, ...rest) => parts.head.replaceChildren(make("p", "figure", make("strong", "", value), " ", make("span", "meta", rest.filter(Boolean).join(" · "))));
    const pick = (tell) => (b) => { if (b) { const [value, ...rest] = tell(b); headline(value, words.bucket(b), ...rest); } else headline(view.value, view.label); };
    headline(view.value, view.label);
    parts.beforeTitle.hidden = parts.before.hidden = !view.before;
    parts.middle.hidden = !view.middle;
    parts.middle.textContent = view.middle ?? "";
    if (view.before) {
      parts.beforeTitle.textContent = perWhat(view.before.plot.buckets) === "week" ? "Open at the end of each week" : view.before.title;
      columns(parts.before, { ...view.before.plot, label: view.before.title, big: true, pick: pick(view.before.tell) });
    }
    if (view.plot) columns(parts.plot, { ...view.plot, label: spoken(chart, view), big: true, pick: pick(view.tell) });
    else {
      // Drawn anew, the keyboard stays where it was.
      const at = parts.plot.contains(document.activeElement) && document.activeElement.dataset.kind;
      parts.plot.replaceChildren(bars(view.bars, true));
      if (at) parts.plot.querySelector(`[data-kind="${at}"]`)?.focus();
    }
    // With sums beside them the names of the colours are said there.
    parts.legend.hidden = Boolean(view.rows) || !(view.series?.length > 1);
    parts.legend.replaceChildren(...(view.series ? [legend(view.series)] : []));
    parts.rows.hidden = !view.rows;
    parts.rows.replaceChildren(...(view.rows ?? []).map(([s, sum, share]) => { const row = legend([s]); row.append(make("li", "meta", `${sum} · ${share}`)); return row; }));
    parts.note.hidden = !view.note;
    parts.note.textContent = view.note ?? "";
    if (view.items) {
      items.querySelector(".item-words > span").textContent = view.items[0];
      items.querySelector(".inner").replaceChildren(...lines(view.items[1].slice(0, 20)), ...(view.items[1].length > 20 ? [make("p", "item meta", `And ${view.items[1].length - 20} more`)] : []));
    }
    if (view.table) {
      const [head, rows] = view.table;
      const days = (view.plot ?? view.before.plot).buckets;
      table.querySelector(".item-words > span").textContent = perWhat(days) === "week" ? "Week by week" : "Day by day";
      const cell = (tag, scope, text) => { const c = make(tag, "", String(text)); if (scope) c.scope = scope; return c; };
      table.querySelector(".item-more").replaceChildren(make("div", "table", make("table", "", make("thead", "", make("tr", "", head.map((h) => cell("th", "col", h)))),
        make("tbody", "", rows.map((r, i) => make("tr", "", cell("th", "row", words.bucket(days[i])), r.map((c) => cell("td", null, c)))).reverse()))));
    }
  };
  return { root, update };
};

// The whole page: all charts, or one. `set` is the card it was opened from, whose choices it starts with.
const charts = (name, set) => {
  const alone = Object.hasOwn(CHARTS, name);
  document.body.classList.toggle("wide", !alone);
  const several = set && set.projects.length > 1 ? set.projects : null;
  if (set) {
    chosen.range = set.period;
    chosen.project = several ? "card" : set.projects[0]?.key ?? "";
  }
  const field = (label, control) => make("label", "", label, control);
  const select = (options) => { const s = make("select"); s.append(...options.map(([value, text]) => new Option(text, value))); return s; };
  const [project, range] = [select([["", "All projects"]]), select(RANGES)];
  const day = () => { const i = make("input"); i.type = "date"; return i; };
  const [from, to] = [day(), day()];
  range.value = chosen.range;
  const own = make("div", "fields own", field("From", from), field("To", to));
  own.hidden = true;
  const [since, wrong] = [make("p", "meta"), make("p", "wrong")];
  wrong.setAttribute("role", "alert");
  const filter = make("div", "fields filter", field("Project", project), field("Days", range));
  if (alone) {
    const back = make("button", "back", evoker.from ?? document.title);
    back.type = "button";
    back.addEventListener("click", () => evoker.back("/"));
    const all = make("button", "button", "All charts");
    all.type = "button";
    all.addEventListener("click", () => evoker.open("/"));
    document.body.append(back, make("div", "title", make("h1", "", set?.title || CHARTS[name].title), all));
  } else document.body.append(make("div", "title", make("h1", "", document.title)));
  const sections = (alone ? [name] : Object.keys(CHARTS)).map((n) => section(n, alone));
  document.body.append(filter, own, since, wrong, make("div", alone ? "charts alone" : "charts", sections.map(({ root }) => root)));

  let have = null;
  const show = () => {
    wrong.textContent = have?.wrong ?? "";
    if (!have?.work) return;
    const now = new Date();
    const groups = figures.grouping(have);
    // Projects to choose from: those there are, and removed ones that still have work to show.
    const used = new Set([...have.work.map((w) => groups.of(w.id)), ...(have.ends ?? []).map((e) => groups.ofEnd(e))]);
    const keys = [...groups.names].filter(([k, n]) => k !== figures.NONE && (used.has(k) || !n.endsWith(" (removed)"))).sort((a, b) => a[1].localeCompare(b[1]));
    const options = [["", have.projects ? "All projects" : "All repositories"], ...(several ? [["card", several.map((p) => groups.names.get(p.key) ?? p.name).join(" + ")]] : []), ...keys, [figures.NONE, groups.names.get(figures.NONE)]];
    if (JSON.stringify(options) !== project.dataset.has) {
      project.dataset.has = JSON.stringify(options);
      project.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
      if (!options.some(([k]) => k === chosen.project)) chosen.project = "";
      project.value = chosen.project;
      project.parentElement.firstChild.textContent = have.projects ? "Project" : "Repository";
    }
    const first = figures.firstOf(have.work);
    const over = figures.range(chosen.range === "own" && chosen.from && chosen.to ? { from: `${chosen.from}T00:00`, to: `${chosen.to}T00:00` } : { days: chosen.range === "all" ? null : Number(chosen.range) || 7 }, now, first);
    since.textContent = first !== null && +over.from <= first ? `Evoker’s records begin on ${words.date(first)}, so there is nothing from before.` : "";
    since.hidden = !since.textContent;
    const only = chosen.project === "card" ? several.map((p) => p.key) : chosen.project || null;
    for (const s of sections) s.update(have, { groups, over, now, project: only, during: DURING[chosen.range] });
  };
  project.addEventListener("change", () => { chosen.project = project.value; show(); });
  range.addEventListener("change", () => {
    chosen.range = range.value;
    own.hidden = range.value !== "own";
    if (range.value === "own" && !chosen.from) {
      const iso = (d) => new Date(d).toLocaleDateString("en-CA");
      const today = figures.dayOf(Date.now());
      from.value = chosen.from = iso(figures.later(today, -6));
      to.value = chosen.to = iso(today);
      from.max = to.max = iso(today);
    }
    show();
  });
  for (const [key, input] of [["from", from], ["to", to]]) input.addEventListener("change", () => { if (input.value) { chosen[key] = input.value; show(); } });
  watch([...new Set(sections.length > 1 ? Object.values(CHARTS).flatMap((c) => c.needs) : CHARTS[name].needs)], (all) => { have = all; show(); });
};
