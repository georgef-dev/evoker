// What the cards and the page know, kept current.
//
// A list of Evoker's is read in pages of a hundred, newest first. What is settled does not change any more, so an older
// page is read once, and only one with something unsettled in it is kept live. That stays quick after a year of work.
const watchList = (list, fields, settled, shown, failed) => {
  const known = new Map();
  const live = new Map();
  let ready = false;
  const query = `query($after: ID) { page: ${list}(first: 100, after: $after) { nodes { ${fields} } next } }`;
  const tell = () => { if (ready) shown([...known.values()].sort((a, b) => Number(b.id) - Number(a.id))); };
  const take = (after, { nodes, next }) => {
    const [low, high] = [next ? Number(next) : 0, after ? Number(after) : Infinity];
    const there = new Set(nodes.filter(Boolean).map((n) => n.id));
    for (const id of known.keys()) if (Number(id) >= low && Number(id) < high && !there.has(id)) known.delete(id);
    for (const n of nodes) if (n) known.set(n.id, n);
  };
  const older = async (after) => {
    while (after) {
      const { page } = await evoker.ask(query, { after });
      const met = page.nodes.some((n) => n && known.has(n.id));
      take(after, page);
      const from = after;
      if (page.nodes.some((n) => n && !settled(n)) && !live.has(from)) live.set(from, evoker.live(query, { after: from }, (again) => {
        take(from, again.page);
        if (again.page.nodes.every((n) => !n || settled(n))) { live.get(from)?.(); live.delete(from); }
        tell();
      }, failed));
      if (met) return;
      after = page.next;
    }
  };
  evoker.live(query, { after: null }, async ({ page }) => {
    try {
      const met = page.nodes.some((n) => n && known.has(n.id));
      take(null, page);
      if (page.next && !met) await older(page.next);
      ready = true;
      tell();
    } catch (error) { failed(error); }
  }, failed);
};

const settledWork = (w) => figures.ended(w);
// `needs` names the lists that must be there before anything is shown. `render` gets them, again when something changed.
const watch = (needs, render) => {
  const have = { projects: null, objectives: [], runs: [], features: [], ends: null, choices: null, why: {}, wrong: null };
  const missing = new Set();
  const started = new Set();
  let due = 0;
  // Not with the next picture on the screen: a card that is out of sight gets none, and its height would be wrong.
  const draw = () => { clearTimeout(due); due = setTimeout(() => { if (!missing.size || have.wrong) render(have); }); };
  const failed = (error) => { have.wrong = error.message; draw(); };
  const list = (name, ...rest) => watchList(...rest, (all) => { have[name] = all; have.wrong = null; missing.delete(name); draw(); }, failed);
  // What is read can grow, when a card gets another chart. Each is read once.
  const need = (names) => {
  const fresh = names.filter((name) => !started.has(name));
  for (const name of fresh) { started.add(name); missing.add(name); }
  const wanted = (name) => fresh.includes(name);
  if (wanted("glance")) {
    // Since 0.1.6 Evoker has one list of all that waits, and not only of questions.
    const waits = typeof evoker.openNeeds === "function" ? "needs { id }" : "questions(first: 50) { nodes { id answer } }";
    evoker.live(`{ agents(first: 50) { nodes { id spentWeekCents } } ${waits} }`, {}, (got) => { have.glance = got; have.wrong = null; missing.delete("glance"); draw(); }, failed);
  }
  if (wanted("work")) list("work", "allWork", "id title state may waitsFor by spentCents createdAt startedAt endedAt agent { id name } repository { id name } partOf { id } reviews { id } continues { id }", settledWork);
  if (wanted("models")) list("models", "formalModels", "id seconds checkedAt work { id }", () => false);
  if (wanted("questions")) list("questions", "questions", "id text createdAt answeredAt work { id title state endedAt }", (q) => q.answeredAt !== null);

  // Another add-on may not be there, or be taken away later. That must not stop the rest.
  const other = async (name, type, title, lists) => {
    if (!wanted(name)) return;
    const without = (why) => { have.why[name] = why; for (const [key] of lists) have[key] = key === name || key === "choices" ? null : []; missing.delete(name); draw(); };
    try {
      const { it } = await evoker.ask(`{ it: __type(name: "${type}") { name } }`);
      if (!it) return without(`The add-on ${title} is not installed.`);
      const left = new Set(lists.map(([key]) => key));
      for (const [key, query, fields] of lists)
        watchList(query, fields, () => false, (all) => { have[key] = all; left.delete(key); if (!left.size) { delete have.why[name]; missing.delete(name); draw(); } }, (error) => without(`The add-on ${title} cannot be read: ${error.message}`));
    } catch (error) { without(`The add-on ${title} cannot be read: ${error.message}`); }
  };
  void other("projects", "projects_Project", "Projects", [
    ["projects", "projects_projects", "id name removed repository { id }"],
    ["objectives", "projects_objectives", "id project { id }"],
    ["runs", "projects_runs", "id objective { id } leading { id }"],
    ["features", "projects_features", "id objective { id } work { id }"],
  ]);
  void other("ends", "looseends_End", "Loose ends", [
    ["ends", "looseends_ends", "id project repository { id name } saidAt sources"],
    ["choices", "looseends_choices", "id state at end { id }"],
  ]);
  };
  need(needs);
  // Waits grow and days end also when nothing happens.
  setInterval(draw, 60000);
  return { need, draw };
};
