// The setup of one card, in a window of Evoker over the screen it is on: which charts are on it, in what order, and the projects and
// days of each. Every choice is kept at once.
const setup = (slot) => {
  const leave = () => evoker.close();
  if (!/^[a-z0-9]{1,40}$/i.test(slot)) return leave();
  const nameOf = (chart) => (chart === "now" ? "At a glance" : CHARTS[chart].title);
  const button = (kind, text, does, aria) => {
    const b = make("button", kind, text);
    b.type = "button";
    if (aria) b.setAttribute("aria-label", aria);
    b.addEventListener("click", does);
    return b;
  };

  const box = make("main", "setup");
  const wrong = make("p", "wrong");
  wrong.setAttribute("role", "alert");
  const kept = make("span", "kept");
  kept.setAttribute("role", "status");
  const done = button("button solid", "Done", () => close());
  const form = make("div", "choices", make("p", "meta", "Loading…"));
  box.append(make("p", "meta", "Your other Pulse cards stay as they are."), form, wrong, make("div", "foot", kept, done));
  document.body.append(box);

  let set, rows, have;
  let queue = Promise.resolve();
  // One after another, so that a new card is stored once and then changed.
  const keep = () => {
    const now = JSON.parse(JSON.stringify(set));
    kept.textContent = "";
    queue = queue.then(async () => {
      set.id = await cards.save(slot, { ...now, id: set.id });
      wrong.textContent = "";
      kept.textContent = "Saved";
    }).catch((error) => { wrong.textContent = `Not saved: ${error.message} Try the choice again.`; });
    return queue;
  };
  let commitName = () => {};
  const close = async () => {
    done.disabled = true;
    commitName();
    await queue;
    leave();
  };

  const field = (text, control) => make("label", "field", make("span", "", text), control);
  const build = () => {
    const groups = figures.grouping(have);
    const what = have.projects ? "projects" : "repositories";
    const keys = [...groups.names].filter(([k]) => k !== figures.NONE && !groups.gone.has(k)).sort((a, b) => a[1].localeCompare(b[1]));
    keys.push([figures.NONE, groups.names.get(figures.NONE)]);

    const name = make("input");
    name.maxLength = 40;
    name.value = set.title;
    name.autocomplete = "off";
    commitName = () => { if (name.value.trim() !== set.title) { set.title = name.value.trim(); keep(); } };
    name.addEventListener("change", commitName);

    const items = make("div", "items");
    const adds = make("div", "adds");
    const full = make("p", "meta");
    const undo = make("p", "meta undo");
    undo.setAttribute("role", "status");
    const open = new Set(); // Items whose projects are unfolded.

    // One chart of the card. `i` is its place.
    const one = (item, i) => {
      const its = `${nameOf(item.chart)}, chart ${i + 1}`;
      const move = (by) => () => {
        set.items.splice(i, 1);
        set.items.splice(i + by, 0, item);
        draw(item, by < 0 ? "up" : "down");
        keep();
      };
      const up = button("button small up", "↑", move(-1), `Move up: ${its}`);
      const down = button("button small down", "↓", move(1), `Move down: ${its}`);
      up.disabled = i === 0;
      down.disabled = i === set.items.length - 1;
      const remove = button("button small remove", "✕", () => {
        set.items.splice(i, 1);
        draw(set.items[Math.min(i, set.items.length - 1)], "remove");
        undo.replaceChildren(`Removed “${nameOf(item.chart)}”. `, button("text-control", "Undo", () => { set.items.splice(i, 0, item); undo.replaceChildren(); draw(item, "remove"); keep(); }));
        keep();
      }, `Remove: ${its}`);
      const root = make("section", "one", make("div", "one-head", make("h3", "", nameOf(item.chart)), up, down, remove));
      root.setAttribute("aria-label", its);
      if (item.chart === "now") { root.append(make("p", "meta", "How things stand now. Nothing to choose.")); return root; }

      const period = make("select");
      period.append(...Object.entries(cards.PERIODS).map(([v, [t]]) => new Option(t, v)));
      period.value = item.period;
      period.addEventListener("change", () => { item.period = period.value; keep(); });

      const lost = cards.lost(item, groups);
      const tickBox = (text, checked) => { const c = make("input"); c.type = "checkbox"; c.checked = checked; return [c, make("label", "tick", c, make("span", "", text))]; };
      const [all, allRow] = tickBox(`All ${what}`, !item.projects.length);
      const boxes = keys.map(([key, text]) => { const [input, row] = tickBox(text, item.projects.some((p) => p.key === key)); return { key, name: text, input, row }; });
      const gone = make("p", "wrong", lost.length ? `${lost.map((p) => `“${p.name}”`).join(" and ")} ${lost.length > 1 ? "are" : "is"} not there any more. Choose again.` : "");
      gone.hidden = !lost.length;
      const summary = make("summary");
      const say = () => { summary.textContent = `${have.projects ? "Projects" : "Repositories"}: ${cards.words(item, groups).replace(/, [^,]*$/, "")}`; };
      const choose = () => {
        item.projects = boxes.filter((o) => o.input.checked).map(({ key, name: its }) => ({ key, name: its }));
        all.checked = !item.projects.length;
        gone.hidden = true;
        say();
        keep();
      };
      if (lost.length) all.checked = false;
      all.addEventListener("change", () => { for (const o of boxes) o.input.checked = false; choose(); });
      for (const o of boxes) o.input.addEventListener("change", choose);
      say();
      const projects = make("details", "", summary, gone, allRow, boxes.map((o) => o.row));
      projects.open = open.has(item) || lost.length > 0;
      projects.addEventListener("toggle", () => { if (projects.open) open.add(item); else open.delete(item); });
      root.append(field("Days", period), projects);
      return root;
    };

    // Everything that goes by which charts there are. The keyboard stays on `focus`'s button of the kind `kind`.
    const draw = (focus, kind) => {
      items.replaceChildren(...(set.items.length ? set.items.map(one) : [make("p", "meta", "No charts yet. Add the ones you want below.")]));
      const no = set.items.length >= cards.MOST;
      for (const b of adds.querySelectorAll("button")) b.disabled = no;
      full.textContent = `A card holds up to ${cards.MOST} charts${no ? ", and this one is full" : ""}. If they don’t all show, make the card bigger with the pencil, or scroll inside it.`;
      name.placeholder = set.items.length === 1 ? nameOf(set.items[0].chart) : "Pulse";
      if (!kind) return;
      const at = items.children[set.items.indexOf(focus)];
      const target = [at?.querySelector(`.${kind}`), at?.querySelector("button:not(:disabled)"), adds.querySelector("button")].find((b) => b && !b.disabled);
      target?.focus();
      at?.scrollIntoView({ block: "nearest" });
    };

    adds.append(...cards.CHARTS.map((chart) => button("button", `+ ${nameOf(chart)}`, () => {
      if (set.items.length >= cards.MOST) return;
      const item = cards.fresh(chart, set.items.filter((x) => x.chart !== "now").at(-1));
      set.items.push(item);
      undo.replaceChildren();
      draw(item, "up");
      keep();
    })));

    form.replaceChildren(field("Title (optional)", name), items, undo, make("div", "", make("p", "meta", "Add a chart"), adds, full));
    draw();
    box.querySelector("select, .adds button")?.focus();
  };

  const begin = () => {
    if (set || !rows || !have?.work) return;
    set = cards.of(rows, slot);
    build();
  };
  const failed = (error) => { wrong.textContent = error.message; };
  cards.watch((all) => { rows = all; begin(); }, failed);
  watch(["work", "projects"], (all) => { have = all; if (all.wrong) failed(new Error(all.wrong)); begin(); });
};
