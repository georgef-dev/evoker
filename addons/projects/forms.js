// The two forms: for a project, and for an objective.
const field = (label, input, hint) => make("label", {}, make("span", {}, label), input, hint ? make("span", { className: "meta" }, hint) : null);
const select = (options, value) => {
  const node = make("select", {}, options.map(([v, text]) => make("option", { value: v }, text)));
  if (value !== undefined && value !== null && options.some(([v]) => v === String(value))) node.value = value;
  return node;
};
const form = (fields, save, saveWord, cancel) => {
  const wrong = make("p", { className: "wrong", role: "alert", hidden: true });
  const button = make("button", { className: "button solid", type: "submit" }, saveWord);
  const node = make("form", {
    onsubmit: async (event) => {
      event.preventDefault();
      button.disabled = true;
      wrong.hidden = true;
      try { await save(); } catch (error) { wrong.textContent = error.message; wrong.hidden = false; }
      button.disabled = false;
    },
  }, make("div", { className: "fields stack" }, fields), wrong, make("div", { className: "bar" }, button, cancel && make("button", { className: "button", type: "button", onclick: cancel }, "Cancel")));
  node.submitButton = button;
  return node;
};

const putProject = (id, input) => evoker.ask("mutation($id: ID, $input: projects_ProjectInput!) { it: projects_putProject(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);
const putObjective = (id, input) => evoker.ask("mutation($id: ID, $input: projects_ObjectiveInput!) { it: projects_putObjective(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);

const newRepository = async (name) => {
  const slug = name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "project";
  const taken = (await everything("repositories", "name")).map((r) => r.name);
  let free = slug;
  for (let n = 2; taken.includes(free); n++) free = `${slug}-${n}`;
  return (await evoker.ask("mutation($name: String!, $about: String!) { it: newRepository(name: $name, about: $about) }", { name: free, about: `For the project ${name}` })).it;
};

const projectForm = async (project, saved, cancel) => {
  const [agents, repositories] = await Promise.all([everything("agents", "id name leads retired"), everything("repositories", "id name")]);
  const usable = agents.filter((a) => !a.retired);
  const name = make("input", { required: true, maxLength: 80, value: project?.name ?? "" });
  const about = make("textarea", { rows: 3, value: project?.about ?? "" });
  const lead = select(usable.map((a) => [a.id, a.name]), project?.lead?.id ?? usable.find((a) => a.leads)?.id);
  const atOnce = make("input", { type: "number", min: 1, max: 20, step: 1, required: true, value: project?.atOnce ?? 2 });
  const place = select([...(project ? [] : [["new", "A new repository"]]), ["", "No repository, only answers"],
    ...(project ? [["new", "A new repository"]] : []), ...repositories.map((r) => [r.id, r.name])], project ? project.repository?.id ?? "" : "new");
  return form([
    field("Name", name),
    field("What it is about", about, "You can leave this empty."),
    field("Who leads", lead, "The lead works out the features and checks them."),
    field("How many things at the same time", atOnce),
    field("Where the work goes", place),
  ], async () => {
    const repository = place.value === "new" ? await newRepository(name.value) : place.value || null;
    if (place.value === "new") { // If saving fails now, a second try must not make another one.
      place.append(make("option", { value: repository }, "The new repository"));
      place.value = repository;
    }
    await saved(await putProject(project?.id ?? null, {
      name: name.value.trim(), about: about.value.trim() || null, lead: lead.value, atOnce: Number(atOnce.value), repository,
      paused: project?.paused ?? false, removed: false,
    }));
  }, project ? "Save" : "Make project", cancel);
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const objectiveForm = async (projectId, objective, others, saved, cancel) => {
  const repositories = await everything("repositories", "id name");
  const text = make("textarea", { rows: 3, required: true, value: objective?.text ?? "" });
  const limit = make("input", { type: "number", min: 1, max: 10000, step: "0.01", required: true, value: ((objective?.limitCents ?? 1000) / 100).toFixed(2) });
  const starts = select([["once", "Once, right away"], ["schedule", "Again and again, on a schedule"],
    ...(others.length ? [["after", "Each time another objective is met"]] : []),
    ...(repositories.length ? [["repository", "Each time a repository changes"]] : [])], objective?.starts);
  const every = select([["hour", "Every hour"], ["day", "Every day"], ["week", "Every week"], ["month", "Every month"]], objective?.every ?? "week");
  const time = make("input", { type: "time", required: true, value: objective?.time ?? "09:00" });
  const minute = make("input", { type: "number", min: 0, max: 59, step: 1, required: true, value: Number((objective?.time ?? "09:00").split(":")[1]) });
  const weekday = select([1, 2, 3, 4, 5, 6, 0].map((d) => [String(d), DAYS[d]]), objective?.every === "week" ? objective.day : 1);
  const date = make("input", { type: "number", min: 1, max: 28, step: 1, required: true, value: objective?.every === "month" ? objective.day : 1 });
  const after = select(others.map((o) => [o.id, o.text.slice(0, 60)]), objective?.after?.id);
  const repository = select(repositories.map((r) => [r.id, r.name]), objective?.repository?.id);
  const zone = objective?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fields = {
    every: field("How often", every), weekday: field("On", weekday), date: field("On day of the month", date),
    time: field("At", time, `Time in ${zone}`), minute: field("Minutes past the hour", minute),
    after: field("After", after), repository: field("Which repository", repository, "Changes made by projects themselves do not count."),
  };
  const limitHint = make("span", { className: "meta" });
  const node = form([field("What should be reached", text), field("When", starts), ...Object.values(fields),
    make("label", {}, make("span", {}, "Limit in dollars"), limit, limitHint)], async () => {
    const kind = starts.value;
    if (kind === "after") {
      for (let id = after.value; id;) {
        if (id === objective?.id) throw new Error("These objectives would start each other forever. Choose another one.");
        const o = others.find((x) => x.id === id);
        id = o?.starts === "after" ? o.after?.id : null;
      }
    }
    const scheduled = kind === "schedule";
    await saved(await putObjective(objective?.id ?? null, {
      project: projectId, text: text.value.trim(), limitCents: Math.round(Number(limit.value) * 100), removed: false, starts: kind,
      every: scheduled ? every.value : null,
      time: !scheduled ? null : every.value === "hour" ? `00:${minute.value.padStart(2, "0")}` : time.value,
      day: !scheduled ? null : every.value === "week" ? Number(weekday.value) : every.value === "month" ? Number(date.value) : null,
      zone: scheduled ? zone : null,
      after: kind === "after" ? after.value : null, repository: kind === "repository" ? repository.value : null,
    }));
  }, "Save", cancel);
  const show = () => {
    const scheduled = starts.value === "schedule";
    const shown = { every: scheduled, weekday: scheduled && every.value === "week", date: scheduled && every.value === "month",
      time: scheduled && every.value !== "hour", minute: scheduled && every.value === "hour", after: starts.value === "after", repository: starts.value === "repository" };
    for (const [name, label] of Object.entries(fields)) {
      label.hidden = !shown[name];
      label.querySelector("input, select").disabled = !shown[name]; // So that a hidden field cannot stop the form.
    }
    limitHint.textContent = starts.value === "once" ? "The most that all work on it may cost." : "The most that all work on it may cost, each time.";
    node.submitButton.textContent = objective ? "Save" : starts.value === "once" ? "Add and start" : "Add";
  };
  starts.onchange = every.onchange = show;
  show();
  return node;
};
