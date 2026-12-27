// Money as a person writes it: a number, or a sum such as `12+3*2`.

/** In cents. What begins with a plus is added to `from`. Undefined is no amount. */
export function amount(written: string, from = 0): number | undefined {
  const text = written.replace(/[\s$]/g, "").replace(/,/g, ".").replace(/×/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-");
  const parts = text.match(/\d+\.?\d*|\.\d+|[-+*/()]/g) ?? [];
  if (!parts.length || parts.join("") !== text) return undefined;
  let at = 0;
  const one = (): number => {
    if (parts[at] !== "(") return Number(parts[at++] ?? NaN);
    at++;
    const inside = sum();
    return parts[at++] === ")" ? inside : NaN;
  };
  const product = () => {
    let all = one();
    while (parts[at] === "*" || parts[at] === "/") all = parts[at++] === "*" ? all * one() : all / one();
    return all;
  };
  const sum = (first = product()): number => {
    let all = first;
    while (parts[at] === "+" || parts[at] === "-") all += parts[at++] === "+" ? product() : -product();
    return all;
  };
  const cents = Math.round((parts[0] === "+" ? sum(from / 100) : sum()) * 100);
  return at === parts.length && Number.isFinite(cents) ? cents : undefined;
}
