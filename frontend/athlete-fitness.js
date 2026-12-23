import { state } from "./state.js";
import { api } from "./api.js";
import { sortAthletes } from "./athlete-list-tools.js";

// Reuse the island during Settings' normal repaints, never across accounts / workspaces / roster scopes.
export function syncFitnessRoster(root, previous, data) {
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
  const search = host.nextElementSibling?.querySelector('[data-athlete-filter="settings-athletes"]');
  const props = {
    context, teams, athletes, clubId: selectedClubId, fixed: selectedTeamId || (teams.length === 1 ? teams[0].id : ""),
    search, positions: state.positions,
    load: (team, signal) => api("/api/athlete-fitness/" + team, { signal }),
    save: (team, body) => api("/api/athlete-fitness/" + team, { method: "POST", body: JSON.stringify(body) }),
  };
  void import("./react-build/islands.js").then(({ FitnessRoster, mountIsland, unmountIsland }) => {
    if (!host.isConnected || host.dataset.fitnessHost !== scope) return;
    mountIsland(host, FitnessRoster, props, { name: "athlete-fitness" });
    if (host.fitnessObserver) return;
    const observer = new MutationObserver(() => {
      if (host.isConnected) return;
      observer.disconnect();
      unmountIsland(host);
    });
    host.fitnessObserver = observer;
    observer.observe(root, { childList: true, subtree: true });
  });
}
