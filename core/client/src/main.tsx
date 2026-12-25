import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { listen, type Me, me as readMe, onChange, SignedOut } from "./api";
import { Canvas } from "./Canvas";
import { Agents, Settings } from "./cards";
import { Frame, pageOf } from "./Frame";
import { Logo } from "./Logo";
import { wear } from "./themes";
import "./tokens.css";
import "./base.css";
import "./controls.css";
import "./app.css";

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
  if (out) {
    return <main class="out"><p class="logo"><Logo /></p>
      <p>You are not signed in on this device. On the computer Evoker runs on, make a link with <code>evoker invite your-name</code> and open it here.</p></main>;
  }
  if (me && at === "#/settings") return <Settings me={me} renew={renew} />;
  if (me && at === "#/agents") return <Agents />;
  const [, name, path] = at.match(/^#\/add-on\/([^/]+)(\/.*)?$/) ?? [];
  if (me && name) {
    const addOn = me.addOns.find((one) => one.name === name && one.on);
    const page = addOn && pageOf(addOn, path ?? "/");
    return (
      <main class="whole">
        <header><a class="back" href="#/">‹ Back</a></header>
        {page ? <Frame key={`${addOn.base}${path}`} addOn={addOn} file={page.page} title={page.title} path={path} within="page" />
          : <p class="lede">There is nothing here. The add-on may be switched off.</p>}
      </main>
    );
  }
  return me ? <Canvas me={me} renew={renew} there={there} /> : null;
}

render(<App />, document.getElementById("app")!);
