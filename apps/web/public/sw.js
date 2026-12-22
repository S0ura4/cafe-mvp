// Only here so phones can show notifications (Android Chrome requires a service worker). It caches nothing.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(([w]) => (w ? w.focus() : self.clients.openWindow("/"))));
});

// a table bell sent by the server, which arrives even when the app is closed
self.addEventListener("push", (e) => {
  const d = e.data ? e.data.json() : { title: "A table is calling", body: "" };
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, tag: d.tag, renotify: true, requireInteraction: true, vibrate: [300, 150, 300, 150, 300], icon: "/icon.svg" }));
});
