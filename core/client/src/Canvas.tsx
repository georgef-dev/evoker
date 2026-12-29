// The screen: blank but for what the person put there. The pencil lets them move it all.
import { Component, type ComponentChildren, type TargetedPointerEvent } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Me, own } from "./api";
import { ways } from "./align";
import { Bar } from "./Bar";
import { allCards, type CardKind, placed } from "./cards";
import { bottom, type Card, flow, freeSpot, inOrder, LEAST_ROWS, NARROW, ROW, settle, WIDE, within } from "./layout";
import { Logo } from "./Logo";
import { newId } from "./parts";
import { EditPages, fresh } from "./Pages";

const WIDE_FROM = 760;

/** What a screen starts with, until it is arranged: as high as the screen. */
function first(columns: number, rows: number): Card[] {
  if (columns === NARROW) {
    return [
      { piece: "chat", x: 0, y: 0, w: 12, h: rows },
      { piece: "repositories", x: 0, y: rows, w: 12, h: 24 },
      { piece: "work", x: 0, y: rows + 24, w: 12, h: 26 },
    ];
  }
  const half = Math.floor(rows / 2);
  return [
    { piece: "chat", x: 0, y: 0, w: 12, h: rows },
    { piece: "work", x: 12, y: 0, w: 12, h: half },
    { piece: "repositories", x: 12, y: half, w: 12, h: rows - half },
  ];
}

/** A page that was arranged on another kind of device only: the same cards, as they fit here. */
function fitted(cards: Card[], columns: number): Card[] {
  const w = 12;
  return inOrder(cards).reduce<Card[]>((all, { piece, h }) => [...all, { piece, w, h, ...freeSpot(all, w, h, columns) }], []);
}

class Guard extends Component<{ children: ComponentChildren }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return <><p>This card has failed. Everything else goes on.</p>
      <button type="button" class="button" onClick={() => this.setState({ failed: false })}>Try again</button></>;
  }
}

const isCards = (value: unknown): value is Card[] =>
  Array.isArray(value) && value.every((card) => typeof card?.piece === "string" && [card.x, card.y, card.w, card.h].every(Number.isFinite));

/** Says how many rows what is in it takes, now and whenever that changes. */
function Grows({ tell, children }: { tell: (rows: number) => void; children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // The place around it has some room of its own.
    const measure = () => tell(Math.ceil((box.current!.offsetHeight + 8) / ROW));
    const observer = new ResizeObserver(measure);
    observer.observe(box.current!);
    measure();
    return () => observer.disconnect();
  }, []);
  return <div ref={box}>{children}</div>;
}

export function Pencil({ press }: { press: () => void }) {
  return (
    <button type="button" class="icon" title="Arrange this screen" aria-label="Arrange this screen" onClick={press}>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
        <path d="M3.5 16.5l.8-3.6L13.6 3.6a1.4 1.4 0 0 1 2 0l.8.8a1.4 1.4 0 0 1 0 2L7.1 15.7zM11.8 5.4l2.8 2.8" />
      </svg>
    </button>
  );
}

/** The home when the person arranges it or did: `start` is what they begin with, and `foot` stays below it all. */
interface AsHome { device: "phone" | "wide"; start?: Card[]; foot: ComponentChildren; done: () => void }

/** The person's cards: the first screen, a page they made, or the home their own way. */
export function Canvas({ me, renew, there, page, home, at = "#/" }: {
  me: Me; renew: () => Promise<void>; there: boolean; page?: Me["pages"][number]; home?: AsHome; at?: string;
}) {
  const all = allCards(me);
  const found = new Map<string, ReturnType<typeof placed>>();
  const find = (piece: string) => {
    if (!found.has(piece)) found.set(piece, placed(me, all, piece));
    return found.get(piece);
  };
  const kindOf = (piece: string): CardKind => find(piece)!.kind;
  const place = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(innerWidth);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => setRoom(place.current!.clientWidth));
    observer.observe(place.current!);
    return () => observer.disconnect();
  }, []);
  const device = home?.device ?? (room < WIDE_FROM ? "phone" : "wide");
  const columns = device === "phone" ? NARROW : WIDE;
  const id = home ? "home" : page?.id;
  const places = id ? me.canvases[id] ?? {} : me.canvas;
  const kept = places[device];
  const elsewhere = places[device === "phone" ? "wide" : "phone"];
  const [start] = useState(() => ({
    phone: first(NARROW, Math.max(24, Math.floor((innerHeight - 64) / ROW))),
    wide: first(WIDE, Math.max(30, Math.floor((innerHeight - 64) / ROW))),
  }));
  const [drafts, setDrafts] = useState<Record<string, Card[]>>({});
  const cards = (drafts[device] ?? (isCards(kept) ? kept : home ? home.start ?? [] : !page ? start[device] : isCards(elsewhere) ? fitted(elsewhere, columns) : [])).filter(({ piece }) => find(piece));
  // What is of an add-on that is off keeps its place.
  const away = (drafts[device] ?? (isCards(kept) ? kept : [])).filter(({ piece }) => !find(piece));
  const editPages = useContext(EditPages);
  const [editing, setEditing] = useState(() => !!home?.start || (!!page && fresh.id === page.id));
  // How many rows each card takes that is as high as what is in it.
  const [heights, setHeights] = useState<Record<string, number>>({});
  const flowing = flow(cards, heights);
  const edit = () => {
    // They go on from what they see. What has nothing to show now still needs room for its name.
    const seen = flowing.reduce((all, { piece }) => {
      const card = all.find((one) => one.piece === piece)!;
      return card.h < LEAST_ROWS ? settle(all, { ...card, h: LEAST_ROWS }) : all;
    }, flowing);
    setDrafts({ ...drafts, [device]: [...seen, ...away] });
    setEditing(true);
  };
  const [resetting, setResetting] = useState(false);
  useEffect(() => {
    if (page && fresh.id === page.id) delete fresh.id;
  }, []);
  const [past, setPast] = useState<Card[][]>([]);
  const [why, setWhy] = useState("");
  // While Evoker aligns the cards, which of the good ways it is at. A new page begins like that.
  const [way, setWay] = useState<number | undefined>(() => (editing && page ? 0 : undefined));
  useEffect(() => {
    setPast([]);
    if (!editing || !page) setWay(undefined);
  }, [device]);
  const put = (shown: Card[]) => {
    const next = [...shown, ...away];
    setDrafts({ ...drafts, [device]: next });
    own({ do: "arrange", device, page: id ?? null, cards: next }).then(() => {
      setWhy("");
      // Whoever comes back to this page finds it as it is now.
      void renew();
    }, (error: Error) => setWhy(error.message));
  };
  const change = (next: Card[]) => {
    setPast([...past, cards]);
    put(next);
  };

  /** A card whose height is not the person's to choose, at the height it has. */
  const fit = (card: Card): Card => {
    const { square, bare } = kindOf(card.piece);
    if (square) return { ...card, h: Math.max(LEAST_ROWS, Math.ceil(((card.w / columns) * room) / ROW)) };
    return bare ? { ...card, h: Math.max(LEAST_ROWS, heights[card.piece] ?? card.h) } : card;
  };

  /** The same cards, lined up to fill the screen. */
  const align = (these: Card[], at: number) => {
    const rows = Math.max(30, Math.floor((innerHeight - (home ? 160 : 64)) / ROW));
    const wishes = these.map(({ piece }) => {
      const [w, h] = piece === "chat" ? [9, rows] : kindOf(piece).size ?? [8, 24];
      return { piece, w, h: Math.min(h, rows) };
    });
    const all = ways(wishes, { columns, rows, least: Math.ceil((280 / room) * columns) });
    setWay(all.length ? at % all.length : 0);
    // What is as high as what is in it does not take the height it is given, and what is below moves along.
    const chosen = all[at % all.length] ?? these;
    change(flow(chosen, Object.fromEntries(chosen.map((card) => [card.piece, fit(card).h]))));
  };
  /** Adds or takes away. */
  const choose = (these: Card[]) => (way === undefined ? change(these) : align(these, 0));

  // A new card can land below what is seen, so the person is taken there.
  const added = useRef<string | undefined>(undefined);
  useEffect(() => {
    const card = added.current && place.current?.querySelector(`[data-piece="${CSS.escape(added.current)}"]`);
    if (!card) return;
    added.current = undefined;
    card.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    card.classList.add("just-added");
    setTimeout(() => card.classList.remove("just-added"), 2400);
  });

  // What is held, and where it would land.
  const [held, setHeld] = useState<{ card: Card; left: number; top: number }>();
  const least = Math.ceil((120 / room) * columns);
  const hold = (card: Card, sizes: boolean) => (event: TargetedPointerEvent<HTMLElement>) => {
    if (!editing || event.button) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY + scrollY };
    let landed = card;
    const move = (at: PointerEvent) => {
      const dx = at.clientX - from.x;
      const dy = at.clientY + scrollY - from.y;
      const across = Math.round((dx / place.current!.clientWidth) * columns);
      const down = Math.round(dy / ROW);
      landed = within(sizes ? { ...card, w: Math.min(card.w + across, columns - card.x), h: card.h + down }
        : { ...card, x: card.x + across, y: card.y + down }, columns, least) as Card;
      landed = fit({ ...landed, piece: card.piece });
      setHeld({ card: landed, left: dx, top: dy });
      if (at.clientY > innerHeight - 60) scrollBy(0, 12);
      if (at.clientY < 60) scrollBy(0, -12);
    };
    const end = (at: PointerEvent) => {
      target.removeEventListener("pointermove", move);
      setHeld(undefined);
      if (at.type === "pointerup" && JSON.stringify(landed) !== JSON.stringify(card)) {
        setWay(undefined);
        change(settle(cards, landed));
      }
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end, { once: true });
    target.addEventListener("pointercancel", end, { once: true });
  };
  const keys = (card: Card, sizes: boolean) => (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    const [x, y] = step as [number, number];
    const next = within(sizes ? { ...card, w: card.w + x, h: card.h + y } : { ...card, x: card.x + x, y: card.y + y }, columns, least);
    setWay(undefined);
    change(settle(cards, fit({ ...next, piece: card.piece })));
  };

  const shown = held ? settle(cards, held.card) : editing ? cards : flowing;
  const others = Object.entries(all).filter(([name, { many }]) => many || !cards.some(({ piece }) => find(piece)!.of === name));
  return (
    <main class={[home && "home", editing && "editing"].filter(Boolean).join(" ") || undefined}>
      {!(home && cards.some(({ piece }) => piece === "now")) && <h1 class="sr-only">{home ? "Home" : page?.title ?? "Your cards"}</h1>}
      {editing ? (
        <header>
          <span class="logo"><Logo /></span>
          {why && <span class="wrong" role="alert">{why}</span>}
          <span class="space" />
          <button type="button" class="button" onClick={editPages}>Pages</button>
          <button type="button" class="button" disabled={!cards.length} onClick={() => align(cards, way === undefined ? 0 : way + 1)}>{way === undefined ? "Align" : "Shuffle"}</button>
          <button type="button" class="button" disabled={!past.length} onClick={() => {
            setWay(undefined);
            put(past.at(-1)!);
            setPast(past.slice(0, -1));
          }}>Undo</button>
          <button type="button" class="button solid" onClick={() => {
            setEditing(false);
            setResetting(false);
            home?.done();
          }}>Done</button>
        </header>
      ) : (
        <Bar me={me} at={page ? `#/page/${page.id}` : at}>
          {!there && <span class="meta">Reconnecting…</span>}
          <Pencil press={edit} />
        </Bar>
      )}
      {editing && (!!others.length || home) && (
        <div class="add-cards" aria-label="Add a card">
          {others.map(([name, { title, size, many }]) => (
            <button key={name} type="button" class="button" onClick={() => {
              const [w, h] = [columns === NARROW ? 12 : Math.min(size?.[0] ?? 8, WIDE), size?.[1] ?? 24];
              const piece = many ? `${name}#${newId()}` : name;
              added.current = piece;
              const high = fit({ piece, x: 0, y: 0, w, h }).h;
              choose([...cards, { piece, ...freeSpot(cards, w, high, columns), w, h: high }]);
            }}>+ {title}</button>
          ))}
          {home && isCards(kept) && !resetting && <button type="button" class="text-control" onClick={() => setResetting(true)}>Back to the original</button>}
        </div>
      )}
      {editing && resetting && (
        <div class="need-box back-to">
          <p><strong>Go back to the original home?</strong> How you arranged it here is gone then. Your {device === "phone" ? "computer" : "phone"} stays as it is, and so do your cards.</p>
          <div class="buttons">
            <button type="button" class="button solid" onClick={() => void own({ do: "arrange", device, page: "home", cards: null }).then(renew).then(() => home!.done(), (error: Error) => setWhy(error.message))}>Go back to the original</button>
            <button type="button" class="button" onClick={() => setResetting(false)}>Keep it</button>
          </div>
        </div>
      )}
      <div class={home && "home-scroll"}>
      <div class="canvas" ref={place} style={{ height: `${bottom(shown) * ROW + (editing ? 400 : 0)}px` }}>
        {!cards.length && !editing && <p class="lede">This {page ? "page" : "screen"} is blank. The pencil lets you put things on it.</p>}
        {/* Moved in the page, what is of an add-on would load anew each time. */}
        {(editing ? shown : inOrder(shown)).map((card) => {
          const { piece, x, y, w, h } = card;
          const now = cards.find((one) => one.piece === piece)!;
          const { title, show, bare } = kindOf(piece);
          return (
            <div key={piece} data-piece={piece} class={["place", bare && "is-bare", held?.card.piece === piece && "held"].filter(Boolean).join(" ")}
              style={{ left: `${(x / columns) * 100}%`, top: `${y * ROW}px`, width: `${(w / columns) * 100}%`, height: `${h * ROW}px` }}>
              <section class={bare ? "bare" : `card card-${piece.includes("/") ? "frame" : piece}`} aria-label={title} inert={editing}>
                <Guard>{bare ? <Grows tell={(rows) => setHeights((all) => (all[piece] === rows ? all : { ...all, [piece]: rows }))}>{show(me, renew)}</Grows> : show(me, renew)}</Guard>
              </section>
              {editing && <>
                <button type="button" class="grip" aria-label={`Move ${title}`} onPointerDown={hold(now, false)} onKeyDown={keys(now, false)}>
                  <span>{title}</span>
                </button>
                <button type="button" class="remove" aria-label={`Remove ${title}`} onClick={() => choose(cards.filter((one) => one !== now))}>
                  <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
                </button>
                <button type="button" class="size" aria-label={`Resize ${title}`} onPointerDown={hold(now, true)} onKeyDown={keys(now, true)}>
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M16 7v9H7" /></svg>
                </button>
              </>}
            </div>
          );
        })}
      </div>
      </div>
      {!editing && home?.foot}
    </main>
  );
}
