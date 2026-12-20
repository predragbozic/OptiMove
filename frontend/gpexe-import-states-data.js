// J20-C part b: the attendance states a coach chooses in the session review, saved right after a confirmed import
// (owner's O2 = A: the same button, a second step). docs/ai/j20-session-review-contract.md section 5.2.
//
// * The manual choices (athlete id -> kind and reason) are kept in sessionStorage for the candidate. When the coach confirms the import,
//   each kind + reason group gets its requestKey and the athlete ids it confirms; only those are ever sent. What is stored is an
//   allowlist: ids, kinds, reason keys, request keys, statuses and an error code - never a name, a note or a server message.
// * Nothing is sent for the states until the import is confirmed (its answer, or Check the result finding it); the approval and the
//   activity come from that confirmation only.
// * Each group is one POST …/approvals/:approvalId/states. Its body is stored as "sent" BEFORE the request, so a reload, a lost answer
//   or a hung request is never shown as "not saved": it is "we can't tell yet" until the server's answer, and Check the result repeats
//   exactly the same request with the same key (the server replays a saved one).
// * A refusal means "nothing was written" only when it is certain: on a first send any answered refusal; on a resend after an unknown
//   send only the refusals the server answers after its replay check (a saved request would have been replayed instead).
// * Only athletes the roster still lists as needing a state are sent (expected decision null), so a state someone set in the Roster
//   tab meanwhile is never overwritten; they are named as kept.
import { api } from "./api.js";
import { loadEstimateTargets } from "./gpexe-estimate-link.js";
import { state } from "./state.js";

const STORE_PREFIX = "optimove.gpexe.importStates.v1.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const STATE_KINDS = Object.freeze(["participated_no_values", "did_not_participate"]);
const STATUSES = new Set(["pending", "unread", "sent", "unknown", "saved", "refused", "final"]);
// The refusals the server gives only after it looked for a saved request with this key (activityRosterCommands: the replay comes
// first): after them nothing was written for this key, whatever an earlier send did.
const AFTER_REPLAY = new Set(["suggestion_changed", "import_states_window_closed", "import_undone", "bulk_conflict", "activity_superseded", "roster_not_applicable", "kind_not_available", "unknown_reason"]);
// Refusals worth a second try with a fresh read of the roster (the same key: nothing was written).
const RETRYABLE = new Set(["bulk_conflict", "decision_changed", "try_again", "roster_busy"]);
const STATES_BOUND_MS = 45_000;
const MAX_GROUP_SIZE = 60; // activityRosterCommands.MAX_BULK_ATHLETES

const g = () => state.trainingLoad.gpexe;
let boundMs = STATES_BOUND_MS;
export function setImportStatesBoundForTests(ms) { boundMs = ms ?? STATES_BOUND_MS; }

// The catalog's own key shape (v25: training.participation_reasons.key).
const REASON_KEY = /^[a-z][a-z0-9_]{1,40}$/;
const reasonOk = (k) => typeof k === "string" && REASON_KEY.test(k);

// Scoped to the signed-in user as well: another sign-in in the same tab never sees, or sends, someone else's choices and keys.
function storeKey(userId, teamId, candidateId) {
  return `${STORE_PREFIX}${userId}.${teamId}.${candidateId}`;
}
const userOf = () => {
  const id = String(state.currentUser?.id || "");
  return /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : null;
};

const validProof = proof => typeof proof === "string" && /^[0-9a-f]{64}$/.test(proof);
function cleanBody(body) {
  if (!body || typeof body !== "object" || !UUID.test(String(body.requestKey || ""))) return null;
  const athletes = (Array.isArray(body.athletes) ? body.athletes : []).filter((a) => UUID.test(String(a?.athleteId || ""))).map((a) => ({ athleteId: a.athleteId, expectedDecisionId: null }));
  if (!athletes.length || !STATE_KINDS.includes(body.kind)) return null;
  if (body.kind === "did_not_participate" ? body.reasonKey !== null && !reasonOk(body.reasonKey) : body.reasonKey) return null;
  let suggestionProofs;
  if (body.suggestionProofs) {
    if (athletes.some(a => !validProof(body.suggestionProofs[a.athleteId]))) return null;
    suggestionProofs = Object.fromEntries(athletes.map(a => [a.athleteId, body.suggestionProofs[a.athleteId]]));
  }
  return { requestKey: body.requestKey, kind: body.kind, ...(suggestionProofs ? { suggestionProofs } : {}), ...(body.automaticAbsence === true ? { automaticAbsence: true } : {}), ...(body.kind === "did_not_participate" ? { reasonKey: body.reasonKey } : {}), athletes };
}

// The allowlist that is stored and the one that is read back: the same shape both ways.
function storable(s) {
  const choices = {};
  for (const [id, c] of Object.entries(s.choices || {})) {
    if (!UUID.test(id) || !c || !STATE_KINDS.includes(c.kind)) continue;
    if (c.kind === "did_not_participate" && c.reasonKey !== null && !reasonOk(c.reasonKey)) continue;
    // Before Import is confirmed, keep historical suggestions in memory only.
    if (c.proof && (!validProof(c.proof) || !Object.keys(s.groups || {}).length)) continue;
    choices[id] = { ...(c.proof ? { proof: c.proof } : {}), kind: c.kind, reasonKey: c.kind === "did_not_participate" ? c.reasonKey : null };
  }
  const groups = {};
  for (const [k, v] of Object.entries(s.groups || {})) {
    if (!v || !UUID.test(String(v.requestKey || ""))) continue;
    const parts = k.split("|");
    const [gk, gr = "", part] = parts;
    const auto = gk === "did_not_participate" && gr === "" && /^auto[1-9]\d*$/.test(part);
    const suggested = gk === "did_not_participate" && reasonOk(gr) && /^prior[1-9]\d*$/.test(part);
    if (![2, 3].includes(parts.length) || (part !== undefined && !auto && !suggested && !/^[1-9]\d*$/.test(part)) ||
        !STATE_KINDS.includes(gk) || (gk === "did_not_participate" ? gr !== "" && !reasonOk(gr) : gr)) continue;
    groups[k] = {
      requestKey: v.requestKey,
      status: STATUSES.has(v.status) ? v.status : "pending",
      athleteIds: (Array.isArray(v.athleteIds) ? v.athleteIds : []).filter((id) => UUID.test(String(id))),
      body: cleanBody(v.body),
      sentOnce: v.sentOnce === true,
      code: typeof v.code === "string" && /^[a-z_]{1,60}$/.test(v.code) ? v.code : null,
      saved: Number.isInteger(v.saved) ? v.saved : null,
      alreadySet: Number.isInteger(v.alreadySet) ? v.alreadySet : 0,
    };
    const entry = groups[k];
    // A damaged receipt can never become an ordinary manual /states request.
    if (suggested && !["saved", "final"].includes(entry.status) &&
        (entry.sentOnce || v.body || ["sent", "unknown"].includes(entry.status)) &&
        (!entry.body?.suggestionProofs || entry.body.requestKey !== entry.requestKey ||
         entry.body.kind !== gk || entry.body.reasonKey !== gr || entry.body.automaticAbsence ||
         entry.body.athletes.length !== entry.athleteIds.length - entry.alreadySet ||
         entry.body.athletes.some(a => !entry.athleteIds.includes(a.athleteId) ||
           choices[a.athleteId]?.proof !== entry.body.suggestionProofs[a.athleteId]))) {
      entry.body = null;
      entry.status = "unknown";
      entry.code = "unverified_suggestion";
    }
  }
  return { choices, groups };
}

function readStore(userId, teamId, candidateId) {
  if (!userId) return { choices: {}, groups: {} };
  try {
    const raw = globalThis.sessionStorage?.getItem(storeKey(userId, teamId, candidateId));
    return storable(raw ? JSON.parse(raw) : {});
  } catch {
    return { choices: {}, groups: {} };
  }
}

function writeStore(userId, teamId, candidateId, s) {
  if (!userId) return;
  try {
    const kept = storable(s);
    const groups = Object.values(kept.groups);
    // Settled (every group saved or final): nothing is left to do with it in a later visit; the screen keeps it in memory.
    if (groups.length && groups.every((x) => x.status === "saved" || x.status === "final")) globalThis.sessionStorage?.removeItem(storeKey(userId, teamId, candidateId));
    else globalThis.sessionStorage?.setItem(storeKey(userId, teamId, candidateId), JSON.stringify(kept));
  } catch {
    // A browser without storage keeps the choices for this page only.
  }
}

// The detail's states, read once per open review. teamId is fixed with them.
export function statesOf(detail, gx = g()) {
  if (!detail?.id || !gx.teamId) return { choices: {}, groups: {} };
  if (!detail.states) { const userId = userOf(); detail.states = { ...readStore(userId, gx.teamId, detail.id), teamId: gx.teamId, userId }; }
  return detail.states;
}

function persist(detail) {
  const s = detail?.states;
  if (detail?.id && s?.teamId) writeStore(s.userId, s.teamId, detail.id, s);
}

// The original confirmed request is retained for recovery. It is not a
// source of historical information for this viewer or a new confirmation.
function visibleChoice(detail, athleteId) {
  const c = statesOf(detail).choices[athleteId];
  if (!c?.proof) return c;
  const hints = detail.reasonHints;
  if (detail.candidate?.status !== "pending" || !hints?.hash || hints.hash !== detail.candidate.previewHash ||
      !Array.isArray(hints.items) || !hints.items.some(h => h.athleteId === athleteId &&
        h.reasonKey === c.reasonKey && h.proof === c.proof)) return null;
  return c;
}

// "" (no state), "participated_no_values", or "did_not_participate:<reasonKey>".
export function choiceValue(detail, athleteId) {
  const c = visibleChoice(detail, athleteId);
  if (!c) return "";
  return c.kind === "did_not_participate" ? `did_not_participate:${c.reasonKey || ""}` : c.kind;
}

// A choice can change until the import is confirmed; after that the confirmed groups are what is saved.
export function chooseState(detail, athleteId, value) {
  if (!detail || !UUID.test(String(athleteId || ""))) return false;
  const s = statesOf(detail);
  if (Object.keys(s.groups).length) return false;
  const v = String(value || "");
  if (!v) delete s.choices[athleteId];
  else if (v === "participated_no_values") s.choices[athleteId] = { kind: v, reasonKey: null };
  else if (v === "did_not_participate:") s.choices[athleteId] = { kind: "did_not_participate", reasonKey: null };
  else if (v.startsWith("did_not_participate:")) {
    // Only a reason of the catalog this review loaded (the server checks it again: unknown_reason).
    const reasonKey = v.slice("did_not_participate:".length);
    if (!reasonOk(reasonKey) || !(detail.participationReasons || []).some((x) => x?.key === reasonKey)) return false;
    s.choices[athleteId] = { kind: "did_not_participate", reasonKey };
  } else return false;
  persist(detail);
  return true;
}

// The groups the bulk route takes (one kind and reason), from the choices on the rows that may get a state now.
// Only the original server preview identifies missing recordings. A measured
// athlete left out of a subset is not absent by default. Keep defaults out
// of manual choices so Cancel, edits and a fresh preview never inherit them.
// A player behind a recording with no link is also in the missing list.
export function ambiguousRecordings(preview) {
  return !Array.isArray(preview?.athletes) || !preview.athletes.length ||
    preview.athletes.some(row => !row?.athleteId || row.notImported?.code === "athlete_not_linked") ||
    !!preview.anomalies?.length;
}

export function defaultAbsenceIds(detail, allowedIds) {
  const preview = detail?.candidate?.preview;
  if (ambiguousRecordings(preview)) return new Set();
  const allowed = new Set(allowedIds);
  const recorded = new Set((preview?.athletes || []).map(row => String(row.athleteId)));
  return new Set((preview?.teamAthletesWithoutGpexeRecord || []).map(row => String(row.athleteId))
    .filter(id => UUID.test(id) && allowed.has(id) && !recorded.has(id) && !choiceValue(detail, id)));
}

export function priorReasons(detail, eligible) {
  const hints = detail.reasonHints;
  const c = detail.candidate;
  if (!hints || c?.status !== "pending" || !hints.hash || hints.hash !== c.previewHash ||
      !Array.isArray(hints.items) || ambiguousRecordings(c.preview)) return [];
  const available = defaultAbsenceIds(detail, eligible);
  const choices = statesOf(detail).choices;
  return hints.items.filter(item => validProof(item.proof) && eligible.has(item.athleteId) &&
      (available.has(item.athleteId) || choices[item.athleteId]?.proof === item.proof) &&
      detail.participationReasons?.some(reason => reason.key === item.reasonKey))
    .map(item => ({ ...item, applied: choices[item.athleteId]?.proof === item.proof,
      checked: !hints.excluded.has(item.athleteId) }));
}

export function stagePriorReasons(detail, eligible, action, athleteId, checked) {
  const choices = statesOf(detail).choices;
  if (statesLockedOf(detail) || detail.approving || detail.outcome?.kind === "unknown") return;
  const items = priorReasons(detail, eligible);
  if (action === "select") {
    if (!items.some(item => item.athleteId === athleteId && !item.applied)) return;
    if (checked) detail.reasonHints.excluded.delete(athleteId);
    else detail.reasonHints.excluded.add(athleteId);
    return;
  }
  for (const item of items) {
    const id = item.athleteId;
    if (action === "undo" && item.applied) delete choices[id];
    if (action === "apply" && item.checked && !visibleChoice(detail, id)) {
      choices[id] = { kind: "did_not_participate", reasonKey: item.reasonKey, proof: item.proof };
    }
  }
}

function choiceGroups(detail, allowedIds) {
  const defaults = defaultAbsenceIds(detail, allowedIds);
  const by = new Map();
  for (const athleteId of new Set(allowedIds)) {
    const c = defaults.has(athleteId) ? { kind: "did_not_participate", reasonKey: null } : visibleChoice(detail, athleteId);
    if (!c) continue;
    // An explicit choice can be valid after a status was cleared. Keep it
    // separate from the stricter automatic group, even with the same reason.
    const automatic = defaults.has(athleteId);
    const tagged = automatic || !!c.proof;
    const key = `${c.kind}|${c.reasonKey || ""}${automatic ? "|auto" : c.proof ? "|prior" : ""}`;
    if (!by.has(key)) by.set(key, { key, tagged, kind: c.kind, reasonKey: c.reasonKey, athleteIds: [] });
    by.get(key).athleteIds.push(athleteId);
  }
  for (const grp of by.values()) grp.athleteIds.sort();
  return [...by.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function chosenStateCount(detail, allowedIds) {
  return choiceGroups(detail, allowedIds).reduce((n, grp) => n + grp.athleteIds.length, 0);
}

// At the confirm, before the approval is sent: one requestKey per group and the athletes it confirms, kept across a reload.
export function prepareStateKeys(detail, allowedIds) {
  const s = statesOf(detail);
  // A pending candidate can have a new preview after reload. Reconcile
  // unsent choices with this confirmation, never mutate a sent payload.
  if (Object.values(s.groups).some(group => group.sentOnce || group.body || group.status !== "pending")) return;
  const prepared = s.groups;
  s.groups = {};
  for (const id of Object.keys(s.choices)) if (!visibleChoice(detail, id)) delete s.choices[id];
  for (const grp of choiceGroups(detail, allowedIds)) {
    for (let i = 0; i < grp.athleteIds.length; i += MAX_GROUP_SIZE) {
      const part = i / MAX_GROUP_SIZE;
      const key = grp.tagged ? grp.key + (part + 1) : part ? grp.key + "|" + part : grp.key;
      const athleteIds = grp.athleteIds.slice(i, i + MAX_GROUP_SIZE);
      const prior = prepared[key];
      const unchanged = prior?.athleteIds.length === athleteIds.length && athleteIds.every((id, j) => prior.athleteIds[j] === id);
      s.groups[key] = unchanged ? prior : { requestKey: globalThis.crypto.randomUUID(), status: "pending", athleteIds, body: null, sentOnce: false, code: null, saved: null, alreadySet: 0 };
    }
  }
  persist(detail);
}

function errorOf(error) {
  return { status: error?.status ?? 0, code: typeof error?.data?.error === "string" ? error.data.error : null };
}
function answeredRefusal(error) {
  return typeof error?.data?.error === "string" && error.status >= 400 && error.status < 500;
}

function kindOf(key) {
  const [kind, reason] = key.split("|");
  return { kind, reasonKey: reason || null };
}

// After a confirmed import: the states, group by group. `approval` is { id, activityId }.
export async function saveImportStates(detail, approval, render) {
  const gx = g();
  const s = statesOf(detail);
  if (!approval?.id || !approval?.activityId || s.saving) return;
  const todo = Object.entries(s.groups).filter(([, v]) => v.status !== "saved" && v.status !== "final" && v.code !== "unverified_suggestion");
  // 6b-C2: after the import (and its states), who may get an estimate is read again.
  if (!todo.length) { void loadEstimateTargets(detail, render); return; }
  const generation = gx.generation;
  s.saving = true;
  render();
  try {
    // Groups never sent need the roster: who still needs a state now (the Roster tab may have set some meanwhile).
    let needing = null;
    let untouched = null;
    if (todo.some(([, v]) => !v.body)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), boundMs);
      try {
        const roster = await api(`/api/training-activity/${encodeURIComponent(approval.activityId)}/roster`, { signal: controller.signal });
        needing = new Set((roster?.athletes || []).filter((a) => a.group === "needs_state").map((a) => String(a.athleteId)));
        untouched = new Set((roster?.athletes || []).filter(a => roster.viewer?.canDecideRoster === true && a.state === "unknown" &&
          Array.isArray(a.attendanceRevision) && !a.attendanceRevision.length && !a.flags?.length && !a.values?.length && !a.sourceReason).map(a => String(a.athleteId)));
      } catch {
        for (const [k, v] of todo) if (!v.body) s.groups[k] = { ...v, status: "unread", code: null };
        persist(detail);
      } finally {
        clearTimeout(timer);
      }
    }
    for (const [k] of todo) {
      if (generation !== gx.generation || gx.detail !== detail) return;
      let entry = s.groups[k];
      if (!entry.body) {
        if (!needing) continue;
        const defaults = defaultAbsenceIds(detail, entry.athleteIds);
        const automatic = k.startsWith("did_not_participate||auto");
        const suggested = k.split("|")[2]?.startsWith("prior");
        const ids = entry.athleteIds.filter(id => needing.has(id) &&
          (automatic ? untouched.has(id) && defaults.has(id) : suggested ? untouched.has(id) && validProof(s.choices[id]?.proof) : s.choices[id]));
        const alreadySet = entry.athleteIds.length - ids.length;
        if (!ids.length) {
          s.groups[k] = { ...entry, status: "saved", saved: 0, alreadySet, code: null };
          persist(detail);
          continue;
        }
        const { kind, reasonKey } = kindOf(k);
        const suggestionProofs = suggested && Object.fromEntries(ids.map(id => [id, s.choices[id].proof]));
        const body = { requestKey: entry.requestKey, kind, ...(suggestionProofs ? { suggestionProofs } : {}), ...(automatic ? { automaticAbsence: true } : {}), ...(kind === "did_not_participate" ? { reasonKey } : {}), athletes: ids.map((athleteId) => ({ athleteId, expectedDecisionId: null })) };
        entry = s.groups[k] = { ...entry, body, alreadySet };
      }
      // Stored as sent BEFORE the request: from here on, until an answer, it is "we can't tell yet", never "not saved".
      const resend = entry.sentOnce;
      s.groups[k] = { ...entry, status: "sent", sentOnce: true, code: null };
      persist(detail);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), boundMs);
      try {
        const answer = await api(`/api/training-load/gpexe/teams/${encodeURIComponent(s.teamId)}/approvals/${encodeURIComponent(approval.id)}/states`, {
          method: "POST", body: JSON.stringify(entry.body), signal: controller.signal,
        });
        s.groups[k] = { ...s.groups[k], status: "saved", saved: (answer?.decisions || []).length, code: null };
      } catch (error) {
        const info = errorOf(error);
        const certain = answeredRefusal(error) && (!resend || AFTER_REPLAY.has(info.code));
        if (!certain) {
          // No answer, a gateway error, 503 - or a refusal of a resend the server gives before its replay check: unknown.
          s.groups[k] = { ...s.groups[k], status: "unknown", code: answeredRefusal(error) ? info.code : null };
        } else if (RETRYABLE.has(info.code)) {
          // Nothing was written; the key stays free and the next try reads the roster again.
          s.groups[k] = { ...s.groups[k], status: "refused", body: null, sentOnce: false, code: info.code };
        } else {
          s.groups[k] = { ...s.groups[k], status: "final", body: null, sentOnce: false, code: info.code || (error?.status === 404 ? "notFound" : "refused") };
        }
      } finally {
        clearTimeout(timer);
      }
      persist(detail);
    }
  } finally {
    s.saving = false;
    persist(detail);
    if (generation === gx.generation && gx.detail === detail) {
      render();
      void loadEstimateTargets(detail, render);
    }
  }
}

// The summary the screen shows.
export function statesSummary(detail) {
  const s = detail?.states;
  if (!s) return null;
  const groups = Object.entries(s.groups || {}).map(([key, v]) => ({ key, ...v,
    n: v.body ? v.body.athletes.length : Math.max(0, v.athleteIds.length - (v.alreadySet || 0)) }));
  if (!groups.length) {
    const chosen = Object.keys(s.choices || {}).length;
    return chosen ? { notTaken: chosen, saving: false, saved: 0, alreadySet: 0, groups: [] } : null;
  }
  const by = (st) => groups.filter((x) => x.status === st);
  return {
    saving: !!s.saving,
    saved: by("saved").reduce((n, x) => n + (x.saved ?? 0), 0),
    alreadySet: groups.reduce((n, x) => n + (x.alreadySet || 0), 0),
    pending: by("pending"),
    unread: by("unread"),
    unknown: [...by("unknown"), ...by("sent")],
    refused: by("refused"),
    final: by("final"),
    groups,
  };
}

// The import was refused for certain (nothing imported): its prepared keys are dropped - they were never sent, since states follow
// only a confirmed import - so the coach's choices can change again and a later confirm makes keys for what is chosen then.
export function discardStateKeys(detail) {
  const s = detail?.states;
  if (!s || s.saving || Object.values(s.groups || {}).some((v) => v.sentOnce || v.body)) return;
  s.groups = {};
  persist(detail);
}

// Whether a change of a choice would still count (no keys made yet).
export function statesLockedOf(detail) {
  return Object.keys(statesOf(detail).groups).length > 0;
}

// "Save them" / "Save them again": the groups that were not sent, or were refused for certain, are prepared again (same key).
export function retryStates(detail) {
  const s = statesOf(detail);
  for (const [k, v] of Object.entries(s.groups)) if (v.status === "refused" || v.status === "unread") s.groups[k] = { ...v, status: "pending", body: null, code: null };
  persist(detail);
}
