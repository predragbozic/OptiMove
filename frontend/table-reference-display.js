// Legacy tables use the boolean zoneChips. A symbol is a separate, exclusive
// presentation of the same reference result, never another calculation.
export const referenceDisplays = [
  ["cell", "Full cell"], ["badge", "Value badge"], ["arrows", "Arrows"], ["icons", "Icons"],
];

export function isZoneMarker(mode) {
  return mode === "arrows" || mode === "icons";
}

export function validZoneDisplay(options) {
  return !Object.hasOwn(options, "zoneMarker") ||
    (isZoneMarker(options.zoneMarker) && !Object.hasOwn(options, "zoneChips"));
}

export function referenceDisplay(options, badgeDefault) {
  return isZoneMarker(options?.zoneMarker) ? options.zoneMarker :
    (options?.zoneChips ?? badgeDefault) ? "badge" : "cell";
}

export function setReferenceDisplay(options, mode, badgeDefault) {
  const next = { ...options };
  delete next.zoneChips;
  delete next.zoneMarker;
  if (isZoneMarker(mode)) next.zoneMarker = mode;
  else if (mode === "badge" || badgeDefault) next.zoneChips = mode === "badge";
  return next;
}

// Intervals may arrive in any order. Put an exact cut point before the
// interval starting just above it. Never rank by colour or translated label.
export function orderedBands(bands) {
  return [...bands].sort((a,b) => (a.lower ?? -Infinity) - (b.lower ?? -Infinity)
    || (a.upper ?? Infinity) - (b.upper ?? Infinity));
}

const arrows = {
  1: [0], 2: [-2,2], 3: [-2,0,2], 4: [-2,-1,1,2],
  5: [-2,-1,0,1,2], 6: [-3,-2,-1,1,2,3],
};

// Return only static shapes and numeric coordinates for both widget editors,
// the table, its legend and the print view.
export function zoneSymbol(mode, index, count) {
  if (!isZoneMarker(mode) || !Number.isInteger(index) || !Number.isInteger(count)
    || index < 0 || index >= count || count > 20) return "";
  const level = index + 1;
  const path = mode === "icons" ? Array.from({length: Math.min(count, 6)}, (_, i) => {
    const x = 2 + i * 16 / Math.max(1, Math.min(6,count) - 1);
    const height = 3 + i * 2.4;
    const on = i < (count > 6 ? Math.ceil(6 * level / count) : level);
    return `<path d="M${count === 1 ? 10 : x} 17v-${height}" opacity="${on ? 1 : 0.18}"/>`;
  }).join("") : arrowPath(arrows[count]?.[index] ?? Math.sign(2 * index + 1 - count) * 2);
  const rank = count > 6 ? `<span class="tl-zone-rank">${level}</span>` : "";
  return `<span class="tl-zone-symbol" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">${path}</svg>${rank}</span>`;
}

function arrowPath(direction) {
  if (!direction) return '<circle cx="10" cy="10" r="3" fill="currentColor"/>';
  const angle = Math.abs(direction) === 1 ? (direction > 0 ? 45 : 135) : direction > 0 ? 0 : 180;
  const extra = Math.abs(direction) === 3 ? " M4 14l6-6 6 6" : "";
  return `<path transform="rotate(${angle} 10 10)" d="M10 17V3 M4 9l6-6 6 6${extra}"/>`;
}
