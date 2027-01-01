// What the program and the pages both need to know of a brief. The program imports it, and the pages load it.
globalThis.briefs = {
  // A short sign for one exact text, to tell whether it is still the same.
  mark: (text) => {
    const all = String(text ?? "");
    let sum = 5381;
    for (let i = 0; i < all.length; i++) sum = (Math.imul(sum, 33) ^ all.charCodeAt(i)) >>> 0;
    return `${sum.toString(36)}-${all.length}`;
  },
  // Whether the lead wrote what is there now. What the person wrote before that is kept, with the mark of what took its place.
  byLead: (about, olds) => Boolean(about) && olds.some((o) => o.became === briefs.mark(about)),
  // Its beginning, up to a line that is empty, and the headings of what comes after. All of it when it is not longer than `most`.
  begin: (text, most) => {
    const all = String(text ?? "").replace(/\r/g, "").trim();
    if (all.length <= most) return { head: all, more: false, headings: [] };
    const lines = all.split("\n");
    let [at, code, end, last] = [0, false, 0, 0];
    const headings = [];
    for (const [i, line] of lines.entries()) {
      if (/^\s*```/.test(line)) code = !code;
      else if (!code && !line.trim() && at <= most) end = i;
      if (at + line.length <= most) last = i + 1;
      const heading = !code && /^#{1,6}\s+(.*?)\s*#*$/.exec(line)?.[1];
      if (heading) headings.push({ line: i, text: heading });
      at += line.length + 1;
    }
    end ||= last;
    while (end && (!lines[end - 1].trim() || headings.some((h) => h.line === end - 1))) end--; // No heading with nothing below it.
    const head = end ? lines.slice(0, end).join("\n").trimEnd() : all.slice(0, most);
    return { head, more: true, headings: headings.filter((h) => h.line >= end).map((h) => h.text) };
  },
};
