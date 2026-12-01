/*
 * UpTo service worker: shows Web Push notifications (WO-14) and opens the
 * right screen when one is tapped. It does nothing else: no caching, no
 * offline mode, so it can never serve a stale page.
 *
 * The backend sends JSON: { title, body, href, tag }.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: event.data ? event.data.text() : "UpTo" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "UpTo";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : undefined,
      tag: typeof data.tag === "string" ? data.tag : undefined,
      data: { href: typeof data.href === "string" && data.href.startsWith("/") ? data.href : "/notifications" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = (event.notification.data && event.notification.data.href) || "/notifications";
  const target = new URL(href, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          return client.navigate(target).then((navigated) => (navigated || client).focus());
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
