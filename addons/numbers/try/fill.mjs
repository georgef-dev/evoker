// Made-up work of four days, ending today, for the checks and for pictures.
import { here } from "./start.mjs";

export const others = async (e) => { for (const n of ["projects", "looseends"]) await e.install(here(`./stand-ins/${n}`)); };

export const fill = async (e, { days = 4, ends = true } = {}) => {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // `ago` days ago at `hour`; never later than now.
  const at = (ago, hour) => new Date(Math.min(Date.now() - 60000, new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago).getTime() + hour * 3600000)).toISOString();
  const agent = e.db("SELECT id FROM agents")[0]?.id ?? e.row("agents", { name: "sonnet", runtime: "claude", model: "sonnet", at_once: 2, leads: 1 });
  const repo = (name) => e.row("repositories", { owner: "core", name, inside: 1, about: "", created_at: at(days, 0) });
  const job = (title, ago, hour, cents, o = {}) => e.row("work", { title, ask: "", state: "DONE", may: "CHANGE", by: "lead", agent, limit_cents: 5000, spent_cents: cents, created_at: at(ago, hour), started_at: at(ago, hour), ended_at: at(ago, hour + 0.7), ...o });
  const review = (of, title, ago, hour, cents) => job(`Review: ${title}`, ago, hour, cents, { may: "READ", part_of: of, reviews: of });
  const question = (work, text, ago, from, to) => e.row("questions", { work, by: work ? `work:${work}` : "lead", text, created_at: at(ago, from), ...(to !== null && { answer: "Yes", answered_at: at(ago, to) }) });

  const [shop, garden, tools] = [repo("bakery-shop"), repo("garden"), repo("tools")];
  const names = [["Bakery shop", shop], ["Garden planner", garden]];
  const projects = [];
  for (const [name, repository] of names) projects.push(await e.put("projects", "Project", { name, repository, atOnce: 2, paused: false, removed: false }));
  const lead = async (project, title, ago, hour, builds) => {
    const objective = await e.put("projects", "Objective", { project, text: title, limitCents: 5000, removed: false, starts: "once" });
    const leading = [job(`Plan: ${title}`, ago, hour, 90, { may: "READ", by: "add-on:projects" }), job(`Check: ${title}`, ago, hour + 6, 70, { may: "READ", by: "add-on:projects" })];
    const features = [];
    for (const work of builds) features.push(await e.put("projects", "Feature", { objective, title: "x", task: "x", after: [], work }));
    await e.put("projects", "Run", { objective, state: "met", why: "person", key: `k${objective}`, startedAt: at(ago, hour), leading, features, beforeCents: 0 });
  };
  const plans = [
    [3, 0, [["Order form", 620, 3], ["Opening hours", 210, 1]]], [2, 0, [["Pay at the counter", 480, 2]]], [2, 1, [["Planting calendar", 540, 1]]],
    [1, 1, [["Frost warnings", 760, 4], ["Print a bed plan", 230, 1]]], [1, 0, [["Pick-up times", 390, 2]]], [0, 0, [["Birthday cakes", 450, 1]]],
  ].filter(([ago]) => ago < days);
  let one;
  for (const [ago, p, list] of plans) {
    const builds = [];
    for (const [title, cents, looks] of list) {
      const id = job(title, ago, 9, cents, { repository: names[p][1], by: "add-on:projects" });
      for (let i = 0; i < looks; i++) review(id, title, ago, 9.2 + i / 10, 45);
      builds.push(id); one ??= id;
      if (looks > 1) question(id, `Work ${id} reached its limit. May it spend more?`, ago, 9.3, 9.3 + looks * 0.35);
    }
    await lead(projects[p], `${list[0][0]} for ${names[p][0]}`, ago, 8, builds);
  }
  job("Tidy up the backup script", Math.min(2, days - 1), 14, 180, { repository: tools });
  job("Compare three invoice programs", 0, 7, 140, { may: "READ" });
  question(null, "Install the add-on Notes?", 0, 6, 7);
  const goes = job("Loyalty card", 0, 10, 150, { state: "ASKING", ended_at: null, repository: shop });
  e.row("questions", { work: goes, by: `work:${goes}`, text: "Stamps or points?", created_at: new Date(Date.now() - 25 * 60000).toISOString() });
  if (ends) for (const [text, project, ago, closed] of [["Nobody tried a real card", 0, 3, 1], ["The form has no limit for large orders", 0, 3, null], ["No frost data for the coast", 1, 1, 0], ["Prices are typed by hand", 0, 2, 0], ["Nothing tells when a print fails", 1, 1, null], ["The backup was never put back", null, 2, null], ["Cakes for more than 20 people", 0, 0, null]]) {
    if (ago >= days) continue;
    const end = await e.put("looseends", "End", { text, kind: "gap", matters: 2, project: project === null ? null : projects[project], sources: [{ work: "1", at: at(ago, 12) }], saidAt: at(ago, 12) });
    if (closed !== null) await e.put("looseends", "Choice", { end, state: "done", at: at(closed, 13) });
  }
  return { projects, today };
};
