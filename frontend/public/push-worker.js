/* global self */

const NOTICE_TITLES = {
  calendar_weather_hydration: "Hydration before training",
  calendar_weather_recovery: "Recovery after training",
  weekly_plan_assigned: "New weekly plan",
  specific_program_assigned: "New program assigned",
  weekly_plan_training_added: "Training added to your weekly plan",
  assigned_program_day_added: "New day in your program",
  assigned_program_block_added: "New block in your program",
};
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

self.addEventListener("push", (event) => {
  let notice;
  try {
    notice = event.data?.json();
  } catch {
    return;
  }
  if (!notice || typeof notice.type !== "string" || !Object.hasOwn(NOTICE_TITLES, notice.type)
    || typeof notice.id !== "string" || !UUID.test(notice.id)) return;

  const id = notice.id.toLowerCase();
  event.waitUntil((async () => {
    // The provider can deliver a queued push after a shared device signs out.
    const response = await fetch("/api/notifications/program-push/" + id, {
      method: "HEAD", credentials: "same-origin", cache: "no-store", redirect: "error",
    }).catch(() => null);
    if (!response?.ok) return;
    await self.registration.showNotification(NOTICE_TITLES[notice.type], {
      body: "Open OptiMove to see what changed.",
      icon: "/icons/icon-192.png",
      tag: "optimove-notice:" + id,
      data: { id },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  const id = event.notification.data?.id;
  if (typeof id !== "string" || !UUID.test(id)) return;
  event.notification.close();
  const target = new URL("/", self.location.origin);
  target.searchParams.set("notification", id);
  event.waitUntil(self.clients.openWindow(target.href));
});
