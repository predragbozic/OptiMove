import { reportHandlerError } from "./app-errors-capture.js";

const sessionLayouts = new Map();
let islandPromise;
let mounted;
let activeHost;

const storageKey = (userId) => `optimove.weeklyLayout.${userId}`;
const isLayout = (value) => value === "horizontal" || value === "vertical";

export function readWeeklyLayout(userId) {
  if (!userId) return "";
  const sessionLayout = sessionLayouts.get(userId);
  if (sessionLayout) return sessionLayout;
  try {
    const saved = globalThis.localStorage?.getItem(storageKey(userId));
    return isLayout(saved) ? saved : "";
  } catch {
    return "";
  }
}

function saveWeeklyLayout(userId, layout) {
  if (!userId) return;
  sessionLayouts.set(userId, layout);
  try {
    globalThis.localStorage?.setItem(storageKey(userId), layout);
  } catch { /* The choice is still available for this session. */ }
}

export function unmountWeeklyLayout() {
  activeHost = undefined;
  mounted?.unmount();
  mounted = undefined;
}

export function mountWeeklyLayout(content, userId, layout) {
  const host = content.querySelector("[data-weekly-layout-controls]");
  const grid = content.querySelector("[data-weekly-layout]");
  if (!host || !grid) return;
  activeHost = host;
  islandPromise ??= import("./react-build/islands.js");
  islandPromise.then(({ mountIsland, WeeklyLayoutControls }) => {
    if (activeHost !== host || !host.isConnected || !content.contains(host)) return;
    mounted = mountIsland(host, WeeklyLayoutControls, {
      initialLayout: layout,
      onChange(next) {
        grid.dataset.weeklyLayout = next;
        grid.style.paddingRight = "";
        grid.scrollLeft = 0;
        saveWeeklyLayout(userId, next);
      },
    }, { name: "weekly_layout" });
  }).catch((error) => {
    islandPromise = undefined;
    reportHandlerError(error, "weekly_layout");
  });
}
