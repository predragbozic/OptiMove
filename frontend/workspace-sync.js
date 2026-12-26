// A workspace is saved per account. Another tab can change it without
// changing this tab's in-memory navigation, even when both remain open.
import { state } from "./state.js";
import { api, checkingWorkspaceIdentity, suspendWorkspaceWrites } from "./api.js";

export function sameWorkspace(a, b) {
  if (!a || !b) return false;
  return a.type === b.type && String(a.scopeId || "") === String(b.scopeId || "");
}

let channel;
let onConflict;
let revision = 0;
let pending;
let backgrounded = false;

export function workspaceRevision() {
  return revision;
}

export function signalWorkspaceChange() {
  revision++;
  pending = null;
  checkingWorkspaceIdentity(false);
  const { id, activeWorkspace } = state.currentUser;
  try {
    channel?.postMessage({ id, type: activeWorkspace.type, scopeId: activeWorkspace.scopeId });
  } catch { /* The response checks also work without a channel. */ }
}

export function conflict(reason = "changed") {
  if (state.workspaceConflict) return;
  state.workspaceConflict = true;
  suspendWorkspaceWrites();
  onConflict?.(reason);
}

export function observeWorkspaceChanges(stop) {
  onConflict = stop;
  try {
    channel = new window.BroadcastChannel("optimove-workspace");
    channel.onmessage = ({ data }) => {
      const user = state.currentUser;
      if (user?.id && data?.id === user.id && !sameWorkspace(data, user.activeWorkspace)) conflict();
    };
  } catch { /* Private browsing may disable messaging. */ }
  // A reply from before the page was hidden cannot prove who is signed
  // in on return. In particular, never join that older /me on focus.
  const onHide = () => {
    if (state.activeTab !== "organization" || !state.currentUser?.id) return;
    backgrounded = true;
    revision++;
    pending = null;
    checkingWorkspaceIdentity(true);
  };
  const onReturn = () => {
    if (document.hidden || !backgrounded) return;
    backgrounded = false;
    if (!currentCheck()) checkingWorkspaceIdentity(false);
    if (state.activeTab !== "organization" || !state.currentUser?.id
        || state.workspaceSwitcher.pending || state.workspaceConflict) return;
    void verifyWorkspace().catch(() => {});
  };
  window.addEventListener("blur", onHide);
  window.addEventListener("focus", onReturn);
  document.addEventListener?.("visibilitychange", () => document.hidden ? onHide() : onReturn());
  window.addEventListener("pagehide", onHide);
  window.addEventListener("pageshow", event => { if (event.persisted || backgrounded) onReturn(); });
}

function snapshot() {
  const user = state.currentUser;
  const start = revision;
  return (workspace, id = user?.id) => {
    if (backgrounded || state.workspaceConflict || state.workspaceSwitcher.pending || revision !== start
        || user?.id !== state.currentUser?.id || !sameWorkspace(user?.activeWorkspace, state.currentUser?.activeWorkspace)) {
      throw new Error("Workspace changed. Reopen Settings.");
    }
    if (!workspace?.type) {
      conflict("unverified");
      throw new Error("Could not verify workspace.");
    }
    if (id !== user.id || !sameWorkspace(workspace, user.activeWorkspace)) {
      conflict();
      throw new Error("Workspace changed. Reload workspace.");
    }
  };
}

function currentCheck() {
  return pending && pending.actor === state.currentUser?.id && pending.revision === revision ? pending.promise : null;
}

export function verifyWorkspace() {
  if (backgrounded) return Promise.reject(new Error("Return to Settings to verify this workspace."));
  const existing = currentCheck();
  if (existing) return existing;
  const check = snapshot();
  const start = revision;
  const actor = state.currentUser?.id;
  checkingWorkspaceIdentity(true);
  const promise = api("/api/auth/me", { signal: globalThis.AbortSignal?.timeout?.(15000) })
    .then(data => {
      if (!data?.user?.id) throw new Error("Could not verify the signed-in account.");
      check(data.user.activeWorkspace, data.user.id);
    }).catch(error => {
      if (start === revision && !state.workspaceSwitcher.pending && state.currentUser?.id === actor) conflict("unverified");
      throw error;
    }).finally(() => {
      if (pending?.promise !== promise) return;
      pending = null;
      checkingWorkspaceIdentity(false);
    });
  pending = { actor, revision: start, promise };
  return promise;
}

// Reject a mismatched response BEFORE it can be saved under the wrong
// cache key, including background refreshes started outside Settings.
export async function readOrganization() {
  const check = snapshot();
  const actor = state.currentUser?.id;
  const before = currentCheck();
  if (before) await before;
  if (!actor) throw new Error("Could not verify the signed-in account.");
  let data;
  try {
    data = await api("/api/organization", { headers: { "X-OptiMove-Actor": String(actor) } });
  } catch (error) {
    if (error.status === 401 || error.data?.error === "workspace_changed") check(state.currentUser?.activeWorkspace, null);
    throw error;
  }
  const after = currentCheck();
  if (after) await after;
  check(data?.activeWorkspace);
  if (!Array.isArray(data.teams) || !Array.isArray(data.users)) throw new Error("Incomplete workspace response.");
  return data;
}
