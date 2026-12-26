// In each page of an app that Evoker shows: lets the person point at something. The page of Evoker around it
// says when, and gets what was pointed at with a picture. Its arrows go back and forward in here, and only here.
(() => {
  if (window.parent === window) return;
  const root = document.documentElement;
  let cover, ring, chosen;
  const ours = ({ source, origin }) => source === parent && new URL(origin).hostname === location.hostname;
  const tell = (what, to) => parent.postMessage({ evoker: what.evoker, ...what }, to);
  const style = (node, rules) => Object.assign(node.style, rules);

  const under = (x, y) => {
    cover.style.pointerEvents = "none";
    ring.style.display = "none";
    const found = document.elementFromPoint(x, y);
    cover.style.pointerEvents = "auto";
    return found && found !== root ? found : document.body;
  };
  const around = (node) => {
    const box = node.getBoundingClientRect();
    style(ring, { display: "block", left: `${box.left - 4}px`, top: `${box.top - 4}px`, width: `${box.width + 8}px`, height: `${box.height + 8}px` });
    return box;
  };
  const wayTo = (node) => {
    const parts = [];
    for (let at = node; at && at !== document.body && parts.length < 5; at = at.parentElement) {
      if (at.id) { parts.unshift(`#${CSS.escape(at.id)}`); break; }
      const same = [...at.parentElement?.children ?? []].filter((one) => one.tagName === at.tagName);
      const name = [...at.classList].slice(0, 2).map((one) => `.${CSS.escape(one)}`).join("");
      parts.unshift(at.tagName.toLowerCase() + name + (same.length > 1 && !name ? `:nth-of-type(${same.indexOf(at) + 1})` : ""));
    }
    return parts.join(" > ") || "body";
  };

  // ---- A picture of what is on the screen: the page once more, inside a drawing, with all it needs in it.
  const asData = async (url) => {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error("not there");
    const blob = await answer.blob();
    if (blob.size > 3e6) throw new Error("too large");
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  };
  const known = new Map();
  const data = (url) => {
    if (!known.has(url)) known.set(url, known.size < 60 ? asData(url).catch(() => "data:,") : Promise.resolve("data:,"));
    return known.get(url);
  };
  const rulesOf = async () => {
    let text = "";
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets ?? []]) {
      let rules;
      try { rules = [...sheet.cssRules].map((rule) => rule.cssText).join("\n"); } catch { continue; }
      const base = sheet.href ?? location.href;
      for (const [whole, , address] of [...rules.matchAll(/url\((["']?)([^"')]+)\1\)/g)]) {
        if (/^(data:|#)/.test(address)) continue;
        rules = rules.replaceAll(whole, `url("${await data(new URL(address, base).href)}")`);
      }
      text += sheet.media?.mediaText ? `@media ${sheet.media.mediaText} {${rules}}\n` : `${rules}\n`;
    }
    // In a drawing, the page is not the root.
    return text.replace(/:root\b/g, "html:not(.evoker-none)");
  };
  const picture = async (box) => {
    const [width, height] = [innerWidth, innerHeight];
    const copy = root.cloneNode(true);
    const [from, to] = [root.querySelectorAll("*"), copy.querySelectorAll("*")];
    const away = [];
    for (const [i, node] of [...to].entries()) {
      const was = from[i];
      if (was === cover || was === ring || /^(SCRIPT|STYLE|LINK|IFRAME|NOSCRIPT|TEMPLATE)$/.test(was.tagName)) { away.push(node); continue; }
      if (was.tagName === "INPUT" && was.type !== "password") node.setAttribute("value", was.value);
      if (was.checked) node.setAttribute("checked", "");
      if (was.tagName === "TEXTAREA") node.textContent = was.value;
      if (was.tagName === "OPTION" && was.selected) node.setAttribute("selected", "");
      if (was.tagName === "IMG") { node.removeAttribute("srcset"); node.setAttribute("src", was.currentSrc ? await data(was.currentSrc) : ""); }
      if (was.tagName === "CANVAS") {
        const still = document.createElement("img");
        try { still.src = was.toDataURL(); } catch { /* It has something of another site in it. */ }
        still.style.cssText = was.style.cssText;
        still.className = was.className;
        style(still, { width: `${was.clientWidth}px`, height: `${was.clientHeight}px` });
        node.replaceWith(still);
      }
      if (was.scrollTop || was.scrollLeft) for (const child of node.children) child.style.translate = `${-was.scrollLeft}px ${-was.scrollTop}px`;
    }
    for (const node of away) node.remove();
    const look = document.createElement("style");
    look.textContent = await rulesOf();
    copy.querySelector("head")?.append(look);
    const page = new XMLSerializer().serializeToString(copy);
    const background = [document.body, root].map((node) => getComputedStyle(node).backgroundColor).find((one) => !/^rgba\(.*, 0\)$|^transparent$/.test(one)) ?? "white";
    const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" style="font-size:${getComputedStyle(root).fontSize}"><foreignObject x="0" y="${-scrollY}" width="${width}" height="${Math.max(root.scrollHeight, height)}">${page}</foreignObject></svg>`;
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(drawing)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    const scale = Math.min(2, devicePixelRatio || 1);
    [canvas.width, canvas.height] = [width * scale, height * scale];
    const pen = canvas.getContext("2d");
    pen.scale(scale, scale);
    pen.fillStyle = background;
    pen.fillRect(0, 0, width, height);
    pen.drawImage(image, 0, 0, width, height);
    pen.strokeStyle = "#ff7a3c";
    pen.lineWidth = 3;
    pen.strokeRect(box.left - 4, box.top - 4, box.width + 8, box.height + 8);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
  };
  const atMost = (ms, what) => Promise.race([what, new Promise((_, no) => setTimeout(no, ms))]);

  const stop = () => {
    cover?.remove();
    ring?.remove();
    cover = ring = chosen = undefined;
  };
  const start = (to) => {
    stop();
    cover = document.createElement("div");
    ring = document.createElement("div");
    style(cover, { position: "fixed", inset: "0", zIndex: "2147483646", cursor: "crosshair", background: "transparent" });
    style(ring, { position: "fixed", zIndex: "2147483647", display: "none", boxSizing: "border-box", border: "2px solid #ff7a3c", borderRadius: "8px", pointerEvents: "none" });
    root.append(cover, ring);
    cover.addEventListener("pointermove", (event) => { if (event.pointerType === "mouse" && !chosen) around(under(event.clientX, event.clientY)); });
    addEventListener("scroll", () => { if (chosen) around(chosen); }, { capture: true, passive: true });
    cover.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      const node = under(event.clientX, event.clientY);
      chosen = node;
      const box = around(node);
      const what = {
        text: (node.innerText || node.getAttribute("aria-label") || node.labels?.[0]?.innerText || node.alt || node.placeholder || "").trim().replace(/\s+/g, " ").slice(0, 160),
        way: wayTo(node), path: `${location.pathname}${location.search}`.slice(0, 200), screen: `${innerWidth} by ${innerHeight}`,
      };
      tell({ evoker: "picked", what }, to);
      const made = await atMost(12000, picture(box)).catch(() => null);
      if (chosen === node) tell({ evoker: "picture", picture: made }, to);
    });
  };
  // ---- Back and forward. A browser that cannot say where they lead is asked by the page around it.
  let asker;
  const moves = () => { if (asker && window.navigation) tell({ evoker: "moves", back: navigation.canGoBack, forward: navigation.canGoForward }, asker); };
  window.navigation?.addEventListener("currententrychange", moves);
  addEventListener("message", (event) => {
    if (!event.data || typeof event.data.evoker !== "string" || !ours(event)) return;
    if (event.data.evoker === "point") start(event.origin);
    if (event.data.evoker === "stop") stop();
    if (event.data.evoker === "where") { asker = event.origin; moves(); }
    if (window.navigation && event.data.evoker === "back" && navigation.canGoBack) navigation.back();
    if (window.navigation && event.data.evoker === "forward" && navigation.canGoForward) navigation.forward();
  });
})();
