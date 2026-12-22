// Only here so phones can show notifications (Android Chrome requires a service worker). It caches nothing.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(([w]) => (w ? w.focus() : self.clients.openWindow("/"))));
});
