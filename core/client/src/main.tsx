import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { listen, type Me, me as readMe, onChange, own, SignedOut } from "./api";
import { Canvas } from "./Canvas";
import { Agents } from "./Agents";
import { Bar } from "./Bar";
import { Frame, pageOf } from "./Frame";
import { Logo } from "./Logo";
import { Settings } from "./Settings";
import { wear } from "./themes";
import "./tokens.css";
import "./base.css";
import "./controls.css";
import "./app.css";
import "./settings.css";

wear(localStorage.getItem("theme") ?? "dark");

function App() {
  const [me, setMe] = useState<Me>();
  const [out, setOut] = useState(false);
  const [there, setThere] = useState(true);
  const [at, setAt] = useState(location.hash);
  useEffect(() => {
    const go = () => {
      setAt(location.hash);
      scrollTo(0, 0);
    };
    addEventListener("hashchange", go);
    return () => removeEventListener("hashchange", go);
  }, []);
  const renew = async () => {
    try {
      const next = await readMe();
      wear(next.theme);
      localStorage.setItem("theme", next.theme);
      setMe((before) => (JSON.stringify(before) === JSON.stringify(next) ? before : next));
    } catch (error) {
      if (error instanceof SignedOut) setOut(true);
      else setTimeout(renew, 2000);
    }
  };
  useEffect(() => {
    void renew().then(() => listen(setThere));
    return onChange(() => void renew());
  }, []);
  // No notifications while the person looks at a page.
  useEffect(() => {
    if (!me) return;
    const tell = () => void own({ do: "there", there: document.visibilityState === "visible" }).catch(() => undefined);
    const again = setInterval(() => document.visibilityState === "visible" && tell(), 20_000);
    tell();
    document.addEventListener("visibilitychange", tell);
    return () => {
      clearInterval(again);
      document.removeEventListener("visibilitychange", tell);
    };
  }, [!me]);
  if (out) {
    return <main class="out"><p class="logo"><Logo /></p>
      <p>You are not signed in on this device. On the computer Evoker runs on, make a link with <code>evoker invite your-name</code> and open it here.</p></main>;
  }
  if (me && at === "#/settings") return <Settings me={me} renew={renew} at={at} />;
  if (me && at === "#/agents") return <Agents me={me} renew={renew} at={at} />;
  const [, name, path] = at.match(/^#\/add-on\/([^/]+)(\/.*)?$/) ?? [];
  if (me && name) {
    const addOn = me.addOns.find((one) => one.name === name && one.on);
    const page = addOn && pageOf(addOn, path ?? "/");
    return (
      <main class="whole">
        <Bar me={me} at={at} />
        {page ? <Frame key={`${addOn.base}${path}`} addOn={addOn} file={page.page} title={page.title} path={path} within="page" />
          : <p class="lede">There is nothing here. The add-on may be switched off.</p>}
      </main>
    );
  }
  return me ? <Canvas me={me} renew={renew} there={there} /> : null;
}

render(<App />, document.getElementById("app")!);
