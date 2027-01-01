// Evoker wakes this when something happened. It looks at how everything stands and does all that is left
// to do, so being told the same twice changes nothing.
//
// The two limits:
// - How many things at the same time, for a project: all its work is about the project, and Evoker keeps a
//   rule on that. The program also starts no more than fit.
// - Money, for an objective: Evoker keeps the limit, and all work on the objective draws from it. So the person is
//   asked once for the whole of it, and what they answer there, or choose here, holds for all of it at once.
import { readFileSync } from "node:fs";
import { all, ask, put, remove } from "./store.mjs";
import { feature as featureAsk, lead as leadAsk, plan as planAsk, review as reviewAsk, reviewers, undecided } from "./asks.mjs";
import { next } from "./schedule.mjs";
import { connect, forgetKey, makeRepository, unfinished } from "./places.mjs";
import "./brief.js";

const { mark, byLead } = globalThis.briefs;

// With less than this left, nothing is started: one new limit for the objective is better than each piece of work
// stopping to ask for a little more. The page works it out in the same way.
// An objective without a limit has null there.
const limitOf = (objective) => objective.limitCents ?? Infinity;
const least = (objective) => Math.max(10, Math.min(100, Math.round(limitOf(objective) * 0.1)));
const KEEP_RUNS = 10; // How many earlier runs of an objective are kept.

const WORK = "id state answer limitCents spentCents";
const RUN = `id state why key startedAt endedAt understood summary problem beforeCents settled stop nudged objective { id }
  leading { ${WORK} } features { id title task made objective { id } follows { id work { id } } after { id title work { id state answer } } work { ${WORK} } }`;

const ended = (work) => ["DONE", "FAILED", "STOPPED"].includes(work.state);
const now = () => new Date().toISOString();
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);

// ---- What there is

let projects, objectives, tracks, starts, asks, notes, additions, threads, ideas, limits;

const load = () => {
  // Objectives before projects. The other way around, one that is made with its project just now would seem to have
  // none, and would be tidied away.
  objectives = all("projects_objectives", "id name text limitCents removed starts every time day zone project { id } after { id } waitsFor { id } repository { id }").reverse();
  projects = all("projects_projects", "id name about atOnce paused removed unreviewed showFirst reviewer { id retired } lead { id retired } repository { id name } place { id owner name about state url problem triedAt }");
  for (const o of objectives) o.project = projects.find((p) => p.id === o.project?.id) ?? null;
  starts = all("projects_starts", "id why key objective { id }").reverse();
  notes = all("projects_notes", "id kind text words from by at over project { id } pictures { id name }").reverse();
  additions = all("projects_additions", "id text at by objective { id } heard { id answer endedAt }").reverse();
  threads = all("threads", "id title knows about { ... on projects_Objective { id } }");
  limits = ask("{ limits { type id limitCents } }").limits.filter((l) => l.type === "projects_Objective");
  asks = all("projects_asks", "id repository { id url }");
  tracks = all("projects_tracks", "id schedule nextAt objective { id } run { id } earlier { id key startedAt }");
  for (const t of tracks) if (t.run) t.run = ask(`query($id: ID!) { it: projects_run(id: $id) { ${RUN} } }`, { id: t.run.id }).it;
  // After the objectives: whoever adds one to an idea made the idea before that.
  ideas = all("projects_ideas", "id at wish project { id }");
  oldProjects();
};

// ---- Ideas: projects that have not been started. Nothing starts in one, whatever asks for it.

// That a project is an idea is a thing of its own, and starting it takes that away. So it cannot come back when
// somebody saves the project at that moment, and a project from before there were ideas is one that was started.
const ideaOf = (project) => ideas.find((i) => i.project?.id === project.id);
const isIdea = (project) => Boolean(ideaOf(project));

// Once, for what was there before 0.11: a project that never got an objective has not been started.
const oldProjects = () => {
  if (all("projects_upkeeps", "id did").some((u) => u.did === "ideas")) return;
  const begun = new Set(all("projects_objectives", "project { id }").map((o) => o.project?.id)); // Newer than the projects.
  for (const p of projects) if (!p.removed && !begun.has(p.id) && !isIdea(p)) ideas.push(put("Idea", { project: p, at: now() }));
  put("Upkeep", { did: "ideas", at: now() });
};

const notStarted = (project) => `“${project.name}” is still an idea. Nothing starts in it before the person starts the project.`;
// What else holds back work that is kept.
const heldBack = (project) => (isIdea(project) ? ` ${notStarted(project)}` : project.paused ? " The project is paused, so nothing starts before the person goes on with it." : "");

const trackOf = (objective) => tracks.find((t) => t.objective?.id === objective.id);
// Its new repository is not there yet. Until it is, nothing starts, or the work would have nowhere to go.
const waits = (project) => Boolean(project.place && !project.repository);
const threadOf = (objective) => threads.find((t) => t.about?.id === objective.id);
const live = (objective) => !objective.removed && objective.project && !objective.project.removed;

// ---- What an objective waits for: others that have to be met first

// Before 0.10 it could be only one, in `after`.
const waitsOn = (o) => (o.starts !== "after" ? [] : o.waitsFor?.length ? o.waitsFor : [o.after]).map((x) => objectives.find((y) => y.id === x?.id && !y.removed)).filter(Boolean);
const isMet = (o) => trackOf(o)?.run?.state === "met";
const unmet = (o) => waitsOn(o).filter((x) => !isMet(x));
const lost = (o) => (o.starts === "after" && !waitsOn(o).length) || (o.starts === "repository" && !o.repository);
// Whether it starts again and again: by itself, or because what it waits for does.
const comesBack = (o, seen = []) => ["schedule", "repository"].includes(o.starts) || (!seen.includes(o) && waitsOn(o).some((x) => comesBack(x, [...seen, o])));
const leadsBack = (o, to = o, seen = []) => waitsOn(o).some((x) => (x === to || (!seen.includes(x) && leadsBack(x, to, [...seen, o]))));
const mayFollow = (o) => o.starts === "after" && !lost(o) && !unmet(o).length && !leadsBack(o);
const followKey = (o) => `after-${waitsOn(o).map((x) => trackOf(x).run.id).join("-")}`;

// ---- The chat about an objective. Evoker shows it beside the page of the objective, and its lead answers there.

// The name the lead gave it. Until then, the first words of it, up to a place where they can be cut.
const nameOf = (objective) => {
  if (objective.name) return objective.name;
  const line = objective.text.split("\n")[0].replace(/^the person.s own words[:,]?\s*["“]?/i, "").trim() || objective.text.trim();
  if (line.length <= 50) return line;
  return (/^.{12,50}?(?=[.!?]\s)/.exec(line) ?? /^.{12,50}?(?=[:;,(–])/.exec(line))?.[0].trim() ?? `${line.slice(0, 50).replace(/\s+\S*$/, "")}…`;
};
const asName = (text) => text?.replace(/\s+/g, " ").trim().replace(/\.$/, "").slice(0, 50) || null;
const chatOf = (objective) => ask("query($id: ID!) { it: thread(id: $id) { messages(first: 40) { nodes { id by text fromChat } } } }", { id: threadOf(objective).id }).it.messages.nodes.reverse();
const byPerson = (m) => m.by.startsWith("person:") || m.by.startsWith("program:");

// What was said about it before it had one, or before Evoker had them.
const earlierTalk = (objective) => {
  const run = trackOf(objective)?.run;
  const plain = [{ mine: true, text: objective.text, at: (trackOf(objective)?.earlier.at(-1) ?? run)?.startedAt ?? now() }];
  if (run?.summary && run.endedAt) plain.push({ mine: false, text: run.summary, at: run.endedAt });
  for (const a of said(objective)) {
    plain.push({ mine: true, text: a.text, at: a.at });
    if (a.heard?.answer) plain.push({ mine: false, text: a.heard.answer, at: a.heard.endedAt ?? a.at });
  }
  return plain.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).slice(-60);
};

// Opens it, or tells it how things stand now. With `fromChat`, it begins with what the person just said in the main chat.
const openChat = (objective, fromChat = false) => {
  const there = threadOf(objective);
  const { project } = objective;
  const run = trackOf(objective)?.run;
  const knows = leadAsk({ project, objective, run, notes: notesOf(project), waits: waits(project), limit: run ? left(run, objective) : limitOf(objective), first: run ? [] : unmet(objective).map(nameOf), idea: isIdea(project) });
  if (there?.knows === knows && there.title === nameOf(objective)) return;
  const { it } = ask("mutation($input: OpenThread!) { it: openThread(input: $input) { id } }", { input: {
    about: { type: "projects_Objective", id: objective.id }, title: nameOf(objective), page: `/objective/${objective.id}`,
    agent: project.lead?.id ?? null, knows, ...(there ? {} : fromChat ? { fromChat } : { before: earlierTalk(objective) }),
  } });
  if (there) Object.assign(there, { knows, title: nameOf(objective) }); else threads.push({ id: it.id, knows, title: nameOf(objective), about: { id: objective.id } });
};
const tellChats = () => { for (const o of objectives.filter(live)) openChat(o); };

// ---- One run: one time that an objective is worked on

const works = (run) => [...run.leading, ...run.features.map((f) => f.work).filter(Boolean)];
const active = (run) => (run ? works(run).filter((w) => !ended(w)) : []);
const spent = (run) => run.beforeCents + sum(works(run).map((w) => (ended(w) ? w.spentCents : Math.max(w.limitCents ?? 0, w.spentCents))));
const left = (run, objective) => limitOf(objective) - spent(run);
// Kept back so that the lead can still look at the features when they are done.
const kept = (objective) => (objective.limitCents === null ? 0 : Math.max(least(objective), Math.round(objective.limitCents * 0.15)));
const pays = (objective) => ({ type: "projects_Objective", id: objective.id });
const setLimit = (objective, more) => ask("mutation($of: ThingInput!, $limitCents: Int, $beforeCents: Int, $anew: Boolean) { setLimit(of: $of, limitCents: $limitCents, beforeCents: $beforeCents, anew: $anew) }",
  { of: pays(objective), limitCents: objective.limitCents, ...more });
// The limit is Evoker's to keep. What the person answered there is what the objective says from then on.
const keepLimit = (objective, run) => {
  const there = limits.find((l) => l.id === objective.id);
  if (!there) {
    // Work from before 0.16 did not draw from it, so what that cost is told.
    setLimit(objective, { beforeCents: run ? run.beforeCents + sum(works(run).map((w) => w.spentCents)) : 0 });
    limits.push({ ...pays(objective), limitCents: objective.limitCents });
  } else if (there.limitCents !== objective.limitCents) {
    // The person may have changed its words since this program began. Those are not written over with what they were.
    const it = asItIs(objective);
    if (it && it.limitCents !== there.limitCents) put("Objective", Object.assign(objective, it), { limitCents: there.limitCents });
  }
};
// What the objective says at this moment.
const asItIs = (objective) => ask("query($id: ID!) { it: projects_objective(id: $id) { name text limitCents removed starts every time day zone after { id } waitsFor { id } repository { id } } }", { id: objective.id }).it;

const dead = (run, f) => {
  if (f.work) return ended(f.work) && f.work.state !== "DONE";
  return f.after.some((a) => dead(run, run.features.find((x) => x.id === a.id) ?? { work: { state: "FAILED" } }));
};
const pending = (run) => run.features.filter((f) => !f.work && !dead(run, f));
const ready = (run) => pending(run).filter((f) => f.after.every((a) => run.features.find((x) => x.id === a.id).work?.state === "DONE"));

// Goes on with the same run, whatever ended it.
const resume = (run) => put("Run", run, { state: "going", endedAt: null, problem: null, settled: null, stop: null });
const end = (run, state, more = {}) => put("Run", run, { state, endedAt: now(), problem: null, ...more });

// The one place where work starts.
const start = (project, input) => {
  if (isIdea(project)) throw new Error(notStarted(project));
  return ask(`mutation($input: StartWork!) { it: startWork(input: $input) { ${WORK} } }`, {
    input: {
      may: "READ", repository: project.repository?.id ?? null, about: { type: "projects_Project", id: project.id }, ...input,
    },
  }).it;
};

const notesOf = (project) => notes.filter((n) => n.project?.id === project.id);
const said = (objective) => additions.filter((a) => a.objective?.id === objective.id);
// After a stop, only what the person says from then on starts it again.
const unheard = (objective) => {
  const stop = trackOf(objective)?.run?.stop ?? 0;
  return said(objective).filter((a) => !a.heard && Number(a.id) > stop);
};

// An objective has one lead from its first plan to its last check. Evoker lets the same agent go on with what it
// has in mind, unless that got so much, after a long time, that beginning anew is better. So it is told everything
// that matters each time.
const startLead = (objective, run, unsaid = null) => {
  const { project } = objective;
  // One that was stopped before it had planned anything plans once more.
  const first = !run.leading.length || (!run.features.length && (!run.understood || run.leading.at(-1).state === "STOPPED"));
  const about = { project, objective, run, limit: left(run, objective), notes: notesOf(project), said: said(objective), chat: chatOf(objective), again: comesBack(objective) };
  // One that comes back again and again is looked at with fresh eyes each time.
  const before = comesBack(objective) ? null : trackOf(objective).earlier[0];
  const lead = run.leading.at(-1) ??
    (before && ask("query($id: ID!) { it: projects_run(id: $id) { leading { id } } }", { id: before.id }).it?.leading.at(-1));
  if (first) {
    about.others = objectives.filter((o) => live(o) && o.project === project && o !== objective).map((o) => ({ ...o, run: trackOf(o)?.run }));
    about.earlier = trackOf(objective).earlier.slice(0, 3)
      .map((r) => ask("query($id: ID!) { it: projects_run(id: $id) { summary problem features { title } } }", { id: r.id }).it).filter(Boolean);
  }
  const work = start(project, {
    title: `${first ? "Plan" : unheard(objective).length ? "More" : "Check"}: ${objective.text}`.slice(0, 80),
    ask: `${first ? planAsk(about) : reviewAsk(about)}${unsaid === null ? "" : undecided(unsaid)}`,
    agent: project.lead?.id ?? null,
    paidBy: pays(objective),
    continues: lead?.id ?? null,
    thread: threadOf(objective).id,
    says: true, // Its answer is the lead's in the chat about the objective.
    once: `run-${run.id}-lead-${run.leading.length + 1}`,
  });
  for (const a of unheard(objective)) put("Addition", a, { heard: work });
  put("Run", run, { leading: [...run.leading, work], problem: null });
};

const startFeature = (objective, run, f) => {
  const work = start(objective.project, {
    title: f.title.slice(0, 80),
    ask: featureAsk({ project: objective.project, objective, feature: f, notes: notesOf(objective.project) }),
    may: objective.project.repository ? "CHANGE" : "READ",
    paidBy: pays(objective),
    continues: f.follows?.work?.id ?? null,
    thread: threadOf(objective).id,
    once: `feature-${f.id}`,
  });
  put("Feature", f, { work });
  if (run.problem) put("Run", run, { problem: null });
};

// Does the one next thing for a run, if there is one. Says whether it started something.
const step = (objective, run) => {
  const LEAST = least(objective);
  if (run.state !== "going" || run.leading.some((w) => !ended(w))) return false;
  const lead = run.leading.at(-1);
  const money = left(run, objective);
  if (!lead) {
    if (money < LEAST) return void end(run, "limit");
    startLead(objective, run);
    return true;
  }
  if (unheard(objective).length) {
    if (money < LEAST) return void end(run, "limit");
    startLead(objective, run);
    return true;
  }
  const forFeatures = money - kept(objective);
  const [f] = ready(run);
  if (f && forFeatures >= LEAST) {
    startFeature(objective, run, f);
    return true;
  }
  if (active(run).length) return false;
  // Nothing runs and nothing can start. If features ended since the lead last looked, it looks again.
  if (run.features.some((x) => x.work && Number(x.work.id) > Number(lead.id))) {
    if (money < LEAST) return void end(run, "limit");
    startLead(objective, run);
    return true;
  }
  if (forFeatures < LEAST) return void end(run, "limit");
  // It ended without a word on what comes next, perhaps in the middle of looking. It is asked once more.
  if (lead.state === "DONE" && (!run.nudged || Number(run.leading.at(-2)?.id) !== run.nudged)) {
    put("Run", run, { nudged: Number(lead.id) });
    startLead(objective, run, lead.answer ?? "");
    return true;
  }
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
    beforeCents: last && !comesBack(objective) ? spent(last) : 0,
  });
  put("Track", track, { run, earlier: last ? [last, ...track.earlier] : track.earlier, ...more });
  if (comesBack(objective)) setLimit(objective, { anew: true });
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
  if (!live(objective) || isIdea(objective.project) || objective.project.paused || waits(objective.project) || known(objective, key)) return;
  if (starts.some((s) => s.objective?.id === objective.id)) return;
  starts.push(put("Start", { objective, key, why }));
};

// One was met just now. What comes back with it starts again. What starts only once is looked for each time, in `tick`,
// so that it also starts when the project was paused at this moment, or when all it waits for was met long ago.
const afterMet = (objective) => {
  for (const o of objectives) if (waitsOn(o).includes(objective) && comesBack(o) && mayFollow(o)) request(o, followKey(o), "after");
};

// It begins anew when what it waits for is met. What was so far is an earlier time.
const setAside = (objective) => {
  const track = trackOf(objective);
  if (track?.run && !busy(track)) put("Track", track, { run: null, earlier: [track.run, ...track.earlier] });
};

// Work of ours in a repository must not start an objective that waits for changes there, or it would go round forever.
const ours = (repository, at) => {
  const { it } = ask("query($id: ID!) { it: repository(id: $id) { work(first: 50) { nodes { by may startedAt endedAt } } } }", { id: repository });
  const time = Date.parse(at);
  return (it?.work?.nodes ?? []).some((w) => w && w.by === "add-on:projects" && w.may === "CHANGE" && w.startedAt &&
    Date.parse(w.startedAt) <= time && (!w.endedAt || time <= Date.parse(w.endedAt) + 5000));
};

// The person stopped it: what runs ends, and nothing more starts before they say so.
const halt = (objective, track, stop) => {
  if (!track.run) begin(objective, track, "once", "once");
  for (const w of active(track.run)) w.state = ask("mutation($id: ID!) { it: stopWork(id: $id) { state } }", { id: w.id }).it.state;
  if (track.run.state === "going") end(track.run, "stopped", { stop: Number(stop.id) });
};

// ---- What waits for the person, for Evoker's list. What an agent asks and what waits for their yes, Evoker knows.

const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
const shorter = (text, most = 300) => { const plain = String(text ?? "").trim(); return plain.length > most ? `${plain.slice(0, most).trimEnd()}…` : plain; };

const needs = () => {
  const list = [];
  // Told in the chat already.
  for (const p of projects) if (!p.removed && ideaOf(p)?.wish) list.push({ key: `start-${p.id}`, title: `Start ${p.name}?`.slice(0, 80), page: `/project/${p.id}`, does: "Decide",
    text: "It is still an idea. Nothing starts in it before you press Start project.", tell: false });
  for (const p of projects) {
    if (p.removed || !waits(p) || unfinished(p.place)) continue;
    list.push({ key: `place-${p.place.id}`, title: p.name.slice(0, 80), page: `/project/${p.id}`, does: "Settle it",
      text: shorter(`${p.place.state === "unsure" ? "It is not clear whether its repository was made." : "Its repository was not made, and nothing starts before."} ${p.place.problem ?? ""}`) });
  }
  for (const o of objectives.filter(live)) {
    const run = trackOf(o)?.run;
    // What waits for it stands still as well.
    const behind = objectives.filter((x) => live(x) && !trackOf(x)?.run && waitsOn(x).includes(o)).map((x) => `“${nameOf(x)}”`);
    const held = behind.length ? ` ${behind.join(" and ")} ${behind.length > 1 ? "wait" : "waits"} for it.` : "";
    const add = (kind, does, text, tell = true) => list.push({ key: `${kind}-${o.id}`, title: nameOf(o).slice(0, 80), page: `/objective/${o.id}`, does, text: `${o.project.name}: ${text}`.slice(0, 600), tell });
    if (run && !run.settled && run.state === "limit") add("limit", "Raise the limit", `the money is used up. It has a limit of ${dollars(limitOf(o))}.${held}`);
    // The chat about the objective told these already.
    else if (run && !run.settled && run.state === "unmet") add("unmet", "See what happened", `ended, but not met.${held} ${shorter(run.summary)}`, false);
    else if (run && !run.settled && run.state === "failed") add("failed", "See what happened", `failed.${held} ${shorter(run.problem)}`, false);
    else if (run?.state === "going" && run.problem) add("stuck", "See why", `has work that could not start. Evoker tries again by itself. ${shorter(run.problem)}`, false);
    else if (lost(o)) add("lost", "Choose when it starts", "will not start by itself any more: what it waited for is gone.");
  }
  return list.slice(0, 50);
};
const tellNeeds = () => {
  try { ask("mutation($needs: [NeedInput!]!) { setNeeds(needs: $needs) }", { needs: needs() }); }
  catch (error) { console.error(`What waits is not on Evoker's list: ${error.message}`); } // Before 0.1.6 there was none.
};

// ---- What goes on, for Evoker's home: a circle for each project that was started and is not done

// Whether agents work on it and whether it waits for a word, Evoker finds in the work itself. We say how far it is.
const goingOn = () => {
  const waiting = new Set(needs().map(({ page }) => page));
  return projects.filter((p) => !p.removed && !isIdea(p)).flatMap((p) => {
    const its = objectives.filter((o) => live(o) && o.project === p);
    const runs = its.map((o) => trackOf(o)?.run).filter(Boolean);
    const isDone = (f) => f.work?.state === "DONE";
    const done = sum(runs.map((run) => run.features.filter(isDone).length));
    // What the lead no longer needed for an objective that is met does not count.
    // One that has no features yet counts as one thing that is still to do.
    const of = sum(its.map((o) => {
      const run = trackOf(o)?.run;
      if (run?.state === "met") return run.features.filter(isDone).length;
      return run?.features.length || (comesBack(o) ? 0 : 1);
    }));
    const stuck = its.filter((o) => waiting.has(`/objective/${o.id}`));
    const needed = stuck.length > 0 || waiting.has(`/project/${p.id}`);
    // What the person left as it is, or stopped, is not under way.
    const now = its.filter((o) => trackOf(o)?.run?.state === "going");
    const next = its.filter((o) => !trackOf(o)?.run || comesBack(o));
    if (!needed && !now.length && !next.length && !runs.some((run) => active(run).length)) return [];
    const here = [stuck, now, next].find((list) => list.length) ?? its;
    const more = here.length - 1;
    return [{ key: p.id, title: p.name.slice(0, 80), page: `/project/${p.id}`, needs: needed, ...(of ? { done, of } : {}),
      text: [p.paused ? "Paused" : "", here.length ? `${here === next && !p.paused ? "Next: " : ""}${nameOf(here[0])}${more > 0 ? ` and ${more} more` : ""}` : ""].filter(Boolean).join(" · ").slice(0, 120),
      about: [{ type: "projects_Project", id: p.id }, ...its.map((o) => ({ type: "projects_Objective", id: o.id }))] }];
  }).slice(0, 50);
};
const tellGoing = () => {
  try { ask("mutation($going: [GoingInput!]!) { setGoing(going: $going) }", { going: goingOn() }); }
  catch (error) { console.error(`What goes on is not on Evoker's home: ${error.message}`); } // Before 0.2.0 it had none.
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
  for (const a of said(objective)) remove("Addition", a);
  if (threadOf(objective)) ask("mutation($id: ID!) { closeThread(id: $id) }", { id: threadOf(objective).id });
  remove("Objective", objective);
  objectives = objectives.filter((o) => o !== objective);
  return true;
};

// Another agent looks at each change before it goes in: at whether it is right, and like what the person approved.
// After that it waits for the person, if they want to try each one first.
const setRule = (p) => {
  const reviewer = p.unreviewed ? null : [p.reviewer, p.lead].find((a) => a && !a.retired);
  ask("mutation($about: ThingInput!, $atOnce: Int, $reviewers: [ID!], $lookAt: String, $hold: Boolean) { setRule(about: $about, atOnce: $atOnce, reviewers: $reviewers, lookAt: $lookAt, hold: $hold) }",
    { about: { type: "projects_Project", id: p.id }, atOnce: Math.max(1, p.atOnce), reviewers: reviewer ? [reviewer.id] : [], lookAt: reviewers({ project: p, notes: notesOf(p) }), hold: Boolean(p.showFirst) });
};

const tick = (wake) => {
  const alarms = [];

  for (const o of objectives.filter((x) => !live(x))) if (!tidy(o)) alarms.push(Date.now() + 60000);
  for (const p of projects) {
    if (!p.removed) setRule(p);
    else if (!objectives.some((o) => o.project === p)) {
      for (const n of notesOf(p)) remove("Note", n);
      for (const i of ideas.filter((x) => x.project?.id === p.id)) remove("Idea", i);
      for (const old of all("projects_oldBriefs", "id project { id }").filter((x) => x.project?.id === p.id)) remove("OldBrief", old);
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
    const paused = isIdea(o.project) || o.project.paused || waits(o.project);
    keepLimit(o, track.run);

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

    const stop = starts.findLast((x) => x.objective?.id === o.id && x.why === "stop");
    if (stop) {
      halt(o, track, stop);
      for (const s of starts.filter((x) => x.objective?.id === o.id)) remove("Start", s);
      starts = starts.filter((x) => x.objective?.id !== o.id);
    }

    // The person chose anew what it waits for.
    const waitAgain = starts.filter((x) => x.objective?.id === o.id && x.why === "wait");
    if (waitAgain.length) {
      setAside(o);
      for (const s of waitAgain) remove("Start", s);
      starts = starts.filter((x) => !waitAgain.includes(x));
    }
    if (!track.run && !paused && !comesBack(o) && mayFollow(o)) begin(o, track, followKey(o), "after");

    for (const s of starts.filter((x) => x.objective?.id === o.id)) {
      if (isIdea(o.project) && o.starts !== "once") continue; // Kept until the project is started. What starts once does so then.
      if (!paused && busy(track)) continue;
      if (!paused && !(s.key && (track.run?.key === s.key || track.earlier.some((r) => r.key === s.key)))) begin(o, track, s.key ?? `start-${s.id}`, s.why);
      remove("Start", s);
    }

    // The person added to it after it had ended: the same lead goes on.
    if (track.run && !paused && !["going", "limit"].includes(track.run.state) && !busy(track) && unheard(o).length)
      resume(track.run);

    // The limit was raised after the money ran out: go on where it stopped.
    if (track.run?.state === "limit" && left(track.run, o) - kept(o) >= least(o)) resume(track.run);
  }

  tellChats(); // What starts belongs to the chat, so that has to be there first.
  for (const p of projects.filter((x) => !x.removed && !isIdea(x) && !x.paused && !waits(x))) {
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

  tellChats();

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

// ---- The page of a project: what everybody who works on it must know, and cannot find in what is built

const MOST_NOTES = 60; // What holds at one time. All agents read all of it, each time.
const holds = (project, kinds) => notesOf(project).filter((n) => !n.over && kinds.includes(n.kind));
const note = (project, input) => {
  const text = input.text.trim();
  if (!text) refuse("Say it in a sentence.");
  if (text.length > 400) refuse("That is too long for the page. Say it in one or two sentences.");
  const same = notesOf(project).find((n) => !n.over && plainWords(n.text) === plainWords(text));
  if (same) refuse(`That is on the page already, as number ${same.id}.`);
  if (notesOf(project).filter((n) => !n.over).length >= MOST_NOTES) refuse("The page is full. Replace or settle something on it first.");
  const n = put("Note", { project, words: null, from: null, pictures: [], at: now(), over: null, ...input, text });
  notes.push(n);
  return n;
};

// Only what the person said is decided. So their words are looked up, in all they said about this project.
const plainWords = (text) => String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const whereSaid = (project, words) => {
  const its = objectives.filter((o) => o.project === project);
  // What the lead wrote in the brief is not what the person said.
  const olds = oldBriefs(project);
  const places = olds.filter((x) => x.by === "person").map((x) => [x.text, "in an earlier brief of the project"]);
  if (!byLead(project.about, olds)) places.push([project.about, "in the brief of the project"]);
  for (const o of its) {
    const name = nameOf(o);
    if (threadOf(o)) for (const m of chatOf(o).filter(byPerson)) {
      places.push([m.text, `in the chat about “${name}”`]);
      // An answer to a question comes with the question before it.
      if (m.text.startsWith("> ")) places.push([m.text.split("\n\n").at(-1), `in the chat about “${name}”`]);
    }
    places.push([o.text, `in the objective “${name}”`]);
    for (const a of said(o)) places.push([a.text, `later, about “${name}”`]);
    for (const w of trackOf(o)?.run ? works(trackOf(o).run) : []) {
      const { it } = ask("query($id: ID!) { it: work(id: $id) { questions(first: 50) { nodes { text answer } } } }", { id: w.id });
      for (const q of it?.questions?.nodes ?? []) if (q.answer) places.push([q.answer, `when asked: ${q.text.slice(0, 300)}`]);
    }
  }
  const wanted = plainWords(words);
  if (!wanted) return null;
  // A word or two are everywhere. They count only as a whole answer.
  const short = wanted.split(" ").length < 3;
  return places.reverse().find(([text]) => (short ? plainWords(text) === wanted : ` ${plainWords(text)} `.includes(` ${wanted} `)))?.[1] ?? null;
};

const projectOf = (work) => objectives.find((o) => trackOf(o)?.run && works(trackOf(o).run).some((w) => w.id === String(work)))?.project;

const decide = (project, input) => {
  const from = whereSaid(project, input.words);
  if (!from) refuse("The person did not say that in this project, word for word. Ask them with the tool ask, or note it with projects_leaveOpen.");
  const old = input.replaces ? notesOf(project).find((n) => n.id === String(input.replaces) && !n.over) : null;
  if (input.replaces && !old) refuse(`Nothing on the page that still holds has the number ${input.replaces}.`);
  const pictures = (input.pictures ?? []).map((id) => ask("query($id: ID!) { it: artifact(id: $id) { id name } }", { id }).it ?? refuse(`There is no artifact ${id}.`));
  const n = note(project, { kind: pictures.length ? "look" : "decided", text: input.text, words: input.words.trim(), from, pictures, by: "lead" });
  if (old) put("Note", old, { over: `Replaced: ${n.text}` });
  setRule(project);
  return `Noted as number ${n.id}. Everybody who begins something in this project from now on reads it.`;
};

const settle = (project, input) => {
  const n = holds(project, ["open"]).find((x) => x.id === String(input.number));
  if (!n) refuse(`Nothing that is still open has the number ${input.number}.`);
  if (!input.why.trim()) refuse("Say why.");
  put("Note", n, { over: `Settled: ${input.why.trim().slice(0, 400)}` });
  return "Settled.";
};

// ---- The brief, which is kept in `about`

const MOST_BRIEF = 100000; // Characters.
const KEEP_BRIEFS = 20;
const oldBriefs = (project) => all("projects_oldBriefs", "id text by became at project { id }").filter((x) => x.project?.id === project.id); // Newest first.
const PROJECT = "id name about atOnce paused removed unreviewed showFirst reviewer { id } lead { id } repository { id } place { id }";
const projectNow = (project) => ask(`query($id: ID!) { it: projects_project(id: $id) { ${PROJECT} } }`, { id: project.id }).it;
const CHANGED = "The person changed the brief just now, so nothing was written. Read it again with projects_readBrief, and fit your change to what is there.";

const readBrief = (project) => {
  if (!project.about) return `“${project.name}” has no brief yet.`;
  return `The brief of “${project.name}” (project ${project.id}). Its mark is ${mark(project.about)}. ${byLead(project.about, oldBriefs(project)) ? "The lead changed it last." : "The person wrote it."}\n\n${project.about}`;
};

const writeBrief = (project, { text: given, instead, mark: known }) => {
  const text = given.trim();
  const before = projectNow(project)?.about ?? "";
  let about;
  if (instead) {
    const times = before.split(instead).length - 1;
    if (!times) refuse("That passage is not in the brief, letter for letter. The person may have changed it. Read it again with projects_readBrief.");
    if (times > 1) refuse(`That passage is in the brief ${times} times. Give a longer one, that is there once.`);
    about = before.replace(instead, () => text).trim();
  } else if (!text) refuse("Say what should be in the brief.");
  else if (known) {
    if (known !== mark(before)) refuse(CHANGED);
    about = text;
  } else about = before ? `${before.trimEnd()}\n\n${text}` : text;
  if (!about) refuse("That would leave nothing of the brief. Only the person can empty it, on the page of the project.");
  if (about.length > MOST_BRIEF) refuse(`That makes the brief ${about.length} characters long. It can have ${MOST_BRIEF}.`);
  if (about === before) refuse("The brief says that already.");

  // First what the person wrote is put aside, and then it is changed. When this is cut off between the two, nothing is lost.
  const olds = oldBriefs(project);
  const lead = byLead(before, olds);
  const aside = lead ? olds.find((x) => x.became === mark(before)) : { project, text: before, by: "person", at: now() };
  put("OldBrief", aside, { became: mark(about) });
  const fresh = projectNow(project); // All of it is written, so it has to be as it is now.
  if (!fresh || fresh.removed) refuse("There is no such project.");
  if ((fresh.about ?? "") !== before) refuse(CHANGED);
  put("Project", fresh, { about });
  if ((projectNow(project)?.about ?? "") !== about) refuse(CHANGED);
  for (const old of olds.slice(KEEP_BRIEFS)) if (old.id !== aside.id) remove("OldBrief", old);
  project.about = about;
  setRule(project);
  return { say: `Written. The brief is ${about.length} characters now, and its mark is ${mark(about)}. The person sees on the page of the project that you changed it, and can bring back what was there.${isIdea(project) ? " The project is still an idea, and nothing started." : " Agents that begin from now on get it."}`,
    did: `Changed the brief of “${project.name}”`, open: `/project/${project.id}` };
};

const newProject = (input) => {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (!name) refuse("Give it a name.");
  if (name.length > 80) refuse("That name is too long. Use a few words, and put the rest in the brief.");
  const about = input.brief?.trim() || null;
  if (about?.length > MOST_BRIEF) refuse(`That brief is too long. It can have ${MOST_BRIEF} characters.`);
  const same = projects.find((p) => !p.removed && plainWords(p.name) === plainWords(name));
  if (same) refuse(`There is a project called “${same.name}” already, number ${same.id}${isIdea(same) ? ", which is an idea" : ""}. Change its brief with projects_writeBrief, or use another name.`);
  const agents = all("agents", "id leads retired").filter((a) => !a.retired);
  const p = put("Project", { name, about, lead: agents.find((a) => a.leads) ?? agents[0] ?? null, atOnce: 2, repository: null, place: null, paused: false, removed: false });
  try { ideas.push(put("Idea", { project: p, at: now() })); } catch (error) { remove("Project", p); throw error; }
  projects.push(p);
  if (about) put("OldBrief", { project: p, text: "", by: "person", became: mark(about), at: now() }); // It says that the lead wrote this one.
  return { say: `Kept as an idea: project ${p.id}. Nothing starts. Go on refining the brief with the person, with projects_writeBrief. When they clearly say that it should begin, use projects_startProject.`,
    did: `New idea “${name}”`, open: `/project/${p.id}` };
};

// The word of the lead does not start a project. It puts the button before the person, and their press does.
const startProject = (project) => {
  const idea = ideaOf(project);
  if (!idea) refuse(`“${project.name}” was started already. Give it something to reach with projects_newObjective.`);
  try { put("Idea", idea, { wish: now() }); } catch { refuse("The person started it just now."); }
  const its = objectives.filter((o) => o.project === project && live(o)).map((o) => `“${nameOf(o)}”`);
  return { say: `Not started yet: that takes a press by the person. They see “Start ${project.name}?” under your answer and on Evoker's list of what waits, and there the button “Start project”. Tell them. ${its.length ? `What is in it already begins then: ${its.join(", ")}.` : "It has no objective yet, so after that it needs one before any agent works."}`,
    did: `Start ${project.name}?`, open: `/project/${project.id}` };
};

// The person steers in the chat about an objective. What needs a plan goes to the lead that keeps the plan, in their words.
const goOn = (o, input) => {
  const words = [];
  for (const m of chatOf(o).reverse()) {
    if (byPerson(m)) words.unshift(m.text);
    else if (m.by === "lead" && !m.fromChat) break;
  }
  if (!words.length) refuse("The person said nothing new here.");
  const text = [...words, input.note?.trim() && `(In the chat the lead adds: ${input.note.trim()})`].filter(Boolean).join("\n\n");
  if (unheard(o).some((a) => a.text === text)) refuse("That is handed on already.");
  additions.push(put("Addition", { objective: o, text, at: now(), by: "chat", heard: null }));
  tick([]);
  if (isIdea(o.project)) return { say: `Kept. ${notStarted(o.project)} It is planned with this then. Tell them: the button is on the page of the project.`, did: "Kept for when the project is started" };
  const first = trackOf(o)?.run ? [] : unmet(o).map((x) => `“${nameOf(x)}”`);
  if (first.length) return { say: `Kept. It is planned with this when ${first.join(" and ")} ${first.length > 1 ? "are" : "is"} met, and starts by itself then. If they want it now, use projects_waitFor with nothing in after.`, did: "Kept for when it starts" };
  if (o.project.paused) return { say: "Kept. The project is paused, so nothing starts before the person goes on with it. Tell them.", did: "Kept for when the project goes on" };
  if (trackOf(o)?.run?.state === "limit") return { say: "Kept, but the money of this objective is used up. It goes on when the person raises the limit, on the page beside this chat. Tell them.", did: "Kept until the limit is raised" };
  return { say: "Handed on in their words. The plan is made anew with it, and what comes of it is said in this chat. Do not wait for it.", did: "Planning it now" };
};

// The others of its project that have to be met first, by their numbers.
const firstOnes = (project, ids, o) => [...new Set(ids.map(String))].map((id) => {
  const x = objectives.find((y) => y.id === id && y.project === project && !y.removed);
  if (!x || x === o) refuse(`${x ? "It cannot wait for itself" : `This project has no objective ${id}`}. It has: ${objectives.filter((y) => y.project === project && live(y) && y !== o).map((y) => `${y.id} (${nameOf(y)})`).join(", ") || "no other"}.`);
  return x;
});
const waitsWords = (o) => {
  if (comesBack(o)) return `It starts each time ${waitsOn(o).map((x) => `“${nameOf(x)}”`).join(" and ")} is met.`;
  if (trackOf(o)?.run) return "It waits for nothing from now on. More of it begins when it is handed on in its chat.";
  const first = unmet(o).map((x) => `“${nameOf(x)}”`).join(" and ");
  if (!first && isIdea(o.project)) return "It waits for no other objective.";
  return first ? `It waits for ${first}, and starts by itself when ${unmet(o).length > 1 ? "those are" : "that is"} met.` : "Nothing holds it back, so it starts now.";
};
const waitFor = (o, input) => {
  if (busy(trackOf(o) ?? {})) refuse("It is being worked on already, so it cannot wait. Stop it first if the person wants that.");
  const first = firstOnes(o.project, input.after, o);
  const was = { starts: o.starts, waitsFor: o.waitsFor, after: o.after };
  if (!first.length && o.starts !== "after") refuse("It waits for no other objective.");
  Object.assign(o, first.length ? { starts: "after", waitsFor: first, after: null } : { starts: "once", waitsFor: [], after: null });
  if (leadsBack(o)) {
    Object.assign(o, was);
    refuse("They would wait for each other forever.");
  }
  put("Objective", o, { every: null, time: null, day: null, zone: null, repository: null });
  if (first.length) setAside(o);
  const say = waitsWords(o);
  tick([]);
  return { say: `${say}${heldBack(o.project)}`, did: first.length ? `“${nameOf(o)}” waits for ${first.map((x) => `“${nameOf(x)}”`).join(" and ")}` : `“${nameOf(o)}” waits no more`, open: `/objective/${o.id}` };
};

const use = ({ ability, input, work, thread }) => {
  if (ability === "made") return handIn({ input, work });
  if (ability === "waitFor") {
    if (work) refuse("Only the main chat and the chat about an objective can use this.");
    const o = objectives.find((x) => x.id === String(thread ? thread.about.id : input.objective));
    if (!o || !live(o)) refuse("There is no such objective. Find its number with projects_objectives.");
    return waitFor(o, input);
  }
  if (["newProject", "writeBrief", "startProject"].includes(ability) && (work || thread)) refuse("Only the main chat can use this.");
  if (ability === "newProject") return newProject(input);
  if (["readBrief", "writeBrief", "startProject"].includes(ability)) {
    const p = projects.find((x) => x.id === String(input.project) && !x.removed);
    const its = work && projectOf(work);
    if (!p || (its && its !== p)) refuse(its ? `You work on project ${its.id}, and can read only the brief of that one.` : "There is no such project. Find its number with projects_projects.");
    return ability === "readBrief" ? readBrief(p) : ability === "writeBrief" ? writeBrief(p, input) : startProject(p);
  }
  if (ability === "newObjective") {
    if (work || thread) refuse("Only the main chat can use this.");
    const p = projects.find((x) => x.id === String(input.project) && !x.removed);
    if (!p) refuse("There is no such project.");
    if (!input.text.trim()) refuse("Say what should be reached.");
    // As the form for one has it. Who wants no limit on work wants none here. The person can change it there.
    const limitCents = ask("{ usualLimitCents }").usualLimitCents === null ? null : 1000;
    const first = firstOnes(p, input.after ?? []);
    const o = put("Objective", { project: p, name: asName(input.name), text: input.text.trim(), limitCents, removed: false, starts: first.length ? "after" : "once", waitsFor: first });
    objectives.push(o);
    openChat(o, true);
    const waits = waitsWords(o);
    tick([]);
    return {
      say: `Added as objective ${o.id}, ${limitCents === null ? "without a limit on what it may cost, as the person set it in Settings. They can give it one on its page." : `with a limit of $${limitCents / 100}, which the person can change or take away on its page.`}${first.length ? ` ${waits}` : ""} It has a chat of its own there, that begins with what they said here.${isIdea(p) ? ` Nothing was started: ${notStarted(p)} Ask them whether you should kick it off, and only after a clear yes use projects_startProject.` : p.paused ? " The project is paused, so it starts when they go on with it." : ""}`,
      did: `${isIdea(p) ? "Kept, not started:" : "New objective"} “${nameOf(o)}”`, open: `/objective/${o.id}`,
    };
  }
  if (thread) {
    const o = objectives.find((x) => x.id === thread.about.id);
    if (!o || !live(o)) refuse("This objective is gone.");
    if (ability === "goOn") return goOn(o, input);
    if (ability === "decide") return { say: decide(o.project, input), did: "Noted under Decided" };
    if (ability === "settle") return { say: settle(o.project, input), did: "Settled what was open" };
    if (ability === "leaveOpen") return { say: `Noted as number ${note(o.project, { kind: "open", text: input.text, by: "lead" }).id}.`, did: "Noted under Still open" };
    refuse("Not from this chat. Hand on what needs a plan with projects_goOn.");
  }
  if (ability === "goOn") refuse("Only the chat about an objective can use this.");
  if (ability === "leaveOpen") {
    const project = work && projectOf(work);
    if (!project) refuse("Only an agent of a project can use this.");
    const lead = tracks.some((t) => t.run?.leading.some((w) => w.id === String(work)));
    return `Noted as number ${note(project, { kind: "open", text: input.text, by: lead ? "lead" : "agent" }).id}. The person and the lead see it.`;
  }
  const track = work && tracks.find((t) => t.run?.state === "going" && t.run.leading.at(-1)?.id === String(work));
  const objective = track && objectives.find((o) => o.id === track.objective?.id);
  if (!objective || !live(objective)) refuse("Only the lead of a project can use this, while it plans or checks an objective.");
  const { run } = track;

  if (ability === "decide") return decide(objective.project, input);
  if (ability === "settle") return settle(objective.project, input);
  if (ability === "understood") {
    if (!input.text.trim()) refuse("Say what the objective means.");
    put("Run", run, { understood: input.text.trim() });
    if (!objective.name && asName(input.name)) {
      // As it is now: the person may have changed it meanwhile, and all of it is written.
      const it = asItIs(objective);
      if (it && !it.name) put("Objective", Object.assign(objective, it), { name: asName(input.name) });
    }
    return "Kept. Now define the features, or finish if there is nothing to do.";
  }
  if (!run.understood) refuse("First say with projects_understood what the objective means and how to tell it is met.");

  if (ability === "feature") {
    const title = input.title.trim();
    const task = input.task.trim();
    if (!title || !task) refuse("A feature needs a title and a task.");
    if (title.length > 60) refuse("That title is too long for a phone. Use two to six words: the task says the rest.");
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
    if (run.features.some((f) => same(f.title, title))) refuse(`There already is a feature called "${title}". Use another title if this is a different one.`);
    const after = (input.after ?? []).map((name) => run.features.find((f) => same(f.title, name)) ??
      refuse(`There is no feature called "${name}". Define it first. There are: ${run.features.map((f) => f.title).join(", ") || "none"}.`));
    if (after.some((f) => dead(run, f))) refuse("It would wait for a feature that failed or cannot start. Define that one anew first.");
    const follows = input.follows?.trim() ? run.features.find((f) => same(f.title, input.follows)) ?? refuse(`There is no feature called "${input.follows}".`) : null;
    if (follows && follows.work?.state !== "DONE") refuse(`"${follows.title}" is not done, so nothing can follow it yet. Use after to wait for it.`);
    const f = put("Feature", { objective, title, task, after, follows, work: null });
    put("Run", run, { features: [...run.features, f] });
    return `Defined "${title}". It starts when you have ended your turn${after.length ? " and what it waits for is done" : ""}.`;
  }

  if (ability === "finish") {
    const more = unheard(objective);
    if (more.length) {
      for (const a of more) put("Addition", a, { heard: { id: String(work) } });
      refuse(`Not yet. The person said something more while you worked:\n${more.map((a) => a.text).join("\n\n")}\nSee to that first.`);
    }
    const open = pending(run);
    if (input.met && open.length) refuse(`These features are not done: ${open.map((f) => f.title).join(", ")}. End your turn to let them run, or finish with met false.`);
    if (!input.summary.trim()) refuse("Say how it went.");
    end(run, input.met ? "met" : "unmet", { summary: input.summary.trim() });
    if (input.met) afterMet(objective);
    tick([]);
    return "Finished. End your turn now.";
  }
  refuse(`There is no ability ${ability}.`);
};

const told = JSON.parse(readFileSync(0, "utf8"));
load();
if (told.ability) {
  const said = use(told);
  tellChats();
  tellNeeds();
  tellGoing();
  console.log(typeof said === "string" ? said : JSON.stringify(said));
} else {
  tick(told.wake ?? []);
  tellNeeds();
  tellGoing();
  outside();
  tellNeeds();
  tellGoing();
}
