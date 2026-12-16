// Local presentation only. Source connections and Imports keep their own access / transport rules.
import { escapeAttr, escapeHtml } from "./utils.js";

const marks = new Map([["gpexe", "/icons/gpexe.png"]]);

// The name works before React loads and when no logo is available. Only pass public
// display fields across this boundary, never a form, a connection or a provider response.
export function sourceIdentityHtml(source, { host = "", step = "", compact = false } = {}) {
  return `<div class="gps-source-identity${compact ? " is-compact" : ""}" data-gps-source="${escapeAttr(source.key)}" data-name="${escapeAttr(source.name)}" data-host="${escapeAttr(host)}" data-step="${escapeAttr(step)}">
    <strong class="gps-source-name">${escapeHtml(source.name)}</strong>${host ? ` <small>${escapeHtml(host)}</small>` : ""}
  </div>`;
}

let generation = 0;
const mounted = new Set();

export function disposeGpsSources() {
  generation++;
  for (const root of mounted) root.unmount();
  mounted.clear();
}

export async function mountGpsSources(container) {
  const hosts = [...(container?.querySelectorAll?.("[data-gps-source]") || [])];
  const overview = container?.querySelector?.("[data-gps-teams]");
  const editor = container?.querySelector?.("[data-gps-coach]");
  if (!hosts.length && !overview && !editor) return;
  const ticket = generation;
  const { mountIsland, GpsSourceIdentity, GpsTeamList, GpsCoach } = await import("./react-build/islands.js");
  if (ticket !== generation) return;
  if (editor?.isConnected && container.contains(editor)) {
    const [{ canManageCoaches, coachUsers, selectedTeam }, { state }] = await Promise.all([import("./data-sources-data.js"), import("./state.js")]);
    if (ticket !== generation || !canManageCoaches() || !editor.isConnected) return;
    const { coachConfirm, coachOpen } = state.dataSources;
    mounted.add(mountIsland(editor, GpsCoach, {
      team: selectedTeam().label,
      canCreate: state.organization.data.canCreateUser,
      users: coachOpen === true ? coachUsers(false) : [],
      target: coachConfirm,
      newAccount: coachOpen === "new",
    }, { name: "gps_coach" }));
  }
  if (overview?.isConnected && container.contains(overview)) {
    const teams = JSON.parse(overview.dataset.gpsTeams);
    mounted.add(mountIsland(overview, GpsTeamList, { teams, logo: marks.get("gpexe") }, { name: "gps_teams" }));
  }
  for (const host of hosts) {
    if (!host.isConnected || !container.contains(host)) continue;
    const { gpsSource, name, host: profile, step } = host.dataset;
    const fallback = host.innerHTML;
    mounted.add(mountIsland(host, GpsSourceIdentity, { name, profile, step, logo: marks.get(gpsSource) }, {
      name: "gps_source",
      onError: () => { if (ticket === generation && host.isConnected) host.innerHTML = fallback; },
    }));
  }
}
