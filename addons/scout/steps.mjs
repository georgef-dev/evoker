// What may happen to the steps of a plan. Nothing here reads or stores anything. Each gives the new plan, or the very
// same one if it was told nothing new, and throws what the agent should read when it cannot be.
//
// A step is { id, text, state, added?, why? }. Its number stays the same for as long as the plan is there. Its state is
// "left", "now", "done" or "dropped", and only what an agent said makes it so.
const MOST = 12;

export const clean = (text, most = 120) => {
  const line = String(text ?? "").replace(/[*`#]/g, "").replace(/\s+/g, " ").trim().replace(/^(\d+[.)]|[-•])\s+/, "");
  return line.length <= most ? line : `${line.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
};
const same = (a, b) => a.toLowerCase().replace(/[.…]+$/, "") === b.toLowerCase().replace(/[.…]+$/, "");
const words = (texts) => {
  const found = [];
  for (const text of (texts ?? []).map((t) => clean(t))) if (text && !found.some((f) => same(f, text))) found.push(text);
  return found;
};
const live = (steps) => steps.filter((s) => s.state !== "dropped");
const find = (steps, number) => {
  const step = steps.find((s) => s.id === number);
  if (!step) throw new Error(`There is no step ${number}. ${say(steps)}`);
  return step;
};
const next = (steps) => Math.max(0, ...steps.map((s) => s.id)) + 1;
const settle = (plan, steps, note) => {
  const after = { steps, note: note ?? null };
  return JSON.stringify(after) === JSON.stringify({ steps: plan.steps, note: plan.note ?? null }) ? plan : { ...plan, ...after };
};

/** The plan as its agent reads it. */
export const say = (steps) => `The plan: ${live(steps).map((s) => `${s.id} ${s.text} (${s.state === "now" ? "being done" : s.state})`).join("; ")}.`;

/** Hands in a plan, or a new one in the place of the old: what was done stays, and what is no longer in it is dropped. */
export const hand = (plan, texts) => {
  const wanted = words(texts);
  if (!wanted.length) throw new Error("Give your main steps, 3 to 8 of them, in a few plain words each.");
  if (wanted.length > MOST) throw new Error(`That is ${wanted.length} steps. Give only the main ones, 3 to 8.`);
  if (!plan.steps.length) return settle(plan, wanted.map((text, i) => ({ id: i + 1, text, state: i ? "left" : "now" })), null);
  const left = [...plan.steps];
  let id = next(plan.steps);
  const steps = wanted.map((text) => {
    const at = left.findIndex((s) => same(s.text, text));
    if (at < 0) return { id: id++, text, state: "left", added: true };
    const [old] = left.splice(at, 1);
    if (old.state !== "dropped") return old;
    const { why, ...back } = old;
    return { ...back, state: "left", added: true };
  });
  const done = left.filter((s) => s.state === "done");
  const gone = left.filter((s) => s.state !== "done").map((s) => ({ ...s, state: "dropped" }));
  return settle(plan, [...done, ...steps, ...gone], plan.note);
};

/** Says what is done, and what is begun. What was being done and is not called done is left again, and never ticked. */
export const move = (plan, { done, doing, note }) => {
  if (!plan.steps.length) throw new Error("There is no plan yet. Hand in your main steps first, with scout_steps.");
  const [finished, begun, sentence] = [done ?? [], doing ?? null, clean(note, 200) || null];
  if (!finished.length && begun === null && !sentence) throw new Error("Say which steps are done, or which one you begin.");
  for (const number of [...finished, ...(begun === null ? [] : [begun])]) find(plan.steps, number);
  if (finished.includes(begun)) throw new Error(`Step ${begun} cannot be done and being done at once.`);
  const steps = plan.steps.map((s) => {
    const state = finished.includes(s.id) ? "done" : s.id === begun ? "now" : s.state === "now" && begun !== null ? "left" : s.state;
    return state === s.state ? s : { ...s, state };
  });
  const moved = steps.some((s, i) => s !== plan.steps[i]);
  // An old sentence about what is happening would not be true any more.
  return settle(plan, steps, sentence ?? (moved ? null : plan.note));
};

/** Adds and drops steps. What was done cannot be dropped, as it was done. */
export const change = (plan, { add, before, drop, why }) => {
  if (!plan.steps.length) throw new Error("There is no plan yet. Hand in your main steps first, with scout_steps.");
  const [fresh, numbers, reason] = [words(add), drop ?? [], clean(why, 160)];
  if (!fresh.length && !numbers.length) throw new Error("Say which steps to add or to drop.");
  const because = reason ? { why: reason } : {};
  let steps = [...plan.steps];
  for (const number of numbers) {
    const step = find(steps, number);
    if (step.state === "done") throw new Error(`Step ${number} is done, so it stays in the plan.`);
    if (step.state !== "dropped") { const { why: _, ...rest } = step; steps = steps.map((s) => (s === step ? { ...rest, state: "dropped", ...because } : s)); }
  }
  const news = fresh.filter((text) => !live(steps).some((s) => same(s.text, text)));
  if (news.length) {
    if (before !== undefined && before !== null) find(steps, before);
    const old = (text) => steps.find((s) => s.state === "dropped" && same(s.text, text));
    let id = next(steps);
    const made = news.map((text) => ({ id: old(text)?.id ?? id++, text, state: "left", added: true, ...because }));
    steps = steps.filter((s) => !made.some((m) => m.id === s.id));
    const at = steps.findIndex((s) => s.id === before);
    steps.splice(at < 0 ? steps.length : at, 0, ...made);
  }
  if (live(steps).length > MOST) throw new Error(`That makes more than ${MOST} steps. Keep to the main ones.`);
  if (!live(steps).length) throw new Error("That leaves no steps. Add what you do instead in the same call.");
  return settle(plan, steps, plan.note);
};
