import { state } from "./state.js";
import { rosterVersions } from "./athlete-fitness-model.js";
import { loadPositions } from "./positions-data.js";
import { api } from "./api.js";
import { sortAthletes } from "./athlete-list-tools.js";
import { readOrganization, verifyWorkspace } from "./workspace-sync.js";

// Keep an unsaved draft off screen on return until the session, roster and
// team-specific authorization are confirmed again. Never reuse a pre-hide check.
function protectRoster(host) {
  const events = new window.AbortController();
  const { signal } = events;
  const scope = () => host.closest(".organization-browser") || host;
  let generation = 0;
  let retry;
  const pause = () => {
    generation++;
    retry?.remove();
    host.inert = true;
    host.hidden = true;
    scope().hidden = true;
    scope().inert = true;
    scope().dataset.fitnessLocked = "";
    host.fitnessReads.cancel?.();
  };
  const resume = async () => {
    pause();
    if (document.hidden || !host.isConnected) return;
    const ticket = generation;
    const current = () => !signal.aborted && ticket===generation && host.isConnected && !document.hidden
      && !state.workspaceSwitcher.pending && !state.workspaceConflict;
    try {
      await verifyWorkspace();
      if (!current()) return;
      const data = await readOrganization();
      if (!current()) return;
      if (rosterKey(data) !== host.rosterKey) throw new Error("Roster changed");
      const team = host.querySelector(".af")?.dataset.team;
      if (team) {
        const fresh = await api("/api/athlete-fitness/" + team, { signal });
        if (!current()) return;
        if (fresh.context !== host.actorKey || !data.teams.some(t=>t.id === team)) throw new Error("Team changed");
        const versions = host.querySelector(".af")?.dataset.versions;
        const actual = rosterVersions(fresh.rows);
        if (versions != null && actual !== versions) throw new Error("Newer data");
        if (team !== host.querySelector(".af")?.dataset.team || !host.fitnessReads.accept) throw new Error("Selection changed");
        // The original read may still be in flight. Only this post-verification result can complete it.
        host.fitnessReads.accept(fresh.rows);
      }
      if (!current()) return;
      delete scope().dataset.fitnessLocked;
      scope().hidden = false;
      scope().inert = false;
      host.inert = false;
      host.hidden = false;
    } catch {
      if (!current()) return;
      retry = document.createElement("button");
      retry.className = "plain-button";
      retry.textContent = "Could not verify the current roster. Reload Settings";
      retry.onclick = () => window.location.reload();
      scope().before(retry);
    }
  };
  const block = event => {
    if (!host.hidden) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const action of ["click","input","change","keydown","pointerdown","submit"]) {
    host.addEventListener(action,block,{signal,capture:true});
  }
  document.addEventListener("visibilitychange",()=>document.hidden ? pause() : void resume(),{signal});
  window.addEventListener("pagehide",pause,{signal});
  window.addEventListener("pageshow",event=>{ if (event.persisted || host.inert) void resume(); },{signal});
  window.addEventListener("focus",resume,{signal});
  if (document.hidden) pause();
  return () => { events.abort(); retry?.remove(); };
}

function rosterKey(data) {
  return JSON.stringify([
    data.teams.map(t=>[t.id,t.is_active]).sort(),
    data.athletes.filter(p=>p.has_active_access && p.is_active !== false).map(p=>[
      p.id, p.user_id, p.login_active, (p.memberships || []).filter(m=>m.status==="active").map(m=>m.id).sort(),
    ]).sort(),
  ]);
}

// Reuse the island during Settings' normal repaints, never across accounts / workspaces / roster scopes.
export function syncFitnessRoster(root, previous, data, refreshProfiles) {
  let host = root.querySelector("[data-fitness-host]");
  if (!host) return;
  const { selectedClubId, selectedTeamId } = state.organization;
  const { id, activeWorkspace } = state.currentUser;
  const context = [id,activeWorkspace.type,activeWorkspace.scopeId || ""].join(":");
  const scope = [context,selectedClubId,selectedTeamId].join("/");
  const teams = (data.teams || []).filter(t => t.is_active !== false
    && (!selectedClubId || t.club_id === selectedClubId)
    && (!selectedTeamId || t.id === selectedTeamId)
    && (activeWorkspace.type !== "team" || t.id === activeWorkspace.scopeId));
  const athletes = sortAthletes((data.athletes || []).filter(p => p.is_active !== false && p.has_active_access));
  if (!teams.length || !athletes.length) return;
  if (previous?.dataset.fitnessHost === scope) {
    host.replaceWith(previous);
    host = previous;
  }
  host.dataset.fitnessHost = scope;
  host.fitnessReads ??= {};
  if (host.hidden) {
    const browser = host.closest(".organization-browser");
    if (browser) { browser.hidden = true; browser.inert = true; browser.dataset.fitnessLocked = ""; }
  }
  host.rosterKey = rosterKey(data);
  host.actorKey = context;
  const search = host.nextElementSibling?.querySelector('[data-athlete-filter="settings-athletes"]');
  const props = {
    reads: host.fitnessReads,
    openPlayer:state.organization.rosterPlayer,
    startEditing: Boolean(state.organization.rosterEntry),
    onExpanded(expanded) {
      const wrapper = host.closest(".organization-browser");
      const access = wrapper?.querySelector('.organization-browser-head [data-action="organization-toggle-athlete-access"]');
      if (access) {
        access.hidden = expanded;
        access.disabled = expanded;
      }
      if (expanded && wrapper?.querySelector(".athlete-access-modal-overlay")) {
        state.organization.accessOpen = false;
        wrapper.querySelector(".athlete-access-modal-overlay").remove();
      }
    },
    context, teams, athletes, clubId: selectedClubId, fixed: selectedTeamId || (teams.length === 1 ? teams[0].id : ""),
    search, positions: state.positions,
    load: (team, signal) => api("/api/athlete-fitness/" + team, { signal }),
    save: async (team, body) => {
      const result=await api("/api/athlete-fitness/" + team, { method: "POST", body: JSON.stringify(body), signal:AbortSignal.timeout(30000) });
      if (body.rows.some(r=>r.profile)) {
        let timer;
        try {
          const refresh=async()=>{
            if(body.rows.some(r=>r.profile?.positionId)) await loadPositions({force:true});
            await refreshProfiles();
          };
          await Promise.race([refresh(),new Promise((_,reject)=>{timer=setTimeout(reject,12000);})]);
        } catch { result.refreshRequired=true; }
        finally { clearTimeout(timer); }
      }
      return result;
    },
  };
  void import("./react-build/islands.js").then(({ FitnessRoster, mountIsland, unmountIsland }) => {
    if (!host.isConnected || host.dataset.fitnessHost !== scope) return;
    mountIsland(host, FitnessRoster, props, { name: "athlete-fitness" });
    delete state.organization.rosterEntry;
    delete state.organization.rosterPlayer;
    if (host.fitnessObserver) return;
    const dispose = protectRoster(host);
    const observer = new MutationObserver(() => {
      if (host.isConnected) return;
      observer.disconnect();
      dispose();
      unmountIsland(host);
    });
    host.fitnessObserver = observer;
    observer.observe(root, { childList: true, subtree: true });
  });
}
