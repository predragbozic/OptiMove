// Weekly program templates (docs/ai/weekly-program-template-plan.md, part WT-B):
// the dated assign into the athletes' weekly plans, with its one question
// (Replace / Skip weeks that already have a plan / Back). The view is
// builder-weekly-assign-view.js.
import { api } from "./api.js";
import { currentUserWorkspaceContextParts, isViewWorkspace } from "./access.js";
import { matchingAthletes } from "./athlete-list-tools.js";
import { invalidateBuilderDraftsCache } from "./builder-data.js";
import { invalidateWeeklyCache } from "./weekly-data.js";
import { invalidateCoachHomeCache } from "./coach-home-data.js";
import { invalidateAthleteHomeCache } from "./athlete-home-data.js";
import { invalidateCentralCalendarCache } from "./central-calendar-data.js";
import { queuedBuilderApi, setBuilderDraft } from "./builder-actions.js";
import { weeklyAssignPreviewText } from "./builder-weekly-assign-view.js";
import { state } from "./state.js";
import { localDateIso } from "./utils.js";

const planUrl = (suffix = "") => `/api/builder/plans/${encodeURIComponent(state.builder.draft.plan.id)}${suffix}`;

// Keeps the assign dialog's state for the template on screen.
function assignState() {
  if (state.activeTab === "templates") return state.templatePreview?.weeklyAssign;
  const planId = state.builder.draft?.plan?.id || "";
  if (!state.builder.weeklyAssign || state.builder.weeklyAssign.planId !== planId) {
    state.builder.weeklyAssign = { planId, open: false, startDate: localDateIso(), athleteIds: [], requestId: "", sending: false, conflict: null, error: "", result: null };
  }
  return state.builder.weeklyAssign;
}

export function updateWeeklyAssignStartDate(input) {
  const assign = assignState();
  if (!assign || assign.sending) return;
  assign.startDate = input.value;
  // A new date is a new request: its key and any earlier question go.
  assign.requestId = "";
  const preview = input.closest("label")?.querySelector("[data-tw-start-preview]");
  if (preview) preview.textContent = weeklyAssignPreviewText(input.value, Number(assign.weekCount ?? state.builder.draft?.plan?.weekCount) || 1);
}

// The sentence a coach reads for a refusal: never a server sentence, an id or a code.
function assignRefusalText(error) {
  const code = error?.data?.code || "";
  if (code === "weekly_assign_context") return "Your account or workspace changed. Reload the library before assigning.";
  if (code === "weekly_assign_disabled") return "The owner has turned off assignment for this template.";
  if (code === "start_date") return "Choose the date of Day 1.";
  if (code === "try_again") return "The plans are busy. Nothing was saved. Try again.";
  if (code === "not_weekly_template") return "This template is no longer a weekly program. Close and open it again.";
  if (error?.status === 403) return "Check your assignment and publishing permissions, the template’s Can assign setting and the athletes in this workspace.";
  if (error?.status === 404) return "The template or one of the athletes was not found. Close, reload and assign again.";
  if (error?.status === 409) return "This assignment was already sent with other choices. Close and assign again.";
  return "The program could not be assigned. Check the date and the athletes, then assign again.";
}

// A click on the backdrop can clear focus, and a repaint can replace the
// status node. Keep Tab inside the waiting dialog in either case.
function keepWeeklyProgressFocus(event) {
  if (event.key !== "Tab") return;
  const progress = document.querySelector(".builder-tw-progress");
  if (!progress) return;
  event.preventDefault();
  progress.focus();
}

async function sendAssign(handlers, { choice, choiceToken } = {}) {
  const assign = assignState();
  if (assign.sending || !assign.athleteIds.length) return;
  // A different choice than the one whose answer was lost is a new attempt.
  if ((choice || "") !== (assign.lastChoice || "")) assign.requestId = "";
  const askedBefore = Boolean(assign.conflict);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(assign.startDate || ""))) {
    assign.error = "Choose the date of Day 1.";
    handlers.renderBuilder();
    return;
  }
  assign.sending = true;
  assign.error = "";
  assign.lastChoice = choice || "";
  // One key per attempt (a choice is a new attempt), reused when the same
  // attempt is sent again after a lost answer.
  if (!assign.requestId) assign.requestId = crypto.randomUUID();
  handlers.renderBuilder();
  try {
    document.addEventListener("keydown", keepWeeklyProgressFocus, true);
    document.querySelector(".builder-tw-progress")?.focus();
    let templateId = assign.planId;
    if (!assign.libraryContext) {
      await handlers.flushBuilderAutosaves?.();
      templateId = state.builder.draft.plan.id;
    }
    if (!assign.libraryContext && state.builder.draft.plan.isEditDraft) {
      // The athletes get the saved template: apply the open edit first (the
      // same step Builder's Assign to athlete takes).
      const applied = await queuedBuilderApi(planUrl("/submit"), { method: "POST", body: JSON.stringify({}) });
      setBuilderDraft(applied, { preserveBatch: false });
      templateId = applied.plan.id;
      assign.planId = templateId;
    }
    const result = await api(`/api/builder/plans/${encodeURIComponent(templateId)}/assign-weekly`, {
      method: "POST",
      body: JSON.stringify({ athleteIds: assign.athleteIds, startDate: assign.startDate, assignmentRequestId: assign.requestId, libraryContext: assign.libraryContext, ...(choice ? { choice, choiceToken } : {}) }),
    });
    assign.result = result;
    assign.conflict = null;
    assign.requestId = "";
    invalidateBuilderDraftsCache();
    invalidateWeeklyCache();
    invalidateCoachHomeCache();
    invalidateAthleteHomeCache();
    invalidateCentralCalendarCache();
  } catch (error) {
    if (error?.status === 409 && error.data?.code === "weekly_assign_conflicts") {
      // Asked again after a choice: the plans changed since the coach looked.
      assign.changedAgain = Boolean(choice && askedBefore);
      assign.conflict = error.data;
      assign.requestId = "";
    } else if (error?.status && error.status < 500) {
      assign.error = assignRefusalText(error);
      assign.requestId = "";
    } else {
      // No answer: the same key is sent again by the same button, so it never writes twice.
      const again = choice === "replace" ? "Replace" : choice === "skip" ? "Skip weeks that already have a plan" : "Assign";
      assign.error = `No answer from the server. Press ${again} again: nothing is written twice. Or close: it may already be assigned, so check the athletes' weeks.`;
    }
  } finally {
    document.removeEventListener("keydown", keepWeeklyProgressFocus, true);
    assign.sending = false;
    if (!assign.libraryContext || (state.activeTab === "templates" && state.templatePreview?.weeklyAssign === assign)) {
      handlers.renderBuilder();
      if (assign.error) document.querySelector?.(".builder-tw-assign-modal .builder-error")?.focus?.();
      else if (assign.conflict) document.querySelector?.("[data-tw-conflict]")?.focus?.();
      if (assign.result) document.querySelector?.(".builder-tw-assign-modal .builder-copy-plan-footer button")?.focus?.();
    }
  }
}

export async function handleWeeklyAssignAction(action, handlers) {
  const type = action.dataset.action || "";
  if (!type.startsWith("builder-tw-assign-")) return false;
  if (state.activeTab === "templates") {
    const preview = state.templatePreview;
    if (!preview?.open || isViewWorkspace() || preview.weeklyAssign?.sending) return true;
    if (type === "builder-tw-assign-library") {
      const source = state.lastTemplates.find(row => row.plan_id === preview.planId);
      if (!source || source.plan_id !== action.dataset.planId || source.template_kind !== "weekly"
          || (source.status && source.status !== "active")
          || source.can_assign_to_athlete === false || source.plan_id !== state.selectedTemplateId) return true;
      const [actorId, workspaceType, scopeId] = currentUserWorkspaceContextParts();
      preview.weeklyAssign = {
        planId: source.plan_id, name: source.plan_name, weekCount: source.week_count,
        libraryContext: { actorId, type: workspaceType, scopeId: scopeId ?? null },
        open: true, startDate: localDateIso(), athleteIds: [], requestId: "", sending: false,
      };
      handlers.renderLibrary();
      document.querySelector?.("[data-tw-start-date]")?.focus?.();
      return true;
    }
    if (!preview.weeklyAssign || preview.weeklyAssign.planId !== preview.planId) return true;
    if (type === "builder-tw-assign-close") {
      preview.weeklyAssign = null;
      handlers.renderLibrary();
      document.querySelector?.('[data-action="builder-tw-assign-library"]')?.focus?.();
      return true;
    }
    handlers = { ...handlers, renderBuilder: handlers.renderLibrary };
  } else if (state.activeTab !== "builder" || !state.builder.draft || state.builder.weeklyAssign?.sending) return true;
  if (type === "builder-tw-assign-open") {
    const assign = assignState();
    Object.assign(assign, { open: true, conflict: null, error: "", result: null, requestId: "" });
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-tw-assign-close") {
    const assign = assignState();
    if (assign.sending) return true;
    Object.assign(assign, { open: false, conflict: null, error: "", result: null, requestId: "", athleteIds: [], changedAgain: false, lastChoice: "" });
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-tw-assign-toggle") {
    const assign = assignState();
    const id = String(action.dataset.athleteId || "");
    const set = new Set(assign.athleteIds.map(String));
    if (set.has(id)) set.delete(id); else set.add(id);
    assign.athleteIds = [...set];
    assign.requestId = "";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-tw-assign-toggle-all") {
    const assign = assignState();
    const shown = matchingAthletes(state.athletes || [], "builder-tw-assign").map((a) => String(a.athlete_id)).filter(Boolean);
    const set = new Set(assign.athleteIds.map(String));
    const all = shown.length > 0 && shown.every((id) => set.has(id));
    for (const id of shown) { if (all) set.delete(id); else set.add(id); }
    assign.athleteIds = [...set];
    assign.requestId = "";
    handlers.renderBuilder();
    return true;
  }
  if (type === "builder-tw-assign-submit") {
    await sendAssign(handlers);
    return true;
  }
  if (type === "builder-tw-assign-choice") {
    const assign = assignState();
    const conflict = assign.conflict;
    if (!conflict) return true;
    await sendAssign(handlers, { choice: action.dataset.choice === "replace" ? "replace" : "skip", choiceToken: conflict.choiceToken });
    return true;
  }
  if (type === "builder-tw-assign-back") {
    const assign = assignState();
    assign.conflict = null;
    assign.changedAgain = false;
    assign.requestId = "";
    handlers.renderBuilder();
    return true;
  }
  return false;
}
