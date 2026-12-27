// How everything looks. A theme only names values, so it can change nothing but the look. What each
// name is for: docs/add-ons.md.

export const names = [
  "page", "panel", "raised", "line", "line-strong", "ink", "ink-soft", "live", "on-live",
  "need", "need-surface", "need-line", "wrong", "scrim",
] as const;
export type Theme = { title: string; dark: boolean } & Record<(typeof names)[number], string>;

export const themes: Record<string, Theme> = {
  dark: {
    title: "Dark", dark: true,
    page: "#0b0d10", panel: "#12151a", raised: "#1a1e25", line: "#262b34", "line-strong": "#3a414d",
    ink: "#f1f3f5", "ink-soft": "#a2aab6", live: "#c8f542", "on-live": "#12160a",
    need: "#ffb454", "need-surface": "#1f190f", "need-line": "#3d3120", wrong: "#ff9e92",
    scrim: "rgb(0 0 0 / 65%)",
  },
  light: {
    title: "Light", dark: false,
    page: "#f4f5f2", panel: "#ffffff", raised: "#eceee8", line: "#dcdfd6", "line-strong": "#b4baaa",
    ink: "#14171a", "ink-soft": "#545c66", live: "#4a6b00", "on-live": "#ffffff",
    need: "#8a4b00", "need-surface": "#fff6e8", "need-line": "#efd6ae", wrong: "#b3261e",
    scrim: "rgb(20 23 26 / 45%)",
  },
  paper: {
    title: "Paper", dark: false,
    page: "#f3ecdf", panel: "#fcf8f0", raised: "#ebe2d1", line: "#dfd3be", "line-strong": "#b9a88a",
    ink: "#2b231a", "ink-soft": "#6a5c4a", live: "#a03c1c", "on-live": "#fff9f0",
    need: "#7a5200", "need-surface": "#fbedc9", "need-line": "#e2c98d", wrong: "#ab1f3a",
    scrim: "rgb(43 35 26 / 45%)",
  },
  dusk: {
    title: "Dusk", dark: true,
    page: "#14142a", panel: "#1c1c38", raised: "#272748", line: "#31315a", "line-strong": "#50508a",
    ink: "#f0eefc", "ink-soft": "#b0add2", live: "#ff9d7a", "on-live": "#2a120a",
    need: "#ffd166", "need-surface": "#2c2639", "need-line": "#54465a", wrong: "#ff8fab",
    scrim: "rgb(8 8 22 / 65%)",
  },
  "silver-light": {
    title: "Silver Light", dark: false,
    page: "#f2f4f7", panel: "#ffffff", raised: "#e7ecf3", line: "#d7dde6", "line-strong": "#798698",
    ink: "#18212f", "ink-soft": "#4e5c70", live: "#174fc4", "on-live": "#ffffff",
    need: "#814500", "need-surface": "#fff4e1", "need-line": "#dec19b", wrong: "#ae253e",
    scrim: "rgb(24 33 47 / 45%)",
  },
  "silver-dark": {
    title: "Silver Dark", dark: true,
    page: "#12151c", panel: "#1c212b", raised: "#272f3d", line: "#333c4b", "line-strong": "#738198",
    ink: "#f2f5fb", "ink-soft": "#adbcd0", live: "#8eb5ff", "on-live": "#101e36",
    need: "#ffcc81", "need-surface": "#30261a", "need-line": "#665033", wrong: "#ff9eac",
    scrim: "rgb(8 11 17 / 68%)",
  },
  "ember-light": {
    title: "Ember Light", dark: false,
    page: "#eee9e2", panel: "#fffcf7", raised: "#e8ded4", line: "#d9cbbf", "line-strong": "#89776d",
    ink: "#302420", "ink-soft": "#63514a", live: "#8f351c", "on-live": "#fffaf4",
    need: "#6d5100", "need-surface": "#fff2ce", "need-line": "#dac38a", wrong: "#a12447",
    scrim: "rgb(48 36 32 / 46%)",
  },
  "ember-dark": {
    title: "Ember Dark", dark: true,
    page: "#181411", panel: "#241d19", raised: "#322821", line: "#493a31", "line-strong": "#8c7668",
    ink: "#faf0e7", "ink-soft": "#cdb8a9", live: "#efa37b", "on-live": "#2d160f",
    need: "#ffda90", "need-surface": "#33291b", "need-line": "#705839", wrong: "#ff9cb3",
    scrim: "rgb(14 10 8 / 68%)",
  },
};

let now = "dark";
let chosen = "dark";
const light = matchMedia("(prefers-color-scheme: light)");
light.addEventListener("change", () => wear(chosen));
/** The theme that is on, as add-ons get it. */
export function worn() {
  const theme = themes[now]!;
  return { name: now, dark: theme.dark, values: Object.fromEntries(names.map((name) => [name, theme[name]])) };
}

export function wear(name: string) {
  const before = now;
  chosen = name;
  now = name === "device" ? (light.matches ? "light" : "dark") : themes[name] ? name : "dark";
  const theme = themes[now]!;
  const { style } = document.documentElement;
  for (const one of names) style.setProperty(`--${one}`, theme[one]);
  style.colorScheme = theme.dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme.page);
  if (now !== before) dispatchEvent(new Event("theme"));
}
