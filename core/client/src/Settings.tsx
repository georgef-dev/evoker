// Everything about Evoker itself that is the person's to set. Agents have a screen of their own.
import type { ComponentChildren } from "preact";
import { useContext, useEffect, useState } from "preact/hooks";
import { amount } from "./amount";
import { type AddOn, changed, invite, type Me, own } from "./api";
import { Backups } from "./Backups";
import { Bar } from "./Bar";
import { Building } from "./Building";
import { Group, Kept, Row, useKeep } from "./fields";
import { ModelsLine } from "./Models";
import { Notify } from "./Notify";
import { standsIn } from "./Instead";
import { CARDS, EditPages, entries } from "./Pages";
import { Do, money, when } from "./parts";
import { Signing } from "./SignIn";
import { themes } from "./themes";
import { Back } from "./trail";

type Screen = { me: Me; renew: () => Promise<void> };

/** What there is to set, in six parts. Each says in a line how it is set now. */
interface Part { key: string; title: string; now: string; need?: boolean; show: () => ComponentChildren }
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function parts({ me, renew }: Screen): Part[] {
  const day = me.settings["limit.day"] as number | null;
  const off = me.addOns.filter(({ on }) => !on).length;
  const troubled = me.addOns.filter(needsLook);
  const theme = themes[me.theme]?.title ?? "Like this device";
  const notified = me.devices.find(({ here }) => here)?.kinds;
  const hours = Number(me.settings["backup.hours"]);
  const every = ({ 0: "No backups by itself", 6: "A backup every 6 hours", 12: "A backup every 12 hours", 24: "A backup every day", 168: "A backup every week" } as Record<number, string>)[hours] ?? `A backup every ${hours} hours`;
  return [
    { key: "money", title: "Money and time", need: me.waits === "day", now: day ? `${money(me.spent.day)} of ${money(day)} in 24 hours` : `${money(me.spent.day)} in 24 hours, no limit`, show: () => <Limits me={me} renew={renew} /> },
    { key: "work", title: "How agents work", now: [me.settings["review.agent"] === null ? "No review of changes" : "Changes are reviewed", me.github ? "GitHub signed in" : "Not signed in to GitHub"].join(" · "),
      show: () => <><Note me={me} renew={renew} /><Building me={me} renew={renew} /><ModelsLine /></> },
    { key: "add-ons", title: "Add-ons", need: troubled.length > 0, now: troubled.length ? `${troubled.map(({ title }) => title).join(" and ")} ${troubled.length === 1 ? "needs" : "need"} a look` : me.addOns.length ? `${me.addOns.length - off} on${off ? `, ${off} off` : ""}` : "None yet",
      show: () => <AddOns me={me} renew={renew} /> },
    { key: "look", title: "Look and pages", now: `${theme} · ${count(entries(me).length + 1, "page")}`, show: () => <Look me={me} renew={renew} /> },
    { key: "you", title: "You and your devices", now: `${count(me.devices.length, "device")} · ${notified ? "Notified here" : "Not notified here"}`,
      show: () => <><Notify me={me} renew={renew} /><Devices me={me} renew={renew} /><Signing me={me} renew={renew} />{me.name && <p class="meta about">Signed in as {me.name}</p>}</> },
    { key: "evoker", title: "Backups and updates", need: !!me.newer, now: me.newer ? `Evoker ${me.newer} is out` : `${every} · Evoker ${me.version.split("+")[0]}`,
      show: () => <><Version me={me} renew={renew} /><Backups me={me} renew={renew} /></> },
  ];
}

/** On a wide screen the parts stand beside the one that is open. On a phone each is a page of its own. */
export function Settings({ me, renew, at }: Screen & { at: string }) {
  const all = parts({ me, renew });
  const chosen = all.find(({ key }) => at === `#/settings/${key}`);
  const open = chosen ?? all[0]!;
  return (
    <main class="page">
      <Bar me={me} at="#/settings" />
      <div class={chosen ? "settings is-open" : "settings"}>
        <div class="settings-list">
          <div class="title"><h1>Settings</h1></div>
          <nav aria-label="Settings">
            {all.map(({ key, title, now, need }) => (
              <a key={key} href={`#/settings/${key}`} aria-current={key === open.key ? "page" : undefined}>
                <span>{title}</span><span class={need ? "is-need" : undefined}>{need && <span class="dot need" aria-hidden="true" />}{now}</span>
              </a>
            ))}
          </nav>
        </div>
        <section class="settings-part" aria-labelledby="part">
          <Back me={me} to="#/settings" />
          <h2 id="part">{open.title}</h2>
          <div key={open.key}>{open.show()}</div>
        </section>
      </div>
    </main>
  );
}

function Version({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const [looked, setLooked] = useState(false);
  const looks = me.settings["update.look"] !== 0;
  return (
    <Group title="Evoker itself">
      {me.newer ? (
        <Row title={`Evoker ${me.newer} is out`} about={<>You have {me.version.split("+")[0]}. {me.updates ? "Evoker makes a backup, and starts again by itself." : "Something else on its computer looks after this one, so update it the way you got it."} <a href={`https://evoker.run/changelog.html#v${me.newer}`} target="_blank" rel="noopener">What is new</a></>}>
          {me.updates && <Do solid what={() => own({ do: "update" })}>Get it</Do>}
        </Row>
      ) : (
        <Row title={`Evoker ${me.version.split("+")[0]}`} about={looked ? "This is the newest." : undefined}>
          <Do what={() => own({ do: "lookForUpdate" }).then(renew).then(() => setLooked(true))}>Look for a new version</Do>
        </Row>
      )}
      <Row title="Look each hour" about="It asks GitHub which version is the newest, and tells it nothing about you. When there is one, you are asked.">
        {said}
        <label class="switch"><input type="checkbox" role="switch" aria-label="Look for a new version each hour" checked={looks}
          onChange={() => void keep(own({ do: "set", name: "update.look", value: looks ? "0" : "1" }).then(renew))} /><span /></label>
      </Row>
    </Group>
  );
}

function Limits({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const put = (name: string, value: string) => keep(own({ do: "set", name, value }).then(renew));
  // `none` is what is kept for no limit. Without it, there is always one.
  const dollars = (name: string, words: string, none?: string) => {
    const cents = (me.settings[name] as number | null) || null;
    return <Kept number before="$" label={words} placeholder={none === undefined ? undefined : "None"} at={cents === null ? "" : String(cents / 100)}
      keep={(value) => put(name, value ? String(amount(value, cents ?? 0) ?? value) : none ?? "")} />;
  };
  return (
    <>
    <Spent me={me} />
    <Group title="Limits">
      <Row title="One piece of work" about="It stops there and asks you. Leave it empty for no limit.">{dollars("limit.work", "One piece of work, in dollars", "0")}</Row>
      <Row title="One answer in the chat" about="It is cut off there.">{dollars("limit.chat", "One answer in the chat, in dollars")}</Row>
      <Row title="Everything in 24 hours" about={me.waits === "day" ? <span class="wrong">Reached. New work waits, and the chat still answers.</span> : "After that new work waits. The chat still answers."}>
        {dollars("limit.day", "Everything in 24 hours, in dollars", "")}</Row>
      <Row title="One stretch of work" about="An agent that goes on longer is ended, and tries again.">
        <select aria-label="One stretch of work" value={String(me.settings["time.work"])} onChange={(event) => void put("time.work", event.currentTarget.value)}>
          {[["30", "30 minutes"], ["60", "1 hour"], ["180", "3 hours"], ["360", "6 hours"], ["720", "12 hours"]].map(([minutes, words]) => <option key={minutes} value={minutes}>{words}</option>)}
        </select>
      </Row>
      <p class="said-line">{said}</p>
    </Group>
    </>
  );
}

function Spent({ me }: { me: Me }) {
  const most = (me.settings["limit.day"] as number | null) || null;
  const used = most ? (me.spent.day / most) * 100 : 0;
  return (
    <div class="spent">
      <p><strong>{money(me.spent.day)}</strong> {most ? `of ${money(most)} ` : ""}in the last 24 hours</p>
      {most && <div class={used >= 90 ? "meter-bar low" : "meter-bar"} aria-hidden="true"><span style={{ width: `${Math.min(100, used)}%` }} /></div>}
      <p class="meta">{money(me.spent.week)} in 7 days. On a subscription, this is what it would have cost.</p>
    </div>
  );
}

function Note({ me, renew }: Screen) {
  const at = (me.settings.note as string | null) ?? "";
  const [text, setText] = useState(at);
  const [said, keep] = useKeep();
  useEffect(() => setText(at), [at]);
  return (
    <Group title="What your agents should always know" about="The lead and every agent read this first. How you like to work, what to use, what to leave alone.">
      <textarea class="note" rows={5} value={text} aria-label="What your agents should always know"
        placeholder={"For example: Ask me before you start anything that costs more than $5.\nI like plain words and small screens."}
        onInput={(event) => setText(event.currentTarget.value)}
        onBlur={() => text.trim() !== at && void keep(own({ do: "set", name: "note", value: text }).then(renew))} />
      <p class="said-line">{said}</p>
    </Group>
  );
}

const PLACES: Record<string, string> = { chat: "your chat", work: "your list of work", repositories: "your list of what you’ve made", home: "your home" };

function AddOns({ me, renew }: Screen) {
  return (
    <>
      <Group>
        {!me.addOns.length && <Row title="None yet" about="Ask for something new in the chat, and Evoker builds it." />}
        {me.addOns.map((addOn) => <AddOnRow key={addOn.name} me={me} addOn={addOn} renew={renew} />)}
      </Group>
      <Group title="Get another"><GetAddOn /></Group>
    </>
  );
}

const reached = ({ dayCents, spentDayCents }: AddOn) => dayCents !== null && spentDayCents >= dayCents;
/** Something about it only the person can put right. */
const needsLook = (addOn: AddOn) => !!addOn.why || (addOn.on && (addOn.keys.some(({ given }) => !given) || (addOn.startsWork && reached(addOn))));

/** An add-on in a line. What it may do and what can be set about it unfolds. */
function AddOnRow({ me, addOn, renew }: { me: Me; addOn: AddOn; renew: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [said, keep] = useKeep();
  const act = (what: Parameters<typeof own>[0]) => own(what).then(renew);
  const remove = (things: boolean) => act({ do: "removeAddOn", name: addOn.name, things });
  const stands = Object.entries(me.screens).filter(([, piece]) => piece.startsWith(`${addOn.name}/`)).map(([place]) => PLACES[place]);
  const now = addOn.why ? "Something is wrong with it" : !addOn.on ? "Off" : addOn.keys.some(({ given }) => !given) ? "Needs a key from you"
    : addOn.startsWork && reached(addOn) ? "Its limit is reached, so its new work waits"
    : [stands.length ? `Is ${stands.join(" and ")}` : "On", addOn.startsWork && `${money(addOn.spentDayCents)} in 24 hours`].filter(Boolean).join(" · ");
  return (
    <div class={open ? "add-on is-open" : "add-on"}>
      <div class="add-on-line">
        <button type="button" class="item" aria-expanded={open} onClick={() => { setOpen(!open); setRemoving(false); }}>
          <span class="item-words"><span>{addOn.title}</span><span class="meta">{needsLook(addOn) && <span class="dot need" aria-hidden="true" />}{now}</span></span>
        </button>
        <label class="switch"><input type="checkbox" role="switch" aria-label={`${addOn.title} is on`} checked={addOn.on}
          onChange={() => void keep(act({ do: "switchAddOn", name: addOn.name, on: !addOn.on }))} /><span /></label>
      </div>
      <p class="said-line">{said}</p>
      {addOn.why && <p class="wrong">{addOn.why.charAt(0).toUpperCase()}{addOn.why.slice(1)}</p>}
      {open && <>
      <div class="item-more may">
        {addOn.wants.length ? <><p class="meta">It may</p><ul>{addOn.wants.map((want) => <li key={want}>{want.charAt(0).toUpperCase()}{want.slice(1)}</li>)}</ul></> : <p class="meta">It uses only what it stores itself.</p>}
      </div>
      {addOn.startsWork && (
        <Row title="The most it may spend in 24 hours" about={addOn.dayCents !== null && addOn.spentDayCents >= addOn.dayCents
          ? <span class="wrong">Reached. Its new work waits.</span> : `${money(addOn.spentDayCents)} so far. Leave it empty for no limit.`}>
          <Kept number before="$" label={`The most ${addOn.title} may spend in 24 hours, in dollars`} placeholder="None" at={addOn.dayCents === null ? "" : String(addOn.dayCents / 100)}
            keep={(value) => keep(!value || amount(value) !== undefined
              ? act({ do: "limitAddOn", name: addOn.name, cents: value ? amount(value, addOn.dayCents ?? 0)! : null })
              : Promise.reject(new Error("write a number, or leave it empty")))} />
        </Row>
      )}
      {addOn.on && [...addOn.cards, ...addOn.pages].filter(({ replaces }) => replaces).map(({ title, replaces }) => {
        const place = replaces!;
        const inUse = !!me.screens[place]?.startsWith(`${addOn.name}/`);
        return (
          <Row key={place} title={`Its “${title}” as ${PLACES[place]}`} about="Off, Evoker’s own is there. If it breaks, too.">
            <label class="switch"><input type="checkbox" role="switch" aria-label={`${title} as ${PLACES[place]}`} checked={inUse}
              onChange={() => void keep(act({ do: "setScreen", place, addOn: inUse ? null : addOn.name }))} /><span /></label>
          </Row>
        );
      })}
      {addOn.keys.map((key) => <KeyField key={key.name} addOn={addOn.name} of={key} renew={renew} />)}
      {removing ? (
        <div class="need-box">
          <p>Remove {addOn.title}? What it stored can stay, for if you install it again.</p>
          <div class="buttons">
            <Do what={() => remove(false)}>Remove it</Do>
            <Do what={() => remove(true)}>Remove it and all it stored</Do>
            <button type="button" class="button" onClick={() => setRemoving(false)}>Keep it</button>
          </div>
        </div>
      ) : <button type="button" class="text-control" onClick={() => setRemoving(true)}>Remove {addOn.title}</button>}
      </>}
    </div>
  );
}

/** What comes of it is a question, which finds the person by itself. */
function GetAddOn() {
  const [from, setFrom] = useState("");
  const get = () => own({ do: "getAddOn", from }).then(() => { setFrom(""); changed(); });
  return (
    <Row tall title="Get an add-on" about={<>Write <code>who/what</code> for one on GitHub, or the name of one of Evoker’s own. <a href="https://evoker.run/add-ons.html" target="_blank" rel="noopener">See what there is</a></>}>
      <input aria-label="Which add-on" autocapitalize="off" autocomplete="off" spellcheck={false} value={from} placeholder="who/what" onInput={(event) => setFrom(event.currentTarget.value)} />
      <Do what={get}>Get it</Do>
    </Row>
  );
}

/** A key for a service outside. What was given is never shown again. */
function KeyField({ addOn, of, renew }: { addOn: string; of: AddOn["keys"][number]; renew: () => Promise<void> }) {
  const [value, setValue] = useState("");
  const save = (value: string) => own({ do: "setKey", addOn, name: of.name, value }).then(() => { setValue(""); return renew(); });
  return (
    <Row tall title={of.title} about={`${of.help ? `${of.help} ` : ""}It goes only to ${of.site}, and the add-on never sees it.`}>
      <input type="password" autocomplete="off" aria-label={of.title} value={value} placeholder={of.given ? "Given" : "Paste it here"} onInput={(event) => setValue(event.currentTarget.value)} />
      {value.trim() ? <Do solid what={() => save(value)}>Save</Do> : of.given && <Do what={() => save("")}>Forget it</Do>}
    </Row>
  );
}

function Look({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const edit = useContext(EditPages);
  const count = entries(me).length;
  const first = me.settings["chat.newestFirst"] === 1;
  const all: [string, string, string[]][] = [
    ["device", "Like this device", ["dark", "light"]],
    ...Object.entries(themes).map(([name, { title }]): [string, string, string[]] => [name, title, [name]]),
  ];
  return (
    <>
    <Group title="Theme">
      <fieldset class="themes">
        <legend class="sr-only">Theme</legend>
        {all.map(([name, title, shown]) => (
          <label key={name}>
            <input type="radio" name="theme" checked={me.theme === name} onChange={() => void own({ do: "setTheme", theme: name }).then(renew)} />
            <span class="swatch" aria-hidden="true">{shown.map((one) => {
              const theme = themes[one]!;
              return (
                <span key={one} style={{ background: theme.page }}>
                  <i style={{ background: theme.panel, borderColor: theme.line }}><b style={{ background: theme.ink }} /><b style={{ background: theme["ink-soft"] }} /><b style={{ background: theme.live }} /></i>
                </span>
              );
            })}</span>
            <span>{title}</span>
          </label>
        ))}
      </fieldset>
    </Group>
    <Group title="Screens">
      <Row title="Home" about="What you see first.">
        <select aria-label="What the home shows" value={me.screens.home === CARDS ? CARDS : standsIn(me, "home") ? "" : "ring"} onChange={(event) => void keep(own({ do: "setScreen", place: "home", addOn: event.currentTarget.value === CARDS ? CARDS : null }).then(renew))}>
          {standsIn(me, "home") && <option value="" disabled>{standsIn(me, "home")!.addOn.title}</option>}
          <option value="ring">What goes on</option>
          <option value={CARDS}>Your cards</option>
        </select>
      </Row>
      <Row title={count ? `${count} ${count === 1 ? "page" : "pages"} beside your home` : "Only your home"} about="Add blank pages for cards of your choice, and put all pages in order.">
        <button type="button" class="button" onClick={edit}>Edit pages</button>
      </Row>
      <Row title="Newest message" about="In every chat. The place to write is beside it.">
        <select aria-label="Where the newest message is" value={first ? "1" : "0"} onChange={(event) => void keep(own({ do: "set", name: "chat.newestFirst", value: event.currentTarget.value }).then(renew))}>
          <option value="0">At the bottom</option>
          <option value="1">At the top</option>
        </select>
      </Row>
      <p class="said-line">{said}</p>
    </Group>
    </>
  );
}

function Devices({ me, renew }: Screen) {
  const [link, setLink] = useState<{ link: string; picture: string }>();
  const [copied, setCopied] = useState(false);
  return (
    <Group title="Devices" about="Where you are signed in. Each stays for 60 days.">
      {me.devices.map(({ id, name, seenAt, here }) => (
        <Row key={id} title={name ?? "A device"} about={here ? "This one" : seenAt ? `Last here ${when(new Date(seenAt * 1000).toISOString()).replace(/^now$/, "just now").replace(/^1 min$/, "1 minute ago").replace(/ min$/, " minutes ago")}` : "Not here lately"}>
          <Do what={() => own(here ? { do: "signOut" } : { do: "signOutDevice", id }).then(() => (here ? location.reload() : renew()))}>Sign out</Do>
        </Row>
      ))}
      {link ? (
        <div class="link-box">
          <div class="qr" role="img" aria-label="The link as a picture for a camera" dangerouslySetInnerHTML={{ __html: link.picture }} />
          <div>
            <p>Point the other device’s camera at this, or open the link there.</p>
            <p class="meta">It works once, for 15 minutes. Whoever opens it is signed in as you.</p>
            <div class="buttons">
              <button type="button" class="button" onClick={() => void navigator.clipboard.writeText(link.link).then(() => setCopied(true))}>{copied ? "Copied" : "Copy the link"}</button>
              <button type="button" class="button" onClick={() => { setLink(undefined); setCopied(false); void renew(); }}>Done</button>
            </div>
          </div>
        </div>
      ) : <div class="item"><Do what={() => invite().then(setLink)}>Add a device</Do></div>}
    </Group>
  );
}
