// Evoker wakes this when something happened. It looks at how everything stands and does what is left to do, so
// being told the same twice changes nothing.
//
// What keeps reading from costing twice, also after a crash halfway:
// - A batch of reports is stored before its work is started, and the work has a name made of the batch (`once`).
// - There is one batch at a time.
// - A report that was handed in is stored as read, and is never put in a batch again.
// What keeps the daily limit: a batch may cost at most what is left of the day, and Evoker holds the work to that.
import { readFileSync } from "node:fs";
import "./shared.js";
import { readAsk } from "./asks.mjs";
import { all, ask, put } from "./store.mjs";

const { KINDS, ended, groupOf, stand, closed } = globalThis.loose;

const REPORTS = 10; // The most reports in one batch,
const LETTERS = 32000; // and the most text.
const LEAST = 25; // With less than this left of the day's cents, a batch would likely stop halfway.
const TRIES = 3; // How often a report is tried before it is left alone.
const MOST = 4; // Loose ends of one report.
const MINUTE = 60000;

const now = () => new Date().toISOString();

// ---- What there is

const DEFAULTS = { limitCents: 200, zone: null, reader: null, checks: false, quietMinutes: 30, retry: null };
const settings = { ...DEFAULTS, ...Object.fromEntries(Object.entries(all("looseends_settingss", "id limitCents zone reader { id } checks quietMinutes retry")[0] ?? {}).filter(([, v]) => v !== null)) };

const hasProjects = Boolean(ask('{ it: __type(name: "projects_Project") { name } }').it);
const projects = hasProjects ? all("projects_projects", "id name removed repository { id }") : null;
const ABOUT = `about { __typename ... on looseends_End { id } ${hasProjects ? "... on projects_Project { id }" : ""} }`;
const REPORT = `id title state endedAt partOf { id } reviews { id } repository { id name } ${ABOUT}`;

const ends = all("looseends_ends", "id text kind matters project repository { id name } sources saidAt settledBy { id } settledWords");
const choices = all("looseends_choices", "id state against end { id } work { id state }");
const reads = all("looseends_reads", `id state did tries at work { ${REPORT} }`).filter((r) => r.work);
const batches = all("looseends_batchs", "id reports day state noted endedAt work { id state spentCents limitCents }");

const readOf = (id) => reads.find((r) => r.work.id === String(id));
const handled = (id) => ["read", "left"].includes(readOf(id)?.state);

// What a report is about, for its group: a project, a loose end that a fix was for, or only a repository.
const placeOf = (work) => {
  const { about, repository } = work;
  if (about?.__typename === "projects_Project") return { project: about.id, repository };
  if (about?.__typename === "looseends_End") {
    const end = ends.find((e) => e.id === about.id);
    if (end) return { project: end.project, repository: end.repository ?? repository };
  }
  return { project: null, repository };
};
const group = (thing) => groupOf(thing, projects);

// ---- The day, where the person is

const dayOf = (time) => {
  const show = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(time);
  try { return show(settings.zone ?? undefined); } catch { return show(undefined); }
};
const tomorrow = () => {
  const today = dayOf(Date.now());
  let at = Math.ceil(Date.now() / (15 * MINUTE)) * 15 * MINUTE;
  while (dayOf(at) === today) at += 15 * MINUTE;
  return at + MINUTE;
};
const wake = (name, at) => ask("mutation($name: String!, $at: Time!) { wakeAt(name: $name, at: $at) }", { name, at: new Date(at).toISOString() });

// ---- Reading

// The work of finished reports, without the small reviews, parts that somebody else's report already tells of,
// and the reading itself.
const readable = () => all("allWork", REPORT).filter((w) => w.state === "DONE" && !w.reviews && !w.partOf && !/^Review:/i.test(w.title)
  && (settings.checks || !/^Check:/i.test(w.title)) && w.about?.__typename !== "looseends_Batch");

const textOf = (id) => {
  const { it } = ask("query($id: ID!) { it: work(id: $id) { answer proof { nodes { claim how } } } }", { id });
  return { answer: it.answer?.trim() ?? "", unproven: (it.proof?.nodes ?? []).filter((p) => p.how === "NONE").map((p) => p.claim) };
};

const reader = () => {
  const agents = all("agents", "id model retired pausedUntil").filter((a) => !a.retired);
  if (settings.reader) return agents.find((a) => a.id === settings.reader.id) ?? null;
  const sonnets = agents.filter((a) => /sonnet/i.test(a.model)).sort((a, b) => Number(a.id) - Number(b.id));
  return sonnets.find((a) => !a.pausedUntil) ?? sonnets[0] ?? null;
};

const line = (e) => `[${e.id}] ${group(e).name} · ${KINDS[e.kind]} · ${e.text} (last said ${e.saidAt.slice(0, 16)})`;

const askFor = (reports) => {
  const full = reports.map((w) => ({ ...w, ...textOf(w.id), group: group(placeOf(w)).name })).sort((a, b) => Date.parse(a.endedAt) - Date.parse(b.endedAt));
  const keys = new Set(reports.map((w) => group(placeOf(w)).key));
  const here = ends.filter((e) => keys.has(group(e).key));
  const isClosed = (e) => closed(stand(e, choices).state);
  const later = reads.filter((r) => r.state === "read" && r.did && keys.has(group(placeOf(r.work)).key) && Date.parse(r.work.endedAt) > Date.parse(full[0].endedAt))
    .sort((a, b) => Date.parse(a.work.endedAt) - Date.parse(b.work.endedAt)).slice(-60);
  return readAsk({
    groups: [...new Set(full.map((r) => r.group))], reports: full,
    open: here.filter((e) => !isClosed(e)).slice(0, 80).map(line),
    settled: here.filter(isClosed).slice(0, 80).map(line),
    later: later.map((r) => `- ${r.work.endedAt.slice(0, 16)} · ${group(placeOf(r.work)).name} · "${r.work.title}": ${r.did}`),
  });
};

// Starts the work of a batch that is stored. Asked again with the same batch, Evoker gives the same work.
const begin = (batch, works, limitCents, agent) => {
  const { it } = ask("mutation($input: StartWork!) { it: startWork(input: $input) { id state spentCents limitCents } }", { input: {
    title: `Read ${works.length} ${works.length === 1 ? "report" : "reports"} for loose ends`, ask: askFor(works), may: "READ", limitCents,
    agent: agent.id, about: { type: "looseends_Batch", id: batch.id }, once: `read-${batch.id}`,
  } });
  put("Batch", batch, { work: it, state: "reading" });
  // It ended while nobody listened, so nothing will wake the program for it.
  if (ended(it)) wake("look-again", Date.now() + 1000);
};

const spentOn = (day) => batches.filter((b) => b.day === day).reduce((sum, b) => sum + (b.work?.spentCents ?? 0), 0);

// A batch that ended. What it did not hand in is tried again, unless it got nowhere too often.
const finish = (batch) => {
  if (!batch.noted) for (const id of batch.reports.filter((x) => !handled(x))) {
    const read = readOf(id) ?? { work: { id: String(id) }, state: "tried", did: null, tries: 0 };
    const isNew = !read.id;
    put("Read", read, { tries: read.tries + 1, state: read.tries + 1 >= TRIES ? "left" : "tried", at: now() });
    if (isNew) reads.push(read);
  }
  put("Batch", batch, { state: "ended", endedAt: now() });
};

const tick = () => {
  let active = batches.find((b) => b.state !== "ended");
  if (active?.work && ended(active.work)) { finish(active); active = null; }

  // The person wants those tried again that were left alone.
  if (settings.retry) for (const r of reads.filter((x) => x.state === "left" && Date.parse(x.at) < Date.parse(settings.retry))) put("Read", r, { state: "tried", tries: 0, at: now() });

  const works = readable();
  const waiting = works.filter((w) => !handled(w.id)).sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
  const today = dayOf(Date.now());
  const left = settings.limitCents - spentOn(today);
  const say = (state, nextAt = null) => {
    const count = (s) => works.filter((w) => readOf(w.id)?.state === s).length;
    const status = { read: count("read"), unread: works.filter((w) => !handled(w.id)).length, gaveUp: count("left"), state,
      spentToday: spentOn(today), spentInAll: batches.reduce((sum, b) => sum + (b.work?.spentCents ?? 0), 0), nextAt: nextAt && new Date(nextAt).toISOString() };
    const [was] = all("looseends_statuss", "id read unread gaveUp state spentToday spentInAll nextAt");
    if (!was || Object.keys(status).some((k) => (k === "nextAt" ? Date.parse(was[k] ?? 0) !== Date.parse(status[k] ?? 0) : was[k] !== status[k]))) put("Status", { id: was?.id }, status);
    if (nextAt) wake("go-on", nextAt);
  };

  if (active?.work) return say("reading");
  // Stored, but its work was never heard of: the program was stopped in between.
  if (!active && !waiting.length) return say("done");
  if (settings.limitCents <= 0) return say("off");
  const agent = reader();
  if (!agent) return say("nobody");
  if (active) {
    begin(active, active.reports.map((id) => works.find((w) => w.id === String(id))).filter(Boolean), Math.max(left, 1), agent);
    return say("reading");
  }
  if (left < Math.min(LEAST, settings.limitCents)) return say("limit", tomorrow());

  // After a batch that got nowhere, not again at once: something may be wrong that time will heal. When the person
  // stopped it, it waits for the next day.
  const [last] = batches;
  if (last && !last.noted && last.endedAt && !(settings.retry && Date.parse(settings.retry) > Date.parse(last.endedAt))) {
    if (last.work?.state === "STOPPED" && last.day === today) return say("stopped", tomorrow());
    const from = Date.parse(last.endedAt) + 2 * settings.quietMinutes * MINUTE;
    if (from > Date.now()) return say("trouble", from);
  }
  // New reports wait a little, as reading a few together costs less and later ones often settle earlier ones.
  const from = Math.min(...waiting.map((w) => Date.parse(w.endedAt))) + settings.quietMinutes * MINUTE;
  if (waiting.length < 6 && from > Date.now()) return say("soon", from);

  const again = waiting.some((w) => readOf(w.id)?.tries);
  const chosen = [];
  let letters = 0;
  for (const w of waiting) {
    const { answer, unproven } = textOf(w.id);
    if (!answer && !unproven.length) { reads.push(put("Read", { work: w, state: "read", did: null, tries: 0, at: now(), ...(readOf(w.id) && { id: readOf(w.id).id }) })); continue; }
    letters += answer.length;
    if (chosen.length && (letters > LETTERS || chosen.length >= (again ? 1 : REPORTS))) break;
    chosen.push(w);
  }
  if (!chosen.length) return say("done");
  const batch = put("Batch", { reports: chosen.map((w) => w.id), day: today, state: "planned", noted: 0 });
  begin(batch, chosen, left, agent);
  batches.unshift(batch);
  say("reading");
};

// ---- What the agent that reads hands in

const plain = (text) => String(text).toLowerCase().replace(/[*_`#>|“”"'’‘]/g, "").replace(/[‐-―]/g, "-").replace(/\s+/g, " ").trim();
const SMALL = new Set("a an and are as at be been by can for from has have in is it its no not of on or that the this to was with yet you your".split(" "));
const words = (text) => new Set(plain(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w && !SMALL.has(w)));
const alike = (a, b) => {
  const [x, y] = [words(a), words(b)];
  const both = [...x].filter((w) => y.has(w)).length;
  return both >= 3 && both / (x.size + y.size - both) >= 0.6;
};
const refuse = (why) => { console.error(why); process.exit(1); };
const asList = (value, name) => {
  let list = value ?? [];
  if (typeof list === "string") try { list = JSON.parse(list || "[]"); } catch { refuse(`${name} is not a list.`); }
  if (!Array.isArray(list) || list.some((x) => !x || typeof x !== "object")) refuse(`${name} must be a list of things with fields.`);
  return list;
};

const note = ({ report, finished, loose, settles }, workId) => {
  const batch = workId && batches.find((b) => b.work?.id === String(workId));
  if (!batch) refuse("Only the work that reads reports for Loose ends can use this.");
  const id = String(report);
  if (!batch.reports.map(String).includes(id)) refuse(`Report ${id} is not one of yours. Yours are ${batch.reports.join(", ")}.`);
  if (readOf(id)?.state === "read") return console.log("That report was handed in already. Nothing changed.");

  const { work } = ask(`query($id: ID!) { work(id: $id) { ${REPORT} } }`, { id });
  const { answer, unproven } = textOf(id);
  const paragraphs = [answer, ...unproven].map(plain);
  const said = (quote) => plain(quote ?? "").length >= 10 && paragraphs.some((p) => p.includes(plain(quote)));
  const place = placeOf(work);
  const { key } = group(place);
  const known = (n) => ends.find((e) => e.id === String(n) && group(e).key === key);

  // Everything is checked before anything is stored.
  const found = asList(loose, "loose");
  if (found.length > MOST) refuse(`That are ${found.length} loose ends. Keep the ${MOST} that matter most.`);
  for (const l of found) {
    if (typeof l.quote !== "string" || !said(l.quote)) refuse(`These words are not in report ${id}: "${l.quote}". Copy them exactly, from one paragraph, or leave this loose end out.`);
    if (l.same !== undefined && l.same !== null && l.same !== "") { if (!known(l.same)) refuse(`There is no loose end ${l.same} for this project. Leave "same" out if it is a new one.`); continue; }
    if (typeof l.text !== "string" || !l.text.trim()) refuse("Each loose end needs a text.");
    if (l.text.trim().length > 180) refuse(`This is too long, say it in 140 characters: "${l.text}"`);
    if (!KINDS[l.kind]) refuse(`kind must be before, you or gap, not "${l.kind}".`);
  }
  const over = asList(settles, "settles");
  for (const s of over) {
    if (!known(s.item)) refuse(`There is no loose end ${s.item} for this project.`);
    if (typeof s.quote !== "string" || !said(s.quote)) refuse(`These words are not in report ${id}: "${s.quote}". Copy them exactly, or leave it out.`);
  }

  const told = [];
  for (const l of found) {
    const source = { work: id, title: work.title, quote: l.quote.trim(), at: work.endedAt };
    // The agent says which are the same. Those it missed are found by their words, also among what the person settled.
    const same = l.same ? known(l.same) : ends.find((e) => group(e).key === key && (alike(e.text, l.text) || e.sources.some((s) => plain(s.quote) === plain(l.quote))));
    if (same) {
      const newest = Date.parse(work.endedAt) >= Date.parse(same.saidAt);
      // Said again after something seemed to settle it: then it did not.
      const still = newest && same.settledBy && same.settledBy.id !== id;
      put("End", same, {
        sources: [...same.sources.filter((s) => String(s.work) !== id), source].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
        saidAt: newest ? work.endedAt : same.saidAt, ...(still && { settledBy: null, settledWords: null }),
      });
      told.push(`"${l.text ?? same.text}" is number ${same.id}, which was there`);
    } else {
      const end = put("End", { text: l.text.trim(), kind: l.kind, matters: Math.min(3, Math.max(1, Math.round(Number(l.matters)) || 1)),
        project: place.project, repository: place.repository, sources: [source], saidAt: work.endedAt });
      ends.push(end);
      told.push(`"${end.text}" is number ${end.id}`);
    }
  }
  for (const s of over) {
    const end = known(s.item);
    // Only something later than the last report that called it loose can settle it.
    if (Date.parse(work.endedAt) <= Date.parse(end.saidAt) || end.sources.some((x) => String(x.work) === id)) { told.push(`${end.id} was said to be loose later or in this report, so it stays`); continue; }
    put("End", end, { settledBy: { id }, settledWords: s.quote.trim() });
    told.push(`${end.id} will be suggested as settled`);
  }
  put("Read", { ...(readOf(id) ?? { tries: 0 }), work: { id }, state: "read", did: String(finished).replace(/\s+/g, " ").trim().slice(0, 240), at: now() });
  put("Batch", batch, { noted: batch.noted + 1 });
  console.log(told.length ? `Noted. ${told.join(". ")}.` : "Noted, nothing loose.");
};

const told = JSON.parse(readFileSync(0, "utf8"));
if (told.ability === "note") note(told.input, told.work); else if (told.ability) refuse("There is no such ability."); else tick();
