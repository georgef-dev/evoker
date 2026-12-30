// The settings at a glance: each thing that can be set has a picture of how it is now, which is also the
// place to change it. What is long, such as all about one add-on, is on a page of its own.
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useId, useRef, useState } from "preact/hooks";
import { amount } from "./amount";
import { type AddOn, type Backup, backups, type Me, own, useAsk } from "./api";
import { needsLook, standing } from "./add-ons";
import { Kept, useKeep } from "./fields";
import { standsIn } from "./Instead";
import { dot, useModels, inShort } from "./Models";
import { CARDS, EditPages, entries } from "./Pages";
import { Do, money, when } from "./parts";
import { themes } from "./themes";

type Screen = { me: Me; renew: () => Promise<void> };
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** As few digits as say it: `$25`, and `$2.50`. */
const short = (cents: number) => money(cents).replace(/\.00$/, "");

function Tile({ title, about, wide, need, to, more, said, children }: {
  title: ComponentChildren; about?: ComponentChildren; wide: number; need?: boolean; to?: string; more?: string; said?: ComponentChildren; children?: ComponentChildren;
}) {
  const id = useId();
  return (
    <section class={need ? "tile is-need" : "tile"} style={{ "--wide": wide }} aria-labelledby={id}>
      <div class="tile-head">
        <h2 id={id}>{title}</h2>
        {to && <a class="text-control" href={to}>{more}</a>}
      </div>
      {about && <p class="meta">{about}</p>}
      <div class="tile-in">{children}</div>
      <p class="said-line">{said}</p>
    </section>
  );
}

/** Steps on a line, of which one holds. It can be dragged, pressed, or moved with the arrow keys. */
function Scale({ label, steps, at, choose }: { label: string; steps: [string, string][]; at: string; choose: (to: string) => Promise<boolean> }) {
  const held = useRef(false);
  const kept = Math.max(0, steps.findIndex(([value]) => value === at));
  const [now, setNow] = useState(kept);
  // What was kept before does not take it out of the person's hand.
  useEffect(() => {
    if (!held.current) setNow(kept);
  }, [kept, steps.length]);
  const far = (index: number) => index / (steps.length - 1);
  return (
    <div class="scale" style={{ "--far": far(now), "--steps": steps.length }}>
      <div class="scale-line" aria-hidden="true"><span />{steps.map(([value], index) => <i key={value} class={index <= now ? "in" : undefined} style={{ "--at": far(index) }} />)}</div>
      <input type="range" min={0} max={steps.length - 1} step={1} value={now} aria-label={label} aria-valuetext={steps[now]![1]}
        onInput={(event) => setNow(Number(event.currentTarget.value))}
        onPointerDown={() => { held.current = true; }} onPointerUp={() => { held.current = false; }} onPointerCancel={() => { held.current = false; }}
        onChange={(event) => void choose(steps[Number(event.currentTarget.value)]![0]).then((went) => went || setNow(kept))} />
      <div class="scale-words" aria-hidden="true">{steps.map(([value, words], index) => <span key={value} class={index === now ? "is-now" : undefined} style={{ "--at": far(index) }}>{words}</span>)}</div>
    </div>
  );
}

/** Dollars, on a line and as a field for any other sum. `none` is what is kept for no limit. */
function Dollars({ me, renew, name, title, about, label, sums, none, wide, need, top }: Screen & {
  name: string; title: string; about: ComponentChildren; label: string; sums: number[]; none?: string; wide: number; need?: boolean; top?: ComponentChildren;
}) {
  const [said, keep] = useKeep();
  const cents = (me.settings[name] as number | null) || null;
  const put = (value: string) => keep(own({ do: "set", name, value }).then(renew));
  const all = [...new Set([...sums.map((sum) => sum * 100), ...(cents ? [cents] : [])])].sort((a, b) => a - b);
  const steps: [string, string][] = [...all.map((sum): [string, string] => [String(sum), short(sum)]), ...(none === undefined ? [] : [[none, "None"] as [string, string]])];
  return (
    <Tile wide={wide} need={need} said={said} about={about} title={<label class="tile-field"><span>{title}</span>
      <Kept number before="$" label={label} placeholder={none === undefined ? undefined : "None"} at={cents === null ? "" : String(cents / 100)}
        keep={(value) => put(value ? String(amount(value, cents ?? 0) ?? value) : none ?? "")} /></label>}>
      {top}
      <Scale label={label} steps={steps} at={cents === null ? none ?? "" : String(cents)} choose={put} />
    </Tile>
  );
}

function Stretch({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const steps: [string, string][] = [["30", "30 min"], ["60", "1 h"], ["180", "3 h"], ["360", "6 h"], ["720", "12 h"]];
  const at = String(me.settings["time.work"]);
  return (
    <Tile wide={4} title={`At most ${steps.find(([value]) => value === at)?.[1].replace("min", "minutes").replace(/^1 h$/, "1 hour").replace(/ h$/, " hours") ?? `${at} minutes`} at a stretch`} about="An agent that goes on longer is ended, and tries again." said={said}>
      <Scale label="One stretch of work" steps={steps.some(([value]) => value === at) ? steps : [[at, `${at} min`], ...steps]} at={at}
        choose={(value) => keep(own({ do: "set", name: "time.work", value }).then(renew))} />
    </Tile>
  );
}

/** A small home in the colours of a theme. */
function Swatch({ shown }: { shown: string[] }) {
  return (
    <span class="swatch" aria-hidden="true">{shown.map((one) => {
      const theme = themes[one]!;
      return (
        <span key={one} style={{ background: theme.page }}>
          <svg viewBox="0 0 48 48" fill="none" stroke-width="6" stroke-linecap="round"><circle cx="24" cy="24" r="18" stroke={theme["line-strong"]} /><path d="M24 6a18 18 0 0 1 12.700 30.700" stroke={theme.live} /></svg>
        </span>
      );
    })}</span>
  );
}

function Theme({ me, renew }: Screen) {
  const all: [string, string, string[]][] = [
    ["device", "Like this device", ["dark", "light"]],
    ...Object.entries(themes).map(([name, { title }]): [string, string, string[]] => [name, title, [name]]),
  ];
  return (
    <Tile wide={5} title={me.theme === "device" ? "It looks like this device" : `It looks ${themes[me.theme]?.title ?? "its own way"}`}>
      <fieldset class="themes">
        <legend class="sr-only">Theme</legend>
        {all.map(([name, title, shown]) => (
          <label key={name}>
            <input type="radio" name="theme" checked={me.theme === name} onChange={() => void own({ do: "setTheme", theme: name }).then(renew)} />
            <Swatch shown={shown} />
            <span>{title}</span>
          </label>
        ))}
      </fieldset>
    </Tile>
  );
}

function AddOnTile({ me, addOn, renew }: Screen & { addOn: AddOn }) {
  const [why, setWhy] = useState("");
  const need = needsLook(addOn);
  return (
    <li class={addOn.on ? "chip" : "chip is-off"}>
      <a href={`#/settings/add-ons/${addOn.name}`}><span>{addOn.title}</span><span class="meta">{need && <span class="dot need" aria-hidden="true" />}{standing(me, addOn)}</span></a>
      <label class="switch"><input type="checkbox" role="switch" aria-label={`${addOn.title} is on`} checked={addOn.on}
        onChange={() => void own({ do: "switchAddOn", name: addOn.name, on: !addOn.on }).then(renew).then(() => setWhy(""), (error: Error) => setWhy(error.message))} /><span /></label>
      {why && <p class="wrong" role="alert">{why}</p>}
    </li>
  );
}

function Note({ me, renew }: Screen) {
  const at = (me.settings.note as string | null) ?? "";
  const [text, setText] = useState(at);
  const [said, keep] = useKeep();
  useEffect(() => setText(at), [at]);
  return (
    <Tile wide={5} title="What agents should always know" about="The lead and every agent read this first." said={said}>
      <textarea class="note" rows={5} value={text} aria-label="What your agents should always know"
        placeholder={"For example: Ask me before you start anything that costs more than $5.\nI like plain words and small screens."}
        onInput={(event) => setText(event.currentTarget.value)}
        onBlur={() => text.trim() !== at && void keep(own({ do: "set", name: "note", value: text }).then(renew))} />
    </Tile>
  );
}

/** The way of a change, from the agent that made it to where it ends. */
function Way({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const agents = useAsk<{ agents: { nodes: { id: string; name: string; retired: boolean }[] } }>("{ agents(first: 50) { nodes { id name retired } } }")?.agents.nodes;
  const reviewer = me.settings["review.agent"];
  const who = agents?.find(({ id }) => id === String(reviewer))?.name;
  return (
    <Tile wide={7} title={reviewer === null ? "A change goes in without a review" : `${who ?? "Another agent"} reviews each change`} said={said}
      about={reviewer === null ? "Put another agent on its way, and it sends back what is wrong. That costs more, and takes longer." : "It sends a change back while something is wrong. That costs more, and takes longer."}>
      <div class="way">
        <span class="stop">An agent</span><i aria-hidden="true" />
        <span class={reviewer === null ? "stop is-empty" : "stop"}>
          <select aria-label="Who reviews changes" value={reviewer === null ? "" : String(reviewer)} onChange={(event) => void keep(own({ do: "set", name: "review.agent", value: event.currentTarget.value }).then(renew))}>
            <option value="">Nobody</option>
            {agents?.filter(({ id, retired }) => !retired || id === String(reviewer)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </span><i aria-hidden="true" />
        <span class="stop">Your repository</span><i class={me.github ? undefined : "is-open"} aria-hidden="true" />
        <a class={me.github ? "stop" : "stop is-empty"} href="#/settings/work">{me.github ? "GitHub" : "Sign in to GitHub"}</a>
      </div>
    </Tile>
  );
}

function Checks() {
  const models = useModels();
  if (!models) return null;
  const [state, said] = inShort(models);
  const bad = state === "FAILS" || state === "UNABLE";
  return (
    <Tile wide={5} need={bad} to="#/checks" more="See them" title={models.length === 0 ? "No rules are checked yet" : bad ? said.split(" · ")[0] : state === "CHECKING" ? "Rules are being checked" : `All ${count(models.length, "rule")} hold`}
      about="Rules that must never break, tried in every order in which things can happen.">
      <div class="marks" role="img" aria-label={said}>{models.slice(0, 60).map((model) => <span key={model.id} title={model.rule ?? model.name}><span class={dot(model.state)} /></span>)}{models.length > 60 && <span class="meta">and {models.length - 60} more</span>}</div>
    </Tile>
  );
}

/** Small drawings of which one is chosen. */
function Pictures({ label, of, at, choose }: { label: string; of: [string, string, ComponentChildren, boolean?][]; at: string; choose: (to: string) => void }) {
  const name = useId();
  return (
    <fieldset class="pictures"><legend>{label}</legend>
      {of.map(([value, words, picture, fixed]) => (
        <label key={value}><input type="radio" name={name} checked={value === at} disabled={fixed} onChange={() => choose(value)} />
          <svg viewBox="0 0 72 48" fill="none" aria-hidden="true">{picture}</svg><span>{words}</span></label>
      ))}
    </fieldset>
  );
}

function Screens({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const edit = useContext(EditPages);
  const more = entries(me).length;
  const own_ = standsIn(me, "home");
  const lines = <><rect x="10" y="9" width="36" height="5" rx="2.500" /><rect x="10" y="18" width="44" height="5" rx="2.500" /></>;
  return (
    <Tile wide={6} title={`${count(more + 1, "page")}, and how they open`} said={said}>
      <div class="screens">
        <Pictures label="Home shows" at={me.screens.home === CARDS ? CARDS : own_ ? "own" : "ring"} choose={(to) => void keep(own({ do: "setScreen", place: "home", addOn: to === CARDS ? CARDS : null }).then(renew))}
          of={[
            ["ring", "What goes on", <><circle cx="24" cy="24" r="12" stroke="var(--line-strong)" stroke-width="5" /><path d="M24 12a12 12 0 0 1 8.500 20.500" stroke="var(--drawn)" stroke-width="5" stroke-linecap="round" /><g fill="var(--line-strong)"><rect x="46" y="14" width="18" height="4" rx="2" /><rect x="46" y="22" width="14" height="4" rx="2" /><rect x="46" y="30" width="18" height="4" rx="2" /></g></>],
            [CARDS, "Your cards", <g fill="var(--line-strong)"><rect x="8" y="8" width="26" height="14" rx="3" /><rect x="8" y="26" width="26" height="14" rx="3" /><rect x="38" y="8" width="26" height="32" rx="3" fill="var(--drawn)" /></g>],
            ...(own_ ? [["own", own_.addOn.title, <rect x="8" y="8" width="56" height="32" rx="4" fill="var(--drawn)" />, true] as [string, string, ComponentChildren, boolean]] : []),
          ]} />
        <Pictures label="Newest message" at={me.settings["chat.newestFirst"] === 1 ? "1" : "0"} choose={(value) => void keep(own({ do: "set", name: "chat.newestFirst", value }).then(renew))}
          of={[
            ["1", "At the top", <><g fill="var(--line-strong)" transform="translate(0 13)">{lines}</g><rect x="10" y="9" width="50" height="6" rx="3" fill="var(--drawn)" /></>],
            ["0", "At the bottom", <><g fill="var(--line-strong)">{lines}</g><rect x="10" y="33" width="50" height="6" rx="3" fill="var(--drawn)" /></>],
          ]} />
      </div>
      <button type="button" class="button" onClick={edit}>Edit pages</button>
    </Tile>
  );
}

const PHONE = /iphone|android|phone/i;
const TABLET = /ipad|tablet/i;
function Devices({ me }: { me: Me }) {
  const told = me.devices.filter(({ kinds }) => kinds).length;
  const FEW = 6;
  return (
    <Tile wide={6} to="#/settings/you" more="Change" title={`Signed in on ${count(me.devices.length, "device")}`}
      about={told ? `${told === 1 ? "One of them tells" : `${told} of them tell`} you when something needs you.` : me.devices.length === 1 ? "It does not tell you when something needs you." : "None of them tells you when something needs you."}>
      <ul class="devices" role="list">{me.devices.slice(0, FEW).map(({ id, name, here, kinds }) => (
        <li key={id} class={here ? "is-here" : undefined}>
          <svg viewBox="0 0 64 44" fill="none" stroke="currentColor" stroke-width="2.500" aria-hidden="true">
            {PHONE.test(name ?? "") ? <rect x="22" y="3" width="20" height="38" rx="4.500" /> : TABLET.test(name ?? "") ? <rect x="16" y="3" width="32" height="38" rx="4" /> : <><rect x="12" y="6" width="40" height="27" rx="3" /><path d="M5 39h54" stroke-linecap="round" /></>}
          </svg>
          <span>{name ?? "A device"}</span><span class="meta">{[here && "This one", kinds && "Tells you"].filter(Boolean).join(" · ")}</span>
        </li>
      ))}{me.devices.length > FEW && <li class="meta">and {me.devices.length - FEW} more</li>}</ul>
      <p class="meta">{me.ways ? `${me.ways.passkeys.length ? count(me.ways.passkeys.length, "passkey") : "No passkey"}, ${me.ways.password ? "a password" : "no password"}. A link always works.` : ""}</p>
    </Tile>
  );
}

const day = (at: number) => new Date(at * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
export const everyHours = (me: Me) => {
  const hours = Number(me.settings["backup.hours"]);
  return ({ 0: "No backups by itself", 6: "A backup every 6 hours", 12: "A backup every 12 hours", 24: "A backup every day", 168: "A backup every week" } as Record<number, string>)[hours] ?? `A backup every ${hours} hours`;
};
/** Each backup where it is in time, up to now. */
function BackupsTile({ me }: { me: Me }) {
  const [there, setThere] = useState<{ all: Backup[]; failed: string | null }>();
  useEffect(() => void backups().then(setThere, () => undefined), [me]);
  const all = [...(there?.all ?? [])].sort((a, b) => a.at - b.at);
  const now = Date.now() / 1000;
  const from = Math.min(all[0]?.at ?? now, now - 7 * 86400);
  const weeks = Number(me.settings["backup.weeks"]);
  return (
    <Tile wide={7} need={!!there?.failed} to="#/settings/evoker" more="All backups" title={there?.failed ? "The last backup was not made" : everyHours(me)}
      about={`The newest ${me.settings["backup.newest"]} stay${weeks ? `, and one of each week for ${count(weeks, "week")}` : ""}.`}>
      {there && (all.length ? <div class="times" role="img" aria-label={`${count(all.length, "backup")}, the newest ${when(new Date(all.at(-1)!.at * 1000).toISOString())}`}>
        <div>{all.map(({ id, at }) => <i key={id} class={id === all.at(-1)!.id ? "is-newest" : undefined} style={{ "--at": (at - from) / (now - from) }} />)}</div>
        <p class="meta"><span>{day(from)}</span><span>Now</span></p>
      </div> : <p class="meta">None yet.</p>)}
    </Tile>
  );
}

function Itself({ me, renew }: Screen) {
  const [looked, setLooked] = useState(false);
  return (
    <Tile wide={5} need={!!me.newer} to="#/settings/evoker" more="Change" title={me.newer ? `Evoker ${me.newer} is out` : `Evoker ${me.version.split("+")[0]}`}
      about={me.newer ? `You have ${me.version.split("+")[0]}.` : looked ? "This is the newest." : me.settings["update.look"] !== 0 ? "It looks for a new version each hour." : "It does not look for new versions by itself."}>
      {me.newer ? me.updates && <Do solid what={() => own({ do: "update" })}>Get it</Do> : <Do what={() => own({ do: "lookForUpdate" }).then(renew).then(() => setLooked(true))}>Look for a new version</Do>}
    </Tile>
  );
}

export function Tiles({ me, renew }: Screen) {
  const most = (me.settings["limit.day"] as number | null) || null;
  const both = { me, renew };
  const on = me.addOns.filter((addOn) => addOn.on).length;
  const used = most ? Math.min(100, (me.spent.day / most) * 100) : 0;
  return (
    <div class="tiles">
      <Dollars {...both} wide={7} name="limit.day" title="24 hours may cost" label="Everything in 24 hours, in dollars" sums={[25, 50, 100]} none="" need={me.waits === "day"}
        about={me.waits === "day" ? "Reached. New work waits, and the chat still answers." : "After that new work waits. The chat still answers."}
        top={<div class="spent-now"><p><strong>{money(me.spent.day)}</strong> spent, {money(me.spent.week)} in 7 days</p>
          {most && <div class={used >= 90 ? "meter-bar low" : "meter-bar"} aria-hidden="true"><span style={{ width: `${used}%` }} /></div>}</div>} />
      <Theme {...both} />
      <Dollars {...both} wide={4} name="limit.work" title="One piece of work may cost" label="One piece of work, in dollars" about="Then it stops and asks you." sums={[5, 10, 25, 50, 100]} none="0" />
      <Dollars {...both} wide={4} name="limit.chat" title="An answer in the chat may cost" label="One answer in the chat, in dollars" about="It is cut off there." sums={[1, 2, 5, 10]} />
      <Stretch {...both} />
      <Tile wide={7} title={me.addOns.length ? on === me.addOns.length ? `All ${count(on, "add-on")} ${on === 1 ? "is" : "are"} on` : `${on} of ${count(me.addOns.length, "add-on")} on` : "No add-ons yet"} to="#/settings/add-ons" more="Get another"
        about={me.addOns.length ? "Press one for what it may do." : "Ask for something new in the chat, and Evoker builds it."}>
        <ul class="chips" role="list">{me.addOns.map((addOn) => <AddOnTile key={addOn.name} {...both} addOn={addOn} />)}</ul>
      </Tile>
      <Note {...both} />
      <Way {...both} />
      <Checks />
      <Screens {...both} />
      <Devices me={me} />
      <BackupsTile me={me} />
      <Itself {...both} />
      <p class="meta tiles-end">On a subscription, sums are what the work would have cost.{me.name && ` Signed in as ${me.name}.`}</p>
    </div>
  );
}
