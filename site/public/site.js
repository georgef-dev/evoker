{
  // The four looks. The one that is chosen is this page's too.
  const root = document.documentElement;
  const looks = [...document.querySelectorAll("button[data-look]")];
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const show = () => {
    const now = root.dataset.look ?? (dark.matches ? "dark" : "light");
    for (const one of looks) one.setAttribute("aria-pressed", String(one.dataset.look === now));
  };
  for (const one of looks) {
    one.addEventListener("click", () => {
      root.dataset.look = one.dataset.look;
      try { localStorage.setItem("look", one.dataset.look); } catch { /* It lasts until the page is left. */ }
      show();
    });
  }
  dark.addEventListener("change", show);
  show();

  // The film: a step shows how far it is, and takes you there.
  const film = document.querySelector(".film video");
  if (film) {
    const steps = [...document.querySelectorAll(".steps button")];
    const toggle = document.querySelector("#play");
    // On a phone it shows Evoker on a phone.
    const small = matchMedia("(max-width: 640px)");
    let from;
    const choose = () => {
      const name = small.matches ? "phone" : "home";
      from = steps.map((step) => Number(step.dataset[name]));
      film.poster = `${film.dataset.at}${name}.webp`;
      film.src = `${film.dataset.at}${name}.mp4`;
    };
    choose();
    const draw = () => {
      const end = film.duration || from.at(-1) + 1;
      steps.forEach((step, i) => {
        const until = from[i + 1] ?? end;
        const done = Math.min(1, Math.max(0, (film.currentTime - from[i]) / (until - from[i])));
        step.style.setProperty("--done", done);
        step.toggleAttribute("aria-current", film.currentTime >= from[i] && film.currentTime < until);
      });
    };
    let drawing;
    const go = () => { draw(); if (!film.paused) drawing = requestAnimationFrame(go); };
    const say = () => { toggle.textContent = film.paused ? "Play" : "Pause"; cancelAnimationFrame(drawing); go(); };
    film.addEventListener("play", say);
    film.addEventListener("pause", say);
    film.addEventListener("seeked", draw);
    film.addEventListener("loadedmetadata", draw);
    const play = () => film.play().catch(() => { /* The browser wants a press first. */ });
    small.addEventListener("change", () => { const going = !film.paused; choose(); if (going) play(); });
    toggle.addEventListener("click", () => (film.paused ? play() : film.pause()));
    steps.forEach((step, i) => step.addEventListener("click", () => { film.currentTime = from[i] + 0.02; play(); }));
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) play();
    say();
  }
}
