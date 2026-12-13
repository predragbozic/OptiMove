const MINUTE = 60_000;

export function previewWeatherReminders(occurrence, participants, { delivered = new Set() } = {}) {
  if (!occurrence?.id || occurrence.cancelled || !Number.isSafeInteger(occurrence.startsAt)) return [];
  const sends = [
    ["hydration", occurrence.startsAt, -(occurrence.hydrationMinutes ?? 60)],
    ["recovery", occurrence.endsAt, occurrence.recoveryMinutes ?? 15],
  ];
  const forecast = occurrence.trainingPlace?.confirmed === true ? occurrence.forecast ?? null : null;
  const seen = new Set(delivered);
  return sends.flatMap(([type, at, offset]) => {
    if (!Number.isSafeInteger(at) || (type === "recovery" && at <= occurrence.startsAt)
        || !Number.isInteger(offset) || Math.abs(offset) > 1440
        || (type === "hydration" ? offset >= 0 : offset < 0)) return [];
    return participants.flatMap(person => {
      if (!person?.id || person.canView !== true || person.preferences?.[type] !== true) return [];
      const key = JSON.stringify([occurrence.id, type, person.id, at + offset * MINUTE]);
      if (seen.has(key)) return [];
      seen.add(key);
      return [{ key, type, occurrenceId: occurrence.id, recipientId: person.id,
        sendAt: at + offset * MINUTE, forecast: type === "hydration" ? forecast : null }];
    });
  });
}
