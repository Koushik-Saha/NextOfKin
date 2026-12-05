// NextOfKin service worker. Step 13: miss alerts by push. Step 19 (PWA) adds the offline card here.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let message;
  try {
    message = event.data ? event.data.json() : null;
  } catch {
    message = null;
  }
  if (!message) return;
  const actions = message.acknowledge
    ? [{ action: "acknowledge", title: "I’m handling this" }]
    : [];
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      requireInteraction: Boolean(message.acknowledge),
      data: { url: message.url, acknowledge: message.acknowledge ?? null },
      actions,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { url, acknowledge } = event.notification.data ?? {};
  const work = async () => {
    // "I'm handling this" acknowledges right from the notification, then opens the alert.
    if (event.action === "acknowledge" && acknowledge) {
      await fetch(
        `/api/v1/parents/${acknowledge.parentId}/alerts/${acknowledge.checkinId}/acknowledge`,
        { method: "POST", credentials: "include" },
      ).catch(() => undefined);
    }
    if (url) await self.clients.openWindow(url);
  };
  event.waitUntil(work());
});
