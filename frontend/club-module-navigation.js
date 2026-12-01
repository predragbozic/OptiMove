import { state } from "./state.js";

export const CLUB_MODULE_LOCK_NOTE = "Not included for this club";
export const CLUB_MODULE_LOCK_ICON = '<svg class="club-module-lock-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';

const entries = {
  athletes: ["#athletesToggle"],
  calendar: ["#calendarToggle"],
  programs: ['[data-library-tab="builder"]', '[data-sidebar-submenu="program-library"] > .sidebar-nav-row > .rail-button'],
  exercises: ['[data-library-tab="exercises"]'],
  tests: ['[data-library-tab="tests"]'],
  training_load: ['[data-library-tab="training-load"]'],
};

export function clubModuleMenuState(module, user) {
  const workspace = user?.activeWorkspace;
  if (!workspace?.scopeId || !["club", "team"].includes(workspace.type) ||
      user.capabilities?.platformAdministration === true || user.permissionsUnavailable === true ||
      !user.closedModules?.includes(module)) return "";
  const admin = workspace.type === "club" && user.clubs?.some(club =>
    String(club.id) === String(workspace.scopeId) && club.role === "club_admin");
  return admin ? "locked" : "hidden";
}

export function renderClubModuleNavigation(doc = document, user = state.currentUser) {
  for (const [module, selectors] of Object.entries(entries)) {
    const mode = clubModuleMenuState(module, user);
    for (const button of doc.querySelectorAll(selectors.join(","))) {
      const locked = mode === "locked";
      const wasClosed = Boolean(button.dataset.clubModuleState);
      if (!mode && !wasClosed) continue;
      const group = button.closest('[data-sidebar-submenu="program-library"]');
      group?.classList.toggle("club-module-closed-group", Boolean(mode));
      group?.classList.toggle("club-module-hidden", mode === "hidden");
      button.classList.toggle("club-module-hidden", mode === "hidden");
      if (mode) {
        if (!wasClosed) button.dataset.clubModuleWasDisabled = String(button.disabled);
        button.dataset.clubModuleState = mode;
        button.disabled = true;
      } else {
        button.disabled = button.dataset.clubModuleWasDisabled === "true";
        delete button.dataset.clubModuleWasDisabled;
        delete button.dataset.clubModuleState;
      }
      const note = button.querySelector(".club-module-lock");
      if (locked && !note) {
        button.setAttribute("aria-description", CLUB_MODULE_LOCK_NOTE);
        button.insertAdjacentHTML("beforeend", `<small class="club-module-lock">${CLUB_MODULE_LOCK_ICON}<span>${CLUB_MODULE_LOCK_NOTE}</span></small>`);
      } else if (!locked && note) {
        button.removeAttribute("aria-description");
        note.remove();
      }
    }
  }
}
