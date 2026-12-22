import { api } from "./api.js";
import { isAthleteMode } from "./access.js";
import { els } from "./dom.js";
import { state } from "./state.js";
import { escapeAttr, escapeHtml } from "./utils.js";

// Header workspace switcher for a multi-role account (platform admin,
// independent/private coach, club admin in one or more clubs, team coach in
// one or more teams, athlete). This UI only ever reflects and requests a
// change of PRESENTATION context - it never grants a permission itself; the
// backend (req.authz) remains the real authorization boundary regardless of
// what this renders. See backend/src/workspace.js for the same boundary
// documented server-side.

import { conflict as workspaceConflict, sameWorkspace, signalWorkspaceChange } from "./workspace-sync.js";

function workspaceLabel(workspace) {
  if (!workspace) return "";
  if (workspace.type === "platform") return "Platform administration";
  if (workspace.type === "private_coach") return "Private coaching";
  if (workspace.type === "club") return `Club · ${workspace.label}`;
  if (workspace.type === "team") return `Team · ${workspace.label}`;
  // Roles R4 (contract 5.2): the way into a club or team through a new-style role, labelled with its name.
  if (workspace.type === "club_view") return `Club · ${workspace.label} (view)`;
  if (workspace.type === "team_view") return `Team · ${workspace.label} (view)`;
  if (workspace.type === "athlete") return "Athlete";
  return workspace.label || "Workspace";
}

export function renderWorkspaceSwitcher() {
  if (!els.workspaceToggle || !els.workspacePanel) return;
  const user = state.currentUser;
  const active = user?.activeWorkspace || null;
  const available = user?.availableWorkspaces || [];
  const isSignedIn = Boolean(user);

  els.workspaceToggle.hidden = !isSignedIn || !active;
  if (!isSignedIn || !active) {
    els.workspacePanel.hidden = true;
    els.workspacePanel.innerHTML = "";
    return;
  }

  const canSwitch = available.length > 1;
  const caret = canSwitch ? `<svg class="workspace-toggle-caret" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"></path></svg>` : "";
  // "Club · " / "Team · " is its own span so a narrow phone can hide it and keep the name;
  // the full label stays the button's accessible name and its title.
  const full = workspaceLabel(active);
  const prefix = active.type === "club" || active.type === "club_view" ? "Club · " : active.type === "team" || active.type === "team_view" ? "Team · " : "";
  const name = prefix && full.startsWith(prefix) ? full.slice(prefix.length) : full;
  // "Platform administration" keeps only "Platform" on a narrow phone, the same way.
  const tail = active.type === "platform" && full === "Platform administration" ? " administration" : "";
  const shown = tail ? full.slice(0, -tail.length) : name;
  els.workspaceToggle.innerHTML = `<span class="workspace-toggle-label">${prefix && name !== full ? `<span class="workspace-toggle-extra">${escapeHtml(prefix)}</span>` : ""}${escapeHtml(shown)}${tail ? `<span class="workspace-toggle-extra">${escapeHtml(tail)}</span>` : ""}</span>${caret}`;
  els.workspaceToggle.setAttribute("title", full);
  els.workspaceToggle.setAttribute("aria-label", `Workspace: ${full}`);
  els.workspaceToggle.disabled = Boolean(state.workspaceSwitcher.pending);

  if (canSwitch) {
    els.workspaceToggle.dataset.action = "workspace-toggle";
    els.workspaceToggle.setAttribute("aria-haspopup", "listbox");
    els.workspaceToggle.setAttribute("aria-expanded", state.workspaceSwitcher.open ? "true" : "false");
  } else {
    delete els.workspaceToggle.dataset.action;
    els.workspaceToggle.removeAttribute("aria-haspopup");
    els.workspaceToggle.removeAttribute("aria-expanded");
    state.workspaceSwitcher.open = false;
  }

  const open = canSwitch && state.workspaceSwitcher.open;
  els.workspacePanel.hidden = !open;
  els.workspacePanel.innerHTML = open ? renderWorkspacePanelHtml(available, active) : "";
}

function renderWorkspacePanelHtml(available, active) {
  const error = state.workspaceSwitcher.error
    ? `<p class="form-error workspace-panel-error">${escapeHtml(state.workspaceSwitcher.error)}</p>`
    : "";
  const rows = available
    .map((workspace) => {
      const isActive = sameWorkspace(workspace, active);
      return `
        <button class="workspace-option${isActive ? " is-active" : ""}" type="button" role="option" aria-selected="${isActive ? "true" : "false"}"
          data-action="workspace-select"
          data-workspace-type="${escapeAttr(workspace.type)}"
          data-workspace-scope-id="${escapeAttr(workspace.scopeId || "")}"
          ${state.workspaceSwitcher.pending ? "disabled" : ""}>${escapeHtml(workspaceLabel(workspace))}</button>
      `;
    })
    .join("");
  return `
    <div class="workspace-panel-head">Switch workspace</div>
    ${error}
    <div class="workspace-option-list" role="listbox">${rows}</div>
  `;
}

export async function handleWorkspaceAction(action, handlers = {}) {
  const type = action?.dataset?.action || "";
  if (type === "workspace-toggle") {
    state.workspaceSwitcher.open = !state.workspaceSwitcher.open;
    state.workspaceSwitcher.error = "";
    renderWorkspaceSwitcher();
    return true;
  }
  if (type === "workspace-select") {
    if (state.workspaceSwitcher.pending) return true;
    const guardDraft = state.builder?.draft?.plan?.templateKind === "weekly";
    const draftActor = guardDraft && state.currentUser?.id;
    if (guardDraft && !draftActor) {
      workspaceConflict("unverified");
      return true;
    }
    const nextType = action.dataset.workspaceType || "";
    const nextScopeId = action.dataset.workspaceScopeId || null;
    const current = state.currentUser?.activeWorkspace || null;
    if (sameWorkspace(current, { type: nextType, scopeId: nextScopeId })) {
      state.workspaceSwitcher.open = false;
      renderWorkspaceSwitcher();
      return true;
    }
    // Dashboards UX H4: a switch resets Training Load (onWorkspaceChanged) or
    // reloads the page, so an unsaved Dashboards layout or widget draft is
    // confirmed before the request - false keeps the current workspace. The
    // question does not discard anything: if the request fails, the draft stays.
    // `reload`: the switch goes into or out of the athlete workspace, which
    // loads the page again - what only this page holds is lost (the central
    // calendar's event saves waiting to be checked, K2a-2).
    const reload = nextType === "athlete" || isAthleteMode();
    if (handlers.confirmLeave && !handlers.confirmLeave({ reload })) return true;

    // A link that switches and then opens a screen of the new workspace (the boards' own switch, S) says so here.
    handlers.beforeSwitch?.(action);
    state.workspaceSwitcher.pending = true;
    if (els.content) els.content.inert = true;
    state.workspaceSwitcher.error = "";
    renderWorkspaceSwitcher();
    try {
      const data = await api("/api/auth/workspace", {
        method: "PUT",
        ...(draftActor ? { headers: { "Content-Type": "application/json", "X-OptiMove-Actor": String(draftActor) } } : {}),
        body: JSON.stringify({ type: nextType, scopeId: nextScopeId }),
      });
      // The words of /me belong to the workspace they were read for (roles R3): drop them with the old workspace
      // (the screens then behave as before), then read the new workspace's words below.
      const { permissions: _oldPermissions, permissionsUnavailable: _oldUnavailable, ...kept } = state.currentUser || {};
      state.currentUser = {
        ...kept,
        activeWorkspace: data.activeWorkspace,
        availableWorkspaces: data.availableWorkspaces,
      };
      signalWorkspaceChange();
      try {
        const me = await api("/api/auth/me");
        const same = sameWorkspace(state.currentUser?.activeWorkspace, me?.user?.activeWorkspace);
        if (draftActor && (me?.user?.id !== draftActor || !same || state.workspaceConflict)) {
          workspaceConflict();
          return true;
        }
        if (same && Array.isArray(me.user.permissions)) {
          state.currentUser = { ...state.currentUser, permissions: me.user.permissions, permissionsUnavailable: me.user.permissionsUnavailable === true };
        }
      } catch {
        if (draftActor) {
          workspaceConflict("unverified");
          return true;
        }
        // No words: the navigation falls back to what it showed before permissions existed; the server decides anyway.
      }
      state.workspaceSwitcher.pending = false;
      state.workspaceSwitcher.open = false;
      state.workspaceSwitcher.error = "";

      const wasAthleteMode = isAthleteMode();
      const nowAthlete = data.activeWorkspace?.type === "athlete";
      if (nowAthlete && !wasAthleteMode) {
        // A deliberate navigation, already done on the server: the Imports
        // reload/close guard does not ask.
        state.deliberateNavigation = true;
        window.location.assign("/athlete");
        return true;
      }
      if (!nowAthlete && wasAthleteMode) {
        state.deliberateNavigation = true;
        window.location.assign("/");
        return true;
      }
      renderWorkspaceSwitcher();
      await handlers.onWorkspaceChanged?.();
    } catch (error) {
      handlers.afterSwitchFailed?.();
      state.workspaceSwitcher.pending = false;
      if (draftActor && (error.status === 401 || error.data?.error === "workspace_changed")) {
        workspaceConflict();
        return true;
      }
      state.workspaceSwitcher.error = error?.message === "WORKSPACE_NOT_AVAILABLE"
        ? "That workspace is no longer available."
        : (error?.message || "Could not switch workspace.");
      renderWorkspaceSwitcher();
    } finally {
      if (state.workspaceConflict) state.workspaceSwitcher.pending = false;
      if (els.content) els.content.inert = false;
    }
    return true;
  }
  return false;
}

export function closeWorkspaceSwitcherIfOutside(target) {
  if (!state.workspaceSwitcher.open) return;
  if (target.closest(".workspace-menu")) return;
  state.workspaceSwitcher.open = false;
  renderWorkspaceSwitcher();
}
