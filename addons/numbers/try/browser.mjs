// Drives chromium (from the add-on Projects), for looking at the pages as a person does.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export const browser = async (port) => {
  const chromium = spawn("chromium", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-features=IsolateOrigins,site-per-process,IsolateSandboxedIframes",
    `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(`${tmpdir()}/chromium-`)}`, "about:blank"], { stdio: "ignore" });
  let at;
  for (let i = 0; !at && i < 80; i++) at = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => wait(250));
  const socket = new WebSocket(at.webSocketDebuggerUrl);
  await new Promise((r) => { socket.onopen = r; });
  const waiting = new Map();
  const wrong = [];
  let contexts = [];
  let last = 0;
  socket.onmessage = ({ data }) => {
    const { id, method, params, result, error, sessionId } = JSON.parse(data);
    if (id) { const [yes, no] = waiting.get(id); if (error) no(new Error(error.message)); else yes(result); }
    if (method === "Runtime.exceptionThrown") wrong.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
    if (method === "Runtime.executionContextCreated") contexts.push({ ...params.context, sessionId });
    if (method === "Runtime.executionContextsCleared") contexts = contexts.filter((c) => c.sessionId !== sessionId);
    if (method === "Runtime.executionContextDestroyed") contexts = contexts.filter((c) => c.sessionId !== sessionId || c.id !== params.executionContextId);
  };
  const send = (method, params = {}, sessionId) => new Promise((yes, no) => { waiting.set(++last, [yes, no]); socket.send(JSON.stringify({ id: last, method, params, sessionId })); });

  const open = async (url, { width = 1280, height = 1000, dark = true, apart = false } = {}) => {
    // Apart: with connections of its own, as a browser keeps only a few to one place.
    const context = apart ? await send("Target.createBrowserContext") : {};
    const { targetId } = await send("Target.createTarget", { url: "about:blank", ...context });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    await call("Page.enable");
    await call("Runtime.enable");
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
    await call("Page.navigate", { url });
    const run = async (expression, contextId) => {
      const r = await call("Runtime.evaluate", { expression, contextId, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    // In the frame of the add-on.
    const ask = async (expression) => {
      for (const c of contexts.filter((x) => x.sessionId === sessionId && x.auxData?.isDefault).reverse())
        if (await run("Boolean(window.evoker)", c.id).catch(() => false)) return run(expression, c.id);
      throw new Error("the add-on is not on the screen");
    };
    const until = async (expression, ms = 20000) => {
      for (const stop = Date.now() + ms; Date.now() < stop; await wait(150)) { const r = await ask(expression).catch(() => null); if (r) return r; }
      throw new Error(`never came true: ${expression}\n${await ask("document.body.innerText").catch((e) => e.message)}`);
    };
    const text = () => ask("document.body.innerText");
    // Every card on the screen, by its id, or the name of its file, as the expression sees it in its own frame.
    const cards = async (expression = "document.body.innerText") => {
      const found = {};
      for (const c of contexts.filter((x) => x.sessionId === sessionId && x.auxData?.isDefault)) {
        const name = await run("window.evoker && (evoker.card ?? /(\\w+)\\.html$/.exec(location.pathname)?.[1])", c.id).catch(() => null);
        if (name) found[name] = await run(expression, c.id).catch(() => null);
      }
      return found;
    };
    // Until what the cards show satisfies `ok`, and then what they show.
    const cardsUntil = async (ok, ms = 20000) => {
      let found;
      for (const stop = Date.now() + ms; Date.now() < stop; await wait(200)) { found = await cards(); try { if (ok(found)) return found; } catch {} }
      throw new Error(`the cards never got there: ${JSON.stringify(found)}`);
    };
    const says = (words, ms) => until(`document.body.innerText.includes(${JSON.stringify(words)})`, ms);
    const press = async (word) => {
      const button = `[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(word)} && b.checkVisibility() && !b.disabled)`;
      await until(`(() => { const b = ${button}; b?.click(); return Boolean(b); })()`);
    };
    // A field by the words of its label.
    const labelled = (label) => `[...document.querySelectorAll("label[for]")].find((x) => x.checkVisibility() && x.textContent === ${JSON.stringify(label)})?.control`;
    const fill = (label, value) => until(`(() => {
      const i = ${labelled(label)};
      if (!i || (i.tagName === "SELECT" && ![...i.options].some((o) => o.value === ${JSON.stringify(value)}))) return false;
      i.value = ${JSON.stringify(value)};
      for (const e of ["input", "change"]) i.dispatchEvent(new Event(e, { bubbles: true }));
      return true; })()`);
    const field = (label) => ask(`(() => { const i = ${labelled(label)};
      return i && { value: i.value, options: [...(i.options ?? [])].map((o) => o.text), valid: i.checkValidity() }; })()`);
    const click = async (selector, modifiers = 0) => {
      const box = `(() => { const b = SEL.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`;
      await ask(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: "center" })`);
      const [a, b] = await ask(box.replace("SEL", `document.querySelector(${JSON.stringify(selector)})`));
      const [x, y] = await run(`(() => { const f = document.querySelector("iframe").getBoundingClientRect(); return [f.x, f.y]; })()`);
      for (const type of ["mousePressed", "mouseReleased"]) await call("Input.dispatchMouseEvent", { type, x: a + x, y: b + y, button: "left", clickCount: 1, modifiers });
      await wait(500);
    };
    const key = async (name, modifiers = 0) => {
      const code = { Tab: 9, Enter: 13, Escape: 27, Space: 32 }[name];
      const text = name === "Enter" ? "\r" : name === "Space" ? " " : undefined;
      await call("Input.dispatchKeyEvent", { type: "keyDown", key: name === "Space" ? " " : name, code: name, windowsVirtualKeyCode: code, text, modifiers });
      await call("Input.dispatchKeyEvent", { type: "keyUp", key: name === "Space" ? " " : name, code: name, windowsVirtualKeyCode: code, modifiers });
      await wait(120);
    };
    const type = (words) => call("Input.insertText", { text: words });
    const picture = async (file, clip) => writeFileSync(file, Buffer.from((await call("Page.captureScreenshot", { format: "png", ...(clip && { clip }) })).data, "base64"));
    const cookie = (url, pair) => call("Network.setCookie", { url, name: pair.split("=")[0], value: pair.split("=")[1] });
    const go = async (to) => { await call("Page.navigate", { url: to }); await wait(600); };
    const size = (w, h) => call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    const wide = () => ask("document.documentElement.scrollWidth - document.documentElement.clientWidth");
    return { ask, run, until, text, cards, cardsUntil, says, press, fill, field, click, key, type, picture, wide, cookie, go, size, close: () => send("Target.closeTarget", { targetId }) };
  };
  const addresses = async () => (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page").map((t) => t.url);
  return { open, addresses, wrong, close: () => chromium.kill() };
};
