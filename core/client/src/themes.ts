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
