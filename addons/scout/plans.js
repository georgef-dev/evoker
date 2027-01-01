// What is known of each piece of work, for the pages. Everything shown as a step was said by the agent that
// does it, or is a feature that the add-on Projects keeps. Nothing here guesses.
const TITLE = "Scout"; // To call it something else, change it here and in evoker.json.
const MINE = "add-on:scout"; // Work that this add-on started, whose agents can tell their steps.
const MARK = "\n\n---\nTHE PERSON FOLLOWS ALONG"; // From here on, the ask is for the agent only. As in program.mjs.

const OPEN = ["WAITING", "WORKING", "ASKING", "HELD"];
const isOpen = (w) => OPEN.includes(w.state);
const LATELY = 7 * 86400e3;

// ---- Times
const lasted = (from, to = Date.now()) => {
  const minutes = Math.max(0, Math.round((new Date(to) - new Date(from)) / 60000));
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${Math.floor(hours / 24)} days`;
};
const ago = (at) => (Date.now() - new Date(at) < 60e3 ? "just now" : Date.now() - new Date(at) < 86400e3 ? `${lasted(at).replace(/ \d+ min$/, (m) => (lasted(at).includes("h") ? "" : m))} ago` : day(at));

// ---- How work stands, in a word and a dot
const standing = (w) => {
  if (w.state === "ASKING") return ["Asks you something", "need"];
  if (w.state === "HELD") return w.waitsFor === "RELEASE" ? ["Waits for your yes", "need"] : [w.waitsFor === "REVIEW" ? "Being reviewed" : "Being put in place", "live"];
  if (w.state === "WORKING") return ["Being worked on", "live"];
  if (w.state === "WAITING" && w.pausedUntil) return [`Agents are paused until ${evoker.time(w.pausedUntil)}`, ""];
  if (w.state === "WAITING") return [w.startedAt ? "Paused for the moment" : "Waits to start", ""];
  return [{ DONE: "Done", FAILED: "Failed", STOPPED: "Stopped" }[w.state] ?? w.state, ""];
};

// ---- Steps, as they are shown: { key, text, mark, word, more, open? }. A mark is "done", "now", "need", "left" or "bad".
const stepsOf = (plan, w) => {
  const all = plan?.steps ?? [];
  if (!all.length) return null;
  const [on, live] = [isOpen(w), all.filter((s) => s.state !== "dropped")];
  const steps = live.map((s) => ({ key: `step-${s.id}`, text: s.text, mark: s.state === "done" ? "done" : s.state === "now" && on ? "now" : "left",
    word: s.state === "done" ? "Done" : on ? (s.state !== "now" ? "Not yet" : w.state === "ASKING" ? "Begun" : "Now") : s.state === "now" ? "Begun, not done" : "Not done",
    more: s.added ? facts("Added later", s.why) : null }));
  return { unit: "step", steps, dropped: all.filter((s) => s.state === "dropped").map((s) => ({ text: s.text, why: s.why })),
    done: live.filter((s) => s.state === "done").length, total: live.length, now: on ? live.find((s) => s.state === "now")?.text ?? null : null,
    note: on ? plan.note : null, updatedAt: plan.updatedAt };
};

// What waits for the person can be about a part of the work, such as its review, or be put on the list by Projects. So
// what Evoker says of the whole goes before what the state of the work alone would say.
const forYou = (known, [word, kind]) => (known && kind !== "need" ? ["Waits for you", "need"] : [word, kind]);

const workEntry = (w, plan, waits) => {
  const [word, kind] = forYou(isOpen(w) && waits?.works.has(w.id), standing(w));
  const its = stepsOf(plan, w);
  // Until the person answers, nobody is at the step that was begun.
  if (its && kind === "need") for (const s of its.steps) if (s.mark === "now") [s.mark, s.word] = ["need", "Waits for you"];
  return { key: `work-${w.id}`, path: `/work/${w.id}`, title: w.title, word, kind, on: isOpen(w), plan: its, mine: w.by === MINE,
    spent: w.spentCents, startedAt: w.startedAt, endedAt: w.endedAt, at: w.endedAt ?? w.startedAt ?? w.createdAt, id: w.id };
};

// ---- Objectives of Projects: their features are the steps, and a feature is done when its work is.
const newest = (...times) => times.filter(Boolean).sort().at(-1) ?? null;
const worksOf = (run) => [...run.leading, ...run.features.map((f) => f.work)].filter(Boolean);
const objectiveEntry = ({ objective, run }, waits) => {
  const works = worksOf(run);
  const on = works.some(isOpen) || run.state === "going";
  const asks = works.find((w) => standing(w)[1] === "need");
  const lead = run.leading.filter((w) => isOpen(w) && !w.pausedUntil).at(-1);
  const left = works.filter(isOpen);
  const paused = left.length && left.every((w) => w.pausedUntil) ? left.reduce((a, b) => (b.pausedUntil < a.pausedUntil ? b : a)) : null;
  const steps = run.features.map((f) => {
    const w = f.work;
    const base = { key: `feature-${f.id}`, text: f.title, open: w ? `/work/${w.id}` : null };
    if (!w) return { ...base, mark: "left", word: on ? "Not yet" : "Never started", more: on ? after(run, f) : null };
    const [word, kind] = standing(w);
    if (w.state === "DONE") return { ...base, mark: "done", word };
    return { ...base, mark: kind === "need" ? "need" : kind === "live" ? "now" : isOpen(w) ? "left" : "bad", word: { "Being worked on": "Now" }[word] ?? word };
  });
  const busy = run.features.filter((f) => f.work && ["WORKING", "HELD", "ASKING"].includes(f.work.state)).map((f) => f.title);
  const ended = { met: "Done", unmet: "Ended, but not met", failed: "Failed", stopped: "Stopped", limit: "The money is used up" }[run.state];
  const [word, kind] = forYou(on && waits?.objectives.has(objective.id), asks ? standing(asks) : !on ? [ended ?? "Ended", ""] : run.problem ? ["Could not start", "need"]
    : lead ? [run.features.length ? "The lead is checking" : "The lead is planning", "live"] : works.some((w) => ["WORKING", "HELD"].includes(w.state)) ? ["Being worked on", "live"] : paused ? standing(paused) : ["Waits for its turn", ""]);
  return { key: `objective-${objective.id}`, path: `/objective/${objective.id}`, title: nameOf(objective), of: objective.project?.name, word, kind, on, objective, run, works,
    plan: run.features.length ? { unit: "feature", steps, dropped: [], done: steps.filter((s) => s.mark === "done").length, total: steps.length, now: on && busy.length ? busy.join(", ") : null, note: null,
      updatedAt: newest(run.startedAt, run.endedAt, ...works.flatMap((w) => [w.startedAt, w.endedAt])) } : null,
    spent: works.reduce((sum, w) => sum + w.spentCents, run.beforeCents), limit: objective.limitCents,
    startedAt: run.startedAt, endedAt: on ? null : newest(run.endedAt, ...works.map((w) => w.endedAt)), at: newest(run.endedAt, run.startedAt, ...works.map((w) => w.endedAt)) };
};
const after = (run, f) => {
  const waits = f.after.map((a) => run.features.find((x) => x.id === a.id)).filter((x) => x && x.work?.state !== "DONE").map((x) => x.title);
  return waits.length ? `After ${waits.join(" and ")}` : null;
};

// ---- Reading

// Every page of a list, or the newest pages of it, and again whenever something in it is different. As in Projects.
const liveList = (list, fields, first, shown, failed, most = Infinity) => {
  const pages = [];
  const from = (i, after) => {
    if (pages[i] && pages[i].after === after) return;
    for (const p of pages.splice(i)) p.stop();
    const page = { after, nodes: null };
    pages[i] = page;
    page.stop = evoker.live(`query($after: ID) { page: ${list}(first: ${first}, after: $after) { nodes { ${fields} } next } }`, { after }, ({ page: { nodes, next } }) => {
      if (pages[i] !== page) return;
      page.nodes = nodes;
      if (next && i + 1 < most) from(i + 1, next); else for (const p of pages.splice(i + 1)) p.stop();
      if (pages.every((p) => p.nodes)) shown(pages.flatMap((p) => p.nodes));
    }, failed);
  };
  from(0, null);
};

// Why agents pause is told since Evoker 0.2.0.
const WORK = `id title state by waitsFor createdAt startedAt endedAt spentCents limitCents${typeof evoker.time === "function" ? " pausedUntil" : ""}`;
const TRACK = `id objective { id name text limitCents removed project { id name removed } }
  run { id state problem understood summary startedAt endedAt beforeCents leading { ${WORK} } features { id title after { id } work { ${WORK} } } }`;

const readPlans = (shown, failed) => liveList("scout_plans", "id steps note updatedAt work { id }", 100, (all) => shown(new Map(all.filter((p) => p.work).map((p) => [p.work.id, p]))), failed);

// What waits for the person, as Evoker's home has it. An Evoker before 0.2.0 does not tell, and then the states have to do.
const readWaits = async (shown, failed) => {
  const nothing = { works: new Set(), objectives: new Set() };
  try {
    const { __schema } = await evoker.ask("{ __schema { queryType { fields { name } } } }");
    if (!__schema.queryType.fields.some((f) => f.name === "going")) return shown(nothing);
    evoker.live("{ going { id state page work { id } } }", {}, ({ going }) => {
      const its = going.filter((g) => g.state === "NEEDS_YOU");
      shown({ works: new Set(its.map((g) => g.work?.id).filter(Boolean)), objectives: new Set(its.map((g) => /\/projects\/objective\/(\d+)$/.exec(g.page ?? "")?.[1]).filter(Boolean)) });
    }, (error) => { shown(nothing); failed(error); });
  } catch (error) { shown(nothing); failed(error); }
};

// Projects may not be there. Then its types are not either, and that is no error.
const readObjectives = async (shown, failed) => {
  try {
    const { __schema } = await evoker.ask("{ __schema { queryType { fields { name } } } }");
    if (!__schema.queryType.fields.some((f) => f.name === "projects_tracks")) return shown([]);
    liveList("projects_tracks", TRACK, 10, (all) => shown(all.filter((t) => t.objective && !t.objective.removed && !t.objective.project?.removed && t.run)), (error) => { shown([]); failed(error); });
  } catch (error) { shown([]); failed(error); }
};

// All that goes on and what ended lately. `shown` gets { on, lately }, those that need the person first, then those with steps.
const overview = (shown, failed) => {
  let [works, plans, tracks, waits] = [null, null, null, null];
  const tell = () => {
    if (!works || !plans || !tracks || !waits) return;
    const objectives = tracks.map((t) => objectiveEntry(t, waits));
    const inside = new Set(objectives.flatMap((o) => o.works.map((w) => w.id)));
    const all = [...objectives, ...works.filter((w) => !w.partOf && !w.reviews && !inside.has(w.id)).map((w) => workEntry(w, plans.get(w.id), waits))];
    const rank = (e) => (e.kind === "need" ? 0 : e.kind === "live" ? 1 : 2);
    shown({
      on: all.filter((e) => e.on).sort((a, b) => rank(a) - rank(b) || Boolean(b.plan) - Boolean(a.plan) || Date.parse(b.at) - Date.parse(a.at)),
      lately: all.filter((e) => !e.on && Date.now() - Date.parse(e.at) < LATELY && (e.objective || e.mine || !fromProjects(e, works))).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 15),
    });
  };
  // The newest 300 are enough for all that goes on, and spare the rest of a long history.
  liveList("allWork", `${WORK} partOf { id } reviews { id }`, 100, (x) => { works = x; tell(); }, failed, 3);
  readPlans((x) => { plans = x; tell(); }, failed);
  readObjectives((x) => { tracks = x; tell(); }, failed);
  readWaits((x) => { waits = x; tell(); }, failed);
};
// Older plans and checks of an objective are part of it, and no news by themselves.
const fromProjects = (e, works) => works.find((w) => w.id === e.id)?.by === "add-on:projects";

// ---- Pieces

const far = (plan) => (plan ? `${plan.done} of ${count(plan.total, plan.unit)} done` : null);
// The way it has to go: one piece for each step, in the order of the plan.
const trail = (plan) => (plan ? make("span", { className: "trail", ariaHidden: "true" }, plan.steps.map((s) => make("i", { className: s.mark }))) : null);
const nothing = (e) => (e.objective ? "No features yet" : e.mine ? (e.on ? "No plan handed in yet" : "It handed in no plan") : "This work cannot tell its steps");

// One thing, right on the page: its name, the step it is at, the way it has to go, and small facts.
const line = (e) => {
  const at = e.on && e.plan?.now;
  return make("button", { type: "button", className: `thing${e.kind === "need" ? " is-needs-you" : ""}`, key: e.key, onclick: () => evoker.open(e.path) },
    make("span", { className: `dot ${e.kind || (e.on ? "wait" : e.word === "Done" ? "done" : "")}`.trim(), ariaHidden: "true" }),
    make("span", { className: "thing-words" },
      make("span", {}, e.title),
      make("span", { className: "at" }, facts(e.kind !== "live" || !at ? e.word : null, at || (e.on && !e.plan && nothing(e)))),
      trail(e.plan),
      make("span", {}, facts(e.of, e.startedAt && lasted(e.startedAt, e.endedAt ?? undefined), money(e.spent), !e.on && ago(e.at), e.on && e.plan?.updatedAt && `${e.objective ? "last change" : "plan updated"} ${ago(e.plan.updatedAt)}`))),
    make("span", { className: "thing-end" }, e.plan ? `${e.plan.done} of ${e.plan.total}` : null, e.plan ? make("span", { className: "sr-only" }, ` ${e.plan.unit}s done`) : null));
};
const lines = (all) => make("ul", { className: "things", role: "list" }, all.map((e) => make("li", { key: `li-${e.key}` }, line(e))));

// How it stands with all of it, in a sentence.
const inShort = (on) => {
  const [need, live] = ["need", "live"].map((kind) => on.filter((e) => e.kind === kind).length);
  const wait = on.length - need - live;
  const also = [need && live && `${things(live, "other is", "others are")} being worked on`, (need || live) && wait && `${things(wait, "waits", "wait")} for ${wait === 1 ? "its" : "their"} turn`].filter(Boolean);
  return [need ? `${things(need, "thing waits", "things wait")} for you.` : live ? `${things(live, "thing is", "things are")} being worked on.` : wait ? `${things(wait, "thing waits for its", "things wait for their")} turn.` : "Nothing is being worked on.",
    also.length ? `${also.join(", and ").replace(/, and (\w)/, (_, a) => `, and ${a.toLowerCase()}`)}.` : null];
};
