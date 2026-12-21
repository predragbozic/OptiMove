import { state } from "./state.js";

// One opening sequence shared by the bell, plan, event and Calendar. A late
// read must never take the form back from a newer click or from Cancel.
let rpeOpenSequence = 0;
export function beginRpeOpening() {
  const seq = ++rpeOpenSequence;
  const { trainingLoad, currentUser, activeTab } = state;
  return () => seq === rpeOpenSequence && state.trainingLoad === trainingLoad
    && state.currentUser === currentUser && state.activeTab === activeTab;
}

export function cancelRpeOpening() {
  rpeOpenSequence++;
}
