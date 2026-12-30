import { type ComponentChildren, render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { listen, type Me, me as readMe, onChange, own, SignedOut } from "./api";
import { Canvas } from "./Canvas";
import { Agents } from "./Agents";
import { AppPage, readApp } from "./App";
import { Bar } from "./Bar";
import { Beside } from "./Beside";
import { Frame, pageOf } from "./Frame";
import { Home } from "./Home";
import { type Stands, standsIn } from "./Instead";
import { LookPage, readLook } from "./Look";
import { ModelsPage } from "./Models";
import { EditPages, PagesDialog } from "./Pages";
import { WaitingAround } from "./Questions";
import { Settings } from "./Settings";
import { SignIn } from "./SignIn";
import { wear } from "./themes";
import { cameFrom, goBack, moved, settleAfterKeyboard } from "./trail";
import "./tokens.css";
import "./base.css";
import "./controls.css";
import "./patterns.css";
import "./app.css";
import "./home.css";
import "./settings.css";

wear(localStorage.getItem("theme") ?? "dark");

function App() {
  const [paging, setPaging] = useState(false);
  const [me, setMe] = useState<Me>();
  const [out, setOut] = useState(false);
  const [there, setThere] = useState(true);
  const [at, setAt] = useState(location.hash);
  useEffect(() => {
    const go = () => {
      moved();
      setAt(location.hash);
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
    return <SignIn />;
  }
  if (!me) return null;
  return (
    <EditPages.Provider value={() => setPaging(true)}>
      <WaitingAround me={me}><Screen me={me} renew={renew} there={there} at={at} /></WaitingAround>
      {paging && <PagesDialog me={me} renew={renew} close={() => setPaging(false)} />}
    </EditPages.Provider>
  );
}

function Screen({ me, renew, there, at }: { me: Me; renew: () => Promise<void>; there: boolean; at: string }) {
  if (at === "#/settings" || at.startsWith("#/settings/")) return <Settings me={me} renew={renew} at={at} />;
  if (at === "#/agents") return <Agents me={me} renew={renew} at={at} />;
  if (at === "#/checks") return <ModelsPage me={me} at={at} renew={renew} />;
  const look = readLook(at);
  if (look) return <LookPage key={at} me={me} id={look} />;
  if (readApp(at)) return <AppPage key={at} me={me} at={at} />;
  const [, name, path] = at.match(/^#\/add-on\/([^/]+)(\/.*)?$/) ?? [];
  if (name) {
    const addOn = me.addOns.find((one) => one.name === name && one.on);
    const page = addOn && pageOf(addOn, path ?? "/");
    return (
      <main class="whole">
        <Bar me={me} at={at} />
        {addOn && page?.thread ? <Beside key={`${addOn.base}${path}`} me={me} addOn={addOn} page={page} path={path!} from={cameFrom(me)} back={(to) => goBack(me, to)} />
          : page ? <Frame key={`${addOn.base}${path}`} addOn={addOn} file={page.page} title={page.title} path={path} within="page" from={cameFrom(me)} back={(to) => goBack(me, to)} />
          : <p class="lede">There is nothing here. The add-on may be switched off.</p>}
      </main>
    );
  }
  const own = at.match(/^#\/page\/(\w+)$/)?.[1];
  if (own) {
    const page = me.pages.find(({ id }) => id === own);
    return page ? <Canvas key={page.id} me={me} renew={renew} there={there} page={page} />
      : <main class="whole"><Bar me={me} at={at} /><p class="lede">This page is not here any more. <a href="#/">Home</a></p></main>;
  }
  const ring = <Home key="home" me={me} renew={renew} there={there} />;
  const home = standsIn(me, "home");
  return home ? <OwnHome key={home.piece} me={me} home={home}>{ring}</OwnHome> : ring;
}

/** An add-on's own home, under the core's top of the screen. */
function OwnHome({ me, home, children }: { me: Me; home: Stands; children: ComponentChildren }) {
  const [why, setWhy] = useState<string>();
  if (why !== undefined) {
    return <><p class="fell-back" role="status"><span>{home.addOn.title} could not show your home, so this is Evoker’s own. <span class="meta">{why}</span></span>
      <button type="button" class="text-control" onClick={() => setWhy(undefined)}>Try it again</button></p>{children}</>;
  }
  return <main class="whole"><Bar me={me} at="#/" /><Frame addOn={home.addOn} file={home.page} title="Home" within="page" place="home" broke={setWhy} /></main>;
}

settleAfterKeyboard();
render(<App />, document.getElementById("app")!);
