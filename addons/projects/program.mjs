// Evoker wakes this when something happened. It looks at how everything stands and does all that is left
// to do, so being told the same twice changes nothing.
//
// The two limits:
// - How many things at the same time, for a project: all its work is about the project, and Evoker keeps a
//   rule on that. The program also starts no more than fit.
// - Money, for an objective: each piece of work gets the most it may cost from what is left, and what
//   running work may still cost counts as spent. So together they stay within the limit.
import { readFileSync } from "node:fs";
import { all, ask, put, remove } from "./store.mjs";
import { feature as featureAsk, plan as planAsk, review as reviewAsk } from "./asks.mjs";
import { next } from "./schedule.mjs";
import { connect, forgetKey, makeRepository, unfinished } from "./places.mjs";

const MOST = 1000; // The most one piece of work may cost: what evoker.json asks for.
const LEAST = 10; // With less than this left, nothing is started.
const KEEP_RUNS = 10; // How many earlier runs of an objective are kept.

const WORK = "id state answer limitCents spentCents";
const RUN = `id state why key startedAt endedAt understood summary problem beforeCents objective { id }
  leading { ${WORK} } features { id title task made objective { id } after { id title work { id state answer } } work { ${WORK} } }`;

const ended = (work) => ["DONE", "FAILED", "STOPPED"].includes(work.state);
const now = () => new Date().toISOString();
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);

// ---- What there is

let projects, objectives, tracks, starts, asks;

const load = () => {
  projects = all("projects_projects", "id name about atOnce paused removed lead { id } repository { id name } place { id owner name about state url problem triedAt }");
  objectives = all("projects_objectives", "id text limitCents removed starts every time day zone project { id } after { id } repository { id }").reverse();
  for (const o of objectives) o.project = projects.find((p) => p.id === o.project?.id) ?? null;
  starts = all("projects_starts", "id why key objective { id }").reverse();
  asks = all("projects_asks", "id repository { id url }");
  tracks = all("projects_tracks", "id schedule nextAt objective { id } run { id } earlier { id key }");
  for (const t of tracks) if (t.run) t.run = ask(`query($id: ID!) { it: projects_run(id: $id) { ${RUN} } }`, { id: t.run.id }).it;
};

const trackOf = (objective) => tracks.find((t) => t.objective?.id === objective.id);
// Its new repository is not there yet. Until it is, nothing starts, or the work would have nowhere to go.
const waits = (project) => Boolean(project.place && !project.repository);
const live = (objective) => !objective.removed && objective.project && !objective.project.removed;

// ---- One run: one time that an objective is worked on

const works = (run) => [...run.leading, ...run.features.map((f) => f.work).filter(Boolean)];
const active = (run) => (run ? works(run).filter((w) => !ended(w)) : []);
const spent = (run) => run.beforeCents + sum(works(run).map((w) => (ended(w) ? w.spentCents : Math.max(w.limitCents, w.spentCents))));
const left = (run, objective) => objective.limitCents - spent(run);
// Kept back so that the lead can still look at the features when they are done.
const kept = (objective) => Math.max(LEAST, Math.round(objective.limitCents * 0.15));

const dead = (run, f) => {
  if (f.work) return ended(f.work) && f.work.state !== "DONE";
  return f.after.some((a) => dead(run, run.features.find((x) => x.id === a.id) ?? { work: { state: "FAILED" } }));
};
const pending = (run) => run.features.filter((f) => !f.work && !dead(run, f));
const ready = (run) => pending(run).filter((f) => f.after.every((a) => run.features.find((x) => x.id === a.id).work?.state === "DONE"));

const end = (run, state, more = {}) => put("Run", run, { state, endedAt: now(), problem: null, ...more });

const start = (project, input) =>
  ask(`mutation($input: StartWork!) { it: startWork(input: $input) { ${WORK} } }`, {
    input: {
      may: "READ", repository: project.repository?.id ?? null, about: { type: "projects_Project", id: project.id }, ...input,
    },
  }).it;

const startLead = (objective, run, limitCents) => {
  const { project } = objective;
  const first = run.leading.length === 0;
  const about = { project, objective, run, limit: left(run, objective) };
  if (first) {
    about.others = objectives.filter((o) => live(o) && o.project === project && o !== objective);
    about.earlier = trackOf(objective).earlier.slice(0, 3)
      .map((r) => ask("query($id: ID!) { it: projects_run(id: $id) { summary problem features { title } } }", { id: r.id }).it).filter(Boolean);
  }
  const work = start(project, {
    title: `${first ? "Plan" : "Check"}: ${objective.text}`.slice(0, 80),
    ask: first ? planAsk(about) : reviewAsk(about),
    agent: project.lead?.id ?? null,
    limitCents,
    once: `run-${run.id}-lead-${run.leading.length + 1}`,
  });
  put("Run", run, { leading: [...run.leading, work], problem: null });
};

const startFeature = (objective, run, f, limitCents) => {
  const work = start(objective.project, {
    title: f.title.slice(0, 80),
    ask: featureAsk({ project: objective.project, objective, feature: f }),
    may: objective.project.repository ? "CHANGE" : "READ",
    limitCents,
    once: `feature-${f.id}`,
  });
  put("Feature", f, { work });
  if (run.problem) put("Run", run, { problem: null });
};

// Does the one next thing for a run, if there is one. Says whether it started something.
const step = (objective, run) => {
  if (run.state !== "going" || run.leading.some((w) => !ended(w))) return false;
  const lead = run.leading.at(-1);
  const money = left(run, objective);
  if (!lead) {
    if (money < LEAST) return void end(run, "limit");
    startLead(objective, run, Math.min(MOST, money, Math.max(LEAST, Math.round(money * 0.3))));
    return true;
  }
  const forFeatures = money - kept(objective);
  const [f] = ready(run);
  if (f && forFeatures >= LEAST) {
    startFeature(objective, run, f, Math.min(MOST, Math.max(LEAST, Math.floor(forFeatures / pending(run).length))));
    return true;
  }
  if (active(run).length) return false;
  // Nothing runs and nothing can start. If features ended since the lead last looked, it looks again.
  if (run.features.some((x) => x.work && Number(x.work.id) > Number(lead.id))) {
    if (money < LEAST) return void end(run, "limit");
    startLead(objective, run, Math.min(MOST, money));
    return true;
  }
  if (forFeatures < LEAST) return void end(run, "limit");
  const why = lead.state === "STOPPED" ? "The lead was stopped." : lead.state === "FAILED" ? "The lead failed." : "The lead ended without saying what comes next.";
  return void end(run, "failed", { problem: `${why}${lead.answer ? `\n${lead.answer}` : ""}` });
};

// ---- Starting an objective

const known = (objective, key) => {
  const track = trackOf(objective);
  return track?.run?.key === key || track?.earlier.some((r) => r.key === key) || starts.some((s) => s.key === key && s.objective?.id === objective.id);
};

const begin = (objective, track, key, why, more = {}) => {
  const last = track.run;
  const run = put("Run", {
    objective, key, why, state: "going", startedAt: now(), leading: [], features: [],
    // An objective that is met once has one limit for all its runs. One that comes back has it each time.
    beforeCents: last && objective.starts === "once" ? spent(last) : 0,
  });
  put("Track", track, { run, earlier: last ? [last, ...track.earlier] : track.earlier, ...more });
  while (track.earlier.length > KEEP_RUNS) {
    const old = track.earlier.at(-1);
    put("Track", track, { earlier: track.earlier.slice(0, -1) });
    removeRun(old.id);
  }
};

const removeRun = (id) => {
  const run = ask("query($id: ID!) { it: projects_run(id: $id) { id features { id } } }", { id }).it;
  if (!run) return;
  remove("Run", run);
  for (const f of run.features) remove("Feature", f);
};

const busy = (track) => track.run?.state === "going" || active(track.run).length > 0;

// Asks for an objective to start. It waits if the objective is still being worked on; one waiting is enough.
const request = (objective, key, why) => {
  if (!live(objective) || objective.project.paused || waits(objective.project) || known(objective, key)) return;
  if (starts.some((s) => s.objective?.id === objective.id)) return;
  starts.push(put("Start", { objective, key, why }));
};

const leadsBack = (objective) => {
  const seen = new Set();
  for (let o = objective; o?.starts === "after" && o.after; o = objectives.find((x) => x.id === o.after.id)) {
    if (seen.has(o.id)) return true;
    seen.add(o.id);
  }
  return false;
};

const afterMet = (objective, run) => {
  for (const o of objectives)
    if (o.starts === "after" && o.after?.id === objective.id && !leadsBack(o)) request(o, `after-${run.id}`, "after");
};

// Work of ours in a repository must not start an objective that waits for changes there, or it would go round forever.
const ours = (repository, at) => {
  const { it } = ask("query($id: ID!) { it: repository(id: $id) { work(first: 50) { nodes { by may startedAt endedAt } } } }", { id: repository });
  const time = Date.parse(at);
  return (it?.work?.nodes ?? []).some((w) => w && w.by === "add-on:projects" && w.may === "CHANGE" && w.startedAt &&
    Date.parse(w.startedAt) <= time && (!w.endedAt || time <= Date.parse(w.endedAt) + 5000));
};

// ---- All that is left to do

const tidy = (objective) => {
  const track = trackOf(objective);
  for (const w of active(track?.run)) w.state = ask("mutation($id: ID!) { it: stopWork(id: $id) { state } }", { id: w.id }).it.state;
  if (active(track?.run).length) return false;
  for (const s of starts.filter((x) => x.objective?.id === objective.id)) remove("Start", s);
  starts = starts.filter((x) => x.objective?.id !== objective.id);
  if (track) {
    tracks = tracks.filter((t) => t !== track);
    remove("Track", track);
    for (const r of [track.run, ...track.earlier]) if (r) removeRun(r.id);
  }
  remove("Objective", objective);
  objectives = objectives.filter((o) => o !== objective);
  return true;
};

const tick = (wake) => {
  const alarms = [];

  for (const o of objectives.filter((x) => !live(x))) if (!tidy(o)) alarms.push(Date.now() + 60000);
  for (const p of projects) {
    if (!p.removed) ask("mutation($about: ThingInput!, $atOnce: Int) { setRule(about: $about, atOnce: $atOnce) }",
      { about: { type: "projects_Project", id: p.id }, atOnce: Math.max(1, p.atOnce) });
    else if (!objectives.some((o) => o.project === p)) {
      remove("Project", p);
      if (p.place) remove("Place", p.place);
    }
  }

  for (const p of projects) if (waits(p)) forgetKey(p.place);
  for (const p of projects) if (!p.removed && waits(p) && p.place.url && !unfinished(p.place)) connect(p);

  for (const e of wake) {
    if (e.what !== "repository.changed") continue;
    // The person said yes to putting it on GitHub. That is told as a change too, but nothing in it is different.
    const went = asks.filter((a) => a.repository?.url && a.repository.id === String(e.id) && !a.told);
    for (const a of went) a.told = true;
    if (went.length) continue;
    const waiting = objectives.filter((o) => o.starts === "repository" && o.repository?.id === String(e.id));
    if (waiting.length && !ours(e.id, e.at)) for (const o of waiting) request(o, `repository-${e.id}-${e.at}`, "repository");
  }

  for (const o of objectives.filter(live)) {
    const track = trackOf(o) ?? put("Track", { objective: o, run: null, earlier: [] });
    if (!tracks.includes(track)) tracks.push(track);
    const paused = o.project.paused || waits(o.project);

    if (o.starts === "schedule") {
      const schedule = JSON.stringify([o.every, o.time, o.day, o.zone]);
      const following = () => new Date(next(o, Date.now())).toISOString();
      if (track.schedule !== schedule || !track.nextAt) put("Track", track, { schedule, nextAt: following() });
      else if (Date.parse(track.nextAt) <= Date.now()) {
        const key = `schedule-${track.nextAt}`;
        // A time that comes while the last run still goes, or while the project is paused, is left out.
        if (paused || busy(track)) put("Track", track, { nextAt: following() });
        else begin(o, track, key, "schedule", { nextAt: following() });
      }
      alarms.push(Date.parse(track.nextAt));
    } else if (track.nextAt) put("Track", track, { schedule: null, nextAt: null });

    if (o.starts === "once" && !track.run && !paused) begin(o, track, "once", "once");

    for (const s of starts.filter((x) => x.objective?.id === o.id)) {
      if (!paused && busy(track)) continue;
      if (!paused && !(s.key && (track.run?.key === s.key || track.earlier.some((r) => r.key === s.key)))) begin(o, track, s.key ?? `start-${s.id}`, s.why);
      remove("Start", s);
    }

    // The limit was raised after the money ran out: go on where it stopped.
    if (track.run?.state === "limit" && left(track.run, o) - kept(o) >= LEAST) put("Run", track.run, { state: "going", endedAt: null });
  }

  for (const p of projects.filter((x) => !x.removed && !x.paused && !waits(x))) {
    let going = objectives.filter((o) => live(o) && o.project === p).map((o) => [o, trackOf(o).run]).filter(([, run]) => run);
    let free = Math.max(1, p.atOnce) - sum(going.map(([, run]) => active(run).length));
    // One thing for each objective in turn, so that a large one does not keep the others waiting.
    for (let started = true; started && free > 0;) {
      started = false;
      for (const entry of [...going]) {
        if (free <= 0) break;
        try {
          if (step(...entry)) { started = true; free--; }
        } catch (error) {
          put("Run", entry[1], { problem: `It could not start: ${error.message}` });
          going = going.filter((x) => x !== entry);
          alarms.push(Date.now() + 600000);
        }
      }
    }
  }

  for (const a of asks.filter((x) => x.told || !x.repository)) remove("Ask", a);
  asks = asks.filter((a) => !a.told && a.repository);

  if (alarms.length) ask("mutation($at: Time) { wakeAt(name: \"next\", at: $at) }", { at: new Date(Math.min(...alarms)).toISOString() });
};

// What needs GitHub comes last, as it can be slow. It makes one repository each time it is woken, and sets
// a time to look again before it begins, so that one that was cut off halfway is not forgotten.
const outside = () => {
  const lookAt = (ms) => ask("mutation($at: Time) { wakeAt(name: \"places\", at: $at) }", { at: new Date(Date.now() + ms).toISOString() });
  const [p, ...more] = projects.filter((x) => !x.removed && waits(x) && unfinished(x.place));
  if (p) {
    lookAt(180000);
    makeRepository(p);
    if (more.length) lookAt(1000);
    if (p.repository) { // Its work can start now. We are not told of what we did ourselves.
      load();
      tick([]);
    }
  }
};

// ---- What the lead of a project can do

const refuse = (why) => {
  console.error(why);
  process.exit(1);
};

// An address only counts if the person could open it: not one on the computer of the agent.
const address = (text) => {
  let url;
  try { url = new URL(text); } catch { refuse("That is not a full address. Give one like https://example.com/app, or leave it out."); }
  if (!["http:", "https:"].includes(url.protocol)) refuse("Only http and https addresses can be opened. Leave it out if there is none.");
  if (/^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\])$/i.test(url.hostname)) refuse("The person cannot open an address on your own computer. Leave it out, and say in your answer how to run it.");
  return url.href;
};

const handIn = ({ input, work }) => {
  const feature = work && tracks.flatMap((t) => t.run?.features ?? []).find((f) => f.work?.id === String(work));
  if (!feature) refuse("Only an agent that does a feature of a project can use this.");
  const what = input.what.trim().slice(0, 200);
  if (!what) refuse("Say what you made.");
  const url = input.url?.trim() ? address(input.url.trim()) : null;
  const before = (feature.made ?? []).filter((m) => m.what !== what && (!url || m.url !== url));
  if (before.length >= 20) refuse("That is enough. Name only what matters to the person.");
  put("Feature", feature, { made: [...before, { what, url }] });
  return "Kept. The person sees it on the page of the project.";
};

const use = ({ ability, input, work }) => {
  if (ability === "made") return handIn({ input, work });
  const track = work && tracks.find((t) => t.run?.state === "going" && t.run.leading.at(-1)?.id === String(work));
  const objective = track && objectives.find((o) => o.id === track.objective?.id);
  if (!objective || !live(objective)) refuse("Only the lead of a project can use this, while it plans or checks an objective.");
  const { run } = track;

  if (ability === "understood") {
    if (!input.text.trim()) refuse("Say what the objective means.");
    put("Run", run, { understood: input.text.trim() });
    return "Kept. Now define the features, or finish if there is nothing to do.";
  }
  if (!run.understood) refuse("First say with projects_understood what the objective means and how to tell it is met.");

  if (ability === "feature") {
    const title = input.title.trim();
    const task = input.task.trim();
    if (!title || !task) refuse("A feature needs a title and a task.");
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    if (run.features.some((f) => same(f.title, title))) refuse(`There already is a feature called "${title}". Use another title if this is a different one.`);
    const after = (input.after ?? []).map((name) => run.features.find((f) => same(f.title, name)) ??
      refuse(`There is no feature called "${name}". Define it first. There are: ${run.features.map((f) => f.title).join(", ") || "none"}.`));
    if (after.some((f) => dead(run, f))) refuse("It would wait for a feature that failed or cannot start. Define that one anew first.");
    const f = put("Feature", { objective, title, task, after, work: null });
    put("Run", run, { features: [...run.features, f] });
    return `Defined "${title}". It starts when you have ended your turn${after.length ? " and what it waits for is done" : ""}.`;
  }

  if (ability === "finish") {
    const open = pending(run);
    if (input.met && open.length) refuse(`These features are not done: ${open.map((f) => f.title).join(", ")}. End your turn to let them run, or finish with met false.`);
    if (!input.summary.trim()) refuse("Say how it went.");
    if (input.met) afterMet(objective, run);
    end(run, input.met ? "met" : "unmet", { summary: input.summary.trim() });
    tick([]);
    return "Finished. End your turn now.";
  }
  refuse(`There is no ability ${ability}.`);
};

const told = JSON.parse(readFileSync(0, "utf8"));
load();
if (told.ability) console.log(use(told));
else {
  tick(told.wake ?? []);
  outside();
}
