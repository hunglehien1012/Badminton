// Service worker: only shows the payment reminders sent by
// scripts/reminder/send.js. It does not cache anything.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let data = {};
  try {
    data = e.data.json();
  } catch {}
  e.waitUntil(
    self.registration.showNotification(data.title || "Nhắc thu tiền cầu lông", {
      body: data.body || "Mở app để xem ai chưa trả.",
      icon: "public/icons/icon-192.png",
      badge: "public/icons/badge-96.png",
      tag: "payment-reminder", // a new one replaces yesterday's
      renotify: true,
    }),
  );
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({ type: "window" });
      // Not a vote page (?poll=, ?manage=): those have no Sessions tab.
      const app = pages.find((c) => !/[?&](poll|manage)=/.test(c.url));
      if (!app) return self.clients.openWindow("./?reminders=1");
      app.postMessage("open-reminders");
      return app.focus();
    })(),
  );
});
