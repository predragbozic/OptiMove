const minute = 60_000;
const maxAge = 30 * 24 * 60 * minute;
const intensities = ["low", "medium", "high"];
const durationValid = minutes => Number.isInteger(minutes) && minutes >= 15 && minutes <= 180;

export function makeHydrationMeasurement({ before, after, drank, urine, minutes, intensity }, now = Date.now()) {
  if (![before, after, drank, urine].every(Number.isFinite) || before <= 0 || after <= 0 ||
      drank < 0 || urine < 0 || !durationValid(minutes) || !intensities.includes(intensity)) return null;
  const litres = before - after + drank - urine;
  if (litres <= 0) return null;
  const rate = Math.round(litres * 60_000 / minutes);
  if (!Number.isSafeInteger(rate) || rate < 1) return null;
  return { rate, minutes, intensity, recordedAt: now };
}

export function similarHydrationMeasurement(records, minutes, intensity, now = Date.now()) {
  if (!durationValid(minutes) || !intensities.includes(intensity)) return null;
  return records.filter(row => Number.isSafeInteger(row?.rate) && row.rate > 0 && durationValid(row.minutes) &&
    row.intensity === intensity && Math.abs(row.minutes - minutes) <= 15 &&
    row.recordedAt <= now && row.recordedAt >= now - maxAge)
    .sort((a, b) => b.recordedAt - a.recordedAt)[0] ?? null;
}
