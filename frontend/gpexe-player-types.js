// A private draft belongs to this single review only. The server supplies both
// the eligible recordings and the evidence for the exact preview being approved.
const RTP = "rtp_session";
export const RTP_METRICS = new Map([
  ["distance", { label: "Distance", explanation: "total distance", format: n => (n / 1000).toFixed(1) + " km" }],
  ["hmld", { label: "HMLD", explanation: "high metabolic load distance (HMLD)", format: n => Math.round(n) + " m" }],
  ["acc_dec", { label: "Acc + Dec", explanation: "acceleration and deceleration count (Acc + Dec)", format: String }],
  ["acc", { label: "Acc", explanation: "acceleration count (Acc)", format: String }],
  ["dec", { label: "Dec", explanation: "deceleration count (Dec)", format: String }],
]);

export function playerTypeReview(gx) {
  const detail = gx.detail;
  const candidate = detail?.candidate;
  if (gx.status?.viewer?.canApprove !== true || candidate?.status !== "pending"
    || detail.outcome?.kind === "unknown" || detail.outcome?.kind === "imported"
    || detail.outcome?.error?.code === "already_imported") return new Map();
  const subset = detail.subset?.status === "ready" ? detail.subset : null;
  const data = subset ? subset.playerTypes : detail.playerTypes;
  if (!Array.isArray(data?.eligibleIds)) return new Map();
  const team = detail.typeChoice || candidate.preview?.session?.activityTypeKey;
  const active = (gx.sessionTypes?.types || []).filter(t => t.active);
  if (!active.length) return new Map();

  const eligible = new Set(data.eligibleIds);
  const omitted = new Set(detail.leaveOut || []);
  const changed = omitted.size || detail.useGpexe?.length || detail.typeChoice;
  // A choice that has not been reviewed yet must not reuse the previous median.
  const source = candidate.preview?.session?.activityTypeKey;
  const allowHints = (!changed || subset) && team === "training_session"
    && source !== "match" && source !== "friendly_match"
    && active.some(t => t.key === RTP);
  const hints = new Map();
  if (allowHints && Array.isArray(data.suggestions)) {
    for (const hint of data.suggestions) {
      if (hint?.proof && RTP_METRICS.has(hint.metric ?? "distance")
        && Number.isFinite(hint.value) && Number.isFinite(hint.median)) hints.set(hint.athleteId, hint);
    }
  }
  const rows = new Map();
  for (const a of candidate.preview?.athletes || []) {
    const id = a.athleteId;
    if (!id || !eligible.has(id) || !a.gpexeAthleteId || omitted.has(String(a.gpexeAthleteId))) continue;
    if (data.existing?.[id]) {
      rows.set(id, { existing: data.existing[id], options: [] });
      continue;
    }
    const hint = hints.get(id);
    const draft = detail.playerChoices?.get(id);
    const valid = draft && active.some(t => t.key === draft.activityTypeKey)
      && (!draft.proof || (draft.activityTypeKey === RTP && draft.proof === hint?.proof));
    const options = active.filter(t => t.key !== team || (valid && draft.activityTypeKey === team));
    rows.set(id, { options, team, choice: valid ? draft : null, hint, ignored: detail.ignoredRtp?.has(id) });
  }
  return rows;
}

export function stagedPlayerTypes(gx) {
  return [...playerTypeReview(gx).values()].flatMap(row => row.choice && row.choice.activityTypeKey !== row.team ? [row.choice] : []);
}

// Changing the team, links or recorded group invalidates prior suggestions.
// Keep explicit selections only for remaining eligible athletes.
export function reconcilePlayerTypes(gx, { keepMatching = false } = {}) {
  const d = gx.detail;
  d.ignoredRtp = null;
  if (!d.playerTypes && !d.subset?.playerTypes) d.reviewAgain = null;
  if (!d.playerChoices?.size) return;
  const rows = playerTypeReview(gx);
  for (const [id, choice] of d.playerChoices) {
    const row = rows.get(id);
    if (!row?.choice || (choice.proof && !keepMatching)) {
      d.playerChoices.delete(id);
      if (choice.proof && row && !row.existing) (d.reviewAgain ??= new Set()).add(id);
    }
  }
}

export function stagePlayerType(gx, verb, athleteId, value) {
  const d = gx.detail;
  if (!d || d.approving || d.updating || d.verifying || d.subset?.status === "loading") return;
  const row = playerTypeReview(gx).get(athleteId);
  if (!row || row.existing) return;
  if (verb === "ignore" || verb === "undo") {
    if (!row.hint || row.choice) return;
    d.reviewAgain?.delete(athleteId);
    d.ignoredRtp ??= new Set();
    if (verb === "ignore") d.ignoredRtp.add(athleteId);
    else d.ignoredRtp.delete(athleteId);
    return verb === "ignore" ? "undo" : "use";
  }
  if (!["type", "use", "reset"].includes(verb)) return;
  if (verb === "use" && (!row.hint || row.ignored || row.choice)) return;
  const key = verb === "use" ? RTP : verb === "reset" ? "" : value;
  if (key === (row.choice?.activityTypeKey || "")) return;
  if (key !== "" && !row.options.some(t => t.key === key)) return;
  d.reviewAgain?.delete(athleteId);
  d.ignoredRtp?.delete(athleteId);
  d.playerChoices ??= new Map();
  if (key) d.playerChoices.set(athleteId, { athleteId, activityTypeKey: key, ...(verb === "use" ? { proof: row.hint.proof } : {}) });
  else d.playerChoices.delete(athleteId);
  return "type";
}
