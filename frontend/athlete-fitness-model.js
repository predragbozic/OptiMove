// One model for the live preview and the server's independent computation.
// Values are numbers in the wire format. Absence and zero have distinct meanings.
export const purposes = {
  general: ["General", 35, 30, 20],
  press: ["High press · 90 min", 40, 35, 10],
  control: ["Protect a lead · 20 min", 25, 20, 15],
};
export const defaultMatchLength = 97;
export const periods = { recent: "Last 6 months", old: "Previous 6 months" };
export const fields = {
  recentGames: ["Total matches · last 6 months", 99999], recentLength: ["Minutes per match · last 6 months", 99999],
  oldGames: ["Total matches · previous 6 months", 99999], oldLength: ["Minutes per match · previous 6 months", 99999],
  usual: ["Full training week (h)", 168],
  total: ["Average hours per week · last 30 days", 168],
  group: ["Team hours per week", 168], individual: ["Individual hours per week", 168],
  recent: ["Minutes played · last 6 months", 99999], recentMax: ["Total match minutes · last 6 months", 99999],
  old: ["Minutes played · previous 6 months", 99999], oldMax: ["Total match minutes · previous 6 months", 99999],
  seasons: ["Regular seasons in this role at this level or higher · last 4", 4],
  week: ["Hours in last 7 days", 168], maximum: ["Peak hours per week", 168],
  breakWeeks: ["Weeks since last match", 520], participation: ["Participation over four years (%)", 100],
  positionYears: ["Years in this position", 80],
};
export const notes = { league: "Current division", topLeague: "Highest division played regularly", change: "Division changes over four years" };
export const hours = ["usual", "total", "group", "individual", "week", "maximum"];
export const bulkFields = { manual: "Fitness level", recentMax: fields.recentMax[0], oldMax: fields.oldMax[0], usual: fields.usual[0] };
export const round = value => Number(value.toFixed(1));
export const validLevel = value => Number.isFinite(value) && value >= 0 && value <= 100 && round(value) === value;

export function inputError(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return "Check the inputs.";
  for (const [key, value] of Object.entries(data)) {
    if (Object.hasOwn(fields, key)) {
      const [name, max] = fields[key];
      const decimal = hours.includes(key);
      if (!Number.isFinite(value) || value < 0 || value > max ||
          (decimal ? Number(value.toFixed(2)) !== value : !Number.isInteger(value))) {
        return name + " · " + (decimal ? "Up to two decimals" : "Whole numbers") + " from 0 to " + max + ".";
      }
    } else if (Object.hasOwn(notes, key)) {
      if (typeof value !== "string" || !value.trim() || value.length > 64 || /[\u0000-\u001f]/.test(value)) return notes[key] + " · Use up to 64 characters.";
    } else if (key !== "foot" || !["Left", "Right", "Both"].includes(value)) return "Check the inputs.";
  }
  for (const period of Object.keys(periods)) {
    const count = data[period+"Games"], length = data[period+"Length"];
    if (count == null && length == null) continue; // Previously saved or directly entered total.
    if (count == null || !length || count * length !== data[period+"Max"]) {
      return periods[period] + " · Check the match count and minutes per match.";
    }
  }
  if (data.usual === 0) return "A full training week must be above zero.";
  if (data.total != null && (data.group != null || data.individual != null)) return "Use either a total or a training breakdown.";
  const average = weeklyAverage(data);
  if (average > 168) return "Combined training hours exceed 168.";
  if (average != null && data.week > average * 30 / 7 + 0.05) return "Seven days cannot exceed the full 30-day total.";
  if (data.recent > data.recentMax || data.old > data.oldMax) return "Minutes played cannot exceed total match minutes.";
  return "";
}
// Group entry sends a patch. A direct total intentionally replaces its calculation.
export function mergeInputs(before, changes) {
  const next = { ...before };
  for (const p of Object.keys(periods)) {
    if (Object.hasOwn(changes, p+"Max")) {
      delete next[p+"Games"];
      delete next[p+"Length"];
    }
  }
  return { ...next, ...changes };
}
export function weeklyAverage(d) {
  return d.total ?? (d.group != null && d.individual != null ? d.group + d.individual : null);
}

export function assessment(d, purpose = "general") {
  const error = inputError(d);
  if (error || !Object.hasOwn(purposes, purpose)) return { error: error || "Choose a purpose." };
  const average = weeklyAverage(d);
  if (d.recentMax === 0) return { reason: "No matches in the last six months. Save the inputs or enter a manual rating." };
  const missing = [];
  if (average == null || d.usual == null) missing.push("a full week and the 30-day average");
  if (!d.recentMax || d.recent == null) missing.push("recent played and possible minutes (at least one match)");
  if (missing.length) return { reason: "For a suggestion, enter " + missing.join(" and ") + "." };
  if (average === 0 && d.recent === 0) return { reason: "No recent training or matches. Use a manual rating." };
  const weights = purposes[purpose].slice(1);
  const sum = weights.reduce((a, b) => a + b);
  const recent = d.recent / d.recentMax;
  const past = d.oldMax > 0 && d.old != null ? d.old / d.oldMax : null;
  const unknownPast = past === null && d.oldMax !== 0;
  const parts = [
    Math.min(average / d.usual, 1),
    d.oldMax === 0 ? recent : 0.75 * recent + 0.25 * (past ?? 0),
    (d.seasons ?? 0) / 4,
  ];
  const gaps = [0, unknownPast ? 0.25 : 0, d.seasons == null ? 1 : 0];
  const points = values => values.reduce((s, value, i) => s + value * weights[i] * 100 / sum, 0);
  const low = points(parts), gap = points(gaps);
  return {
    level: gap ? null : round(low), low: round(low), high: round(low + gap),
    parts: parts.map((value, i) => ({ from: round(value * 100), to: round((value + gaps[i]) * 100), weight: round(100 * weights[i] / sum) })),
    reason: gap ? "Range only. Missing " + [unknownPast && "earlier minutes", d.seasons == null && "experience"].filter(Boolean).join(" and ") + "." : "",
  };
}

export function validRosterDate(date,today) {
  return typeof date==="string" && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    date>="1900-01-01" && date<=today && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0,10)===date;
}

// Profile changes from a different team or from Account invalidate an old draft too.
export const rosterRevision = p => [p.id,p.revision,p.profileVersion,p.positionId].join("@");
export const rosterVersions = rows => rows.map(rosterRevision).sort().join(",");

export function validRosterName(name) {
  const [first,...last]=name.trim().split(/\s+/);
  return Boolean(first) && first.length<=100 && last.join(" ").length<=100 && name.length<=150;
}
