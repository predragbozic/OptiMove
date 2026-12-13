const bases = { low: 400, medium: 550, high: 750 };
const finite = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;

export function hydrationGuidance({ temperature, minutes, intensity }) {
  if (!finite(minutes, 15, 180) || !Number.isInteger(minutes) || !Object.hasOwn(bases, intensity)) return null;
  const warm = finite(temperature, 28, 65);
  const demanding = intensity === "high" || (intensity === "medium" && minutes >= 90);
  if (warm && demanding) return "warmAndDemanding";
  if (warm) return "warm";
  return demanding ? "demanding" : null;
}

export function estimateHydration({ temperature, humidity, uv, minutes, intensity }) {
  if (!finite(temperature, -90, 65) || !finite(humidity, 0, 100) ||
      (uv != null && !finite(uv, 0, 30)) || !finite(minutes, 15, 180) ||
      !Number.isInteger(minutes) || !Object.hasOwn(bases, intensity)) return null;
  const adjusted = (bases[intensity] + Math.max(0, temperature - 20) * 35)
    * (1 + Math.max(0, humidity - 60) / 100);
  const uvAdjustment = uv >= 8 ? 150 : uv >= 6 ? 100 : 0;
  const rate = Math.min(1200, Math.round(adjusted + uvAdjustment));
  const conditions = temperature > 28 || (humidity > 70 && uv >= 8) ? "high"
    : temperature >= 22 || humidity > 60 ? "moderate" : "neutral";
  return { rate, total: Math.round(rate * minutes / 60), conditions };
}
