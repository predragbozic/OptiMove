import { escapeHtml } from './utils.js';
export const calculationErrors = {
  ratioOnAmount: 'Ratio is only for a calculated ratio. Choose another way to combine values.',
  aggregation_not_allowed: 'This metric cannot be totalled or averaged. Choose Ratio, Highest or Latest.',
  calculation_changed_in_period: 'The calculation changed during this period. Choose a shorter period.',
  calculationInputUnavailable: 'An input you cannot see is needed. Choose another metric.',
};
function calculationFormulaText(calculation) {
  if (!calculation) return '';
  const safe = value => typeof value === 'string' && !/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i.test(value) ? value : '';
  const names = (calculation.inputs ?? []).map(input => (safe(input.name) || safe(input.shortName)) ? (safe(input.name) || safe(input.shortName)) + (safe(input.unit) ? ' (' + safe(input.unit) + ')' : '') : 'an input you cannot see');
  const separator = calculation.kind === 'sum' ? ' + ' : calculation.kind === 'difference' ? ' − ' : ' ÷ ';
  return names.join(separator) + (names.length && calculation.kind === 'ratio' && calculation.scale === 100 ? ' × 100' : '');
}
export function renderCalculationFormula(metric) {
  if (!metric?.calculation) return '';
  const formula = calculationFormulaText(metric.calculation);
  return `<span class="tl-calculated-badge">Calculated</span>${formula ? `<details><summary>How it is calculated</summary><p>Current formula: ${escapeHtml(formula)}</p><p>Earlier sessions keep their saved calculation.</p></details>` : ''}`;
}
function briefMetricDescription(metric, label) {
  if (typeof metric?.description !== 'string') return '';
  const first = metric.description.trim().split(/\r?\n|(?<=[.!?])\s+(?=\p{Lu})/u)[0];
  if (!first) return '';
  const name = metric.label || label;
  const tail = first.toLowerCase().startsWith(name.toLowerCase()) ? first.slice(name.length) : null;
  const brief = tail === '' ? '' : tail?.match(/^\s*[:–—-]\s*(.*)$/u)?.[1] ?? first;
  return brief.trim();
}

export function renderTableMetricDetails(series, describe, showLegend) {
  const rows = new Map();
  let hasCalculatedMetric = false;
  let hasFormula = false;
  let hasDescription = false;
  for (const [index, entry] of series.entries()) {
    const { label: header, shortLabel, mobileLabel, unit, metric, icon } = describe(entry.definition, index);
    const label = metric?.label && !/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i.test(metric.label) ? metric.label : header;
    const alias = shortLabel || (header !== label ? header : null);
    const description = briefMetricDescription(metric, label);
    const formula = description ? '' : calculationFormulaText(metric?.calculation ?? entry.calculation);
    const coverage = renderRatioCoverage(entry, entry.definition.data_scope_level);
    hasCalculatedMetric ||= metric?.calculated === true;
    hasFormula ||= Boolean(formula);
    hasDescription ||= Boolean(description);
    const key = JSON.stringify([entry.definition.metric_definition_id ?? entry.definition.built_in_series_key ?? label, unit, alias]);
    if (!rows.has(key)) rows.set(key, { label, shortLabel: alias, mobileLabel, unit, description, icon, formulas: new Set(), coverage: new Set() });
    const row = rows.get(key);
    if (formula) row.formulas.add(formula);
    if (coverage) row.coverage.add(coverage);
  }
  if (!rows.size || (!showLegend && !hasCalculatedMetric && !hasFormula && !hasDescription && ![...rows.values()].some(row => row.coverage.size))) return '';
  const metrics = [...rows.values()].map(({ label, shortLabel, mobileLabel, unit, description, icon, formulas, coverage }) =>
    `<li><span class="tl-table-info-icon" aria-hidden="true">${icon ?? ''}</span><div>${mobileLabel ? `<span class="tl-table-mobile-heading"><strong>${escapeHtml(mobileLabel)}</strong>${mobileLabel === label ? "" : ` – ${escapeHtml(label)}`}</span><span class="tl-table-desktop-heading">` : ""}<strong>${escapeHtml(shortLabel || label)}</strong>${shortLabel && shortLabel !== label ? ` – ${escapeHtml(label)}` : ''}${mobileLabel ? "</span>" : ""}${unit && unit !== shortLabel && unit !== label ? ` · ${escapeHtml(unit)}` : ''}${description ? ` · ${escapeHtml(description)}` : ''}${[...formulas].map(formula => ` · ${escapeHtml(formula)}`).join('')}${[...coverage].join('')}</div></li>`).join('');
  const note = hasCalculatedMetric
    ? '<p>Older imports may need correction or re-import. Earlier results keep their saved calculation.</p>'
    : hasFormula ? '<p>Earlier results keep their saved calculation.</p>' : '';
  return `<ul class="tl-table-metric-details">${metrics}</ul>${note}`;
}

export function renderRatioCoverage(series, scope) {
  if (series.calculation?.kind !== 'ratio' || !series.coverage) return '';
  const noun = scope === 'component' ? 'drills' : 'sessions';
  const count = series.coverage.leftOutOccasions;
  return `${series.coverage.includedOccasions === 0 && !(series.current ?? series.data?.current ?? []).length ? `<p class="muted">No ${noun} with a value.</p>` : ''}${Number.isSafeInteger(count) && count > 0 ? `<p class="muted">${count} ${count === 1 ? noun.slice(0, -1) : noun} without a value</p>` : ''}`;
}
