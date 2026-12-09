export function captureRecordedMetricsScroll(container) {
  const section = container.querySelector("[data-recorded-activity]");
  if (!section) return null;
  const table = section.querySelector("table");
  const header = table?.tHead;
  const pinned = header?.querySelector(".tl-sticky-col");
  const top = pinned?.getBoundingClientRect().bottom;
  const left = pinned?.getBoundingClientRect().right;
  const rows = [...section.querySelectorAll("[data-recorded-athlete]")];
  const columns = [...section.querySelectorAll("[data-recorded-column]")];
  const row = rows.find((item) => item.getBoundingClientRect().bottom > top + 1);
  const column = columns.find((item) => item.getBoundingClientRect().right > left + 1);
  return {
    ...section.dataset,
    scrollTop: container.scrollTop,
    scrollLeft: container.scrollLeft,
    athlete: row?.dataset.recordedAthlete,
    rowOffset: row ? row.getBoundingClientRect().top - top : 0,
    metric: column?.dataset.recordedColumn,
    columnOffset: column ? column.getBoundingClientRect().left - left : 0,
    atMetrics: Number.isFinite(top) && top <= container.getBoundingClientRect().top + header.offsetHeight
      + (section.querySelector(".tl-recorded-context")?.offsetHeight ?? 0) + 2,
  };
}

export function restoreRecordedMetricsScroll(container, saved) {
  const section = container.querySelector("[data-recorded-activity]");
  if (!section && !saved) return;
  if (!saved || !section || saved.recordedActivity !== section.dataset.recordedActivity
    || saved.recordedWorkspace !== section.dataset.recordedWorkspace) {
    container.scrollTop = 0;
    container.scrollLeft = 0;
    return;
  }

  container.scrollTop = saved.scrollTop;
  container.scrollLeft = saved.scrollLeft;
  if (saved.recordedPart === section.dataset.recordedPart) return;

  const header = section.querySelector("thead");
  const pinned = header?.querySelector(".tl-sticky-col");
  const row = [...section.querySelectorAll("[data-recorded-athlete]")]
    .find((item) => item.dataset.recordedAthlete === saved.athlete);
  const column = [...section.querySelectorAll("[data-recorded-column]")]
    .find((item) => item.dataset.recordedColumn === saved.metric);
  if (saved.atMetrics && row && pinned) {
    const viewportTop = container.getBoundingClientRect().top + container.clientTop;
    const toolbarHeight = section.querySelector(".tl-recorded-context")?.offsetHeight ?? 0;
    const unobscuredTop = viewportTop + toolbarHeight + pinned.offsetHeight;
    container.scrollTop += row.getBoundingClientRect().top - unobscuredTop - saved.rowOffset;
  }
  if (saved.scrollLeft > 0 && column && pinned) {
    container.scrollLeft += column.getBoundingClientRect().left - pinned.getBoundingClientRect().right - saved.columnOffset;
  }
}
