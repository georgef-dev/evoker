// What each card is set to: the charts on it, each with its projects and days, and a title. A card is known by the
// id Evoker gave it, its `slot`.
const cards = (() => {
  const CHARTS = ["now", "money", "kinds", "time", "waits", "reviews", "ends"];
  // The card of the add-on Time spent was called this. It shows the same here.
  const ONCE = { top: "time" };
  const MOST = 6; // Charts on one card.
  // Days that move with today, so that a card stays useful.
  const PERIODS = { 1: ["Today", "today"], 7: ["Last 7 days", "last 7 days"], 30: ["Last 30 days", "last 30 days"], 90: ["Last 90 days", "last 90 days"], all: ["All days", "all days"] };
  // A chart put on a card starts with the projects and days of `like`, the one before it.
  const fresh = (chart, like) => ({ chart, projects: (like?.projects ?? []).map((p) => ({ ...p })), period: like?.period ?? "7" });
  const clean = (items) => items.filter((x) => CHARTS.includes(x?.chart)).map((x) => ({ chart: x.chart, projects: Array.isArray(x.projects) ? x.projects.filter((p) => p?.key) : [], period: Object.hasOwn(PERIODS, x.period) ? x.period : "7" }));

  // What is set for a card. Until it is set up, it holds none. Before 0.5.0 there were cards named after a chart,
  // which held that one, and what was placed then has that name as its id. Version 0.3.0 kept one chart in a row's own fields, without `items`.
  const of = (rows, slot) => {
    const [row] = rows.filter((r) => r.slot === slot && (Array.isArray(r.items) || CHARTS.includes(r.chart))).sort((a, b) => Number(b.id) - Number(a.id));
    const chart = ONCE[slot] ?? slot;
    if (!row) return { id: null, title: "", items: CHARTS.includes(chart) ? [fresh(chart)] : [] };
    return { id: row.id, title: row.title ?? "", items: clean(Array.isArray(row.items) ? row.items : [row]) };
  };
  const watch = (show, failed) => evoker.live("{ numbers_cards(first: 100) { nodes { id slot chart projects period title items } } }", {}, ({ numbers_cards }) => show(numbers_cards.nodes), failed);
  // The first chart is kept in the row's own fields too, which must have a value.
  const save = async (slot, { id, title, items }) => {
    const input = { slot, title, items, chart: items[0]?.chart ?? "none", projects: items[0]?.projects ?? [], period: items[0]?.period ?? "7" };
    return (await evoker.ask("mutation($id: ID, $input: numbers_CardInput!) { it: numbers_putCard(id: $id, input: $input) { id } }", { id, input })).it.id;
  };

  // Chosen projects that are not there any more.
  const lost = (item, groups) => (item.chart === "now" ? [] : item.projects.filter((p) => !groups.names.has(p.key) || groups.gone.has(p.key)));
  const days = (period) => ({ days: period === "all" ? null : Number(period) });
  // In a few words, what a chart is set to.
  const words = (item, groups) => {
    const names = item.projects.map((p) => (groups.names.get(p.key) ?? p.name).replace(/ \(removed\)$/, ""));
    const who = names.length > 2 ? `${names.length} projects` : names.join(" + ") || "All projects";
    return `${who}, ${PERIODS[item.period][1]}`;
  };
  return { CHARTS, MOST, PERIODS, fresh, of, watch, save, lost, days, words };
})();
