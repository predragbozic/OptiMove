export function isReferenceRadar(widget) {
  const style = widget.display_config?.tablePresentation;
  return widget.widget_type === 'table' && Boolean(style?.gameRadarOnly || style?.componentRadar);
}

export function radarReferenceComparable(widget, series, reference, metricKey, targetName) {
  const aggregation = series.analytical_aggregation;
  const level = series.data_scope_level;
  if (reference.aggregation === aggregation && reference.dataLevel === level) return true;
  if (targetName !== 'game_reference' || reference.dataLevel !== 'session' || !isReferenceRadar(widget)) return false;
  const style = widget.display_config.tablePresentation;
  // A radar takes the mean across athletes after the individual totals. With one
  // activity selected, an athlete's average over one session equals its sum.
  if (style.gameRadarOnly && widget.group_by === 'athlete' && level === 'session'
    && aggregation === 'avg' && reference.aggregation === 'sum'
    && ['total_distance', 'hmld_sum'].includes(metricKey)) return true;
  // A half's peak speed is compared with the match's peak-speed benchmark.
  return style.componentRadar === true && widget.group_by === 'component' && level === 'component'
    && aggregation === 'max' && reference.aggregation === 'max' && metricKey === 'maximal_running_speed';
}
