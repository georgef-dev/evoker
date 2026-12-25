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
      if (button.disabled) return; // Pressed twice.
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

const PLACE = "id owner name about state url problem triedAt";
const putPlace = (id, input) => evoker.ask("mutation($id: ID, $input: projects_PlaceInput!) { it: projects_putPlace(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);

const slug = (name) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
const aboutProject = (name) => `For the project ${name.replace(/\s+/g, " ").trim()}`;
const HERE = "~here";
const OTHER = "~other";

// Asks where a new repository goes and what it is called. Nothing is chosen beforehand: a repository is
// only ever made where the person said.
const newPlace = (projectName, before) => {
  const owner = make("select", { required: true });
  const other = make("input", { placeholder: "The name in its address: github.com/name", maxLength: 39, pattern: "[A-Za-z0-9](-?[A-Za-z0-9])*", title: "Letters, digits and single hyphens" });
  const name = make("input", { required: true, maxLength: 60, pattern: "[a-z0-9]+(-+[a-z0-9]+)*", title: "Small letters, digits and hyphens", value: before?.name ?? slug(projectName.value) });
  const hint = make("span", { className: "meta" });
  const otherField = field("Which organisation", other);
  const again = make("button", { className: "button", type: "button", hidden: true }, "Look again");
  const node = make("div", { className: "fields stack" },
    make("label", {}, make("span", {}, "Under which owner"), owner, hint), again, otherField,
    field("What the repository is called", name));
  let owners = null; // Null when Evoker is not signed in to GitHub.
  let looking = true;
  let problem = null;
  let typed = Boolean(before);
  let earlier = before?.owner;
  name.oninput = () => { typed = true; };
  const follow = () => { if (!typed) name.value = slug(projectName.value); };
  projectName.addEventListener("input", follow);

  const show = () => {
    const had = owner.value;
    const options = [["", looking ? "Looking at GitHub…" : "Choose…"],
      ...(owners ? [...owners.map((o) => [o.name, o.own ? `${o.name} (your own account)` : o.name]), [OTHER, "Another organisation…"]] : []),
      [HERE, "None: keep it only in Evoker"]];
    owner.replaceChildren(...options.map(([value, text]) => make("option", { value }, text)));
    if (options.some(([v]) => v === had)) owner.value = had;
    if (owners && earlier) { // The person chose this one before, so it is kept for the next try.
      if (options.some(([v]) => v === earlier)) owner.value = earlier;
      else { owner.value = OTHER; other.value = earlier; }
      earlier = null;
    }
    const chosen = owner.value;
    hint.textContent = chosen === HERE ? "It is not on GitHub then, and has no web address. You can put it there later from Evoker's first screen, under “What you’ve made”."
      : looking ? "Finding out which organisations you have."
      : problem ? `GitHub could not be asked: ${problem}`
      : !owners ? "GitHub is not connected to Evoker yet. Sign in to GitHub in Evoker's Settings, in another tab so that what you typed here stays, and then look again. Or keep the repository only in Evoker."
      : chosen ? "It is made on GitHub as a private repository when you press the button."
      : owners.some((o) => !o.own) ? "Nothing is made before you choose."
      : `GitHub names only your own account${owners.length ? `, ${owners[0].name}` : ""}. If you expected an organisation, choose “Another organisation” and type its name.`;
    again.hidden = looking || Boolean(owners);
    otherField.hidden = chosen !== OTHER;
    other.disabled = chosen !== OTHER;
    other.required = chosen === OTHER;
  };
  owner.onchange = show;

  const look = async () => {
    [looking, problem] = [true, null];
    show();
    try { ({ owners } = await evoker.ask("{ owners { name own } }")); } catch (error) { [owners, problem] = [null, error.message]; }
    looking = false;
    show();
  };
  again.onclick = look;
  look();
  show();

  let made = null; // What was made already, if saving failed after it. A second try must not make another one.
  let tried = null;
  return {
    node,
    usable: (yes) => { node.hidden = !yes; for (const input of [owner, name, other]) input.disabled = !yes; if (yes) show(); },
    stop: () => { projectName.removeEventListener("input", follow); },
    // Gives { repository } when it is kept in Evoker, and { place } when it goes on GitHub. The program makes that
    // one, so that it goes on when this page is closed.
    save: async () => {
      const about = aboutProject(projectName.value);
      if (owner.value === HERE) {
        if (made?.name === name.value) return { repository: made.id, place: null };
        const there = (await everything("repositories", "id name about")).find((r) => r.name === name.value);
        if (there && tried === name.value && there.about === about) return { repository: there.id, place: null }; // The answer to our first try was lost.
        if (there) throw new Error(`Evoker already has a repository called ${name.value}. Choose another name.`);
        tried = name.value;
        const { it } = await evoker.ask("mutation($name: String!, $about: String!) { it: newRepository(name: $name, about: $about) }", { name: name.value, about });
        made = { id: it, name: name.value };
        return { repository: it, place: null };
      }
      const under = owner.value === OTHER ? other.value.trim() : owner.value;
      if (!under) throw new Error("Choose under which owner the repository is made.");
      const place = await putPlace(before?.id ?? null, { owner: under, name: name.value, about, state: "wanted", url: null, problem: null, triedAt: null });
      before = { id: place };
      return { repository: null, place };
    },
  };
};

const projectForm = async (project, saved, cancel) => {
  const [agents, repositories] = await Promise.all([everything("agents", "id name leads retired"), everything("repositories", "id name")]);
  const usable = agents.filter((a) => !a.retired);
  const name = make("input", { required: true, maxLength: 80, value: project?.name ?? "" });
  const about = make("textarea", { rows: 3, value: project?.about ?? "" });
  const lead = select(usable.map((a) => [a.id, a.name]), project?.lead?.id ?? usable.find((a) => a.leads)?.id);
  const atOnce = make("input", { type: "number", min: 1, max: 20, step: 1, required: true, value: project?.atOnce ?? 2 });
  const coming = project && waitsForPlace(project) ? project.place : null;
  const place = select([...(coming ? [["coming", `Its new repository, ${coming.owner}/${coming.name}`]] : []), ["new", "A new repository"],
    ...repositories.map((r) => [r.id, `${r.name} (exists already)`]), ["", "No repository, only answers"]],
  coming ? "coming" : project ? project.repository?.id ?? "" : "new");
  const fresh = newPlace(name);
  const showPlace = () => fresh.usable(place.value === "new");
  place.onchange = showPlace;
  showPlace();
  const node = form([
    field("Name", name),
    field("What it is about", about, "You can leave this empty."),
    field("Who leads", lead, "The lead works out the features and checks them."),
    field("How many things at the same time", atOnce),
    field("Where the work goes", place),
    fresh.node,
  ], async () => {
    const where = place.value === "new" ? await fresh.save()
      : place.value === "coming" ? { repository: null, place: coming.id }
      : { repository: place.value || null, place: null };
    const id = await putProject(project?.id ?? null, {
      name: name.value.trim(), about: about.value.trim() || null, lead: lead.value, atOnce: Number(atOnce.value), ...where,
      paused: project?.paused ?? false, removed: false,
    });
    fresh.stop();
    await saved(id);
  }, project ? "Save" : "Make project", () => { fresh.stop(); cancel(); });
  return node;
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
