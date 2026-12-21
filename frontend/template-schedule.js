import { capturePreviewScroll, restorePreviewScroll } from "./program-preview.js";
import { groupItems } from "./weekly-plan.js";

// The first day can be assigned to any date. Its position comes from the
// template index, never from the free-text note or a guessed weekday.
export function templatePages(detail) {
  const days = detail.templateDays;
  if (!Array.isArray(days)) {
    // Compatibility with earlier program responses. Keep the day boundaries
    // supplied by the service, even when every item's note is blank.
    const groups = detail.mode === "microcycle" ? detail.microcycles : [{ dayGroups: detail.dayGroups }];
    return (groups || []).map(group => ({
      title: group.name || "",
      days: (group.dayGroups || []).map((day, i) => {
        const sessions = new Map();
        for (const item of groupItems(day)) {
          const key = JSON.stringify([item.amPm, item.bta, item.sessionName, item.sessionTime]);
          if (!sessions.has(key)) sessions.set(key, {
            amPm: item.amPm, bta: item.bta, name: item.sessionName, time: item.sessionTime, items: [],
          });
          sessions.get(key).items.push(item);
        }
        return { label: day.dayNote || `Block ${i + 1}`, sessions: [...sessions.values()] };
      }),
    }));
  }
  const weekly = days.length > 0 && days.every(d => d.kind === "template_week_day");
  const legacy = days.length > 0 && days.every(d => d.kind === "week_day" && d.name.includes(" - "));
  const pages = new Map();
  for (const [pos, day] of days.entries()) {
    const week = weekly ? Math.ceil(day.index / 7) : null;
    const number = weekly ? ((day.index - 1) % 7) + 1 : pos + 1;
    const [group, ...rest] = legacy ? day.name.split(" - ") : [];
    const title = weekly ? `Week ${week}` : group || "";
    if (!pages.has(title)) pages.set(title, { title, weekly, days: [] });
    const label = weekly ? `Day ${number}` : legacy ? rest.join(" - ") : `Block ${number}`;
    const name = weekly || legacy ? "" : day.name;
    pages.get(title).days.push({
      label, number, name: name === label ? "" : name,
      note: day.note === name || day.note === label ? "" : day.note,
      sessions: day.sessions.map(session => ({
        ...session, items: session.itemIndexes.map(i => detail.rows[i]),
      })),
    });
  }
  const result = [...pages.values()];
  if (weekly) for (const page of result) page.days.sort((a, b) => a.number - b.number);
  return result;
}

export async function mountTemplateSchedule(root, preview, openNode, refresh) {
  const host = root.querySelector("[data-template-schedule]");
  if (!host || !preview.open || !preview.detail) return;
  const fallback = () => { if (host.isConnected) host.textContent = "Could not load the schedule. Close and reopen the preview."; };
  try {
    const { mountIsland, TemplateSchedule } = await import("./react-build/islands.js");
    if (!host.isConnected) return;
    const pages = templatePages(preview.detail);
    const mounted = mountIsland(host, TemplateSchedule, {
      pages,
      initialPage: preview.schedulePage || 0,
      onPage: index => { preview.schedulePage = index; },
      onOpen: (node, path, key) => {
        preview.scheduleReturn = { key, scroll: capturePreviewScroll(root) };
        openNode({ ...node, templatePath: path });
      },
    }, { name: "template_schedule", onError: fallback });
    const cleanup = new MutationObserver(() => {
      if (host.isConnected) return;
      cleanup.disconnect();
      mounted.unmount();
    });
    cleanup.observe(root, { childList: true, subtree: true });
    // A stale list paints twice on Back. The loading placeholder is too short
    // to restore the offset until the real week is mounted on the second paint.
    const back = preview.scheduleReturn;
    const { key, scroll } = back || refresh || {};
    const region = host.closest("[data-program-preview-scroll]");
    if (!region || !scroll || region.dataset.planId !== scroll.planId || region.dataset.previewPanels !== scroll.panels) return;
    if (back) delete preview.scheduleReturn;
    restorePreviewScroll(scroll, root);
    if (!key || (!back && document.activeElement !== document.body)) return;
    const button = host.querySelector(`[data-template-entry="${key}"]`);
    button?.focus({ preventScroll: true });
    if (back) button?.scrollIntoView?.({ block: "nearest" });
  } catch {
    fallback();
  }
}
