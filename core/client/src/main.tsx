import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { listen, type Me, me as readMe, SignedOut } from "./api";
import { Canvas } from "./Canvas";
import { Settings } from "./cards";
import { Logo } from "./Logo";
import { wear } from "./themes";
import "./tokens.css";
import "./base.css";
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
      setMe(next);
    } catch (error) {
      if (error instanceof SignedOut) setOut(true);
      else setTimeout(renew, 2000);
    }
  };
  useEffect(() => {
    void renew().then(() => listen(setThere));
  }, []);
  if (out) {
    return <main class="out"><p class="logo"><Logo /></p>
      <p>You are not signed in on this device. On the computer Evoker runs on, make a link with <code>evoker invite your-name</code> and open it here.</p></main>;
  }
  if (me && at === "#/settings") return <Settings me={me} renew={renew} />;
  return me ? <Canvas me={me} renew={renew} there={there} /> : null;
}

render(<App />, document.getElementById("app")!);
