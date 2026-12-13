// An absolute instant is displayed in the recorded zone. A missing/unknown
// zone has an explicit UTC fallback, never the browser's time zone.
function partsAt(value, zone, options) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const timeZone = typeof zone === "string" && zone.trim() ? zone.trim() : "UTC";
  try {
    return { text: new Intl.DateTimeFormat("en-GB", { ...options, timeZone }).format(date), timeZone };
  } catch (error) {
    if (!(error instanceof RangeError) || timeZone === "UTC") throw error;
    return partsAt(value, "UTC", options);
  }
}

export function calendarTime(value, zone) {
  const clock = partsAt(value, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return clock ? clock.text + " " + clock.timeZone : "";
}

export function calendarDay(value, zone) {
  const date = partsAt(value, zone, { day: "2-digit", month: "2-digit", year: "numeric" });
  return date ? date.text.split("/").reverse().join("-") : "";
}

// Calendar events already have a local wall time. Do not shift it again.
export function localSlot(item) {
  if (!item.startTime) return "";
  const end = item.endTime ? "–" + String(item.endTime).slice(0, 5) : "";
  return String(item.startTime).slice(0, 5) + end + (item.timezone ? " " + item.timezone : "");
}
