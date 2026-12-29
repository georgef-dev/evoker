// Ways to sign in beside the link: the page for whoever is not signed in, and what is set up for it.
import { useEffect, useState } from "preact/hooks";
import { type Me, own, post } from "./api";
import { Group, Row } from "./fields";
import { Logo } from "./Logo";
import { Do, when } from "./parts";

interface Ways { password: boolean; names: boolean; passkey: boolean; challenge: string }
async function ways(): Promise<Ways> {
  const answer = await fetch(`/ways?at=${encodeURIComponent(location.origin)}`, { headers: { "x-evoker": "1" } });
  if (!answer.ok) throw new Error("Evoker does not answer. Try again.");
  return answer.json();
}

const bytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const text = (of: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(of))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Browsers know passkeys only at a name, and only where nobody can listen. */
const possible = () => !!window.PublicKeyCredential && !/^[\d.]+$|:/.test(location.hostname);
/** What the browser says when the person closed its window is of no help to them. */
const plain = (error: Error) => {
  throw new Error(error.name === "NotAllowedError" ? "That was stopped. Try again when you like."
    : error.name === "InvalidStateError" ? "This device has a passkey for Evoker already." : error.message);
};

async function enter(way: object) {
  const answer = await post("/ways", way);
  if (!answer.ok) throw new Error((await answer.json().catch(() => ({}))).error ?? "That did not work");
  location.reload();
}

export function SignIn() {
  const [there, setThere] = useState<Ways>();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  // What a passkey signs is good for ten minutes, and is there before the press: some browsers ask for that.
  const read = () => ways().then(setThere, () => undefined);
  useEffect(() => {
    void read();
    const again = setInterval(read, 5 * 60_000);
    return () => clearInterval(again);
  }, []);
  const withPasskey = async () => {
    const got = await navigator.credentials.get({ publicKey: {
      challenge: bytes(there!.challenge), rpId: location.hostname, userVerification: "required",
    } }).catch(plain) as PublicKeyCredential;
    const said = got.response as AuthenticatorAssertionResponse;
    await enter({ passkey: { id: text(got.rawId), client: text(said.clientDataJSON), data: text(said.authenticatorData), signature: text(said.signature) } })
      .finally(read);
  };
  const passkey = there?.passkey && possible();
  const link = <p>On the computer Evoker runs on, make a link with <code>evoker invite your-name</code> and open it here. Or, where you are signed in, go to Settings, Devices.</p>;
  return (
    <main class="out">
      <p class="logo"><Logo /></p>
      <h1>Sign in</h1>
      {passkey && <div class="buttons"><Do solid what={withPasskey}>Use your passkey</Do></div>}
      {there?.password && (
        <form onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setWhy("");
          enter({ password: { name, password } }).catch((error: Error) => {
            setWhy(error.message);
            setBusy(false);
          });
        }}>
          {there.names ? <label>Your name<input value={name} autocomplete="username" onInput={(event) => setName(event.currentTarget.value)} /></label>
            // So that what keeps passwords has something to file it under.
            : <input hidden readOnly value="Evoker" autocomplete="username" />}
          <label>Password<input type="password" value={password} autocomplete="current-password" onInput={(event) => setPassword(event.currentTarget.value)} /></label>
          <button class={passkey ? "button" : "button solid"} disabled={busy || !password}>{busy ? "Signing in…" : "Sign in"}</button>
          {why && <p class="wrong" role="alert">{why}</p>}
        </form>
      )}
      {there && (passkey || there.password ? <details><summary>Sign in with a link</summary>{link}</details> : link)}
    </main>
  );
}

export function Signing({ me, renew }: { me: Me; renew: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [there, setThere] = useState<Ways>();
  const { passkeys, password: has, person } = me.ways ?? { passkeys: [], password: false, person: 0 };
  const read = () => ways().then(setThere, () => undefined);
  useEffect(() => {
    void read();
    const again = setInterval(read, 5 * 60_000);
    return () => clearInterval(again);
  }, []);
  if (!me.ways) return null;
  const add = async () => {
    const made = await navigator.credentials.create({ publicKey: {
      challenge: bytes(there!.challenge),
      rp: { id: location.hostname, name: "Evoker" },
      user: { id: new TextEncoder().encode(`person:${person}`), name: me.name, displayName: me.name },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      excludeCredentials: passkeys.filter(({ origin }) => origin === location.origin).map(({ id }) => ({ type: "public-key" as const, id: bytes(id) })),
    } }).catch(plain) as PublicKeyCredential;
    const said = made.response as AuthenticatorAttestationResponse;
    const key = said.getPublicKey();
    if (!key) throw new Error("This kind of passkey is not known here");
    await own({ do: "addPasskey", id: text(made.rawId), client: text(said.clientDataJSON), data: text(said.getAuthenticatorData()), key: text(key), alg: said.getPublicKeyAlgorithm() })
      .then(renew).finally(read);
  };
  const local = `http://localhost${location.port && `:${location.port}`}`;
  return (
    <Group title="Signing in" about="For when you are signed out, or on a new device. A link always works too.">
      {passkeys.map(({ id, title, origin, madeAt }) => (
        <Row key={id} title={`Passkey: ${title}`} about={`${origin === location.origin ? "For this address" : `Only for ${origin}`}. Added ${when(new Date(madeAt * 1000).toISOString()).replace(/^now$/, "just now").replace(/^1 min$/, "1 minute ago").replace(/ min$/, " minutes ago")}`}>
          <Do what={() => own({ do: "removePasskey", id }).then(renew)}>Remove</Do>
        </Row>
      ))}
      {possible() ? (
        <Row title={passkeys.length ? "Another passkey" : "Passkey"} about="Your face, finger, screen lock or a security key signs you in.">
          <Do what={add}>Add a passkey</Do>
        </Row>
      ) : (
        <Row title="Passkey" about={/^127\.|^\[?::1/.test(location.hostname)
          ? <>Browsers want a name for that, not a number. <a href={`${local}/#/settings/you`}>Open Evoker at {local.slice(7)}</a> and add it there.</>
          : "Browsers allow it only at an address with a name and https, such as the one Tailscale gives."} />
      )}
      <Row title="Password" tall={open} about={open ? "At least 12 characters. A few words that do not belong together are good." : has ? "It is set." : "None is set."}>
        {open ? (
          <form class="line new-password" onSubmit={(event) => event.preventDefault()}>
            <input hidden readOnly value="Evoker" autocomplete="username" />
            <input type="password" value={password} autocomplete="new-password" aria-label="New password" onInput={(event) => setPassword(event.currentTarget.value)} />
            <Do solid what={() => own({ do: "setPassword", password }).then(() => {
              setPassword("");
              setOpen(false);
              return renew();
            })}>Keep it</Do>
            <button type="button" class="button" onClick={() => {
              setPassword("");
              setOpen(false);
            }}>Cancel</button>
          </form>
        ) : <>
          {has && <Do what={() => own({ do: "removePassword" }).then(renew)}>Remove</Do>}
          <button type="button" class="button" onClick={() => setOpen(true)}>{has ? "Change" : "Set a password"}</button>
        </>}
      </Row>
    </Group>
  );
}
