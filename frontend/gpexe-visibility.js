import { reconcilePlayerTypes } from "./gpexe-player-types.js";

export function presentReviewLock(root, failed) {
  const notice = document.createElement("p");
  notice.setAttribute("role", "status");
  notice.textContent = failed ? "Reload to check this review and your access." : "Checking access to this review…";
  root.replaceChildren(notice);
  if (!failed) return;
  const reload = document.createElement("button");
  reload.type = "button";
  reload.className = "plain-button";
  reload.textContent = "Reload";
  reload.onclick = () => window.location.reload();
  root.append(reload);
}

// A prior injury is private. Remove the review synchronously, including the
// contents of closed disclosures, before another account can use this tab.
export function observeImportReviews({ state, api, render, doc = document, win = window }) {
  let pending;
  const repaint = () => {
    if (state.activeTab === "training-load" && state.trainingLoad.section === "imports") render();
  };
  function hide() {
    const gx = state.trainingLoad?.gpexe;
    const d = gx?.detail;
    if (!d || gx.reviewLocked === "failed") return;
    const user = state.currentUser;
    const w = user?.activeWorkspace;
    pending = { gx, d, id: user?.id, type: w?.type, scope: w?.scopeId, team: gx.teamId, generation: gx.generation,
      hadTypes: Boolean((pending?.d === d && pending.hadTypes) || d.playerTypes || d.subset?.playerTypes
        || d.playerChoices?.size || d.reasonHints?.items?.length) };
    gx.reviewLocked = "checking";
    // A pending subset response checks object identity. An approval already
    // in flight must still be able to finish and report its real outcome.
    if (!d.approving) d.subset = null;
    repaint();
  }

  async function resume() {
    const p = pending;
    if (!p || p.running || doc.hidden) return;
    p.running = true;
    const { gx, d } = p;
    const live = () => p === pending && !doc.hidden && gx === state.trainingLoad?.gpexe;
    const same = user => p.id && p.type && user?.id === p.id && user.activeWorkspace?.type === p.type
      && String(user.activeWorkspace.scopeId || "") === String(p.scope || "");
    const check = () => {
      if (!live() || !same(state.currentUser) || state.workspaceConflict || state.workspaceSwitcher?.pending
          || gx.generation !== p.generation || gx.detail !== d || gx.teamId !== p.team) throw Error("Review changed");
    };
    const read = path => api(path, { cache: "no-store", signal: globalThis.AbortSignal?.timeout?.(15000) });
    const identity = async () => {
      check();
      const me = await read("/api/auth/me");
      check();
      if (!same(me?.user)) throw Error("Account changed");
    };
    try {
      await identity();
      const deadline = Date.now() + 15000;
      while (d.loading || d.approving || d.updating || d.verifying || d.states?.saving) {
        check();
        if (Date.now() >= deadline) throw Error("Review busy");
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      check();
      const base = "/api/training-load/gpexe/teams/" + encodeURIComponent(p.team);
      const [status, fresh] = await Promise.all([read(base + "/status"), read(base + "/candidates/" + encodeURIComponent(d.id))]);
      await identity();
      if (!status?.viewer || JSON.stringify(status.viewer) !== JSON.stringify(gx.status?.viewer)
          || Boolean(status.gpsBlock) !== Boolean(gx.status?.gpsBlock)
          || fresh?.candidate?.id !== d.id || fresh.candidate.status !== d.candidate?.status
          || fresh.candidate.previewHash !== d.candidate?.previewHash
          || (fresh.candidate.status === "pending" && (p.hadTypes || d.playerTypes) && !fresh.playerTypes)) throw Error("Review changed");
      gx.status = status;
      d.candidate = fresh.candidate;
      d.participationReasons = fresh.participationReasons || [];
      d.reasonHints = { hash: fresh.candidate.previewHash, items: fresh.attendanceSuggestions, excluded: d.reasonHints?.excluded || new Set() };
      d.playerTypes = fresh.playerTypes;
      d.subset = null;
      reconcilePlayerTypes(gx, { keepMatching: true });
      gx.reviewLocked = false;
    } catch {
      if (!live()) return;
      gx.reviewLocked = "failed";
    }
    if (live()) { pending = null; repaint(); }
  }
  doc.addEventListener("visibilitychange", () => doc.hidden ? hide() : void resume());
  win.addEventListener("pagehide", hide);
  win.addEventListener("pageshow", () => void resume());
}
