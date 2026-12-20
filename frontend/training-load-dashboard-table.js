import { dashboardReferenceLabel, renderRadarInfo } from './dashboard-radar-presentation.js';
import { tableTeamGameRadar } from './daily-report-team-radar.js';
import { renderComponentRadar, radarAxisPresentation, componentMetricKey } from './daily-report-component-radar.js';
import { FIXED_ZONE_TONES, fixedZonePercentRange } from "./fixed-reference-zones.js";
import { isZoneMarker, orderedBands, zoneSymbol } from "./table-reference-display.js";
import { escapeAttr, escapeHtml, formatDate } from "./utils.js";
import { sortAthletes } from "./athlete-list-tools.js";
import { renderTableMetricDetails } from "./training-load-calculation-view.js";

const uuid = /[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/i;
const mobileGpsLabels = new Map(Object.entries({
  duration: "Dur.", total_distance: "Dist.", distance_per_minute: "Dist./min",
  hmld_sum: "HMLD", high_metabolic_load_distance: "HMLD", sprint_distance: "Sprint",
  maximal_running_speed: "Max.", high_speed_running_distance: "HSR", high_speed_running: "HSR",
  exp_distance: "ExpDist", total_accelerations_decelerations: "ACC+DEC", total_burst_brakes: "B+B",
}));
const dateKey = /^\d{4}-\d{2}-\d{2}$/;
const conflictLabels = { conflict: "Conflict", unitConflict: "Unit conflict", typeConflict: "Type conflict", semanticConflict: "Semantic conflict" };

// Shared with the dashboard KPI. The table caps configured precision at two places.
export function formatDashboardValue(value, model) {
  if (Array.isArray(value)) return JSON.stringify(value);
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(model.config.effective.numberFormat.maximumFractionDigits);
  return String(value);
}

function tableNumberFormat(model) {
  const maximumFractionDigits = Math.min(2, model.config.effective.numberFormat.maximumFractionDigits);
  return { config: { effective: { numberFormat: { maximumFractionDigits } } } };
}

function metricCellText(row, mixed, format) {
  if (row?.status === "conflict") return row.reasons.map(reason => conflictLabels[reason]).filter(Boolean).join(" / ") || "Conflict";
  if (row?.status === "error") return "Unavailable";
  if (row?.status !== "value") return "—";
  if (mixed) return "Unit conflict";
  if (typeof row.value === "object" || uuid.test(String(row.value))) return "Unavailable";
  return formatDashboardValue(row.value, format);
}

const descriptionLabels = { athlete: "Athlete", position: "Position", date: "Date", week: "Week", activity: "Activity", type: "Activity type", team: "Team" };

export function platformDailyReportPositions(workspace, dashboard) {
  return workspace?.type === "platform" && dashboard?.name?.trim().toLowerCase() === "daily report";
}

export function tableDescriptionChoices(groupBy, dimensions, { position = false } = {}) {
  const choices = baseTableDescriptionChoices(groupBy, dimensions);
  return position && choices.includes("athlete") ? [...choices, "position"] : choices;
}

function baseTableDescriptionChoices(groupBy, dimensions) {
  if (dimensions?.length) return dimensions;
  if (groupBy === "session") return ["athlete", "activity", "date", "type", "team"];
  if (groupBy === "day") return ["athlete", "date"];
  if (groupBy === "week") return ["athlete", "week"];
  return groupBy === "athlete" || groupBy === "component" ? ["athlete"] : [];
}

export function defaultTableDescriptions(groupBy, dimensions) {
  return (dimensions ?? tableDescriptionChoices(groupBy).slice(0, groupBy === "session" ? 3 : 2)).map((key, position) => ({ key, position }));
}

export function tableDescriptionLabel(key) {
  return descriptionLabels[key];
}

export function normalizeTableDescriptions(descriptions, metricCount) {
  const order = Array(metricCount).fill(null);
  for (const { key, position } of descriptions.slice().sort((a, b) => a.position - b.position)) {
    order.splice(position, 0, key);
  }
  return order.flatMap((key, position) => key ? [{ key, position }] : []);
}

export function orderedTableEditorColumns(series, descriptions) {
  const columns = series.map(item=>({ item }));
  for(const {key,position} of normalizeTableDescriptions(descriptions,series.length))columns.splice(position,0,{key});
  return columns;
}

export const tableSummaryLabels = { sum: "Total", avg: "Average", min: "Minimum", max: "Maximum" };

// A saved preference always wins, including an explicit full cell.
export function workspaceZoneChips(presentation, workspace, dashboard) {
  const fromPlatform = dashboard?.owner_scope === "system" || dashboard?.linked_template === true;
  return presentation?.zoneChips ?? (!fromPlatform && ["club","club_view","team","team_view"].includes(workspace?.type));
}

export const tablePresentationDefaults = Object.freeze({
  names: true, icons: true, units: true, domains: true, categories: true, info: true, boracGameRadar: false,
  gameRadarOnly: false, gameRadarTotal: false, gameRadarTeamHistory: false, widgetHidden: false, componentRadar: false,
  freezeColumns: 1, freezeHeader: false, zoneChips: false,
});
export const tablePresentationLabels = Object.freeze({
  names: 'Variable names', icons: 'Icons', units: 'Units',
  domains: 'Domains', categories: 'Categories', info: 'Info & legend', boracGameRadar: 'Radar below the table',
  gameRadarOnly: 'Show only the radar in this widget', widgetHidden: 'Hide widget',
  componentRadar: 'Component intensity radar and averages',
});

function tableHeadingGroups(columns, field) {
  const groups = [];
  for (const column of columns) {
    const label = column[field] ?? '';
    const parent = field === 'category' ? column.domain : null;
    const previous = groups.at(-1);
    if (label && previous?.label === label && previous.parent === parent) previous.span++;
    else groups.push({ label, parent, span: 1 });
  }
  if (!groups.some(group => group.label)) return '';
  return '<tr class="tl-table-heading-groups">' + groups.map(({label,span}) =>
    `<th ${label?'scope="colgroup"':''} colspan="${span}">${escapeHtml(label)}</th>`).join('') + '</tr>';
}
export function wrapDashboardMetricTable(body, label = "Metric values", presentation = {}) {
  const { freezeColumns, freezeHeader, compactAthletes } = { ...tablePresentationDefaults, ...presentation };
  return `<div class="tl-dashboard-table-shell"${compactAthletes ? " data-compact-athletes" : ""} data-freeze-columns="${[0,1,2].includes(freezeColumns) ? freezeColumns : 1}"${freezeHeader ? ' data-freeze-header' : ''}><div class="tl-dashboard-table-scroll" data-dashboard-controls="table-scroll"></div><div class="tl-analysis-table-wrap" role="region" aria-label="${escapeAttr(label)}" tabindex="0">${body}</div></div>`;
}

export function renderDashboardTableInfo(content) {
  return content ? `<details class="tl-table-legend"><summary aria-label="Table info and legend">ⓘ Info</summary>${content}</details>` : "";
}

function renderBoracRadar(columns, rows, options) {
  const history = options.gameRadarTeamHistory;
  const total = options.gameRadarTotal && !history;
  const plot = tableTeamGameRadar(columns, rows, total ? 'total' : 'average', options.radarStyles, history);
  if (plot) {
    const { indicator, rich } = radarAxisPresentation(plot.axes.map(axis => axis.column), plot.option.radar.indicator[0].max, options);
    Object.assign(plot.option.radar, { indicator, axisName: { rich } });
  }
  const actual = total ? 'Team total' : history && plot?.historicalAxes ? 'Team load' : 'Team average';
  const values = plot?.axes.map(axis => `<tr><th scope="row">${escapeHtml(axis.name)}</th>
    <td>${axis.teamAverage.toFixed(1)} ${escapeHtml(axis.unit)}</td>
    <td>${Number(axis.gameReference.toFixed(2))} ${escapeHtml(axis.unit)}</td><td>${axis.percentage.toFixed(1)}%</td>
    ${history ? `<td>${axis.historyMatches ? `History · ${axis.historyMatches} matches` : 'Fixed game reference'}</td>` : ''}</tr>`).join('');
  return `<figure class="tl-analysis-plot tl-analysis-sizing-radar">
    <figcaption>${actual} vs. ${plot?.historicalAxes ? 'team match reference' : 'fixed game reference'} (100%)${plot ? ` · ${escapeHtml(dashboardReferenceLabel(plot.reference.table))} · v${escapeHtml(plot.reference.version)}` : ''}</figcaption>
    ${plot && history ? `<p class="muted">${plot.historicalAxes ? 'Historical volume axes use a 97-minute outfield-player equivalent. Other axes use the fixed reference.' : 'Team match history is unavailable for these metrics. Using the fixed game reference.'}</p>` : ''}
    ${plot && total ? '<p class="muted">The reference total scales with the number of players measured for each metric.</p>' : ''}
    ${plot ? `<optimove-dashboard-chart data-chart="${escapeAttr(JSON.stringify(plot))}">
      <div class="tl-analysis-echarts" aria-hidden="true"></div>
      <p class="muted tl-analysis-chart-failure" role="status" hidden>Chart unavailable. See comparison values.</p>
    </optimove-dashboard-chart>
    ${options.info ? renderRadarInfo(plot.axes.map(axis => axis.column)) : ""}
    <details><summary>Comparison values</summary><div class="tl-analysis-table-wrap"><table>
      <thead><tr><th>Metric</th><th>${actual}</th><th>Reference</th><th>%</th>${history ? '<th>Source</th>' : ''}</tr></thead>
      <tbody>${values}</tbody></table></div></details>`
    : '<p role="status">Choose one activity or one row per athlete and link at least three metrics to an overall game reference.</p>'}
  </figure>`;
}

export function metricSummary(column, cells, method) {
  const included = cells.filter(cell => cell?.status === 'value' && Number.isFinite(cell.value));
  if (column.mixed || !included.length) return null;
  const values = included.map(cell => cell.value);
  if (method === 'max' || method === 'min') return values.reduce((a,b) => Math[method](a,b));
  const rate = column.aggregation === 'ratio' || column.calculation?.kind === 'ratio' || /\/min$/i.test(column.unit);
  if (method === 'sum' && (rate || /^(km\/h|m\/s|mph|kph|kmh|%)$/i.test(column.unit)
    || ['maximal_running_speed','speed_max','max_speed'].includes(column.metric?.key))) return null;
  if (rate) {
    // Self reports expose only the result for the visible table, never its hidden inputs.
    if (Number.isFinite(column.rateMean)) return column.rateMean;
    let amount = 0, weight = 0;
    for (const {raw} of included) {
      if (!Number.isFinite(raw?.numerator) || !Number.isFinite(raw.denominator) || raw.denominator <= 0) continue;
      amount += raw.numerator;
      weight += raw.denominator;
    }
    const mean = amount * (column.calculation?.scale ?? 1) / weight;
    return weight > 0 && Number.isFinite(weight) && Number.isFinite(mean) ? mean : null;
  }
  const total = values.reduce((sum,value) => sum + value,0);
  return Number.isFinite(total) ? method === 'avg' ? total / values.length : total : null;
}

export function renderConfiguredDashboardTable(model, athletes, descriptions, describeSeries, { dimensions, summaries, presentation, historyRule, athletePositions, components = [] } = {}) {
  if (model.series.some(series => series.definition.analytical_aggregation === "none")) return null;
  const names = new Map(athletes.map(({ id, name }) => [String(id).toLowerCase(), name]));
  const rows = new Map();
  const columns = model.series.map((series, index) => {
    const units = new Set();
    for (const row of series.current) {
      const { athleteId, bucketKey, unit } = row.identity;
      const key = JSON.stringify([athleteId, bucketKey]);
      if (!rows.has(key)) rows.set(key, { athleteId, bucketKey, activity: null, cells: [] });
      const entry = rows.get(key);
      if (row.raw?.activity) entry.activity = row.raw.activity;
      if (row.raw?.tableLabels) entry.tableLabels = row.raw.tableLabels;
      if (entry.cells[index]) {
        const prior = entry.cells[index];
        entry.cells[index] = { ...prior, status: "conflict", reasons: [...new Set([...prior.reasons, ...row.reasons, prior.identity.unit === unit ? "conflict" : "unitConflict"])] };
      } else entry.cells[index] = row;
      if (row.status === "value") units.add(unit ?? null);
    }
    const { label, shortLabel, icon, unit, domain, category, metric } = describeSeries(series.definition);
    const {metric_definition_id, built_in_series_key} = series.definition;
    const binding = metric_definition_id || (built_in_series_key ? componentMetricKey({kind:'builtin',key:built_in_series_key}) : null);
    return { index, binding, calculation: series.calculation, rateMean: series.rateMean, label: uuid.test(label) ? "Metric" : label, shortLabel: shortLabel && !uuid.test(shortLabel) ? shortLabel : null, icon, domain, category, metric, unit: units.size === 1 ? [...units][0] : units.size === 0 ? unit : null, mixed: units.size > 1, status: series.status, aggregation: series.definition.analytical_aggregation };
  });
  const options = { ...tablePresentationDefaults, ...presentation };
  const symbols = isZoneMarker(options.zoneMarker);
  if (options.componentRadar) return model.groupBy === 'component'
    ? renderComponentRadar(columns, [...rows.values()], components, options, wrapDashboardMetricTable)
    : '<p class="muted">Set the rows to Athlete and segment to compare component intensities.</p>';
  if (options.gameRadarOnly) return renderBoracRadar(columns, [...rows.values()], options);
  const compactAthletes = descriptions.some(column => column.key === "athlete" && column.position === 0)
    && columns.some(column => column.metric?.key !== "duration" && mobileGpsLabels.has(column.metric?.key));
  const metricDetails = renderTableMetricDetails(model.series, (_, index) => {
    const { label, shortLabel, unit, metric, icon } = columns[index];
    return { label, shortLabel, unit: uuid.test(unit ?? "") ? null : unit, metric, icon,
      mobileLabel: compactAthletes ? mobileGpsLabels.get(metric?.key) : null };
  }, options.info && rows.size > 0);
  if (!rows.size) return renderDashboardTableInfo(metricDetails) + (model.series.some(series => series.status === "error") ? '<p role="status">Metric data could not be loaded.</p>' : '<p class="muted">No data for this period.</p>');
  for (const { key, position } of descriptions.slice().sort((a, b) => a.position - b.position)) {
    if (tableDescriptionChoices(model.groupBy, dimensions, { position: Boolean(athletePositions) }).includes(key)) {
      columns.splice(position, 0, { key, label: tableDescriptionLabel(key) });
    }
  }
  const format = tableNumberFormat(model);
  const text = (row, column) => {
    if (!column.key) return column.status === "ready" ? metricCellText(row.cells[column.index], column.mixed, format) : "Unavailable";
    const activity = row.activity;
    const date = model.groupBy === "day" ? row.bucketKey : activity?.date;
    const values = {
      athlete: names.get(String(row.athleteId).toLowerCase()),
      position: athletePositions?.[row.athleteId],
      date: dateKey.test(date ?? "") ? formatDate(date) : null,
      week: dateKey.test(row.bucketKey ?? "") ? formatDate(row.bucketKey) : null,
      activity: activity?.name,
      type: activity?.type?.replaceAll("_", " "),
      team: activity?.team,
    };
    const custom = row.tableLabels?.[column.key];
    const value = dimensions && !["athlete", "position"].includes(column.key)
      ? (["date","week"].includes(column.key) && dateKey.test(custom ?? "") ? formatDate(custom) : custom?.replaceAll?.("_", " "))
      : values[column.key];
    return value && !uuid.test(value) ? value : "—";
  };
  const sorted = options.dateActions ? [...rows.values()] : [...rows.values()].sort((a, b) => text(a, { key: "athlete" }).localeCompare(text(b, { key: "athlete" }))
    || String(a.activity?.date ?? a.bucketKey).localeCompare(String(b.activity?.date ?? b.bucketKey)));
  const summaryRows = (items, methods, scope) => (methods ?? []).filter(method => Object.hasOwn(tableSummaryLabels, method)).map(method => {
    const label = escapeHtml(scope + " · " + tableSummaryLabels[method]);
    const cells = columns.filter(column => !column.key).map(column => {
      const value = metricSummary(column,items.map(row => row.cells[column.index]),method);
      return [column.index, escapeHtml(value == null ? '—' : formatDashboardValue(value,format))];
    });
    const byIndex = new Map(cells);
    const labelIndex = columns.findIndex(column => column.key);
    return '<tr class="tl-table-summary-row">' + columns.map((column, index) => column.key
      ? (index === labelIndex ? '<th scope="row">' + label + '</th>' : '<td></td>')
      : '<td class="tl-configured-metric-cell">' + (labelIndex < 0 && index === 0 ? '<strong>' + label + '</strong> ' : '') + byIndex.get(column.index) + '</td>').join("") + '</tr>';
  }).join("");
  const athleteRows = new Map();
  for (const row of sorted) {
    const key = row.athleteId;
    if (!athleteRows.has(key)) athleteRows.set(key, []);
    athleteRows.get(key).push(row);
  }
  const historyDetails = new Map();
  const historySources = { athleteHistory: 0, ...(options.dateActions ? { byPosition: 0 } : {}), fixedFallback: 0, unavailable: 0 };
  const historySourceLabels = {
    athleteHistory: 'Athlete history',
    byPosition: 'Game reference by position',
    fixedFallback: 'Fixed game reference',
    unavailable: 'No comparison',
  };
  const body = [...athleteRows].map(([id, items]) =>
    items.map(row => '<tr>' + columns.map(column => {
      const rawValue = text(row, column);
      const value = escapeHtml(rawValue);
      const dateColumn = ["date", "week"].includes(column.key);
      const measurement = row.cells[column.index]?.value;
      const sortValue = dateColumn && rawValue !== "—"
        ? row.tableLabels?.[column.key] ?? row.activity?.date ?? row.bucketKey
        : !column.key && row.cells[column.index]?.status !== "value" ? ""
        : typeof measurement === "number" && !column.mixed && rawValue !== "—" ? measurement : rawValue;
      const sortAttr = ` data-sort-value="${escapeAttr(sortValue)}"`;
      if (options.dateActions && column.key === "date") {
        return `<td${sortAttr}><button type="button" class="plain-button compact-button" data-report-date="${escapeAttr(row.bucketKey)}">${value}</button></td>`;
      }
      if (column.key) return column.key === "athlete" ? '<td class="tl-configured-athlete-cell">' + value + '</td>'
        : '<td' + (dateColumn ? sortAttr : '') + '>' + value + '</td>';
      const reference = !column.key && !column.mixed && row.cells[column.index]?.raw?.fixedReference;
      const tone = FIXED_ZONE_TONES.includes(reference?.zone?.tone) ? reference.zone.tone : "neutral";
      const matched = column.status === "ready" && row.cells[column.index]?.status === "value"
        && reference?.status === "matched" && tone !== "neutral" && Number.isFinite(measurement);
      let cell;
      if (symbols) {
        const zone = reference?.zone;
        const bands = zone && reference.status === "matched" && Array.isArray(reference.bands)
          && column.status === "ready" && row.cells[column.index]?.status === "value" && Number.isFinite(measurement)
          ? orderedBands(reference.bands) : [];
        const rank = bands.findIndex(b => b.lower === zone.lower && b.upper === zone.upper);
        const marker = zoneSymbol(options.zoneMarker, rank, bands.length);
        const label = marker ? escapeAttr(zone.label) : "";
        cell = `<td class="tl-configured-metric-cell"${sortAttr}>${marker
          ? `<span class="tl-zone-reading" title="${label}" role="img" aria-label="${escapeAttr(rawValue)} · ${label}">${marker}${value}</span>`
          : value}</td>`;
      } else cell = options.zoneChips && matched
        ? `<td class="tl-configured-metric-cell tl-zone-badge-cell"${sortAttr}><span class="athlete-report-zone-value" data-tone="${tone}" title="${escapeAttr(reference.zone.label??'')}">${value}</span></td>`
        : `<td class="tl-fixed-criteria-cell tl-configured-metric-cell"${sortAttr} data-tone="${matched?tone:'neutral'}">${value}</td>`;
      if (options.info && options.dateActions && column.status === 'ready' && !column.mixed
          && row.cells[column.index]?.status === 'value' && Number.isFinite(measurement)) {
        const source = reference?.status === 'matched' ? reference.source : null;
        if (source === 'history') {
          historySources.athleteHistory++;
          if (!historyDetails.has(row)) historyDetails.set(row, {context:text(row,{key:'date'}),metrics:[]});
          historyDetails.get(row).metrics.push('<p>'+escapeHtml(column.label)+' · '+escapeHtml(formatDashboardValue(reference.baseline,format))+' '+escapeHtml(column.unit ?? '')+'</p>');
        } else if (source === 'fixed') historySources[reference.byPosition === true ? 'byPosition' : 'fixedFallback']++;
        else historySources.unavailable++;
      }
      if (reference?.history) {
        if (!options.info) return cell;
        const {history}=reference;
        const source = Object.hasOwn(historySources, history.source) ? history.source : 'unavailable';
        historySources[source] += 1;
        if (source !== 'athleteHistory') return cell;
        const measurement=(number,unit)=>`${escapeHtml(formatDashboardValue(number,format))} ${unit}`;
        const sessions=history.included.map(session=>`<li>${escapeHtml(session.date)} · ${escapeHtml(session.name??session.activityType)}${session.matchCycle?` · ${escapeHtml(session.matchCycle.day.replace('-','−'))} · ${session.matchCycle.length===null?'unknown cycle length':escapeHtml(session.matchCycle.length)+' days'}`:''} · ${measurement(session.minutes,'min')} · ${measurement(session.value??session.distance,session.unit??'m')}</li>`).join('');
        const sample=`${history.included.length} of ${history.required} required sessions`;
        const target=`Target ${measurement(history.target,history.unit??'m')}${Number.isFinite(history.metersPerMinute)?' · '+measurement(history.metersPerMinute,'m/min'):''}`;
        const context = [text(row, { key: 'athlete' }), row.activity?.date ?? row.bucketKey, row.activity?.name]
          .filter(part => part && part !== '—' && !uuid.test(part)).join(' · ');
        if (!historyDetails.has(row)) historyDetails.set(row, { context, metrics: [] });
        historyDetails.get(row).metrics.push(`<details><summary>${escapeHtml(column.shortLabel ?? column.label)}</summary>
          <p>${escapeHtml(reference.zone?.label ?? '')} ${target}</p><p>${sample}</p>${sessions ? `<ul>${sessions}</ul>` : ''}</details>`);
        return cell;
      }
      if (reference?.status !== 'matched') return '<td class="tl-configured-metric-cell"' + sortAttr + '>' + value + '</td>';
      return cell;
    }).join('') + '</tr>').join('')
    + (id ? summaryRows(items, summaries?.athlete, text(items[0], { key: "athlete" })) : "")).join("");
  const totals = summaryRows(sorted, summaries?.table, "Whole table");
  const legendGroups = new Map();
  if (options.info) for (const row of sorted) for (const column of columns) {
    const ref = !column.key && !column.mixed && row.cells[column.index]?.raw?.fixedReference;
    if (!ref?.bands?.length || ref.history?.source === 'unavailable') continue;
    const bands = orderedBands(ref.bands)
      .map(({ label, tone, lower, upper, lowerInclusive, upperInclusive }) => ({ label, tone, lower, upper, lowerInclusive, upperInclusive }));
    const key = JSON.stringify([ref.table, ref.version, bands]);
    if (!legendGroups.has(key)) legendGroups.set(key, { table: ref.table, bands, sources: new Set() });
    legendGroups.get(key).sources.add(ref.history?.source ?? 'fixed');
  }
  const loadLegend = [...legendGroups.values()].map(({ table, bands, sources }) => `
    <section class="tl-game-load-legend" aria-label="Load zones">
      <strong>Load zones · ${escapeHtml(dashboardReferenceLabel(table))}</strong>
      ${symbols ? '<p>Symbols show reference zones from lowest to highest.</p>' : options.dateActions ? '<p>Color shows the comparison zone. Unmarked values have no matching zone.</p>' : ''}
      ${!options.dateActions && sources.has('fixed') ? '<p>Uses the player’s position when available.</p>' : ''}
      <ul>${bands.map((band, index) => `
        <li>${symbols ? zoneSymbol(options.zoneMarker, index, bands.length)
          : `<span class="${options.zoneChips ? 'athlete-report-zone-swatch' : 'tl-fixed-criteria-cell'} tl-game-load-swatch" data-tone="${FIXED_ZONE_TONES.includes(band.tone) ? band.tone : 'neutral'}" aria-hidden="true"></span>`}<span>${escapeHtml(band.label)}</span><span>${escapeHtml(fixedZonePercentRange(band))}</span></li>`).join('')}</ul>
    </section>`).join('');
  const historySummary = Object.entries(historySources).filter(([, count]) => count > 0)
    .map(([source, count]) => `${historySourceLabels[source]}: ${count} ${count === 1 ? 'value' : 'values'}`).join(' · ');
  const historyGroups = [...historyDetails.values()].map(({ context, metrics }) =>
    `<details><summary>${escapeHtml(context || 'Athlete')} · ${metrics.length} ${metrics.length === 1 ? 'metric' : 'metrics'}</summary>${metrics.join('')}</details>`).join('');
  const legend = options.info ? `
    ${historySummary ? `<p class="tl-table-history-summary"><strong>Compared with</strong> · ${historySummary}</p>` : ''}
    ${loadLegend}
    ${historyGroups ? `<details class="tl-table-history"><summary>Athlete history details</summary>${historyRule ?? ''}${historyGroups}</details>` : ''}` : '';
  const headings = (options.domains ? tableHeadingGroups(columns, 'domain') : '')
    + (options.categories ? tableHeadingGroups(columns, 'category') : '');
  const info = historySummary && metricDetails
    ? legend + `<details class="tl-table-history"><summary>Metrics and units</summary>${metricDetails}</details>`
    : metricDetails + legend;
  return renderDashboardTableInfo(info) + wrapDashboardMetricTable('<table class="tl-analysis-table tl-analysis-pivot-table tl-configured-dashboard-table"><caption>Current period values</caption><thead>' + headings + '<tr>'
    + columns.map(({ key, label, shortLabel, icon, unit, metric }) => {
      const showName = key || options.names || !icon || !options.icons;
      const unitText = options.units && unit && unit !== (shortLabel || label) && !uuid.test(unit) ? ` (${unit})` : "";
      const cellClass = key === "athlete" ? ' class="tl-configured-athlete-cell"' : !key ? ' class="tl-configured-metric-cell"' : "";
      const iconOnlyClass = !showName ? ' data-icon-only' : "";
      const caption = options.icons ? (icon || '') : '';
      const desktop = caption + (showName ? escapeHtml(shortLabel || label) : '') + escapeHtml(unitText);
      const mobile = compactAthletes && !key ? mobileGpsLabels.get(metric?.key) || shortLabel || label : null;
      const accessibleName = mobile ? (metric?.label || label) + unitText
        : shortLabel ? `${shortLabel} – ${label}${unitText}` : label;
      const heading = mobile
        ? `<span class="tl-table-desktop-heading">${desktop}</span><span class="tl-table-mobile-heading">
           <span class="tl-table-mobile-label">${caption}${showName ? escapeHtml(mobile) : ""}</span>
           ${options.units && unit && !uuid.test(unit) ? `<small>${escapeHtml(unit)}</small>` : ""}</span>`
        : desktop;
      return `<th scope="col"${cellClass}${iconOnlyClass}${showName && !shortLabel && !mobile ? '' : ` aria-label="${escapeAttr(accessibleName)}"`}>${heading}</th>`;
    }).join('')
    + '</tr></thead><tbody>' + body + '</tbody>' + (totals ? '<tfoot>' + totals + '</tfoot>' : '') + '</table>', "Metric values", { ...options, compactAthletes }) + (options.boracGameRadar ? renderBoracRadar(columns, sorted, options) : '');
}

export function renderDashboardPivotTable(model, athletes, describeSeries) {
  if (!["day", "athlete"].includes(model.groupBy) || model.series.length < 2) return null;
  const names = new Map(athletes.map(({ id, name }) => [String(id).toLowerCase(), name]));
  const rows = new Map();
  const columns = [];
  for (const [index, series] of model.series.entries()) {
    if (series.status !== "ready" || series.definition.analytical_aggregation === "none") return null;
    const units = new Set();
    for (const row of series.current) {
      const { athleteId, bucketKey, unit } = row.identity;
      const isDay = model.groupBy === "day";
      const id = athleteId ?? (!isDay && uuid.test(bucketKey ?? "") ? bucketKey : null);
      const date = isDay ? bucketKey : "";
      if ((isDay && !dateKey.test(date ?? "")) || (!isDay && !id)
        || (row.status === "value" && typeof row.value === "object")) return null;
      const normalizedId = id ? String(id).toLowerCase() : "";
      const key = JSON.stringify([normalizedId, date]);
      if (!rows.has(key)) {
        const name = names.get(normalizedId);
        rows.set(key, { id, name: id ? (name && !uuid.test(name) ? name : "Athlete name unavailable") : "", date, cells: [] });
      }
      const entry = rows.get(key);
      if (entry.cells[index]) return null;
      entry.cells[index] = row;
      if (row.status === "value") units.add(unit || null);
    }
    const { label, icon = "", unit = null } = describeSeries(series.definition);
    columns.push({ label: uuid.test(label) ? "Metric" : label, icon, unit: units.size === 1 ? [...units][0] : units.size === 0 ? unit : null, mixed: units.size > 1 });
  }

  if (!rows.size) return '<p class="muted">No data for this period.</p>';
  const sorted = sortAthletes([...rows.values()].sort((a, b) => a.date.localeCompare(b.date)));
  const showAthlete = sorted.some(row => row.id);
  const showDate = model.groupBy === "day";
  const format = tableNumberFormat(model);
  return wrapDashboardMetricTable(`
    ${columns.some(column => column.mixed) ? '<p role="status">Values use different or unknown units. Choose one unit to compare them.</p>' : ''}
    <table class="tl-analysis-table tl-analysis-pivot-table"><caption>Current period values</caption>
      <thead><tr>${showAthlete ? '<th scope="col" class="tl-editor-athlete-cell">Athlete</th>' : ''}${showDate ? '<th scope="col">Date</th>' : ''}${columns.map(({ label, icon, unit }) => `<th scope="col" class="tl-dashboard-value-cell">${icon}${escapeHtml(label)}${unit && !uuid.test(unit) ? ` (${escapeHtml(unit)})` : ''}</th>`).join("")}</tr></thead>
      <tbody>${sorted.map(({ name, date, cells }) => `<tr>${showAthlete ? `<td class="tl-editor-athlete-cell">${escapeHtml(name || "—")}</td>` : ''}${showDate ? `<td>${escapeHtml(formatDate(date))}</td>` : ''}${columns.map((column, index) => `<td class="tl-dashboard-value-cell">${escapeHtml(metricCellText(cells[index], column.mixed, format))}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>
  `);
}

export function renderDashboardMetricTable(model, athletes = [], label = "Metric") {
  const series = model.series[0];
  if (!series || series.status !== "ready" || !series.current.length) return '<p class="muted">No data for this period.</p>';
  const names = new Map(athletes.map(({ id, name }) => [String(id).toLowerCase(), name]));
  const rowsByBucket = new Map();
  for (const row of series.current) {
    const { athleteId, bucketKey } = row.identity;
    const id = athleteId ?? (uuid.test(bucketKey ?? "") && model.groupBy === "athlete" ? bucketKey : null);
    const name = names.get(String(id).toLowerCase());
    const date = dateKey.test(bucketKey ?? "") ? bucketKey : "";
    const key = JSON.stringify([id, date, ...(series.definition.analytical_aggregation === "none" ? [row.rowIndex] : [])]);
    const existing = rowsByBucket.get(key);
    if (existing) {
      const reason = existing.row.identity.unit !== row.identity.unit ? "unitConflict" : "conflict";
      existing.row = { ...existing.row, status: "conflict", reasons: [...new Set([...existing.row.reasons, ...row.reasons, reason])] };
    } else {
      rowsByBucket.set(key, { row, id, name: id ? (name && !uuid.test(name) ? name : "Athlete name unavailable") : "", date });
    }
  }
  const rows = [...rowsByBucket.values()];
  // Preorder dates because the roster sort is stable for the same athlete.
  const sorted = sortAthletes(rows.sort((a, b) => a.date.localeCompare(b.date)));
  const showAthlete = sorted.some(({ id }) => id);
  const showDate = sorted.some(({ date }) => date);
  const units = new Set(series.current.filter(row => row.status === "value").map(row => row.identity.unit || null));
  const unit = units.size === 1 ? [...units][0] : null;
  const mixed = units.size > 1;
  const format = tableNumberFormat(model);
  const safeLabel = uuid.test(label) ? "Metric" : label;
  return wrapDashboardMetricTable(`
    ${mixed ? '<p role="status">Values use different or unknown units. Choose one unit to compare them.</p>' : ''}
    <table class="tl-analysis-table"><caption>Current period values</caption>
      <thead><tr>${showAthlete ? '<th scope="col">Athlete</th>' : ''}${showDate ? '<th scope="col">Date</th>' : ''}<th scope="col">${escapeHtml(safeLabel)}${unit && !uuid.test(unit) ? ` (${escapeHtml(unit)})` : ''}</th></tr></thead>
      <tbody>${sorted.map(({ row, name, date }) => `<tr>${showAthlete ? `<td>${escapeHtml(name || "—")}</td>` : ''}${showDate ? `<td>${date ? escapeHtml(formatDate(date)) : "—"}</td>` : ''}<td>${escapeHtml(metricCellText(row, mixed, format))}</td></tr>`).join("")}</tbody>
    </table>
  `);
}
