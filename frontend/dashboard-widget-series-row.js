import { escapeAttr, escapeHtml } from './utils.js';
import { renderMetricIconHtml } from './icon-render.js';

// Both editors use the same metric list. Only the staff dashboard binds its global actions.
export function renderWidgetSeriesRow({item,metric,label,table,entry,saving,off,index,count,subtitle,local=false}) {
  const action=local?'data-widget-command':'data-action';
  const itemKey = `data-series-key="${escapeAttr(item.key)}"`;
  return `<div class="tl-editor-variable-row" ${table ? `data-table-metric-column="${escapeAttr(item.key)}"` : ""}>
    ${table&&!local ? `<span class="tl-table-metric-grip" draggable="${!saving&&!local}" data-table-metric-move="${escapeAttr(item.key)}" aria-hidden="true">⠿</span>` : ""}
    <button type="button" class="tl-analysis-series-row ${entry?.key === item.key ? "is-active" : ""}" aria-pressed="${entry?.key === item.key}" ${action}="training-load-analysis-select-series" ${itemKey} ${off}>
      ${renderMetricIconHtml(metric?.iconUrl, { fallback: `<span class="tl-metric-icon-fallback" aria-hidden="true">${escapeHtml(metric?.icon || label[0] || "?")}</span>` })}
      <span><strong>${escapeHtml(label)}</strong><small>${escapeHtml(subtitle)}</small></span>
    </button>
    <button type="button" class="plain-button icon-button" ${action}="training-load-analysis-series-up" ${itemKey} aria-label="Move up: ${escapeAttr(label)}" ${saving || index === 0 ? "disabled" : ""}>&uarr;</button>
    <button type="button" class="plain-button icon-button" ${action}="training-load-analysis-series-down" ${itemKey} aria-label="Move down: ${escapeAttr(label)}" ${saving || index === count - 1 ? "disabled" : ""}>&darr;</button>
    <button type="button" class="plain-button icon-button tl-editor-remove-variable" ${action}="training-load-analysis-delete-series" ${itemKey} aria-label="Remove variable: ${escapeAttr(label)}" title="Remove variable" ${off}>&times;</button>
  </div>`;

}
