// Fields and forms: for a project, for an objective, and for the parts of them that belong together.
let fieldNumber = 0;
// One field: its name and a sentence on the left, or above it when it needs the width.
const field = (label, input, hint, tall) => {
  const id = input.id || (input.id = `field-${++fieldNumber}`);
  const words = make("p", { className: "meta", id: `${id}-hint`, hidden: !hint }, hint ?? "");
  input.setAttribute("aria-describedby", words.id);
  const node = make("div", { className: `item${tall ? " tall" : ""}` },
    make("div", { className: "item-words" }, make("p", {}, make("label", { htmlFor: id }, label)), words),
    make("div", { className: "item-end" }, input.wrapper ?? input));
  node.say = (text) => { words.textContent = text; words.hidden = !text; };
  return node;
};
const select = (options, value) => {
  const node = make("select", {}, options.map(([v, text]) => make("option", { value: v }, text)));
  if (value !== undefined && value !== null && options.some(([v]) => v === String(value))) node.value = value;
  return node;
};
const dollars = (cents, more = {}) => {
  const input = make("input", { type: "text", inputMode: "decimal", autocomplete: "off", value: cents === null ? "" : (cents / 100).toFixed(2), ...more });
  input.wrapper = make("span", { className: "kept-field" }, make("span", { ariaHidden: "true" }, "$"), input);
  return input;
};
// The field for the limit of an objective. Empty is no limit, which is null.
const limitInput = (cents, more = {}) => dollars(cents, { placeholder: "No limit", ...more });
const limitOf = (written, from) => (written.trim() ? centsOf(written, from ?? 0) : null);
const NO_LIMIT = "Leave it empty for no limit.";
// A number, or a sum such as 12+3*2. What begins with a plus is added to the limit there is. Evoker's own fields do it the same way.
const centsOf = (written, from = 0) => {
  const text = written.replace(/[\s$]/g, "").replace(/,/g, ".").replace(/×/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-");
  const parts = text.match(/\d+\.?\d*|\.\d+|[-+*/()]/g) ?? [];
  let at = 0;
  const one = () => {
    if (parts[at] !== "(") return Number(parts[at++] ?? NaN);
    at++;
    const inside = sum();
    return parts[at++] === ")" ? inside : NaN;
  };
  const product = () => {
    let all = one();
    while (parts[at] === "*" || parts[at] === "/") all = parts[at++] === "*" ? all * one() : all / one();
    return all;
  };
  const sum = (first = product()) => {
    let all = first;
    while (parts[at] === "+" || parts[at] === "-") all += parts[at++] === "+" ? product() : -product();
    return all;
  };
  const all = parts.join("") === text ? Math.round((parts[0] === "+" ? sum(from / 100) : sum()) * 100) : NaN;
  const cents = at === parts.length ? all : NaN;
  if (!(cents >= 100 && cents <= 1000000)) throw new Error("Give a limit from $1 to $10000, like 7.50, or a sum, like +10.");
  return cents;
};
const stepper = (label, value, change, least = 1, most = 20) => make("div", { className: "stepper", role: "group", ariaLabel: label },
  make("button", { type: "button", ariaLabel: "Fewer", disabled: value <= least, onclick: () => change(value - 1) }, "−"), make("output", {}, String(value)),
  make("button", { type: "button", ariaLabel: "More", disabled: value >= most, onclick: () => change(value + 1) }, "+"));

// A form in a panel, with Cancel and then the button that finishes it.
const form = (fields, save, saveWord, cancel, isPanel = true) => {
  const wrong = make("p", { className: "said-line wrong", role: "alert", hidden: true });
  const finish = make("button", { className: "button solid", type: "submit", "data-main": "2" }, saveWord);
  const node = make("form", {
    className: isPanel ? "panel" : "",
    onsubmit: async (event) => {
      event.preventDefault();
      if (finish.disabled) return; // Pressed twice.
      finish.disabled = true;
      wrong.hidden = true;
      try { await save(); } catch (error) { wrong.textContent = error.message; wrong.hidden = false; }
      finish.disabled = false;
    },
  }, fields, wrong, make("div", { className: "panel-foot" }, cancel && button("Cancel", cancel), finish));
  node.submitButton = finish;
  return node;
};

const putProject = (id, input) => evoker.ask("mutation($id: ID, $input: projects_ProjectInput!) { it: projects_putProject(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);
// Evoker keeps the limit, for all work on it together. Only the person chooses it, so only a page says it.
const setLimit = (id, limitCents) => evoker.ask("mutation($id: ID!, $limitCents: Int) { setLimit(of: { type: \"projects_Objective\", id: $id }, limitCents: $limitCents) }", { id, limitCents });
const putObjective = (id, input) => evoker.ask("mutation($id: ID, $input: projects_ObjectiveInput!) { it: projects_putObjective(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);

const putNote = (id, input) => evoker.ask("mutation($id: ID, $input: projects_NoteInput!) { it: projects_putNote(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);
const putAddition = (input) => evoker.ask("mutation($input: projects_AdditionInput!) { it: projects_putAddition(input: $input) { id } }", { input });

const putIdea = (input) => evoker.ask("mutation($input: projects_IdeaInput!) { it: projects_putIdea(input: $input) { id } }", { input });
const putOldBrief = (input) => evoker.ask("mutation($input: projects_OldBriefInput!) { it: projects_putOldBrief(input: $input) { id } }", { input });
const BRIEF_HINT = "What you intend with it: what it is for, what matters, what it should not be. The lead and the agents read this. Markdown works.";
const PLACE = "id owner name about state url problem triedAt";
const putPlace = (id, input) => evoker.ask("mutation($id: ID, $input: projects_PlaceInput!) { it: projects_putPlace(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);

const slug = (name) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
const aboutProject = (name) => `For the project ${name.replace(/\s+/g, " ").trim()}`;
const HERE = "~here";
const OTHER = "~other";

// Asks where a new repository goes and what it is called. Nothing is chosen beforehand: a repository is
// only ever made where the person said. `projectName` is the field that holds the project's name, or { value }.
// With `existing`, it asks where that repository, which is only in Evoker, goes on GitHub.
// When Evoker has one with that name already, `take` gets it if the person wants that one and not an empty one.
const newPlace = (projectName, before, existing, changed = () => {}, take) => {
  const owner = make("select", { required: true });
  const other = make("input", { placeholder: "github.com/name", maxLength: 39, pattern: "[A-Za-z0-9](-?[A-Za-z0-9])*", title: "Letters, digits and single hyphens" });
  const name = make("input", { required: true, maxLength: 60, pattern: "[a-z0-9]+(-+[a-z0-9]+)*", title: "Small letters, digits and hyphens", value: before?.name ?? existing?.name ?? slug(projectName.value) });
  const again = make("button", { className: "button", type: "button", hidden: true }, "Look again");
  const ownerField = field("Under which owner", owner, " ", true);
  ownerField.querySelector(".item-end").append(again);
  const otherField = field("Which organisation", other, "The name in its address.");
  const nameField = field(existing ? "What it is called on GitHub" : "What the repository is called", name, " ", true);
  const instead = make("button", { className: "button", type: "button", hidden: true });
  nameField.querySelector(".item-end").classList.add("wraps");
  nameField.querySelector(".item-end").append(instead);
  let inEvoker = [];
  const same = () => (existing ? null : inEvoker.find((r) => r.name === name.value));
  const sayName = () => {
    const one = same();
    instead.hidden = !one || !take;
    instead.textContent = one ? `Use the ${one.name} you have` : "";
    nameField.say(one ? `Evoker has a ${one.name} already, with what was built in it. A new one starts empty. To put the one you have on GitHub, use it here, and then put it there from the page of the project.` : " ");
  };
  instead.onclick = async () => { try { await take(same()); } catch (error) { nameField.say(error.message); } };
  let owners = null; // Null when Evoker is not signed in to GitHub.
  let looking = true;
  let problem = null;
  let usable = true;
  let typed = Boolean(before ?? existing);
  let earlier = before?.owner;
  name.oninput = () => { typed = true; sayName(); };
  const follow = () => { if (!typed) { name.value = slug(projectName.value); sayName(); } };
  projectName.addEventListener?.("input", follow);

  const refresh = () => {
    const had = owner.value;
    const options = [["", looking ? "Looking at GitHub…" : "Choose…"],
      ...(owners ? [...owners.map((o) => [o.name, o.own ? `${o.name} (your own account)` : o.name]), [OTHER, "Another organisation…"]] : []),
      ...(existing ? [] : [[HERE, "None: keep it only in Evoker"]])];
    owner.replaceChildren(...options.map(([value, text]) => make("option", { value }, text)));
    if (options.some(([v]) => v === had)) owner.value = had;
    if (owners && earlier) { // The person chose this one before, so it is kept for the next try.
      if (options.some(([v]) => v === earlier)) owner.value = earlier;
      else { owner.value = OTHER; other.value = earlier; }
      earlier = null;
    }
    const chosen = owner.value;
    ownerField.say(chosen === HERE ? "It is not on GitHub then, and has no web address. You can put it there later from the page of the project."
      : looking ? "Finding out which organisations you have."
      : problem ? `GitHub could not be asked: ${problem}`
      : !owners ? `GitHub is not connected to Evoker yet. Sign in to GitHub in Evoker's Settings, in another tab so that what you typed here stays, and then look again.${existing ? "" : " Or keep the repository only in Evoker."}`
      : chosen && existing ? "It is private there. Evoker asks you once more itself, and nothing happens before you say yes there."
      : chosen ? "It is made on GitHub as a private repository when you press the button."
      : owners.some((o) => !o.own) ? existing ? "It goes nowhere before you choose." : "Nothing is made before you choose."
      : `GitHub names only your own account${owners.length ? `, ${owners[0].name}` : ""}. If you expected an organisation, choose “Another organisation” and type its name.`);
    ownerField.hidden = !usable;
    nameField.hidden = !usable || Boolean(existing && !owners); // Without GitHub there is nothing to name.
    again.hidden = looking || Boolean(owners);
    otherField.hidden = !usable || chosen !== OTHER;
    owner.disabled = name.disabled = !usable; // So that a hidden field cannot stop the form.
    other.disabled = otherField.hidden;
    other.required = chosen === OTHER;
    changed(Boolean(owners));
    sayName();
  };
  owner.onchange = refresh;

  const look = async () => {
    [looking, problem] = [true, null];
    refresh();
    try { ({ owners } = await evoker.ask("{ owners { name own } }")); } catch (error) { [owners, problem] = [null, error.message]; }
    looking = false;
    refresh();
  };
  again.onclick = look;
  look();
  if (!existing) everything("repositories", "id owner name url").then((all) => { inEvoker = all.filter((r) => !r.url && r.owner === "core"); sayName(); }, () => {});

  let made = null; // What was made already, if saving failed after it. A second try must not make another one.
  let tried = null;
  return {
    nodes: [ownerField, otherField, nameField],
    chosen: () => ({ owner: owner.value === OTHER ? other.value.trim() : owner.value, name: name.value }),
    use: (yes) => { usable = yes; refresh(); },
    stop: () => { projectName.removeEventListener?.("input", follow); },
    // Gives { repository } when it is kept in Evoker, and { place } when it goes on GitHub. The program makes that
    // one, so that it goes on when this page is closed.
    save: async () => {
      const about = aboutProject(projectName.value);
      if (owner.value === HERE) {
        if (made?.name === name.value) return { repository: made.id, place: null };
        const there = (await everything("repositories", "id owner name about url")).find((r) => !r.url && r.owner === "core" && r.name === name.value);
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

// Puts a repository that is only in Evoker on GitHub. Evoker asks the person itself, at the top of the screen, and
// an add-on does not hear a no. So what was asked is written down, for the page to show until there is an address.
const ASK = "id owner name askedAt closed repository { id }";
const putAsk = (id, input) => evoker.ask("mutation($id: ID, $input: projects_AskInput!) { it: projects_putAsk(id: $id, input: $input) { id } }", { id, input }).then((d) => d.it.id);
const askInput = (a) => ({ repository: a.repository.id, owner: a.owner, name: a.name, askedAt: a.askedAt, closed: a.closed });
const githubForm = (repository, before, saved, cancel) => {
  let node;
  const its = newPlace({ value: repository.name }, before, repository, (signedIn) => { if (node) node.submitButton.hidden = !signedIn; });
  node = form(its.nodes, async () => {
    const { owner, name } = its.chosen();
    if (!owner) throw new Error("Choose under which owner it goes.");
    const same = (r) => r.url && bare(r.url).toLowerCase() === `github.com/${owner}/${name}`.toLowerCase();
    const there = await everything("repositories", "id name url");
    if (there.find((r) => r.id === repository.id)?.url) return saved(); // It is there already, so its link shows by itself.
    if (there.some(same)) throw new Error(`${owner} already has a repository called ${name} on GitHub. Choose another name.`);
    const last = (await everything("projects_asks", ASK)).find((a) => a.repository?.id === repository.id);
    // First written down, then asked: the program must know of it before the person can say yes.
    const id = await putAsk(last?.id ?? null, { repository: repository.id, owner, name, askedAt: new Date().toISOString(), closed: false });
    try {
      await evoker.ask("mutation($repository: ID!, $owner: String!, $name: String!) { putOnGithub(repository: $repository, owner: $owner, name: $name) }", { repository: repository.id, owner, name });
    } catch (error) {
      await (last ? putAsk(id, askInput(last)) : evoker.ask("mutation($id: ID!) { projects_removeAsk(id: $id) }", { id }));
      if (/sign in to GitHub/i.test(error.message)) throw new Error("GitHub is not connected to Evoker. Sign in to GitHub in Evoker's Settings, then try again.");
      throw error;
    }
    await saved();
  }, "Ask to put it there", cancel, false);
  node.submitButton.hidden = true; // Until it is known that GitHub is connected.
  return node;
};

// Where the work goes: a new repository, one that is there, or none.
const whereFields = (project, projectName, repositories, first) => {
  const coming = project && waitsForPlace(project) ? project.place : null;
  const where = select([...(coming ? [["coming", `Its new repository, ${coming.owner}/${coming.name}`]] : []), ["new", "A new repository"],
    ...repositories.map((r) => [r.id, `${r.name} (${r.url ? bare(r.url) : "only in Evoker"})`]), ["", "No repository, only answers"]],
  first ?? (coming ? "coming" : project ? project.repository?.id ?? "" : "new"));
  const fresh = newPlace(projectName, undefined, undefined, undefined, (one) => {
    where.value = one.id;
    where.dispatchEvent(new Event("change"));
    where.focus();
  });
  const whereField = field("Where the work goes", where, " ", true);
  const refresh = () => {
    fresh.use(where.value === "new");
    const now = project?.repository;
    whereField.say(now && where.value !== now.id ? `${where.value ? "New work goes there" : "Agents then only give answers"}. What was built so far stays in ${now.name}.` : "Agents build in a repository. Without one they can only answer.");
  };
  where.addEventListener("change", refresh);
  refresh();
  return {
    nodes: [whereField, ...fresh.nodes],
    where,
    use: (yes) => { where.disabled = !yes; fresh.use(yes && where.value === "new"); }, // So that a hidden field cannot stop the form.
    stop: fresh.stop,
    save: async () => (where.value === "new" ? fresh.save() : where.value === "coming" ? { repository: null, place: coming.id } : { repository: where.value || null, place: null }),
  };
};
const whereForm = async (project, save, cancel) => {
  const its = whereFields(project, { value: project.name }, await everything("repositories", "id name url"));
  const node = form(its.nodes, async () => save(await its.save()), "", cancel, false);
  const word = () => { node.submitButton.textContent = its.where.value === "new" ? "Make repository" : "Use this"; };
  its.where.addEventListener("change", word);
  word();
  return node;
};

// One of a few, all of them in sight.
let choices = 0;
const choice = (label, options, value, changed) => {
  const name = `choice-${++choices}`;
  return make("fieldset", { className: "choice" }, make("legend", { className: "sr-only" }, label),
    options.map(([v, text]) => make("label", {}, make("input", { type: "radio", name, value: v, checked: v === value, onchange: () => changed(v) }), make("span", {}, text))));
};

// A new project. As an idea it needs only a name. To start it right away, also where the work goes.
const projectForm = async (saved, cancel) => {
  const [agents, repositories] = await Promise.all([everything("agents", "id name leads retired"), everything("repositories", "id name url")]);
  const usable = agents.filter((a) => !a.retired);
  const name = make("input", { required: true, maxLength: 80 });
  const about = make("textarea", { rows: 6, className: "brief-field short-one" });
  const lead = select(usable.map((a) => [a.id, a.name]), usable.find((a) => a.leads)?.id);
  const where = whereFields(null, name, repositories);
  let atOnce = 2;
  const steps = make("div");
  const more = unfold(undefined, "Who leads, and how much at once", " ");
  const refresh = () => {
    inside(steps, make("div", {}, stepper("At the same time", atOnce, (n) => { atOnce = n; refresh(); })));
    more.querySelector(".meta").textContent = facts(lead.selectedOptions[0] ? `${lead.selectedOptions[0].text} leads` : "Nobody leads", `${count(atOnce, "thing")} at the same time`);
  };
  lead.onchange = refresh;
  refresh();
  more.append(make("div", { className: "inside" }, field("Who leads", lead, "The lead works out the features and checks them."), atOnceItem(steps)));
  let idea = true;
  let made = null; // If only the last step failed, a second press must not make another one.
  const work = make("div", { className: "part" }, ...where.nodes, more);
  const says = make("p", { className: "meta" });
  const begins = make("div", { className: "item tall" }, make("div", { className: "item-words" }, make("p", {}, "When it starts"), says),
    make("div", { className: "item-end" }, choice("When it starts", [["idea", "Keep it as an idea"], ["now", "Start it now"]], "idea", (v) => { idea = v === "idea"; kind(); })));
  const node = form([field("Name", name, null, true), field("Brief", about, `${BRIEF_HINT} You can also write it later.`, true), begins, work], async () => {
    made ??= await putProject(null, { name: name.value.trim(), about: about.value.trim() || null, lead: lead.value || null, atOnce, ...idea ? { repository: null, place: null } : await where.save(), paused: false, removed: false });
    if (idea) await putIdea({ project: made, at: new Date().toISOString(), wish: null });
    where.stop();
    await saved(made);
  }, "Keep the idea", () => { where.stop(); cancel(); });
  const kind = () => {
    says.textContent = idea ? "Nothing starts, and it needs no repository yet. You start it when you decide to." : "The lead begins as soon as you give it something to reach.";
    work.hidden = idea;
    where.use(!idea);
    node.submitButton.textContent = idea ? "Keep the idea" : "Make project";
  };
  kind();
  return node;
};

// Starts a project that was an idea. Where its work goes is asked, if that is not known yet.
const startForm = async (project, begins, save, cancel) => {
  const its = project.repository || project.place ? null : whereFields(project, { value: project.name }, await everything("repositories", "id name url"), "new");
  return form([
    make("div", { className: "item" }, make("div", { className: "item-words" }, make("p", {}, `Start ${project.name}?`),
      make("p", { className: "meta" }, `From then on agents may work on it, and that costs money. ${begins.length ? `What you added already begins: ${begins.join(", ")}.` : "They begin when you add an objective."}`))),
    ...(its?.nodes ?? [])], async () => { await save(its ? await its.save() : {}); its?.stop(); }, "Start project", () => { its?.stop(); cancel(); });
};
const atOnceItem = (control) => make("div", { className: "item" }, make("div", { className: "item-words" }, make("p", {}, "At the same time"),
  make("p", { className: "meta" }, "How many things agents may do at once in this project.")), make("div", { className: "item-end" }, control));

// Whether it starts again and again: by itself, or because one that it waits for does.
const comesBack = (o, all, seen = []) => ["schedule", "repository"].includes(o.starts) || (!seen.includes(o.id) && waitsOn(o).some((x) => { const it = all.find((y) => y.id === x.id); return it && comesBack(it, all, [...seen, o.id]); }));

// When an objective starts. `others` are those it can wait for, and `isMet` says which of them are met.
const whenFields = (objective, others, isMet, repositories, changed) => {
  const starts = select([["once", "Once, right away"], ["schedule", "Again and again, on a schedule"],
    ...(others.length ? [["after", "When another objective is met"]] : []),
    ...(repositories.length ? [["repository", "Each time a repository changes"]] : [])], objective?.starts);
  const every = select([["hour", "Every hour"], ["day", "Every day"], ["week", "Every week"], ["month", "Every month"]], objective?.every ?? "week");
  const time = make("input", { type: "time", required: true, value: objective?.time ?? "09:00" });
  const minute = make("input", { type: "number", min: 0, max: 59, step: 1, required: true, value: Number((objective?.time ?? "09:00").split(":")[1]) });
  const weekday = select([1, 2, 3, 4, 5, 6, 0].map((d) => [String(d), DAYS[d]]), objective?.every === "week" ? objective.day : 1);
  const date = make("input", { type: "number", min: 1, max: 28, step: 1, required: true, value: objective?.every === "month" ? objective.day : 1 });
  // The newest is the most likely one: they are often done one after another.
  const first = new Set(objective && waitsOn(objective).length ? waitsOn(objective).map((o) => o.id) : others.slice(-1).map((o) => o.id));
  const boxes = others.toReversed().map((o) => make("label", { className: "one-of" }, make("input", { type: "checkbox", value: o.id, checked: first.has(o.id), onchange: ({ target }) => { if (target.checked) first.add(o.id); else first.delete(o.id); refresh(); } }), make("span", {}, nameOf(o))));
  const after = make("div", { className: "waits-for", role: "group", ariaLabel: "Waits for" }, boxes);
  const chosen = () => others.filter((o) => first.has(o.id));
  const again = () => chosen().some((o) => comesBack(o, others));
  const repository = select(repositories.map((r) => [r.id, r.name]), objective?.repository?.id);
  const zone = objective?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fields = {
    every: field("How often", every), weekday: field("On", weekday), date: field("On day of the month", date),
    time: field("At", time, `Time in ${zone}.`), minute: field("Minutes past the hour", minute),
    after: field("Waits for", after, " ", true), repository: field("Which repository", repository, "Changes made by projects themselves do not count.", true),
  };
  const refresh = () => {
    const scheduled = starts.value === "schedule";
    const shown = { every: scheduled, weekday: scheduled && every.value === "week", date: scheduled && every.value === "month",
      time: scheduled && every.value !== "hour", minute: scheduled && every.value === "hour", after: starts.value === "after", repository: starts.value === "repository" };
    for (const [name, node] of Object.entries(fields)) {
      node.hidden = !shown[name];
      for (const input of node.querySelectorAll("input, select")) input.disabled = !shown[name]; // So that a hidden field cannot stop the form.
    }
    const names = chosen().filter((o) => !isMet(o)).map(nameOf).join(" and ");
    const now = starts.value === "once" || (starts.value === "after" && first.size > 0 && !again() && !names);
    fields.after.say(!first.size ? "Choose at least one." : again() ? "It starts each time they are met, as one of them comes back." : names ? "It starts by itself, once, when all you chose are met." : "What you chose is met already, so it starts right away.");
    changed({ now, again: starts.value === "after" ? again() : starts.value !== "once" });
  };
  starts.onchange = every.onchange = refresh;
  return {
    nodes: [field("When", starts, null, true), ...Object.values(fields)],
    refresh,
    value: () => {
      const kind = starts.value;
      if (kind === "after") {
        if (!first.size) throw new Error("Choose what it waits for.");
        const seen = new Set();
        for (const id of [...first]) (function look(at) {
          if (at === objective?.id) throw new Error("These objectives would wait for each other forever. Choose another one.");
          if (seen.has(at)) return;
          seen.add(at);
          const o = others.find((x) => x.id === at);
          if (o) for (const x of waitsOn(o)) look(x.id);
        })(id);
      }
      const scheduled = kind === "schedule";
      return {
        starts: kind, every: scheduled ? every.value : null,
        time: !scheduled ? null : every.value === "hour" ? `00:${minute.value.padStart(2, "0")}` : time.value,
        day: !scheduled ? null : every.value === "week" ? Number(weekday.value) : every.value === "month" ? Number(date.value) : null,
        zone: scheduled ? zone : null,
        after: null, waitsFor: kind === "after" ? [...first] : [], repository: kind === "repository" ? repository.value : null,
      };
    },
  };
};
// Its parts belong together, and it can start work. So this is not kept until the person presses the button.
const whenForm = async (objective, begun, others, isMet, save, cancel) => {
  let node;
  const when = whenFields(objective, others, isMet, await everything("repositories", "id name"), ({ now }) => { if (node) node.submitButton.textContent = now && !begun() ? "Use this and start" : "Use this"; });
  node = form(when.nodes, () => save(when.value()), "Use this", cancel, false);
  when.refresh();
  return node;
};

const objectiveForm = async (projectId, others, isMet, saved, cancel, idea) => {
  const text = make("textarea", { rows: 3, required: true });
  const { usualLimitCents } = await evoker.ask("{ usualLimitCents }");
  const limit = limitInput(usualLimitCents === null ? null : 1000);
  const limitField = field("Limit in dollars", limit, " ");
  let node;
  const when = whenFields(null, others, isMet, await everything("repositories", "id name"), ({ now, again }) => {
    limitField.say(`The most that all work on it may cost${again ? ", each time" : ""}. ${NO_LIMIT}`);
    if (node) node.submitButton.textContent = now && !idea ? "Add and start" : "Add";
  });
  node = form([field("What should be reached", text, idea ? "It is kept, and begins when you start the project." : "The lead works out the features for it.", true), ...when.nodes, limitField], async () => {
    const limitCents = limitOf(limit.value);
    await setLimit(await putObjective(null, { project: projectId, text: text.value.trim(), limitCents, removed: false, ...when.value() }), limitCents);
    await saved();
  }, "Add", cancel);
  when.refresh();
  return node;
};
