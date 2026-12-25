import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { listen, type Me, me as readMe, SignedOut } from "./api";
import { Canvas } from "./Canvas";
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
  return me ? <Canvas me={me} renew={renew} there={there} /> : null;
}

render(<App />, document.getElementById("app")!);
