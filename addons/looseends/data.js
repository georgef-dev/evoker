// What the page and the card know, kept current. `loose` is in shared.js.
const DEFAULTS = { limitCents: 200, zone: null, reader: null, checks: false, quietMinutes: 30, retry: null };
const here = { ends: null, choices: null, projects: undefined, status: null, focus: { groups: null, kind: null }, settings: DEFAULTS, wrong: null };

const liveList = (list, fields, shown, failed) => {
  const pages = [];
  const from = (i, after) => {
    if (pages[i] && pages[i].after === after) return;
    for (const p of pages.splice(i)) p.stop();
    const page = { after, nodes: null };
    pages[i] = page;
    page.stop = evoker.live(`query($after: ID) { page: ${list}(first: 100, after: $after) { nodes { ${fields} } next } }`, { after }, ({ page: { nodes, next } }) => {
      if (pages[i] !== page) return;
      page.nodes = nodes.filter(Boolean);
      if (next) from(i + 1, next); else for (const p of pages.splice(i + 1)) p.stop();
      if (pages.every((p) => p.nodes)) shown(pages.flatMap((p) => p.nodes));
    }, failed);
  };
  from(0, null);
};

const WORK = "id title state waitsFor answer endedAt approval { changes checked }";
let focusing = 0; // While a choice in the filter is on its way, what comes in does not take it back.
const watch = async (render) => {
  const failed = (error) => { here.wrong = error.message; render(); };
  const got = (change) => { change(); here.wrong = null; render(); };
  try {
    const { it } = await evoker.ask('{ it: __type(name: "projects_Project") { name } }');
    if (it) liveList("projects_projects", "id name removed repository { id }", (x) => got(() => { here.projects = x.reverse(); }), failed);
    else here.projects = null;
  } catch (error) { failed(error); }
  liveList("looseends_ends", "id text kind matters project repository { id name } sources saidAt settledBy { id title endedAt } settledWords", (x) => got(() => { here.ends = x; }), failed);
  liveList("looseends_choices", `id state against at end { id } work { ${WORK} }`, (x) => got(() => { here.choices = x; }), failed);
  evoker.live(`{ status: looseends_statuss(first: 1) { nodes { read unread gaveUp state spentToday spentInAll nextAt } }
    focus: looseends_focuss(first: 1) { nodes { id groups kind } }
    settings: looseends_settingss(first: 1) { nodes { id limitCents zone reader { id } checks quietMinutes retry } } }`, {}, ({ status, focus, settings }) => got(() => {
    here.status = status.nodes[0] ?? null;
    if (!focusing) here.focus = focus.nodes[0] ?? here.focus;
    here.settings = { ...DEFAULTS, ...settings.nodes[0] };
    here.known = true;
  }), failed);
};
const ready = () => here.ends && here.choices && here.projects !== undefined && here.known;

// Every loose end with its group and how it stands, and the groups there are.
const view = () => {
  const all = here.ends.map((end) => ({ ...end, group: loose.groupOf(end, here.projects), stand: loose.stand(end, here.choices) }));
  const open = all.filter((e) => !loose.closed(e.stand.state));
  const groups = new Map((here.projects ?? []).filter((p) => !p.removed).map((p) => [`p${p.id}`, p.name]));
  for (const e of [...all].filter((x) => x.group.key !== "none").reverse()) if (!groups.has(e.group.key)) groups.set(e.group.key, e.group.name);
  if (here.projects || all.some((e) => e.group.key === "none")) groups.set("none", loose.groupOf({}, here.projects).name);
  // What is no longer there cannot be shown, so it does not count in the choice.
  const kept = here.focus.groups?.filter((k) => groups.has(k));
  const focus = { groups: kept?.length ? kept : null, kind: loose.KINDS[here.focus.kind] ? here.focus.kind : null };
  const shown = open.filter((e) => loose.passes(focus, e.group.key, e.kind));
  return { all, open, groups: [...groups].map(([key, name]) => ({ key, name, count: open.filter((e) => e.group.key === key).length, kinds: loose.ORDER.map((k) => open.filter((e) => e.group.key === key && e.kind === k).length) })), focus, shown, hidden: open.length - shown.length };
};

const KINDS_SHORT = { before: "before real customers", you: "only you can do", gap: "small gaps" };
const focusWords = ({ groups, focus }) => {
  const names = focus.groups ? groups.filter((g) => focus.groups.includes(g.key)).map((g) => (g.key === "none" ? `those without a ${here.projects ? "project" : "repository"}` : g.name)) : [];
  const which = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return [which, focus.kind && (which ? KINDS_SHORT[focus.kind] : loose.KINDS[focus.kind])].filter(Boolean).join(", ");
};
