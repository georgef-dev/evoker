// All the counting, and nothing about how it looks. A plain script, so that the pages and the tests load the same.
// Days are those of the calendar where the person is: a day starts at midnight on their clock, also when the clock changes.
globalThis.figures = (() => {
  const time = (at) => (at === null || at === undefined ? null : Date.parse(at));
  const dayOf = (at) => { const d = new Date(at); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const later = (day, n) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
  const daysBetween = (a, b) => Math.round((dayOf(b) - dayOf(a)) / 86400000);
  const ended = ({ state }) => ["DONE", "FAILED", "STOPPED"].includes(state);

  // ---- The days that are shown. `to` is the midnight after the last one.
  // Of a long stretch, what lies before the first record is left out, but a week is always shown.
  const range = ({ days, from, to }, now, first) => {
    const today = dayOf(now);
    if (from && to) {
      const [a, b] = [dayOf(from), dayOf(to)].sort((x, y) => x - y);
      const last = b > today ? today : b;
      return { from: a > last ? last : a, to: later(last, 1) };
    }
    const least = later(today, -6);
    const begun = first === null ? least : dayOf(first);
    const asked = days ? later(today, 1 - days) : new Date(Math.min(begun, least));
    return { from: asked < least ? new Date(Math.max(asked, Math.min(begun, least))) : asked, to: later(today, 1) };
  };
  // One for each day, or for each week when it is long. A week starts on a Monday; the first may be cut short.
  const buckets = ({ from, to }) => {
    const weeks = daysBetween(from, to) > 35;
    const list = [];
    for (let at = from; at < to;) {
      const next = weeks ? later(at, 7 - ((at.getDay() + 6) % 7)) : later(at, 1);
      list.push({ from: at, to: next < to ? next : to, week: weeks });
      at = next;
    }
    return list;
  };
  const inside = (at, { from, to }) => at !== null && at >= +from && at < +to;
  const bucketAt = (list, at) => list.findIndex((b) => inside(at, b));

  // ---- What belongs to which project: what Projects itself says, then what it is a part of, then the project that has
  // its repository. Without Projects (null) the repositories are the groups. What belongs to none has a place of its own.
  const NONE = "none";
  const grouping = ({ work, projects, objectives = [], runs = [], features = [] }) => {
    const byId = new Map(work.map((w) => [w.id, w]));
    const said = new Map();
    const projectOf = new Map(objectives.map((o) => [o.id, o.project?.id]));
    for (const r of runs) for (const w of r.leading ?? []) said.set(w.id, projectOf.get(r.objective?.id));
    for (const f of features) if (f.work) said.set(f.work.id, projectOf.get(f.objective?.id));
    const names = new Map([[NONE, projects ? "No project" : "No repository"]]);
    for (const p of projects ?? []) names.set(`p${p.id}`, p.removed ? `${p.name} (removed)` : p.name);
    const gone = new Set((projects ?? []).filter((p) => p.removed).map((p) => `p${p.id}`));
    // One repository can serve several projects. Then only what Projects says counts, and no guess is made.
    const having = (repository) => {
      const its = projects.filter((p) => p.repository?.id === repository.id);
      const live = its.filter((p) => !p.removed);
      return live.length === 1 ? live[0] : live.length ? null : its.length === 1 ? its[0] : null;
    };
    const byRepository = (repository) => {
      if (!repository) return NONE;
      if (!projects) { names.set(`r${repository.id}`, repository.name); return `r${repository.id}`; }
      const p = having(repository);
      return p ? `p${p.id}` : NONE;
    };
    const found = new Map();
    const of = (id, deep = 0) => {
      if (found.has(id)) return found.get(id);
      const w = byId.get(id);
      if (!w) return NONE;
      const its = said.get(id);
      let key = its && names.has(`p${its}`) ? `p${its}` : null;
      if (!key && w.partOf && byId.has(w.partOf.id) && deep < 20) key = of(w.partOf.id, deep + 1);
      if (!key || key === NONE) key = byRepository(w.repository);
      found.set(id, key);
      return key;
    };
    // A loose end goes where the add-on Loose ends puts it, so that both show the same: the project it names, else the
    // oldest one that has its repository. A removed project holds none.
    const ofEnd = (end) => {
      if (!projects) return byRepository(end.repository);
      const live = projects.filter((p) => !p.removed);
      const p = live.find((x) => x.id === String(end.project ?? ""))
        ?? live.filter((x) => end.repository && x.repository?.id === end.repository.id).sort((x, y) => Number(x.id) - Number(y.id))[0];
      return p ? `p${p.id}` : NONE;
    };
    for (const w of work) of(w.id);
    return { of, ofEnd, names, gone };
  };

  // ---- Money. What Evoker says a piece of work cost has its parts in it, its reviews too. So each is counted for what it
  // cost itself, and the parts for themselves.
  const ownCents = (work) => {
    const own = new Map(work.map((w) => [w.id, w.spentCents]));
    for (const w of work) if (w.partOf && own.has(w.partOf.id)) own.set(w.partOf.id, own.get(w.partOf.id) - w.spentCents);
    for (const [id, cents] of own) if (cents < 0) own.set(id, 0);
    return own;
  };
  // Evoker tells one sum for each piece of work, and not when it was spent. It counts on the day the work began.
  const began = (w) => time(w.startedAt ?? w.createdAt);

  const KINDS = { build: "Building", review: "Reviews", check: "Final checks", plan: "Planning", other: "Other" };
  // Evoker says itself what is a review, and what may change something. Projects says which work led an objective: that is
  // its planning and its final checks, and only which of the two it is, is in the title that Projects gave it.
  const kinds = ({ work, runs = [], features = [] }) => {
    const leads = new Set(runs.flatMap((r) => (r.leading ?? []).map((w) => w.id)));
    const built = new Set(features.map((f) => f.work?.id));
    const map = new Map();
    for (const w of work) {
      const led = leads.has(w.id) || (w.by === "add-on:projects" && w.may === "READ" && !built.has(w.id) && /^(Plan|More|Check): /.test(w.title));
      map.set(w.id, w.reviews ? "review" : led ? (/^Check: /.test(w.title) ? "check" : "plan") : w.may === "CHANGE" || built.has(w.id) ? "build" : "other");
    }
    return map;
  };

  // `project` is nothing for all of them, one key, or the keys of several.
  const passes = (project, key) => !project || (Array.isArray(project) ? !project.length || project.includes(key) : project === key);

  const money = ({ work, groups, project, over }) => {
    const own = ownCents(work);
    const list = buckets(over).map((b) => ({ ...b, by: {}, total: 0 }));
    const by = {};
    let total = 0;
    for (const w of work) {
      const cents = own.get(w.id);
      const key = groups.of(w.id);
      const at = cents && passes(project, key) ? bucketAt(list, began(w)) : -1;
      if (at < 0) continue;
      list[at].by[key] = (list[at].by[key] ?? 0) + cents;
      list[at].total += cents;
      by[key] = (by[key] ?? 0) + cents;
      total += cents;
    }
    return { buckets: list, by, total };
  };

  const byKind = ({ work, groups, kindOf, project, over }) => {
    const own = ownCents(work);
    const by = Object.fromEntries(Object.keys(KINDS).map((k) => [k, { cents: 0, count: 0 }]));
    let total = 0;
    for (const w of work) {
      if (!inside(began(w), over) || !passes(project, groups.of(w.id))) continue;
      const kind = by[kindOf.get(w.id)];
      kind.cents += own.get(w.id);
      kind.count += 1;
      total += own.get(w.id);
    }
    return { by, total };
  };

  // ---- Waiting for the person: a question of work that stands still until it is answered. One nobody answered waits until
  // now, or until its work ended without it. A wait over midnight is shared between the days.
  const waits = ({ work, questions, groups, project, over, now }) => {
    const byId = new Map(work.map((w) => [w.id, w]));
    const list = buckets(over).map((b) => ({ ...b, ms: 0 }));
    const found = [];
    let others = 0;
    for (const q of questions) {
      const from = time(q.createdAt);
      if (!q.work) { if (inside(from, over)) others += 1; continue; }
      const its = byId.get(q.work.id) ?? q.work;
      if (!passes(project, groups.of(q.work.id))) continue;
      const answered = time(q.answeredAt);
      const open = answered === null && !ended(its);
      const to = Math.max(from, answered ?? (open ? +now : time(its.endedAt) ?? from));
      if (to < +over.from || from >= +over.to) continue;
      for (const b of list) b.ms += Math.max(0, Math.min(to, +b.to) - Math.max(from, +b.from));
      found.push({ id: q.id, work: its, text: q.text, from, to, ms: to - from, open });
    }
    found.sort((a, b) => b.ms - a.ms);
    return { buckets: list, list: found, ms: list.reduce((sum, b) => sum + b.ms, 0), open: found.filter((w) => w.open).length, others };
  };

  // ---- Right the first time. Two reviewers that look at the same change are one round, so what counts is how often the
  // same agent looked. A review that broke off said nothing. Work counts on the day it was done, not while it goes on.
  const reviews = ({ work, groups, project, over }) => {
    const looks = new Map();
    for (const w of work) if (w.reviews && w.state === "DONE") {
      const by = looks.get(w.reviews.id) ?? looks.set(w.reviews.id, new Map()).get(w.reviews.id);
      by.set(w.agent?.id ?? "", (by.get(w.agent?.id ?? "") ?? 0) + 1);
    }
    const list = buckets(over).map((b) => ({ ...b, first: 0, again: 0 }));
    const again = [];
    let first = 0;
    for (const w of work) {
      if (!looks.has(w.id) || w.state !== "DONE" || !passes(project, groups.of(w.id))) continue;
      const at = bucketAt(list, time(w.endedAt));
      if (at < 0) continue;
      const rounds = Math.max(...looks.get(w.id).values());
      if (rounds > 1) { list[at].again += 1; again.push({ work: w, rounds }); } else { list[at].first += 1; first += 1; }
    }
    again.sort((a, b) => b.rounds - a.rounds || Number(b.work.id) - Number(a.work.id));
    return { buckets: list, first, again, total: first + again.length };
  };

  // ---- Loose ends. One is new when a report first said it, and closed when the person said "Done" or "Doesn't matter".
  // Put back, it is open again.
  const ends = ({ ends: all, choices, groups, project, over, now }) => {
    const byEnd = new Map();
    for (const c of choices) if (c.end) (byEnd.get(c.end.id) ?? byEnd.set(c.end.id, []).get(c.end.id)).push(c);
    const events = [];
    for (const e of all) {
      if (!passes(project, groups.ofEnd(e))) continue;
      const said = Array.isArray(e.sources) ? e.sources.map((s) => time(s?.at)).filter(Number.isFinite) : [];
      const first = Math.min(time(e.saidAt), ...said);
      events.push({ at: first, change: 1 });
      let closed = false;
      for (const c of (byEnd.get(e.id) ?? []).sort((a, b) => Number(a.id) - Number(b.id))) {
        const closes = c.state === "done" || c.state === "never";
        if (closes === closed) continue;
        closed = closes;
        events.push({ at: Math.max(first, time(c.at)), change: closes ? -1 : 1 });
      }
    }
    const until = (at) => events.reduce((sum, e) => (e.at < at ? sum + e.change : sum), 0);
    const list = buckets(over).map((b) => {
      const its = events.filter((e) => inside(e.at, b));
      return { ...b, fresh: its.filter((e) => e.change > 0).length, closed: its.filter((e) => e.change < 0).length, open: until(+b.to) };
    });
    const sum = (name) => list.reduce((n, b) => n + b[name], 0);
    return { buckets: list, open: until(Math.min(+over.to, +now + 1)), fresh: sum("fresh"), closed: sum("closed"), any: events.length > 0 };
  };

  // The first thing there is a record of.
  const firstOf = (...lists) => {
    const all = lists.flat().map((x) => time(x.createdAt)).filter(Number.isFinite);
    return all.length ? all.reduce((a, b) => Math.min(a, b)) : null;
  };

  return { KINDS, NONE, passes, range, buckets, dayOf, later, daysBetween, ended, grouping, ownCents, kinds, money, byKind, waits, reviews, ends, firstOf };
})();
