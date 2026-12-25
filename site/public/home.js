// The story on the home page. Time `t` is how far one scrolled, in steps of about three quarters of a
// screen. Everything on the stage has its places in time below, and goes smoothly from one to the next.
{
  const root = document.documentElement;
  const story = document.querySelector(".story");
  const $ = (what) => story.querySelector(what);
  const END = 15;
  const STEP = 78; // vh
  story.style.setProperty("--long", END * STEP + 100);

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  // With less motion, it shows these moments one after the other, and nothing in between.
  const MOMENTS = [0, 1.85, 3.1, 3.85, 5.9, 8, 9.1, 10.55, 11.7, 13.3, END];

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const mix = (a, b, p) => a + (b - a) * p;
  const ease = (p) => p * p * (3 - 2 * p);
  const over = (t, from, to) => ease(clamp((t - from) / (to - from)));

  // Where things are: [time, x and y of the middle, size, turn, seen]. Set anew for each size of window.
  let W, H, small, size, poses, ring;
  const mocks = Object.fromEntries(["chat", "projects", "today", "board", "week", "talk"].map((name) => [name, $(`.${name}`)]));

  const arrange = () => {
    W = document.documentElement.clientWidth;
    H = $(".stage").clientHeight;
    small = W < 1000;
    const wide = Math.min(W - 32, 420);
    const high = Math.max(380, Math.min(500, H - 330));
    size = small
      ? { chat: [wide, high], projects: [wide, high], today: [wide, 268], week: [wide, 220], board: [wide, 150], talk: [wide, 236] }
      : { chat: [520, 600], projects: [540, 600], today: [420, 316], week: [420, 268], board: [560, 172], talk: [420, 260] };
    for (const [name, [w, h]] of Object.entries(size)) Object.assign(mocks[name].style, { width: `${w}px`, height: `${h}px` });

    // Beside the words, or under them.
    const fit = small ? 1 : Math.min(1, (H - 130) / 600, (W * 0.5) / 540);
    const side = small ? [W / 2, H - high / 2 - 20] : [Math.max(W * 0.72, W / 2 + 40 + 270 * fit), H / 2 + 24];

    // The chat begins as only its box, under the headline.
    const boxAt = H * (small ? 0.66 : 0.69);
    const hero = [W / 2, boxAt + 37 - size.chat[1] / 2];

    // The home, in columns of cards. `a` is before things move, `b` after.
    const gap = 14;
    const [cw, ch] = size.chat, [pw] = size.projects, [tw, th] = size.today, [, wh] = size.week;
    const total = small ? 2 * wide + gap : cw + pw + tw + 2 * gap;
    const tall = small ? high + gap + th : ch;
    const homeSize = Math.min((W - 32) / total, (H * (small ? 0.62 : 0.66)) / tall);
    const mid = H * (small ? 0.58 : 0.6);
    const put = (left, top, [w, h], down = 0, s = homeSize) => [W / 2 + (left + w / 2 - total / 2) * s, mid + down + (top + h / 2 - tall / 2) * s, s];
    const a = small
      ? { chat: put(0, 0, size.chat), today: put(0, high + gap, size.today), projects: put(wide + gap, 0, size.projects), week: put(wide + gap, high + gap, size.week) }
      : { chat: put(0, 0, size.chat), projects: put(cw + gap, 0, size.projects), week: put(cw + pw + 2 * gap, 0, size.week), today: put(cw + pw + 2 * gap, wh + gap, size.today) };
    const plan = (down, s) => small
      ? { projects: put(0, 0, size.projects, down, s), week: put(0, high + gap, size.week, down, s), today: put(wide + gap, 0, size.today, down, s), chat: put(wide + gap, th + gap, size.chat, down, s) }
      : { projects: put(0, 0, size.projects, down, s), today: put(pw + gap, 0, size.today, down, s), week: put(pw + gap, th + gap, size.week, down, s), chat: put(pw + tw + 2 * gap, 0, size.chat, down, s) };
    const b = plan(0);
    // At the end it stands lower, and goes on under the edge.
    const endSize = homeSize * (small ? 1 : 0.94);
    const z = plan((small ? Math.max(H * 0.62, 470) : H * 0.66) + (tall * endSize) / 2 - mid, endSize);

    // Add-ons go by: up along both sides, or across under the words.
    const pass = (name, i, x, turn) => {
      if (small) return [[4.5 + i * 0.42, W * 1.6, H * 0.7, 0.76, turn, 1], [6 + i * 0.42, -W * 1.2, H * 0.7, 0.76, -turn, 1, "even"]];
      const s = Math.min(0.95, (W * 0.25) / size[name][0]);
      return [[4.55 + i * 0.4, W * x, H + 330, s, turn, 1], [6.45 + i * 0.4, W * x, -330, s, -turn, 1, "even"]];
    };
    const home = (name, tilt) => [
      [10.75, a[name][0], H + 420, a[name][2], tilt, 1], [11.3, ...a[name], 0, 1], [11.75, ...a[name], 0, 1],
      [name === "chat" ? 12.45 : 12.3, ...b[name], 0, 1], [13.75, ...b[name], 0, 1], [14.7, ...z[name], 0, 1],
    ];
    poses = {
      chat: [
        [0, ...hero, 1, 0, 1], [0.95, ...side, fit, 0, 1], [4.05, ...side, fit, 0, 1], [4.7, side[0], side[1], fit * 0.9, 0, 0],
        [10.7, a.chat[0], H + 420, a.chat[2], -4, 0], ...home("chat", -4),
      ],
      today: [...pass("today", 0, 0.155, -5), [6.6, 0, H + 420, 0.5, 0, 0], [10.7, a.today[0], H + 420, a.today[2], 5, 0], ...home("today", 5)],
      week: [...pass("week", 1, 0.845, 4), [7, 0, H + 420, 0.5, 0, 0], [10.7, a.week[0], H + 420, a.week[2], -3, 0], ...home("week", -3)],
      board: pass("board", 2, 0.155, 3),
      talk: pass("talk", 3, 0.845, -4),
      projects: [
        [6.1, W / 2, H + 420, fit * 0.6, 7, 1], [7.2, ...side, fit, 0, 1], [10.65, ...side, fit, 0, 1],
        [11.3, ...a.projects, 0, 1], [11.6, ...a.projects, 0, 1], [12.15, ...b.projects, 0, 1], [13.75, ...b.projects, 0, 1], [14.7, ...z.projects, 0, 1],
      ],
    };

    // The ring of Evoker's mark, so large that one sees its top.
    const across = small ? W * 1.75 : Math.max(W * 1.02, H * 1.45);
    const top = small ? 96 : 84;
    const r = across / 2;
    ring = { r, x: W / 2, y: top + r, at: -Math.max(Math.PI / 4.4, Math.acos(Math.min(1, (W / 2 - (small ? 60 : 90)) / r))), dot: small ? 56 : clamp(W * 0.075, 72, 124) };
    Object.assign($(".ring").style, { width: `${across}px`, height: `${across}px` });
    for (const [name, value] of [["cx", r], ["cy", r], ["r", r - 1]]) $(".ring circle").setAttribute(name, value);
  };

  const pose = (keys, t) => {
    if (t < keys[0][0]) return [...keys[0].slice(1, 5), 0];
    let i = 0;
    while (i < keys.length - 1 && t >= keys[i + 1][0]) i++;
    const from = keys[i], to = keys[i + 1];
    if (!to) return from.slice(1, 6);
    const p = (t - from[0]) / (to[0] - from[0]);
    return [1, 2, 3, 4, 5].map((k) => mix(from[k], to[k], to[6] === "even" ? p : ease(p)));
  };

  const place = (node, [x, y, s, turn, seen], w, h) => {
    node.style.visibility = seen > 0.004 ? "visible" : "hidden";
    if (seen <= 0.004) return;
    node.style.opacity = seen;
    node.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${turn}deg) scale(${s}) translate(${-w / 2}px, ${-h / 2}px)`;
  };

  // The words: when they come and go.
  const says = {
    hero: [-9, 0.75], chat: [0.75, 2.2], build: [2.2, 3.3], yes: [3.3, 4.35], part: [4.55, 6.75], goal: [7.05, 8.35], plan: [8.35, 9.5],
    done: [9.5, 10.85], move: [11.05, 12.55], dress: [12.55, 14.1], yours: [14.05, 99],
  };
  const words = Object.entries(says).map(([name, when]) => [$(`[data-say="${name}"]`), when, name]);
  const speak = (t) => {
    for (const [node, [from, to], name] of words) {
      const come = over(t, from, from + 0.42), go = over(t, to - 0.32, to);
      const seen = come * (1 - go);
      node.style.visibility = seen > 0.01 ? "visible" : "hidden";
      if (seen <= 0.01) continue;
      const middle = !small && !["hero", "part", "move", "dress", "yours"].includes(name) || (name === "part" && !small);
      const y = (1 - come) * 90 - go * (name === "hero" ? 220 : 90);
      node.style.transform = `translate3d(0, calc(${middle ? "-50%" : "0px"} + ${y}px), 0)`;
      node.style.opacity = seen;
      const more = node.querySelector("p");
      if (more) more.style.transform = `translate3d(0, ${(1 - come) * 50 - go * 20}px, 0)`;
    }
  };

  // The box and what is said.
  const WISHES = ["Give me a place for my projects", "Show rain on my trail map", "Fit my recipes on one page", "Remind me when the fern is thirsty"];
  const field = $(".field"), send = $(".send"), cost = $(".cost"), used = $(".used i"), yes = $(".yes");
  const folds = [[".f-ask", 1.98, 2.12], [".f-on", 2.3, 2.5], [".f-work", 2.55, 2.75], [".f-offer", 3.32, 3.58, 8], [".f-in", 8, 8.1]].map(([what, ...when]) => [$(what), ...when]);
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const typed = (seconds) => {
    // Types, waits, takes it back, and goes on with the next.
    let left = seconds;
    for (let i = 0; ; i = (i + 1) % WISHES.length) {
      const text = WISHES[i], long = text.length * 0.055, all = long + 2 + text.length * 0.02 + 0.4;
      if (left > all) { left -= all; continue; }
      if (left < long + 2) return text.slice(0, Math.ceil(left / 0.055));
      return text.slice(0, Math.max(0, text.length - Math.ceil((left - long - 2) / 0.02)));
    }
  };
  const talk = (t, now) => {
    mocks.chat.style.setProperty("--formed", over(t, 0.35, 0.85));
    let text = "";
    if (t < 0.3) text = calm.matches ? WISHES[0] : typed(now / 1000);
    else if (t > 1.05 && t < 1.97) text = WISHES[0].slice(0, Math.round(clamp((t - 1.1) / 0.62) * WISHES[0].length));
    set(field, text);
    field.classList.toggle("on", t < 1.97);
    send.style.opacity = text ? 1 : 0.5;
    send.style.transform = `scale(${1 - 0.1 * Math.max(0, 1 - Math.abs(t - 1.93) / 0.06)})`;
    for (const [node, from, to, until = 99] of folds) {
      const p = t < until ? over(t, from, to) : 0;
      node.style.gridTemplateRows = `${p}fr ${18 * p}px`;
      node.style.opacity = p;
    }
    const worked = clamp((t - 2.6) / 0.68);
    set(cost, `${worked < 1 ? "Working" : "Done"} · $${(0.08 + worked * 1.34).toFixed(2)}`);
    used.style.transform = `scaleX(${worked})`;
    yes.style.transform = `scale(${1 - 0.12 * Math.max(0, 1 - Math.abs(t - 4) / 0.08)})`;
  };

  // The project: chosen, understood, and done step by step.
  const projects = mocks.projects, all = $(".all"), one = $(".one"), state = $(".state span"), live = $(".state .dot"), spent = $(".spent"), how = $(".how"), steps = $(".steps");
  const features = [...steps.querySelectorAll(".line")].map((row, i) => [row.querySelector(".dot"), row.querySelector("span"), ...[[9.05, 9.55], [9.15, 9.8], [9.8, 10.2], [10.05, 10.42]][i]]);
  const build = (t) => {
    projects.style.setProperty("--picked", over(t, 7.35, 7.5));
    const inside = over(t, 7.55, 7.9);
    all.style.opacity = clamp(1 - inside * 2);
    all.style.transform = `translateX(${inside * -40}px)`;
    one.style.opacity = clamp(inside * 2 - 1);
    one.style.transform = `translateX(${(1 - inside) * 40}px)`;
    how.style.gridTemplateRows = `${over(t, 8.4, 8.65)}fr`;
    steps.style.gridTemplateRows = `${over(t, 8.7, 9)}fr`;
    let done = 0;
    for (const [dot, word, from, to] of features) {
      const ready = t >= to;
      done += ready;
      set(word, ready ? "Done" : t >= from ? "Working" : "Waits");
      dot.classList.toggle("live", !ready && t >= from);
    }
    const planning = t < 9.05;
    set(state, planning ? "The lead is planning" : done === 4 ? "Done · 4 of 4 features done" : `Being worked on · ${done} of 4 features done`);
    live.classList.toggle("live", done < 4);
    set(spent, `$${(0.04 + clamp((t - 7.9) / 2.5) * 2.7).toFixed(2)} spent of $10.00`);
  };

  // The ring and its spark open the page and close it.
  const circle = $(".ring circle"), sparkNode = $(".spark"), ringNode = $(".ring"), hint = $(".hint");
  const mark = (t, now) => {
    const first = calm.matches ? 1 : 1 - (1 - clamp(now / 1400)) ** 3;
    const last = over(t, 14, 14.75);
    const out = over(t, 0, 0.9);
    const seen = Math.max(1 - out, last);
    const ends = t > 7;
    ringNode.style.visibility = seen > 0.01 ? "visible" : "hidden";
    ringNode.style.opacity = seen;
    const grow = ends ? mix(1.5, 1, last) : 1 + out * 0.9;
    ringNode.style.transform = `translate3d(${ring.x - ring.r}px, ${ring.y - ring.r}px, 0) scale(${grow}) rotate(-90deg)`;
    circle.style.strokeDasharray = 1;
    circle.style.strokeDashoffset = ends ? 1 - last : 1 - first;
    const sway = calm.matches ? 0 : Math.sin(now / 2600) * 0.05;
    const angle = ring.at + sway + (1 - (ends ? last : first)) * 1.1;
    let x = ring.x + Math.cos(angle) * ring.r, y = ring.y + Math.sin(angle) * ring.r, s = ring.dot / 100;
    if (!ends && t > 0) {
      // It goes into the button that sends.
      const to = send.getBoundingClientRect(), stage = $(".stage").getBoundingClientRect();
      const p = over(t, 0.05, 0.95);
      x = mix(x, to.left + to.width / 2, p);
      y = mix(y, to.top - stage.top + to.height / 2, p) + Math.sin(p * Math.PI) * H * 0.12;
      s = mix(s, 0.2, p);
    }
    const there = ends ? last : 1 - over(t, 0.85, 0.98);
    place(sparkNode, [x, y, s, 0, there], 0, 0);
    sparkNode.style.transform += " translate(-50%, -50%)";
    hint.style.opacity = 1 - over(t, 0.02, 0.2);
  };

  // A yes floods the page, and the project clears it.
  const header = document.querySelector(".top");
  const flood = $(".flood"), ebb = $(".ebb");
  let from = [0, 0];
  const wash = (t) => {
    const p = clamp((t - 4.02) / 0.75) ** 2, q = clamp((t - 6.6) / 0.6) ** 2;
    const far = Math.hypot(W, H);
    if (p > 0 && p < 1) {
      const at = yes.getBoundingClientRect(), stage = $(".stage").getBoundingClientRect();
      if (at.width) from = [at.left + at.width / 2, at.top - stage.top + at.height / 2];
    }
    flood.style.visibility = p > 0 && q < 1 ? "visible" : "hidden";
    ebb.style.visibility = q > 0 && q < 1 ? "visible" : "hidden";
    flood.style.clipPath = `circle(${p * far}px at ${from[0]}px ${from[1]}px)`;
    const [x, y] = pose(poses.projects, t);
    ebb.style.clipPath = `circle(${q * far}px at ${x}px ${y}px)`;
    flood.style.zIndex = 3;
    ebb.style.zIndex = 3;
    mocks.chat.style.zIndex = t < 7 && p > 0 ? 2 : "";
    const covered = p > 0.55 && q < 0.5;
    if (covered) root.style.setProperty("--top", "var(--on-live)"); else root.style.removeProperty("--top");
    header.style.opacity = !small && t > 5.2 && t < 6.75 ? 0 : 1; // Cards go by there.
    const named = over(t, 4.6, 4.8) * (1 - over(t, 6.6, 6.75));
    for (const node of Object.values(mocks)) node.style.setProperty("--named", named);
  };

  // The colours go from one theme to the next. Whoever chooses one keeps it.
  const NAMES = ["page", "panel", "raised", "line", "line-strong", "ink", "ink-soft", "live", "on-live", "need", "need-surface", "need-line", "wrong"];
  const buttons = [...story.querySelectorAll(".wear button")];
  const looks = Object.fromEntries(buttons.map((button) => {
    const probe = document.createElement("i");
    probe.dataset.worn = button.dataset.look;
    probe.hidden = true;
    document.body.append(probe);
    const style = getComputedStyle(probe);
    const values = NAMES.map((name) => style.getPropertyValue(`--${name}`).trim());
    probe.remove();
    return [button.dataset.look, values];
  }));
  let chosen = null;
  let kept = null;
  try { kept = localStorage.getItem("look"); } catch { /* It goes on without. */ }
  const base = looks[kept] ? kept : "dark";
  const PATH = [[base, 0], ["paper", 12.8], ["dusk", 13.45]];
  let worn = "";
  const wear = (a, b, p) => {
    const key = `${a} ${b} ${p}`;
    if (key === worn) return;
    worn = key;
    NAMES.forEach((name, i) => {
      // Text turns quickly, half way, so that it can be read all along.
      const q = /^(ink|live|on-live|need$|wrong)/.test(name) ? clamp((p - 0.44) / 0.12) : p;
      root.style.setProperty(`--${name}`, q <= 0 ? looks[a][i] : q >= 1 ? looks[b][i] : `color-mix(in oklab, ${looks[a][i]}, ${looks[b][i]} ${(q * 100).toFixed(1)}%)`);
    });
    const now = p < 0.5 ? a : b;
    root.style.colorScheme = now === "dark" || now === "dusk" ? "dark" : "light";
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.look === now));
  };
  const dress = (t, now) => {
    if (chosen) return wear(chosen.from, chosen.to, calm.matches ? 1 : ease(clamp((now - chosen.since) / 500)));
    let i = 0;
    while (i < PATH.length - 1 && t >= PATH[i + 1][1]) i++;
    if (!i) wear(base, base, 0);
    else wear(PATH[i - 1][0], PATH[i][0], over(t, PATH[i][1], PATH[i][1] + 0.42));
  };
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const now = buttons.find((one) => one.getAttribute("aria-pressed") === "true")?.dataset.look ?? base;
      chosen = { from: now, to: button.dataset.look, since: performance.now() };
      try { localStorage.setItem("look", button.dataset.look); } catch { /* It lasts until the page is left. */ }
      wake();
    });
  }

  // One frame. It follows the scrolling a little behind, which makes it flow.
  const target = () => clamp(-story.getBoundingClientRect().top / ((innerHeight * STEP) / 100), 0, END);
  let t, before = 0, frame = 0, began;
  const draw = (now) => {
    frame = 0;
    began ??= now;
    const to = target();
    const away = story.getBoundingClientRect().bottom < 0;
    if (calm.matches) t = MOMENTS.reduce((best, one) => (Math.abs(one - to) < Math.abs(best - to) ? one : best), 0);
    else {
      t ??= to;
      t += (to - t) * (1 - Math.exp(-Math.min(64, now - before) / 110));
      if (Math.abs(to - t) < 0.0008) t = to;
    }
    before = now;
    for (const [name, node] of Object.entries(mocks)) place(node, pose(poses[name], t), ...size[name]);
    talk(t, now - began);
    build(t);
    speak(t);
    mark(t, now - began);
    wash(t);
    dress(t, now);
    // It rests where nothing moves by itself.
    const still = t === to && t > 1 && t < 14 && !(chosen && now - chosen.since < 600);
    if (!(calm.matches ? !chosen || now - chosen.since > 60 : still) && !away) wake();
  };
  const wake = () => { frame ||= requestAnimationFrame(draw); };

  arrange();
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => { arrange(); wake(); });
  calm.addEventListener("change", wake);
  mocks.chat.addEventListener("click", () => {
    if (target() < 1) scrollTo({ top: story.offsetTop + (innerHeight * STEP * 1.95) / 100, behavior: calm.matches ? "auto" : "smooth" });
  });
  wake();
}
