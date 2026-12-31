// Everything about Evoker itself that is the person's to set. Agents have a screen of their own.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { needsLook, PLACES, standing } from "./add-ons";
import { amount } from "./amount";
import { type AddOn, changed, invite, type Me, own } from "./api";
import { Backups, size } from "./Backups";
import { Bar } from "./Bar";
import { Building } from "./Building";
import { Group, Kept, Row, useKeep } from "./fields";
import { Notify } from "./Notify";
import { Do, money, when } from "./parts";
import { Signing } from "./SignIn";
import { Tiles } from "./Tiles";
import { Back } from "./trail";

type Screen = { me: Me; renew: () => Promise<void> };

/** What is too long for a tile: these are pages of their own. */
const parts: Record<string, { title: string; show: (screen: Screen & { open?: string }) => ComponentChildren }> = {
  "add-ons": { title: "Add-ons", show: (screen) => <AddOns {...screen} /> },
  work: { title: "How changes go in", show: (screen) => <Building {...screen} /> },
  you: { title: "You and your devices", show: (screen) => <><Notify {...screen} /><Devices {...screen} /><Signing {...screen} /></> },
  evoker: { title: "Space, backups and updates", show: (screen) => <><Version {...screen} /><Space {...screen} /><Backups {...screen} /></> },
};

export function Settings({ me, renew, at }: Screen & { at: string }) {
  const [, , key = "", open] = at.split("/");
  const part = parts[key];
  return (
    <main class="page">
      <Bar me={me} at="#/settings" />
      {part ? <>
        <Back me={me} to="#/settings" />
        <div class="title"><h1>{part.title}</h1></div>
        <div key={key}>{part.show({ me, renew, open })}</div>
      </> : (
        <div class="settings">
          <h1 class="headline">Your Evoker, set your way.</h1>
          <Tiles me={me} renew={renew} />
        </div>
      )}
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

function Space({ me, renew }: Screen) {
  const [said, keep] = useKeep();
  const on = me.settings["disk.clear"] !== 0;
  const used = me.disk ? Math.round((1 - me.disk.free / me.disk.all) * 100) : 0;
  return (
    <Group title="Space on the computer">
      {me.disk && <div class="item tall">
        <div class="item-words"><p>{size(me.disk.free)} of {size(me.disk.all)} is free</p>{me.waits === "disk" && <p class="wrong">New work waits until there is more. The chat still answers.</p>}</div>
        <div class={used >= 90 ? "meter-bar low" : "meter-bar"} aria-hidden="true"><span style={{ width: `${used}%` }} /></div>
      </div>}
      <Row title="Clear up after work" about="When work is over, what building it left in its agent’s folder is removed. What agents wrote stays, and so do changes that are not in yet.">
        {said}
        <label class="switch"><input type="checkbox" role="switch" aria-label="Clear up after work" checked={on}
          onChange={() => void keep(own({ do: "set", name: "disk.clear", value: on ? "0" : "1" }).then(renew))} /><span /></label>
      </Row>
    </Group>
  );
}

function AddOns({ me, renew, open }: Screen & { open?: string }) {
  return (
    <>
      <Group>
        {!me.addOns.length && <Row title="None yet" about="Ask for something new in the chat, and Evoker builds it." />}
        {me.addOns.map((addOn) => <AddOnRow key={addOn.name} me={me} addOn={addOn} renew={renew} first={addOn.name === open} />)}
      </Group>
      <Group title="Get another"><GetAddOn /></Group>
    </>
  );
}

/** An add-on in a line. What it may do and what can be set about it unfolds. */
function AddOnRow({ me, addOn, renew, first }: { me: Me; addOn: AddOn; renew: () => Promise<void>; first: boolean }) {
  const [open, setOpen] = useState(first);
  const box = useRef<HTMLDivElement>(null);
  // Who came for this one sees it.
  useEffect(() => {
    if (first) requestAnimationFrame(() => box.current?.scrollIntoView({ block: "center" }));
  }, []);
  const [removing, setRemoving] = useState(false);
  const [said, keep] = useKeep();
  const act = (what: Parameters<typeof own>[0]) => own(what).then(renew);
  const remove = (things: boolean) => act({ do: "removeAddOn", name: addOn.name, things });
  return (
    <div ref={box} class={open ? "add-on is-open" : "add-on"}>
      <div class="add-on-line">
        <button type="button" class="item" aria-expanded={open} onClick={() => { setOpen(!open); setRemoving(false); }}>
          <span class="item-words"><span>{addOn.title}</span><span class="meta">{needsLook(addOn) && <span class="dot need" aria-hidden="true" />}{standing(me, addOn)}</span></span>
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
