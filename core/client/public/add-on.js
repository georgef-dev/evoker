// What a card or page of an add-on has of Evoker: `evoker`. It is in a frame with no sign-in and no
// network, and everything it asks goes through the page around it.
(() => {
  const given = JSON.parse(decodeURIComponent(location.hash.slice(1)) || "{}");
  const root = document.documentElement;
  const wear = (theme) => {
    for (const [name, value] of Object.entries(theme.values)) root.style.setProperty("--" + name, value);
    root.style.colorScheme = theme.dark ? "dark" : "light";
    root.dataset.theme = theme.name;
  };
  root.dataset.in = given.in ?? "page";
  if (given.theme) wear(given.theme);

  const waiting = new Map();
  const lives = new Set();
  let last = 0;
  addEventListener("message", ({ source, data }) => {
    if (source !== parent || !data) return;
    if (data.theme) wear(data.theme);
    if (data.top) scrollTo(0, 0);
    if (data.end) void end();
    if (data.changed) for (const again of lives) again();
    const one = waiting.get(data.id);
    if (!one) return;
    waiting.delete(data.id);
    if (data.error) one.reject(new Error(data.error));
    else one.resolve(data.data);
  });

  const tell = (what) => new Promise((resolve, reject) => {
    const id = ++last;
    waiting.set(id, { resolve, reject });
    parent.postMessage({ id, ...what }, "*");
  });

  // A field that was typed in tells of it when it is left. Then what is under way is kept before the window closes.
  const end = async () => {
    document.activeElement?.blur?.();
    let quiet = 0;
    for (const stop = Date.now() + 2500; quiet < 3 && Date.now() < stop;) {
      await new Promise((go) => setTimeout(go, 20));
      quiet = waiting.size ? 0 : quiet + 1;
    }
    parent.postMessage({ close: true }, "*");
  };

  const evoker = {
    /** Where the person is within the add-on: "/" or whatever was opened. */
    path: given.path ?? "/",
    /** What the page is called that the person came from, in Evoker or in the add-on. Nothing if they came from nowhere. */
    from: given.from,
    /** Which card this is, when it can be there `many` times. It stays the same wherever the person moves it. */
    card: given.card,
    /** Asks the API, and gives its data. Throws what went wrong, in words to show. */
    ask: (query, variables) => tell({ ask: { query, variables } }),
    /** Where it stands in for the chat: has the person choose files, and gives `[{ id, name }]` for `say`. */
    addFiles: () => tell({ addFiles: true }),
    /** Where it stands in for the chat: opens a file of a message. */
    openFile: (id) => parent.postMessage({ openFile: String(id) }, "*"),
    /** Opens a file that work attached, such as a picture, in a new tab. Do it when the person presses something. */
    openArtifact: (id) => parent.postMessage({ openArtifact: String(id) }, "*"),
    /** Opens what was built in a repository. With `work`, as it is with that change, which is not in yet. What the person
     *  says is wrong goes to `thread`, or else to the chat. */
    openApp: ({ repository, work, thread }) => parent.postMessage({ openApp: { repository: String(repository), work: work && String(work), thread: thread && String(thread) } }, "*"),
    /** When something goes on, from seconds since 1970, such as `pausedUntil` of work. */
    time: (seconds) => {
      const at = new Date(seconds * 1000);
      return at.toLocaleString([], { ...(at - Date.now() < 20 * 3600 * 1000 ? {} : { weekday: "long" }), hour: "numeric", minute: "2-digit" });
    },
    /** Opens Evoker's own list of all that waits for the person, at one of `needs` if its id is given. */
    openNeeds: (id = "") => parent.postMessage({ openNeeds: String(id) }, "*"),
    /** Asks now, and again whenever something changed. `show` gets the data when it is new. */
    live(query, variables, show, failed = (error) => console.error(error)) {
      let before;
      let asked = 0;
      const again = async () => {
        const mine = ++asked;
        try {
          const data = await evoker.ask(query, variables);
          const text = JSON.stringify(data);
          if (mine !== asked || text === before) return;
          before = text;
          show(data);
        } catch (error) {
          failed(error);
        }
      };
      lives.add(again);
      void again();
      return () => lives.delete(again);
    },
    /** Opens one of the add-on's own pages. With `{ instead: true }`, nobody comes back to this one. */
    open: (path, { instead = false } = {}) => parent.postMessage({ open: String(path), instead }, "*"),
    /** Opens one of the add-on's own pages in a window over what the person looks at, for something short such as setting
     *  up a card. `title` is what stands above it. */
    openWindow: (path, { title } = {}) => parent.postMessage({ window: { path: String(path), title } }, "*"),
    /** In such a window: closes it, once what was typed and asked is kept. Elsewhere it is `back`. */
    close: () => (given.in === "window" ? void end() : evoker.back("/")),
    /** Goes to where the person came from, or opens the add-on's own page `path` if they came from nowhere. */
    back: (path = "/") => parent.postMessage({ back: String(path) }, "*"),
    /** Opens an address on the internet in a new tab. A plain link to one does the same. */
    visit: (url) => parent.postMessage({ visit: String(url) }, "*"),
  };
  window.evoker = evoker;

  addEventListener("click", (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link || event.defaultPrevented || !/^https?:$/.test(link.protocol) || link.host === location.host) return;
    event.preventDefault();
    evoker.visit(link.href);
  });

  const height = () => parent.postMessage({ height: Math.ceil(document.body.getBoundingClientRect().height) }, "*");
  if (given.in === "card") {
    // The card is as high as this page, once what it asked is there: until then it stays as it was.
    let soon;
    const later = () => {
      clearTimeout(soon);
      soon = setTimeout(() => (waiting.size ? later() : height()), 30);
    };
    addEventListener("DOMContentLoaded", () => new ResizeObserver(later).observe(document.body));
  }
  // The page around it shows Evoker's own again when what stands in for it breaks.
  addEventListener("error", ({ message }) => parent.postMessage({ broke: message || "It has an error." }, "*"));
  addEventListener("load", () => parent.postMessage({ up: true }, "*"));
  if (given.in === "window") {
    addEventListener("keydown", (event) => { if (event.key === "Escape" && !event.defaultPrevented) void end(); });
    // The window is as high as this page.
    addEventListener("DOMContentLoaded", () => new ResizeObserver(height).observe(document.body));
  }
})();
