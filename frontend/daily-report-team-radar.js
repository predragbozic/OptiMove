export function teamGameRadarModel(metrics) {
  const axes = metrics.flatMap(({ label, unit, referenceUnit, teamAverage, gameReference }) => {
    const name = label;
    if (!name || !unit || unit !== referenceUnit || !Number.isFinite(teamAverage) || teamAverage < 0
      || !Number.isFinite(gameReference) || gameReference <= 0) return [];
    const percentage = teamAverage / gameReference * 100;
    return Number.isFinite(percentage) ? [{ name, percentage, teamAverage, gameReference, unit }] : [];
  });
  if (axes.length < 3) return null;

  const max = Math.ceil(Math.max(100, ...axes.map(axis => axis.percentage)) / 25) * 25;
  const series = [
    { name: 'Game reference', value: axes.map(() => 100), itemStyle: { color: '#3566bd' } },
    { name: 'Team average', value: axes.map(axis => axis.percentage), itemStyle: { color: '#bb591d' }, areaStyle: { opacity: 0.12 } },
  ];
  return {
    axes,
    precision: 1,
    caption: 'Team average as a percentage of the game reference',
    interactions: { legend: { toggle: true } },
    option: {
      animation: false,
      tooltip: { renderMode: 'richText' },
      legend: { type: 'scroll', bottom: 0 },
      radar: { radius: '62%', center: ['50%', '44%'], splitNumber: max / 25 <= 8 ? max / 25 : 5,
        indicator: axes.map(({ name }) => ({ name, max })) },
      series: [{ type: 'radar', data: series }],
    },
  };
}


const boracGameReference = new Map([
  ['totaldistance', ['TotDist', 'm', 10500]],
  ['distanceperminute', ['m/min', 'm/min', 115]],
  ['highmetabolicloaddistance', ['HMLD', 'm', 1500]],
  ['totalaccelerationsdecelerations', ['Acc+Dec', 'count', 125]],
  ['sprintdistance', ['SprintDist', 'm', 150]],
  ['explosivedistance', ['ExpDist', 'm', 150]],
  ['totalburstbrakes', ['Bursts & Brakes', 'count', 80]],
  ['maximalrunningspeed', ['Speed max', 'km/h', 30]],
  ['rpe', ['RPE', 'au', 820]],
]);

export function boracTeamGameRadar(columns, rows) {
  const metrics = columns.flatMap(column => {
    if (column.key || column.mixed || column.status !== 'ready') return [];
    const name = column.metric?.label ?? column.label;
    const reference = boracGameReference.get(name.toLowerCase().replace(/[^a-z]/g, ''));
    if (!reference) return [];
    const values = rows.map(row => row.cells[column.index])
      .filter(cell => cell?.status === 'value' && Number.isFinite(cell.value))
      .map(cell => cell.value);
    const [label, referenceUnit, gameReference] = reference;
    const teamAverage = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
    return [{ label, unit: column.unit, referenceUnit, teamAverage, gameReference }];
  });
  return teamGameRadarModel(metrics);
}
