// Which devices tell the person something while Evoker is not open.
import { useState } from "preact/hooks";
import { type Me, own } from "./api";
import { Group, Row, useKeep } from "./fields";
import { Do } from "./parts";

const kinds: [string, string, string][] = [
  ["needs", "When something needs you", "A question, or a yes that only you can give."],
  ["stopped", "When something stops", "Work failed, or a limit is reached."],
  ["done", "When something is ready", "An answer in the chat, or work that is done."],
  ["addOns", "From add-ons", "Only from those you let send them."],
];
const all = kinds.map(([kind]) => kind);

const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (of: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(of!))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Asks the browser, and tells Evoker where to send. */
async function begin(key: string, which: string[]) {
  if (await Notification.requestPermission() !== "granted") {
    throw new Error("The browser does not let Evoker send notifications. You can change that in its settings for this page.");
  }
  await navigator.serviceWorker.register("/sw.js");
  const worker = await navigator.serviceWorker.ready;
  // One that was made for another key is of no use.
  await (await worker.pushManager.getSubscription())?.unsubscribe();
  const to = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
  await own({ do: "notify", endpoint: to.endpoint, key: text(to.getKey("p256dh")), auth: text(to.getKey("auth")), kinds: which });
}

async function end() {
  await own({ do: "notifyNoMore" });
  await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe();
}

export function Notify({ me, renew }: { me: Me; renew: () => Promise<void> }) {
  const [said, keep] = useKeep();
  const [tried, setTried] = useState(false);
  const on = me.devices.find((device) => device.here)?.kinds ?? null;
  const about = "Only while Evoker is not open in front of you.";
  if (!("PushManager" in window && "serviceWorker" in navigator)) {
    const phone = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return (
      <Group title="Notifications" about={about}>
        <Row title="Not here yet" about={phone
          ? "First put Evoker on your Home Screen: press Share, then “Add to Home Screen”. Open it from there, sign in, and come back to this page."
          : "This browser cannot show them, or this address is not a safe one (https)."} />
      </Group>
    );
  }
  const set = (which: string[]) => begin(me.pushKey, which).then(renew);
  return (
    <Group title="Notifications" about={about}>
      <Row title="On this device" about={on ? "On." : "Off. Each device has its own."}>
        {on && <Do what={() => own({ do: "tryNotify" }).then(() => setTried(true))}>{tried ? "Sent" : "Try it"}</Do>}
        {on ? <Do what={() => end().then(renew)}>Turn off</Do> : <Do solid what={() => set(all)}>Notify me here</Do>}
      </Row>
      {on && kinds.map(([kind, title, words]) => (
        <Row key={kind} title={title} about={words}>
          <label class="switch"><input type="checkbox" role="switch" aria-label={title} checked={on.includes(kind)}
            onChange={() => void keep(set(on.includes(kind) ? on.filter((one) => one !== kind) : [...on, kind]))} /><span /></label>
        </Row>
      ))}
      <p class="said-line">{said}</p>
    </Group>
  );
}
