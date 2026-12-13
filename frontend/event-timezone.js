import { athleteHomeWallTimeInstant } from "./athlete-home-events-data.js";

export function validEventZone(zone) {
  if (!zone || /^[+-]/.test(zone)) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }); return true; }
  catch { return false; }
}

function localParts(instant, zone) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    hourCycle: "h23", hour: "2-digit", minute: "2-digit",
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  return { day: [parts.year, parts.month, parts.day].join("-"), time: parts.hour + ":" + parts.minute };
}

export function moveEventWallTimes(draft, source, target) {
  if (!validEventZone(source) || !validEventZone(target)) return null;
  if (!draft.startTime) return { day: draft.day, endDay: draft.endDay, startTime: "", endTime: "" };
  const start = athleteHomeWallTimeInstant(draft.day, draft.startTime, source);
  if (!Number.isFinite(start)) return null;
  const begin = localParts(start, target);
  const end = draft.endTime ? athleteHomeWallTimeInstant(draft.endDay || draft.day, draft.endTime, source) : null;
  const finish = Number.isFinite(end) ? localParts(end, target) : null;
  return { day: begin.day, startTime: begin.time, endDay: finish?.day ?? draft.endDay, endTime: finish?.time ?? "" };
}

export function eventEndFromDuration(day, time, zone, duration) {
  if (!validEventZone(zone) || !Number.isInteger(duration) || duration < 1 || duration > 1440) return null;
  const start = athleteHomeWallTimeInstant(day, time, zone);
  return Number.isFinite(start) ? localParts(start + duration * 60_000, zone) : null;
}
