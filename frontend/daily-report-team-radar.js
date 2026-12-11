import { radarAxisFullName, radarSeriesData } from './dashboard-radar-presentation.js';

export function supportsTeamMatchHistory(widget) {
  const presentation = widget.display_config?.tablePresentation;
  return widget.widget_type === 'table' && presentation?.gameRadarOnly && !presentation.componentRadar;
}

export function teamGameRadarModel(metrics, mode = 'average', styles) {
  const actualLabel = mode === 'history' ? 'Team load' : mode === 'total' ? 'Team total' : 'Team average';
  const referenceLabel = mode === 'history' ? 'Team match reference (100%)' : 'Fixed game reference (100%)';
  const axes = metrics.flatMap(({ label, unit, referenceUnit, teamAverage, gameReference, column, historyMatches }) => {
    const name = label;
    if (!name || !unit || unit !== referenceUnit || !Number.isFinite(teamAverage) || teamAverage < 0
      || !Number.isFinite(gameReference) || gameReference <= 0) return [];
    const percentage = teamAverage / gameReference * 100;
    return Number.isFinite(percentage) ? [{ name, percentage, teamAverage, gameReference, unit, ...(column ? { column } : {}), ...(historyMatches ? { historyMatches } : {}) }] : [];
  });
  if (axes.length < 3) return null;

  const max = Math.ceil(Math.max(100, ...axes.map(axis => axis.percentage)) / 25) * 25;
  const series = radarSeriesData(
    { name: referenceLabel, styleKey:'reference', value: axes.map(() => 100), symbol: 'none' },
    [{ name: actualLabel, styleKey:'team', value: axes.map(axis => axis.percentage), areaStyle: { opacity: 0.12 } }],styles,
  );
  return {
    axes,
    precision: 1,
    radarLegend: true,
    radarTooltipLabels: axes.map(axis => axis.column ? radarAxisFullName(axis.column) : axis.name),
    caption: actualLabel + ' as a percentage of the ' + referenceLabel,
    interactions: { legend: { toggle: true } },
    option: {
      animation: false,
      tooltip: { renderMode: 'richText' },
      legend: { show: false },
      radar: { radius: '62%', center: ['50%', '50%'], splitNumber: max / 25 <= 8 ? max / 25 : 5,
        indicator: axes.map(({ name }) => ({ name, max })) },
      series: [{ type: 'radar', data: series }],
    },
  };
}


export function tableTeamGameRadar(columns, rows, mode = 'average', styles, history = false) {
  if (rows.some(row => !row.athleteId) || new Set(rows.map(row => row.athleteId)).size !== rows.length) return null;
  const metrics = columns.flatMap(column => {
    if (column.key || column.mixed || column.status !== 'ready') return [];
    if (mode === 'total' && (column.aggregation !== 'sum' || !['m', 'count', 'min', 'au'].includes(column.unit))) return [];
    const cells = rows.map(row => row.cells[column.index])
      .filter(cell => cell?.status === 'value' && Number.isFinite(cell.value));
    if (!cells.length) return [];
    const reference = cells[0].raw?.fixedReference?.gameBaseline;
    if (!reference || cells.some(cell => {
      const baseline = cell.raw?.fixedReference?.gameBaseline;
      return baseline?.tableId !== reference.tableId || baseline?.version !== reference.version
        || baseline?.value !== reference.value || baseline?.unit !== reference.unit;
    })) return [];
    const sum = cells.reduce((total, cell) => total + cell.value, 0);
    const teamAverage = mode === 'total' ? sum : sum / cells.length;
    const historic = history && cells[0].raw?.fixedReference?.teamMatchHistory;
    const usesHistory = historic?.unit === column.unit && Number.isFinite(historic.current) && historic.baseline > 0;
    return [{ label: column.shortLabel || column.label, unit: column.unit, column,
      referenceUnit: reference.unit, teamAverage: usesHistory ? historic.current : teamAverage,
      gameReference: usesHistory ? historic.baseline : reference.value * (mode === 'total' ? cells.length : 1),
      reference, historyMatches: usesHistory ? historic.matches : undefined }];
  });
  if (new Set(metrics.map(({reference}) => JSON.stringify([reference.tableId, reference.version]))).size !== 1) return null;
  const historicalAxes = metrics.filter(metric => metric.historyMatches).length;
  const plot = teamGameRadarModel(metrics, historicalAxes ? 'history' : mode, styles);
  return plot && { ...plot, reference: metrics[0].reference, historicalAxes };
}
