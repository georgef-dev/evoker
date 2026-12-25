// What the pages and the card share.
const make = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
    else if (name in node && name !== "list") node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
};
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const ended = (work) => ["DONE", "FAILED", "STOPPED"].includes(work.state);
const day = (time) => new Date(time).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const works = (run) => (run ? [...run.leading, ...run.features.map((f) => f.work)].filter(Boolean) : []);
const asking = (run) => works(run).some((w) => w.state === "ASKING");
const going = (run) => works(run).some((w) => !ended(w));
const doneOf = (run) => `${run.features.filter((f) => f.work?.state === "DONE").length} of ${run.features.length} features done`;
const dot = (kind) => make("span", { className: `dot ${kind}`, ariaHidden: "true" });

// Where a run stands, in words, and the dot that goes with it.
const standing = (run, paused) => {
  if (!run) return paused ? ["Paused", ""] : ["Not started yet", ""];
  if (asking(run)) return ["Waits for your answer in Evoker", "need"];
  if (run.state === "met") return ["Done", ""];
  if (run.state === "unmet") return ["Ended, but not met", "need"];
  if (run.state === "limit") return ["Stopped: the limit is reached", "need"];
  if (run.state === "failed") return ["Failed", "need"];
  if (run.problem) return ["Could not start", "need"];
  if (paused && !going(run)) return ["Paused", ""];
  const lead = run.leading.at(-1);
  if (lead && !ended(lead)) return [run.leading.length === 1 ? "The lead is planning" : "The lead is checking", "live"];
  return going(run) ? ["Being worked on", "live"] : ["Waits for its turn", ""];
};

// Its new repository is not there yet, and until then its work waits.
const waitsForPlace = (project) => Boolean(project.place && !project.repository);

// ---- Links to other sites. Evoker opens them in a new tab.
const canOpen = (url) => {
  try {
    const { protocol, hostname } = new URL(url);
    return /^https?:$/.test(protocol) && !/^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::1?\])$/i.test(hostname);
  } catch { return false; }
};
const link = (url, text = url.replace(/^https?:\/\//, "").replace(/\/$/, "")) => make(canOpen(url) ? "a" : "span", canOpen(url) ? { href: url, title: url } : {}, text);
// Text of an agent, with the addresses in it as links.
const withLinks = (text) => {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"'`)\]*]+/g)) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    if (!canOpen(url)) continue;
    parts.push(text.slice(last, m.index), link(url, url));
    last = m.index + url.length;
  }
  return [...parts, text.slice(last)];
};

// Every page of a list. Only small lists are read this way.
const everything = async (list, fields) => {
  const found = [];
  for (let after = null; ;) {
    const { page } = await evoker.ask(`query($after: ID) { page: ${list}(first: 100, after: $after) { nodes { ${fields} } next } }`, { after });
    found.push(...page.nodes);
    if (!(after = page.next)) return found;
  }
};

const OVERVIEW = `{
  projects_projects(first: 50) { nodes { id name paused removed place { id state } repository { id } } }
  projects_tracks(first: 50) { nodes { objective { id removed project { id } }
    run { state problem leading { id state } features { work { id state } } } } }
}`;

// The list of projects, for the page and the card.
const showProjects = (list, { projects_projects, projects_tracks }) => {
  const projects = projects_projects.nodes.filter((p) => !p.removed);
  list.replaceChildren(...projects.map((p) => {
    const runs = projects_tracks.nodes.filter((t) => t.objective?.project?.id === p.id && !t.objective.removed).map((t) => t.run);
    const all = runs.filter(Boolean).flatMap((r) => r.features);
    const waits = waitsForPlace(p);
    const making = waits && ["wanted", "again", "making", "made"].includes(p.place.state);
    const need = (waits && !making) || runs.some((r) => standing(r, p.paused)[1] === "need");
    const live = runs.some(going);
    const words = [
      making ? "Its repository is being made" : need ? "Needs a look" : live ? "Being worked on" : p.paused ? "Paused" : null,
      runs.length ? `${runs.length} ${runs.length === 1 ? "objective" : "objectives"}` : "No objectives yet",
      all.length ? `${all.filter((f) => f.work?.state === "DONE").length} of ${all.length} features done` : null,
    ].filter(Boolean).join(" · ");
    return make("li", {}, make("button", { type: "button", className: "row project", onclick: () => evoker.open(`/project/${p.id}`) },
      dot(need ? "need" : live ? "live" : ""), make("span", { className: "grow" }, make("span", { className: "name" }, p.name), make("span", { className: "meta" }, words))));
  }));
  return projects.length;
};
