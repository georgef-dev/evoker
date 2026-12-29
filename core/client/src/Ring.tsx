// The ring: a circle for each thing that goes on, with its spark as far round as the thing is. Light runs along
// it while agents work, and it is amber while it waits for the person. Evoker's home has one, and add-ons draw
// their own with `<evoker-ring>`. What it shows is always there in words as well, beside it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

export type Standing = "NEEDS_YOU" | "WORKING" | "WAITING" | "DONE";
export interface Circle {
  id: string; title: string; state: Standing;
  /** So many done, of so many. Without, nobody can tell how far it is. */
  done?: number | null; of?: number | null;
  /** How many agents work on it. One that waits for the person can have some too. */
  atWork?: number;
}

const RANK: Record<Standing, number> = { NEEDS_YOU: 0, WORKING: 1, WAITING: 2, DONE: 3 };
export const pressing = <T extends { state: Standing }>(all: T[]): T[] => all
  .map((one, at) => ({ one, at })).sort((a, b) => RANK[a.one.state] - RANK[b.one.state] || a.at - b.at).map(({ one }) => one);

/** The circles there is room for: what matters most, each at the place it had among the others. */
export function chosen(all: Circle[], most: number): Circle[] {
  const first = new Set(pressing(all).slice(0, most));
  return all.filter((one) => first.has(one));
}

export const share = ({ state, done, of }: Circle) => (state === "DONE" ? 1 : done != null && of ? Math.min(1, Math.max(0, done / of)) : 0);

const WORDS: Record<Standing, string> = { NEEDS_YOU: "needs you", WORKING: "being worked on", WAITING: "waiting", DONE: "done" };
const inWords = (one: Circle) => `${one.title}: ${WORDS[one.state]}${one.of && one.state !== "DONE" ? `, ${one.done ?? 0} of ${one.of} done` : ""}`;

let pen: CanvasRenderingContext2D | null | undefined;
/** As much of a name as fits, and how wide that is. */
function cut(text: string, room: number, size: number, font: string): [string, number] {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return ["", 0];
  pen.font = `650 ${size}px ${font}`;
  let left = text;
  while (left && pen.measureText(left === text ? left : `${left}…`).width > room) left = left.slice(0, -1).trimEnd();
  const shown = left === text ? left : left.length > 2 ? `${left}…` : "";
  return [shown, pen.measureText(shown).width];
}

/** `big` and `small` are what stands in the middle: a number, and a word below it. */
export function Ring({ things, big, small, at, look, pick }: {
  things: Circle[]; big?: string | number; small?: string;
  /** The one that stands out, by its id, and what hears that another one is pointed at. */
  at?: string; look?: (id?: string) => void; pick?: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  const [, setFont] = useState(false);
  useLayoutEffect(() => {
    const measure = () => setSize(box.current!.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    measure();
    return () => observer.disconnect();
  }, []);
  // The names are measured, so they are again once their font is there.
  useEffect(() => void document.fonts?.ready.then(() => setFont(true)), []);
  const wide = size >= 460;
  const all = chosen(things, wide ? 5 : 4);
  const font = size && box.current ? getComputedStyle(box.current).fontFamily : "sans-serif";
  const thick = size * (wide ? 0.0435 : 0.05);
  const spark = thick * 0.74;
  const middle = size / 2;
  const outer = middle - spark - 3;
  const radius = (index: number) => outer - index * thick * 1.8;
  const inner = radius(Math.max(0, all.length - 1)) - thick;
  const number = Math.max(0, Math.min(size * 0.217, inner * 1.05));
  const label = Math.max(14, Math.min(17, size * 0.0246));
  const names = all.map((one, index): [string, number] => (wide ? cut(one.title, radius(index) * 0.92, label, font) : ["", 0]));
  const before = spark + thick * 0.4;
  /** Where a circle ends, of 100: before its own name, and before one further in that reaches out to it. */
  const endOf = (index: number) => {
    const r = radius(index);
    const round = 2 * Math.PI * r;
    const [name, across] = names[index]!;
    let gap = name ? (across + spark + thick * 1.2) / round : 0;
    names.forEach(([other, wideness], at) => {
      const top = radius(at) + label * 0.5;
      if (at <= index || !other || top >= r || before + wideness + thick * 0.7 < Math.sqrt(r * r - top * top)) return;
      gap = Math.max(gap, (Math.acos((radius(at) - label * 0.6) / r) * r + thick * 0.6) / round);
    });
    return 100 - gap * 100;
  };
  return (
    <div class="ring" ref={box} style={{ height: `${size}px` }}>
      {size > 0 && (
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={all.map(inWords).join(". ") || "Nothing goes on"}>
          {!all.length && <circle class="ring-track" cx={middle} cy={middle} r={outer} stroke-width={thick} />}
          {all.map((one, index) => {
            const r = radius(index);
            const [name] = names[index]!;
            // The name stands where its circle would end, so all the way round ends before it.
            const end = endOf(index);
            const far = share(one);
            const length = far * end;
            // Light runs up to the spark, or all the way round when there is no telling how far it is.
            const run = length > 7 ? length : end;
            const waits = one.state === "WAITING";
            const track = { cx: middle, cy: middle, r, pathLength: 100, "stroke-width": thick, transform: `rotate(-90 ${middle} ${middle})` };
            const press = pick && (() => pick(one.id));
            return (
              <g key={one.id} class={`ring-one is-${one.state.toLowerCase().replace("_", "-")}${at && at !== one.id ? " is-back" : ""}${press ? " ring-press" : ""}`}
                onClick={press} onPointerEnter={look && (() => look(one.id))} onPointerLeave={look && (() => look())}>
                <circle class="ring-track" {...track} stroke-dasharray={`${end} 100`} />
                <circle class="ring-far" {...track} stroke-dasharray={`${length} 100`} style={{ opacity: length ? undefined : 0 }} />
                {(one.state === "WORKING" || !!one.atWork) && <circle class="ring-run" {...track} stroke-dasharray="5 100" style={{ "--to": `${5 - run}` }} />}
                <g class="ring-at" style={{ transform: `rotate(${length * 3.6}deg)`, transformOrigin: `${middle}px ${middle}px` }}>
                  {one.state === "NEEDS_YOU" && <circle class="ring-calls" cx={middle} cy={middle - r} r={spark * 1.75} />}
                  <circle class="ring-spark" cx={middle} cy={middle - r} r={waits ? spark * 0.7 : spark} stroke-width={waits ? Math.max(2, thick * 0.09) : spark * 0.38} />
                </g>
                {name && <text x={middle - before} y={middle - r + label * 0.35} text-anchor="end" font-size={label}>{name}</text>}
              </g>
            );
          })}
        </svg>
      )}
      {big !== undefined && size > 0 && (
        <div class="ring-middle" aria-hidden="true">
          <b style={{ fontSize: `${number}px` }}>{big}</b>
          {small && <span style={{ fontSize: `${Math.max(13, Math.min(24, number * 0.17))}px` }}>{small}</span>}
        </div>
      )}
    </div>
  );
}
