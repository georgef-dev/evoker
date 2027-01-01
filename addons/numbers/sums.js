// Sorts the time of each task into kinds and adds it up. No page, no network: tests run it in node.
//
// Evoker keeps no steps or tool calls. What it keeps, and all that is used here: when a task was created,
// started and ended, its questions, its parts and reviews, and the last run of each formal model.
(function (root) {
  const KINDS = [
    { key: "build", group: "work", name: "Building", includes: "Tasks that may change a repository. Coding, tests, builds, reading, thinking and writing models are all in here: Evoker does not record which." },
    { key: "review", group: "work", name: "Reviews", includes: "Tasks that review another task's change, with whatever tests they ran." },
    { key: "plan", group: "work", name: "Planning and checking", includes: "Other tasks that may not change anything: planning, final checks, looking things up." },
    { key: "check", group: "work", name: "Formal model checks", includes: "Evoker running a formal model. Only the last run of each model is kept, so more was really spent. Writing models is in the other kinds." },
    { key: "you", group: "wait", name: "Waiting for you", includes: "A task had asked you something and had no answer yet, or a finished change waits for your yes." },
    { key: "other", group: "wait", name: "Waiting for other work", includes: "A task waited for earlier work, or is done and waits to go in." },
    { key: "queue", group: "wait", name: "Waiting to start", includes: "From asked to started: no free agent, or an account at its limit." },
    { key: "unknown", group: "unknown", name: "Not known", includes: "An unfinished task that is paused. Evoker does not say since when." },
  ];
  const ENDED = new Set(["DONE", "FAILED", "STOPPED"]);
  const WORKING = new Set(["build", "review", "plan", "check"]);

  const at = (text) => (text ? Date.parse(text) : NaN);
  const known = (n) => Number.isFinite(n);

  /** The spans, each cut to [from, to]. */
  const cut = (spans, from, to) => spans.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a);

  /**
   * One task as stretches that do not overlap: [{ from, to, kind }]. `parts` is a stretch spent waiting for
   * the task's own parts, which count that time themselves.
   */
  function stretches(work, { questions, checks, parts, earlier }, now) {
    const open = !ENDED.has(work.state);
    const created = at(work.createdAt);
    const end = known(at(work.endedAt)) ? at(work.endedAt) : open ? now : NaN;
    if (!known(created) || !known(end)) return { missing: true, stretches: [] };
    let start = at(work.startedAt);
    // A task that runs or ran has a start. Without one there is no telling waiting from work.
    if (!known(start) && (work.state === "DONE" || (open && work.state !== "WAITING" && work.state !== "ASKING")))
      return { missing: true, stretches: [] };
    if (!known(start)) start = end;
    start = Math.min(Math.max(start, created), end);

    const asked = questions.map((q) => [at(q.createdAt), known(at(q.answeredAt)) ? at(q.answeredAt) : end]);
    const checked = checks.map((c) => [at(c.checkedAt) - c.seconds * 1000, at(c.checkedAt)]).filter(([a, b]) => known(a) && known(b));
    const inParts = parts.map((p) => [at(p.createdAt), known(at(p.endedAt)) ? at(p.endedAt) : ENDED.has(p.state) ? NaN : now]).filter(([a, b]) => known(a) && known(b));
    const before = earlier && known(at(earlier.createdAt)) ? [[at(earlier.createdAt), known(at(earlier.endedAt)) ? at(earlier.endedAt) : ENDED.has(earlier.state) ? at(earlier.createdAt) : now]] : [];

    // Highest first: what a moment is, when it is several things.
    const layers = [
      ["check", cut(checked, start, end)],
      ["you", cut(asked, created, end)],
      ["parts", cut(inParts, start, end)],
      ["other", cut(before, created, start)],
      ["queue", cut([[created, start]], created, end)],
    ];

    // A task that is paused or held now: nobody says since when. Only what came after the last thing known.
    if (open && work.state !== "WORKING") {
      const busy = parts.some((p) => !ENDED.has(p.state)) || questions.some((q) => !q.answeredAt);
      if (!busy && known(at(work.startedAt))) {
        const events = [start, ...asked.map((s) => s[1]), ...inParts.map((s) => s[1]), ...checked.map((s) => s[1])].filter((t) => t < end);
        const held = work.waitsFor === "RELEASE" ? "you" : "other";
        layers.push([work.state === "HELD" ? held : "unknown", [[Math.max(...events, start), end]]]);
      }
    }
    const base = work.reviews ? "review" : work.may === "CHANGE" ? "build" : "plan";
    layers.push([base, cut([[start, end]], created, end)]);

    const marks = [...new Set(layers.flatMap(([, spans]) => spans.flat()))].sort((a, b) => a - b);
    const result = [];
    for (let i = 0; i + 1 < marks.length; i++) {
      const from = marks[i];
      const to = marks[i + 1];
      const layer = layers.find(([, spans]) => spans.some(([a, b]) => a <= from && b >= to));
      if (!layer) continue;
      const last = result[result.length - 1];
      if (last && last.kind === layer[0] && last.to === from) last.to = to;
      else result.push({ from, to, kind: layer[0] });
    }
    return { missing: false, stretches: result };
  }

  /** Every task with its stretches, from what the API gives. */
  function tasks({ works, questions, models }, now) {
    const byId = new Map(works.map((w) => [w.id, w]));
    const group = (list, key) => {
      const map = new Map();
      for (const item of list) {
        const id = key(item);
        if (id != null) map.set(id, [...(map.get(id) ?? []), item]);
      }
      return map;
    };
    const asked = group(questions, (q) => q.work?.id);
    const checks = group(models, (m) => m.work?.id);
    const parts = group(works, (w) => w.partOf?.id);
    return works.map((work) => {
      const around = {
        questions: asked.get(work.id) ?? [],
        checks: checks.get(work.id) ?? [],
        parts: parts.get(work.id) ?? [],
        earlier: work.continues ? byId.get(work.continues.id) : undefined,
      };
      return { work, models: around.checks.length, ...stretches(work, around, now) };
    });
  }

  const zero = () => Object.fromEntries(KINDS.map((k) => [k.key, 0]));

  /**
   * The sums for the tasks that `belongs` says yes to, from `since` to `now`. Milliseconds.
   * `how` is "added": each task's own time, added up. Or "clock": each moment once, however many tasks ran.
   */
  function sum(all, { since = -Infinity, belongs = () => true, how = "added", now }) {
    const chosen = all.filter(({ work }) => belongs(work));
    const rows = [];
    let missing = 0;
    for (const task of chosen) {
      if (task.missing) {
        if (!(at(task.work.createdAt) < since)) missing++;
        continue;
      }
      const own = zero();
      let parts = 0;
      const spans = [];
      for (const s of task.stretches) {
        const from = Math.max(s.from, since);
        const to = Math.min(s.to, now);
        if (to <= from) continue;
        spans.push({ from, to, kind: s.kind });
        if (s.kind === "parts") parts += to - from;
        else own[s.kind] += to - from;
      }
      if (spans.length) rows.push({ work: task.work, models: task.models, own, parts, spans, total: Object.values(own).reduce((a, b) => a + b, 0) });
    }

    let kinds = zero();
    if (how === "clock") kinds = onTheClock(rows);
    else for (const row of rows) for (const key in kinds) kinds[key] += row.own[key];

    return {
      kinds,
      total: Object.values(kinds).reduce((a, b) => a + b, 0),
      parts: rows.reduce((a, row) => a + row.parts, 0),
      rows,
      missing,
      running: rows.filter((row) => !ENDED.has(row.work.state)).length,
    };
  }

  /**
   * Each moment once. While any agent is at work, the moment is work, shared equally between those at work.
   * Else it is the waiting that matters most: for you, to start, not known, for other work.
   */
  function onTheClock(rows) {
    const events = rows.flatMap((row) => row.spans.flatMap((s) => [[s.from, 1, s.kind], [s.to, -1, s.kind]]));
    events.sort((a, b) => a[0] - b[0]);
    const active = { ...zero(), parts: 0 };
    const kinds = zero();
    let last = 0;
    for (const [time, step, kind] of events) {
      const length = time - last;
      if (length > 0) {
        const busy = [...WORKING].reduce((a, key) => a + active[key], 0);
        if (busy) for (const key of WORKING) kinds[key] += (length * active[key]) / busy;
        else {
          const waiting = ["you", "queue", "unknown", "other"].find((key) => active[key]) ?? (active.parts ? "other" : null);
          if (waiting) kinds[waiting] += length;
        }
      }
      active[kind] += step;
      last = time;
    }
    return kinds;
  }

  /** "3 h 5 min", "25 min", "under 1 min". */
  function words(ms) {
    if (ms <= 0) return "0 min";
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return "under 1 min";
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours >= 100) return `${Math.round(minutes / 60)} h`;
    return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  }

  const api = { KINDS, WORKING, stretches, tasks, sum, words };
  root.Sums = api;
  if (typeof module !== "undefined") module.exports = api;
})(globalThis);
