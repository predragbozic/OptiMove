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
export function renderTableCalculations(series, describe, availabilityText) {
  const entries = [];
  let hasCalculatedMetric = false;
  let hasFormula = false;
  for (const entry of series) {
    const { label, metric } = describe(entry);
    const formula = calculationFormulaText(metric?.calculation ?? entry.calculation);
    const coverage = renderRatioCoverage(entry, entry.definition.data_scope_level);
    if (!formula && !coverage && !metric?.calculated) continue;
    hasCalculatedMetric ||= metric?.calculated === true;
    hasFormula ||= !!formula;
    const note = formula ? `<p>${escapeHtml(formula)}</p>` : !coverage ? '<p>Calculated from other metrics.</p>' : '';
    entries.push(`<dt>${escapeHtml(label)}</dt><dd>${note}${coverage}</dd>`);
  }
  if (!entries.length) return '';
  const availability = hasCalculatedMetric ? `<p>${escapeHtml(availabilityText)}</p>` : '';
  const formulaNote = hasFormula ? '<p>These are the current formulas. Earlier sessions keep their saved calculation.</p>' : '';
  return `<dl class="tl-table-calculations">${entries.join('')}</dl>${formulaNote}${availability}`;
}

export function renderRatioCoverage(series, scope) {
  if (series.calculation?.kind !== 'ratio' || !series.coverage) return '';
  const noun = scope === 'component' ? 'drills' : 'sessions';
  const count = series.coverage.leftOutOccasions;
  return `${series.coverage.includedOccasions === 0 && !(series.current ?? series.data?.current ?? []).length ? `<p class="muted">No ${noun} with a value.</p>` : ''}${Number.isSafeInteger(count) && count > 0 ? `<p class="muted">${count} ${count === 1 ? noun.slice(0, -1) : noun} without a value</p>` : ''}`;
}
