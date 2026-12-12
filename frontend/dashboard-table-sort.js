const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export function tableCellValue(cell) {
  if (!cell) return null;
  const text = (cell.dataset.sortValue ?? cell.textContent).trim();
  if (!text || ["—", "Unavailable", "Conflict"].includes(text)) return null;
  const date = /^(\d{2})\.(\d{2})\.(\d{4})\.?$/.exec(text);
  if (date) return `${date[3]}-${date[2]}-${date[1]}`;
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : text;
}

export function compareCells(left, right, direction) {
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  const comparison = typeof left === "number" && typeof right === "number"
    ? left - right : collator.compare(String(left), String(right));
  return direction === "ascending" ? comparison : -comparison;
}

export function mountDashboardTableSorting(table) {
  const header = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!header || !table.tBodies.length) return () => {};
  const headers = [...header.cells].filter(cell => cell.colSpan === 1);
  const disposers = [];
  let active = null;
  let direction = "";
  for (const cell of headers) {
    const column = cell.cellIndex;
    const button = table.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "tl-table-sort-button";
    const label = cell.getAttribute("aria-label") || cell.textContent.trim();
    if (label) button.setAttribute("aria-label", label);
    button.append(...cell.childNodes);
    const indicator = table.ownerDocument.createElement("span");
    indicator.className = "tl-table-sort-indicator";
    indicator.setAttribute("aria-hidden", "true");
    button.append(indicator);
    cell.append(button);
    const sort = () => {
      const numeric = [...table.tBodies].some(body => [...body.rows].some(row =>
        !row.classList.contains("tl-table-summary-row") && typeof tableCellValue(row.cells[column]) === "number"));
      const next = active === cell ? direction === "ascending" ? "descending" : "ascending" : numeric ? "descending" : "ascending";
      active?.removeAttribute("aria-sort");
      cell.setAttribute("aria-sort", next);
      active = cell;
      direction = next;
      for (const body of table.tBodies) {
        const groups = [];
        let rows = [];
        let summaries = [];
        for (const row of body.rows) {
          if (row.classList.contains("tl-table-summary-row")) summaries.push(row);
          else {
            if (summaries.length) { groups.push({ rows, summaries }); rows = []; summaries = []; }
            rows.push(row);
          }
        }
        if (rows.length) groups.push({ rows, summaries });
        const compare = (a, b) => compareCells(tableCellValue(a.cells[column]), tableCellValue(b.cells[column]), next);
        if (groups.some(group => group.summaries.length)) {
          for (const group of groups) group.rows.sort(compare);
          groups.sort((a, b) => compare(a.rows[0], b.rows[0]));
          body.append(...groups.flatMap(group => [...group.rows, ...group.summaries]));
        } else {
          body.append(...groups.flatMap(group => group.rows).sort(compare));
        }
      }
    };
    button.addEventListener("click", sort);
    disposers.push(() => {
      button.removeEventListener("click", sort);
      indicator.remove();
      cell.append(...button.childNodes);
      button.remove();
      cell.removeAttribute("aria-sort");
    });
  }
  return () => disposers.forEach(dispose => dispose());
}
