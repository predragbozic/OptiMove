import { validRadarStyle, validRadarStyleKey } from './dashboard-radar-style.js';
import { renderMetricIconHtml } from './icon-render.js';
import { escapeHtml } from './utils.js';

const colors = ['#bb591d', '#08766d', '#8743a4', '#a52955', '#515c2e', '#9e4a00'];
const axisIcons = {
  distance_per_minute: 'icon:route',
  hmld_per_minute: 'icon:speed-dial',
  sprint_distance_per_minute: 'icon:sprint-start',
  explosive_distance_per_minute: 'icon:explosive-burst',
  total_acc_dec_per_minute: 'icon:wind',
  total_burst_brake_per_minute: 'icon:flame',
  maximal_running_speed: 'icon:speed',
};
export const radarMetricIcon = column => axisIcons[column.metric?.key] ?? column.metric?.iconUrl;

export function dashboardReferenceLabel(name) {
  return String(name ?? '').replace(/\s*[· ]?\s*\(linked [\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\)$/i, '');
}

export function radarSeriesData(reference, measurements, styles) {
  const usedNames = new Set();
  return [reference, ...measurements].map((item, index) => {
    const style = validRadarStyleKey(item.styleKey) && validRadarStyle(styles?.[item.styleKey]) ? styles[item.styleKey] : null;
    const color = style?.color ?? (index === 0 ? '#3566bd' : colors[(index - 1) % colors.length]);
    const lineStyle = style?.lineStyle ?? (index === 0 ? 'dashed' : 'solid');
    let name = item.name;
    for (let count = 2; usedNames.has(name); count++) name = item.name + ' (' + count + ')';
    usedNames.add(name);
    return { ...item, name, itemStyle: { color }, lineStyle: { color, width: 2, type: lineStyle } };
  });
}

export function radarAxisFullName(column) {
  return column.metric?.label || column.label;
}

export function radarTooltipHtml(labels, entry, precision) {
  const values = entry?.data?.value ?? entry?.value;
  if (!Array.isArray(values)) return '';
  const name = entry?.name ?? entry?.data?.name ?? '';
  return `<div class="tl-radar-tooltip"><strong>${escapeHtml(String(name))}</strong>${labels.map((label, index) => {
    const value = values[index];
    const percent = Number.isFinite(value) ? String(Number.isInteger(value) ? value : value.toFixed(precision)) + '%' : '—';
    return `<div class="tl-radar-tooltip-value"><span>${escapeHtml(label)}</span><b>${percent}</b></div>`;
  }).join('')}</div>`;
}

export function renderRadarInfo(columns) {
  return `<details class="tl-radar-info"><summary aria-label="Radar info">ⓘ Info</summary>
    <p>100% is the game reference. Each point shows a measured value as a percentage of that reference.</p>
    <ul>${columns.map(column => {
      const name = radarAxisFullName(column);
      const fallback = `<span class="tl-metric-icon-fallback" aria-hidden="true">${escapeHtml(name[0] || "?")}</span>`;
      return `<li>${renderMetricIconHtml(radarMetricIcon(column),{className:'tl-metric-icon',fallback})}<span><strong>${escapeHtml(name)}</strong>${column.unit ? ` <small>· ${escapeHtml(column.unit)}</small>` : ''}</span></li>`;
    }).join('')}</ul>
  </details>`;
}
