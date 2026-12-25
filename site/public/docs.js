{
  const get = (id) => document.getElementById(id);
  const files = new URL(".", document.currentScript.src).href;

  // The side bar is always open where there is room.
  const side = document.querySelector(".side > details");
  const room = matchMedia("(min-width: 801px)");
  const fit = () => { side.open = room.matches; };
  room.addEventListener("change", fit);
  fit();
  const bar = document.querySelector(".side"), mine = bar.querySelector("[aria-current]");
  if (room.matches && mine) bar.scrollTop = mine.offsetTop - bar.clientHeight / 3;

  // Copying.
  for (const button of document.querySelectorAll(".copy")) {
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.closest("figure").querySelector("pre:not([hidden]) code").textContent);
        button.textContent = "Copied";
      } catch { button.textContent = "Could not copy"; }
      setTimeout(() => { button.textContent = "Copy"; }, 1600);
    });
  }

  // The language of the examples. The one picked is kept for the next page.
  const speak = (name) => {
    for (const tabs of document.querySelectorAll(".tabs")) {
      const picks = [...tabs.querySelectorAll(".pick button")], at = Math.max(0, picks.findIndex((pick) => pick.textContent === name));
      tabs.querySelector(".pick").hidden = false;
      picks.forEach((pick, i) => pick.setAttribute("aria-pressed", i === at));
      tabs.querySelectorAll("pre").forEach((pre, i) => { pre.hidden = i !== at; });
    }
  };
  let spoken = null;
  try { spoken = localStorage.getItem("speaks"); } catch { /* It is not kept. */ }
  speak(spoken);
  for (const pick of document.querySelectorAll(".pick button")) {
    pick.addEventListener("click", () => {
      speak(pick.textContent);
      try { localStorage.setItem("speaks", pick.textContent); } catch { /* It is not kept. */ }
    });
  }

  // Which part of the page one reads.
  const toc = [...document.querySelectorAll(".toc a")];
  const heads = toc.map((link) => get(decodeURIComponent(link.hash.slice(1))));
  const mark = () => {
    let at = heads.findLastIndex((head) => head.getBoundingClientRect().top < 140);
    if (scrollY > 0 && innerHeight + scrollY >= document.documentElement.scrollHeight - 4) at = heads.length - 1;
    toc.forEach((link, i) => link.toggleAttribute("aria-current", i === at));
  };
  if (toc.length) { addEventListener("scroll", mark, { passive: true }); mark(); }

  // Search. What it looks through is loaded when it is first opened.
  const box = get("search"), words = get("words"), found = get("found");
  let on = 0;
  const pick = (to) => {
    const links = [...found.querySelectorAll("a")];
    if (!links.length) return;
    on = (to + links.length) % links.length;
    links.forEach((link, i) => link.classList.toggle("on", i === on));
    links[on].scrollIntoView({ block: "nearest" });
  };
  const look = () => {
    const parts = words.value.toLowerCase().split(/\s+/).filter(Boolean);
    const score = ([title, , page, about]) => {
      const name = title.toLowerCase(), rest = `${name} ${page} ${about}`.toLowerCase();
      if (!parts.every((part) => rest.includes(part))) return 0;
      return name === parts.join(" ") ? 4 : name.startsWith(parts[0] ?? "") ? 3 : name.includes(parts[0] ?? "") ? 2 : 1;
    };
    const best = window.DOCS.map((one, i) => [parts.length ? score(one) : one[2] ? 0 : 1, i, one]).filter(([s]) => s).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 30);
    found.replaceChildren(...best.map(([, , [title, href, page, about]]) => {
      const item = document.createElement("li"), link = document.createElement("a"), more = document.createElement("span");
      link.href = `${files}api/${href}`;
      link.textContent = title;
      more.textContent = page || about;
      link.append(more);
      link.addEventListener("click", () => box.close());
      item.append(link);
      return item;
    }));
    if (!best.length) {
      const none = document.createElement("li");
      none.className = "none";
      none.textContent = "Nothing found.";
      found.append(none);
    }
    pick(0);
  };
  const open = () => {
    if (box.open) return;
    box.showModal();
    words.select();
    if (window.DOCS) return look();
    const script = document.createElement("script");
    script.src = `${files}docs-search.js`;
    script.addEventListener("load", look);
    document.body.append(script);
  };
  get("find").addEventListener("click", open);
  words.addEventListener("input", () => window.DOCS && look());
  box.addEventListener("click", (event) => { if (event.target === box) box.close(); });
  box.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") pick(on + 1);
    else if (event.key === "ArrowUp") pick(on - 1);
    else if (event.key === "Enter" && event.target === words) found.querySelector("a.on")?.click();
    else return;
    event.preventDefault();
  });
  addEventListener("keydown", (event) => {
    if (box.open || (event.key !== "/" && !(event.key === "k" && (event.metaKey || event.ctrlKey)))) return;
    event.preventDefault();
    open();
  });
}
