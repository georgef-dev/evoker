// Shows notifications while no page of Evoker is open. It keeps nothing: Evoker is never read offline.
addEventListener("install", () => skipWaiting());
addEventListener("activate", (event) => event.waitUntil((async () => {
  // The Evoker before this one kept an offline copy at this address.
  const old = await caches.keys();
  for (const name of old) await caches.delete(name);
  await clients.claim();
  if (old.length) for (const page of await clients.matchAll({ type: "window" })) page.navigate(page.url);
})()));

addEventListener("push", (event) => {
  let note = {};
  try { note = event.data.json(); } catch { /* It says at least that there is something. */ }
  event.waitUntil(registration.showNotification(note.title || "Evoker", {
    body: note.text || "", tag: note.name, icon: "/icon-192.png", badge: "/icon-192.png", data: note.open || "/",
  }));
});

addEventListener("notificationclick", (event) => {
  event.notification.close();
  const to = `/#${event.notification.data}`;
  event.waitUntil((async () => {
    const [page] = await clients.matchAll({ type: "window" });
    if (!page) return clients.openWindow(to);
    await page.focus();
    await page.navigate(to);
  })());
});
