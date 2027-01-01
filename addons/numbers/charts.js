// Drawing: small pieces of page, words for sums and times, and columns over days.
const make = (tag, className, ...inside) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...inside.flat().filter((one) => one !== null && one !== undefined && one !== false));
  return node;
};
const words = {
  money: (cents) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100),
  dollars: (cents) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: cents % 100 ? 2 : 0 })}`,
  time: (ms) => {
    const minutes = Math.round(ms / 60000);
    if (minutes < 1) return ms > 0 ? "under 1 min" : "0 min";
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
    return `${Math.floor(hours / 24)} days${hours % 24 ? ` ${hours % 24} h` : ""}`;
  },
  many: (n, one, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`,
  date: (day) => new Date(day).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
  when: (at) => `${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`,
  share: (part, all) => { const p = all ? (part / all) * 100 : 0; return p > 0 && p < 1 ? "under 1%" : `${Math.round(p)}%`; },
  // "Today", a day, or the days of a week.
  bucket: (b) => {
    const end = figures.later(b.to, -1);
    if (!b.week || +end === +b.from) return +b.from === +figures.dayOf(Date.now()) ? "Today" : words.date(b.from);
    return `${words.date(b.from)} to ${words.date(end)}`;
  },
};

const svg = (tag, values = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(values)) node.setAttribute(name, value);
  return node;
};
// The steps of the scale: round numbers, two or three of them.
const STEPS = {
  money: [1, 2, 5, 10, 25, 50, 100, 200, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000],
  time: [1, 5, 10, 15, 30, 60, 120, 240, 480, 720, 1440, 2880, 5760, 14400].map((m) => m * 60000),
  count: [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 5000],
};
const stepOf = (most, unit) => STEPS[unit].find((s) => most / s <= 3) ?? Math.ceil(most / 3);
const said = { money: words.dollars, time: words.time, count: (n) => n.toLocaleString("en-US") };

// Columns over days. `up` and `down` are series, `{ key, name, color }`, put on top of each other from the line in the middle;
// `value(bucket, key)` gives how much. `line` draws one series as a line instead.
// Big ones have a scale, and tell the numbers of a day on a press, under the mouse, or with the arrow keys.
const columns = (box, { buckets, up, down = [], value, unit, line, label, big, pick }) => {
  const draw = () => {
    const width = Math.floor(box.clientWidth);
    if (!width) return;
    const sum = (b, series) => series.reduce((n, s) => n + value(b, s.key), 0);
    const top = Math.max(0, ...buckets.map((b) => sum(b, up)));
    const under = Math.max(0, ...buckets.map((b) => sum(b, down)));
    const step = stepOf(Math.max(top, under, unit === "time" ? 60000 : 1), unit);
    const high = big ? Math.max(step, Math.ceil(top / step) * step) : Math.max(top, under ? 0 : 1);
    const low = big ? Math.ceil(under / step) * step : under;
    const ticks = [];
    if (big) for (let t = -low; t <= high; t += step) ticks.push(t);
    const gutter = big ? Math.max(...ticks.map((t) => said[unit](Math.abs(t)).length)) * 7 + 10 : 0;
    const [foot, head] = [22, big ? 10 : 2];
    const plot = big ? 180 : Math.max(36, Math.min(240, box.clientHeight - foot - head)); // On a card, what room there is.
    const height = head + plot + foot;
    const y = (v) => head + ((high - v) / (high + low || 1)) * plot;
    const slot = (width - gutter) / buckets.length;
    const thick = Math.max(2, Math.min(24, slot * 0.62));
    const middle = (i) => gutter + slot * (i + 0.5);
    const root = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": label });
    for (const t of ticks) {
      if (t) root.append(svg("line", { class: "grid", x1: gutter, x2: width, y1: y(t), y2: y(t) }));
      const text = svg("text", { x: gutter - 8, y: y(t) + 4, "text-anchor": "end" });
      text.textContent = said[unit](Math.abs(t));
      root.append(text);
    }
    const marks = buckets.map((b, i) => {
      const group = svg("g", { class: "column" });
      if (line) return group;
      for (const [series, way] of [[up, 1], [down, -1]]) {
        const there = series.filter((s) => value(b, s.key) > 0);
        let from = 0;
        there.forEach((s, n) => {
          const to = from + value(b, s.key);
          const [a, z] = [y(way * from), y(way * to)];
          // A little air between what lies on each other, but nothing so thin that it is gone.
          const gap = n && Math.abs(a - z) > 4 ? 2 : 0;
          const tall = Math.max(1.5, Math.abs(a - z) - gap);
          const x = middle(i) - thick / 2;
          const start = a - way * gap;
          const end = start - way * tall;
          const r = n === there.length - 1 ? Math.min(4, tall, thick / 2) : 0;
          group.append(svg("path", { style: `fill: ${s.color}`, d: `M${x} ${start}V${end + way * r}Q${x} ${end} ${x + r} ${end}H${x + thick - r}Q${x + thick} ${end} ${x + thick} ${end + way * r}V${start}Z` }));
          from = to;
        });
      }
      return group;
    });
    root.append(...marks);
    root.append(svg("line", { class: "ground", x1: gutter, x2: width, y1: y(0), y2: y(0) }));
    if (line) {
      const points = buckets.map((b, i) => [middle(i), y(value(b, up[0].key))]);
      if (points.length > 1) root.append(svg("path", { class: "line", style: `stroke: ${up[0].color}`, d: `M${points.map((p) => p.join(" ")).join("L")}` }));
      points.forEach(([cx, cy], i) => { if (i === points.length - 1 || points.length <= 10) marks[i].append(svg("circle", { style: `fill: ${up[0].color}`, cx, cy, r: 4 })); });
      root.append(...marks);
    }
    // As many days are named as there is room for, and always the last.
    const each = big ? Math.ceil((buckets.length * 58) / (width - gutter)) : buckets.length - 1 || 1;
    buckets.forEach((b, i) => {
      if ((buckets.length - 1 - i) % each) return;
      const alone = buckets.length === 1;
      const last = i === buckets.length - 1 && !alone && (!big || middle(i) + 24 > width);
      const first = i === 0 && !big && !alone;
      const text = svg("text", { x: first ? gutter : last ? width : middle(i), y: height - 5, "text-anchor": first ? "start" : last ? "end" : "middle" });
      text.textContent = b.week ? words.date(b.from) : words.bucket(b);
      root.append(text);
    });
    if (big) {
      let on = -1;
      const choose = (i) => {
        if (i === on) return;
        marks[on]?.classList.remove("on");
        on = i;
        marks[on]?.classList.add("on");
        root.classList.toggle("chosen", on >= 0);
        pick(on >= 0 ? buckets[on] : null);
      };
      buckets.forEach((b, i) => {
        const area = svg("rect", { class: "area", x: gutter + slot * i, y: 0, width: slot, height });
        area.addEventListener("pointerenter", () => choose(i));
        area.addEventListener("pointerdown", () => choose(i));
        root.append(area);
      });
      root.addEventListener("pointerleave", (event) => { if (event.pointerType === "mouse") choose(-1); });
      root.setAttribute("tabindex", "0");
      root.addEventListener("keydown", ({ key }) => {
        if (key === "ArrowLeft") choose(on <= 0 ? buckets.length - 1 : on - 1);
        else if (key === "ArrowRight") choose(on >= buckets.length - 1 ? 0 : on + 1);
        else if (key === "Escape") choose(-1);
      });
      root.addEventListener("blur", () => choose(-1));
      choose(-1);
    }
    box.replaceChildren(root);
  };
  box.redraw = draw;
  if (!box.seen) {
    const size = () => (big ? `${box.clientWidth}` : `${box.clientWidth} ${box.clientHeight}`);
    box.seen = size();
    new ResizeObserver(() => { if (size() !== box.seen) { box.seen = size(); box.redraw(); } }).observe(box);
  }
  draw();
};
