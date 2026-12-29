// The pages there are, the person's own and those of add-ons, in one list the person puts in order. The
// top of the screen shows as many as fit, and a menu has the rest.
import { createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type Me, own } from "./api";
import { pageOf } from "./Frame";
import { Do, newId } from "./parts";

export interface Entry { key: string; title: string; to: string; id?: string; from?: string }

/** What stands for the home when the person has their cards there. */
export const CARDS = "evoker/cards";

/** Every page but the first, in the person's order. What has no place yet comes last. */
export function entries(me: Me): Entry[] {
  const all: Entry[] = [
    ...(me.screens.home === CARDS ? [] : [{ key: "cards", title: "Your cards", to: "#/cards", from: "Evoker" }]),
    ...me.addOns.filter(({ on }) => on).flatMap(({ name, title, pages }) => pages
      .filter(({ path, replaces }) => path === "/" && !(replaces && me.screens[replaces]?.startsWith(`${name}/`))).slice(0, 1)
      .map((page) => ({ key: `add-on:${name}`, title: page.title, to: `#/add-on/${name}/`, from: title }))),
    ...me.pages.map(({ id, title }) => ({ key: `page:${id}`, title, to: `#/page/${id}`, id })),
  ];
  const place = ({ key }: Entry) => (me.menu.includes(key) ? me.menu.indexOf(key) : Infinity);
  // Two without a place stay as they are: Infinity less Infinity is no number.
  return all.sort((a, b) => place(a) - place(b) || 0);
}

const isAt = (at: string, { to }: Entry) => (to.endsWith("/") ? at.startsWith(to) : at === to);
const SCREENS: Record<string, string> = { "#/cards": "Your cards", "#/settings": "Settings", "#/agents": "Agents", "#/checks": "Formal checks" };

/** What a page is called, if it is there. */
export function titleOf(me: Me, at: string): string | undefined {
  if (!at || at === "#/") return "Home";
  const [, name, path] = at.match(/^#\/add-on\/([^/]+)(\/.*)?$/) ?? [];
  const addOn = me.addOns.find((one) => one.name === name && one.on);
  return SCREENS[at.startsWith("#/settings/") ? "#/settings" : at] ?? me.pages.find(({ id }) => at === `#/page/${id}`)?.title ?? (addOn && pageOf(addOn, path ?? "/")?.title);
}

/** Opens the list where pages are added, named, put in order and removed. */
export const EditPages = createContext<() => void>(() => undefined);

export function Menu({ me, at }: { me: Me; at: string }) {
  const edit = useContext(EditPages);
  const all = entries(me);
  const here = all.find((one) => isAt(at, one));
  const room = useRef<HTMLElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(all.length);
  // The widths are read from a copy that is never seen, so that nothing jumps while they are.
  useLayoutEffect(() => {
    const measure = () => {
      const width = room.current!.clientWidth;
      const [more, ...sizes] = [...ghost.current!.children].map((one) => one.getBoundingClientRect().width + 4);
      const total = (count: number) => sizes.slice(0, count).reduce((sum, size) => sum + size, 0);
      if (total(sizes.length) <= width) return setFit(sizes.length);
      let count = sizes.length - 1;
      const at = all.findIndex((one) => one === here);
      while (count > 0 && total(count) + (at >= count ? Math.max(more!, sizes[at]! + 20) : more!) > width) count--;
      setFit(count);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(room.current!);
    observer.observe(ghost.current!);
    measure();
    return () => observer.disconnect();
  }, [JSON.stringify(all), here?.key]);
  // A press inside an add-on's page is not heard here, but takes the focus away.
  useEffect(() => {
    const close = () => list.current?.hidePopover();
    addEventListener("blur", close);
    addEventListener("hashchange", close);
    addEventListener("resize", close);
    return () => {
      removeEventListener("blur", close);
      removeEventListener("hashchange", close);
      removeEventListener("resize", close);
    };
  }, []);
  const opener = useRef<HTMLElement | null>(null);
  const under = (event: { currentTarget: HTMLElement }) => {
    opener.current = event.currentTarget;
  };
  const tucked = here && all.indexOf(here) >= fit ? here : undefined;
  const now = (one: Entry) => (one === here ? "page" as const : undefined);
  const arrow = <span class="more-arrow" aria-hidden="true" />;
  return (
    <>
      {!!all.length && (
        <button type="button" class="where" popovertarget="pages-menu" aria-haspopup="true" onClick={under}>
          <span>{here?.title ?? SCREENS[at] ?? "Home"}</span>{arrow}
        </button>
      )}
      <nav class="pages" aria-label="Pages" ref={room}>
        {all.slice(0, fit).map((one) => <a key={one.key} href={one.to} aria-current={now(one)}>{one.title}</a>)}
        {fit < all.length && (
          <button type="button" popovertarget="pages-menu" aria-haspopup="true" class={tucked ? "here" : undefined} onClick={under}>
            <span>{tucked?.title ?? "More"}</span>{arrow}
          </button>
        )}
        <div class="pages-ghost" aria-hidden="true" ref={ghost}>
          <span>More{arrow}</span>
          {all.map(({ key, title }) => <span key={key}>{title}</span>)}
        </div>
      </nav>
      <div id="pages-menu" class="pages-menu" popover="auto" ref={list} onToggle={(event) => {
        if (event.newState !== "open" || !opener.current) return;
        const { left, bottom } = opener.current.getBoundingClientRect();
        const box = event.currentTarget;
        box.style.top = `${bottom + 4}px`;
        box.style.left = `${Math.max(8, Math.min(left, innerWidth - box.offsetWidth - 8))}px`;
      }}>
        <a class="only-narrow" href="#/" aria-current={at === "#/" || !at ? "page" : undefined}>Home</a>
        {all.map((one, index) => <a key={one.key} class={index < fit ? "only-narrow" : undefined} href={one.to} aria-current={now(one)}>{one.title}</a>)}
        <button type="button" onClick={() => {
          list.current!.hidePopover();
          edit();
        }}>Edit pages</button>
      </div>
    </>
  );
}

/** A page that was just made opens ready to be arranged. */
export const fresh: { id?: string } = {};

export function PagesDialog({ me, renew, close }: { me: Me; renew: () => Promise<void>; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current!.showModal();
    // Going back leaves it as well.
    const leave = () => box.current?.close();
    addEventListener("hashchange", leave);
    return () => removeEventListener("hashchange", leave);
  }, []);
  const all = entries(me);
  const [name, setName] = useState("");
  const [why, setWhy] = useState("");
  const [going, setGoing] = useState<string>();
  const act = (what: { do: string } & Record<string, unknown>) => own(what).then(() => setWhy(""), (error: Error) => {
    setWhy(error.message);
    throw error;
  }).finally(renew);
  const move = (from: number, to: number) => {
    const keys = all.map(({ key }) => key);
    keys.splice(to, 0, ...keys.splice(from, 1));
    // What is of an add-on that is off keeps a place too.
    void act({ do: "orderPages", menu: [...keys, ...me.menu.filter((key) => key.startsWith("add-on:") && !keys.includes(key))] }).catch(() => undefined);
  };
  const remove = async (id: string) => {
    await act({ do: "removePage", id });
    setGoing(undefined);
    if (location.hash === `#/page/${id}`) location.hash = "#/";
  };
  const filled = (id: string) => Object.values(me.canvases[id] ?? {}).some((cards) => Array.isArray(cards) && cards.length);
  return (
    <dialog ref={box} class="leave pages-edit" onClose={close} aria-labelledby="pages-edit">
      <div class="title"><h2 id="pages-edit">Pages</h2><button type="button" class="button" onClick={() => box.current!.close()}>Done</button></div>
      <form class="line" onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim()) return;
        const id = newId();
        act({ do: "addPage", id, title: name }).then(() => {
          fresh.id = id;
          location.hash = `#/page/${id}`;
          box.current?.close();
        }, () => undefined);
      }}>
        <input value={name} maxLength={40} onInput={(event) => setName(event.currentTarget.value)} placeholder="Name of a new page" aria-label="Name of a new page" />
        <button class="button solid" disabled={!name.trim()}>Add</button>
      </form>
      {why && <p class="wrong" role="alert">{why}</p>}
      <ul class="pages-list" role="list">
        {all.map(({ key, title, id, from }, index) => (
          <li key={key}>
            {id && going === id ? <>
              <p>Remove {title}? How you arranged it goes too.</p>
              <Do solid what={() => remove(id)}>Remove</Do>
              <button type="button" class="button" onClick={() => setGoing(undefined)}>Keep</button>
            </> : <>
              {id ? <input key={title} defaultValue={title} maxLength={40} aria-label={`Name of ${title}`} onChange={(event) => {
                const field = event.currentTarget;
                act({ do: "renamePage", id, title: field.value }).catch(() => {
                  field.value = title;
                });
              }} /> : <p>{title} <span class="meta">{title === from ? "Add-on" : from === "Evoker" ? "" : `From ${from}`}</span></p>}
              <button type="button" class="icon" aria-label={`Move ${title} up`} disabled={!index} onClick={() => move(index, index - 1)}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 12l5-5 5 5" /></svg>
              </button>
              <button type="button" class="icon" aria-label={`Move ${title} down`} disabled={index === all.length - 1} onClick={() => move(index, index + 1)}>
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 8l5 5 5-5" /></svg>
              </button>
              {id ? <button type="button" class="icon" aria-label={`Remove ${title}`} onClick={() => (filled(id) ? setGoing(id) : void remove(id).catch(() => undefined))}>
                <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
              </button> : <span class="icon-room" />}
            </>}
          </li>
        ))}
      </ul>
      {!all.length && <p class="meta">Each page is a blank screen for cards of your choice. They show at the top.</p>}
    </dialog>
  );
}
