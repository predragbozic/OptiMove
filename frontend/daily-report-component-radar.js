import { renderStoredIconHtml, renderMetricIconHtml } from './icon-render.js';
import { escapeAttr, escapeHtml } from './utils.js';

const rates = new Set(['m/min', 'count/min', 'km/h']);
const value = cell => cell?.status === 'value' && Number.isFinite(cell.value);
const axisIcons = {
  distance_per_minute: 'icon:route',
  hmld_per_minute: 'icon:speed-dial',
  sprint_distance_per_minute: 'icon:sprint-start',
  explosive_distance_per_minute: 'icon:explosive-burst',
  total_acc_dec_per_minute: 'icon:wind',
  total_burst_brake_per_minute: 'icon:flame',
  maximal_running_speed: 'icon:speed',
};
const metricIcon = column => axisIcons[column.metric?.key] ?? column.metric?.iconUrl;

export function componentRadarModel(columns, rows, components) {
  const selected = new Map(components.map(({id, name}) => [id, {name, rows: []}]));
  for (const row of rows) {
    if (row.athleteId) selected.get(row.bucketKey)?.rows.push(row);
  }
  const groups = [...selected.values()].filter(group => group.rows.length).map(group => ({
    name: group.name,
    players: new Set(group.rows.map(row => row.athleteId)).size,
    values: columns.map(column => {
      if (column.key || column.mixed || column.status !== 'ready') return null;
      const cells = group.rows.map(row => row.cells[column.index]).filter(value);
      if (!cells.length) return null;
      const average = cells.reduce((sum, cell) => sum + cell.value, 0) / cells.length;
      const ref = cells[0].raw?.fixedReference?.gameBaseline;
      const sameReference = ref?.unit === column.unit && ref.value > 0 && cells.every(cell => {
        const candidate = cell.raw?.fixedReference?.gameBaseline;
        return candidate?.tableId === ref.tableId && candidate?.version === ref.version
          && candidate?.value === ref.value && candidate?.unit === ref.unit;
      });
      return { average, count: cells.length, reference: sameReference ? ref : null };
    }),
  }));
  const axes = columns.flatMap((column, index) => {
    if (column.key || !rates.has(column.unit) || !groups.length) return [];
    const values = groups.map(group => group.values[index]);
    const ref = values[0]?.reference;
    if (!ref || values.some(item => !item?.reference || item.reference.tableId !== ref.tableId
      || item.reference.version !== ref.version || item.reference.value !== ref.value || item.average < 0)) return [];
    return [{ column, reference: ref, percentages: values.map(item => item.average / ref.value * 100) }];
  });
  const source = new Set(axes.map(({reference}) => JSON.stringify([reference.tableId, reference.version])));
  return { groups, axes: source.size === 1 ? axes : [] };
}

function chartIcon(icon) {
  const svg = renderStoredIconHtml(icon);
  if (svg) return 'data:image/svg+xml,' + encodeURIComponent(svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replaceAll('currentColor', '#263749'));
  try {
    const url = new URL(icon);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

export function renderComponentRadar(columns, rows, components) {
  const { groups, axes } = componentRadarModel(columns, rows, components);
  if (!groups.length) return '<p class="muted">Choose an activity with measured components.</p>';
  const max = Math.ceil(Math.max(100, ...axes.flatMap(axis => axis.percentages)) / 25) * 25;
  const rich = {};
  const indicator = axes.map(({column}, index) => {
    const icon = chartIcon(metricIcon(column));
    if (!icon) return {name:column.shortLabel || column.label, max};
    rich['metric'+index] = {height:22,width:22,backgroundColor:{image:icon}};
    return {name:'{metric'+index+'| }',max};
  });
  const plot = axes.length < 3 ? null : {
    precision:1,
    option:{ animation:false, tooltip:{renderMode:'richText'}, legend:{type:'scroll',bottom:0},
      radar:{radius:'65%',center:['50%','45%'],indicator,axisName:{rich}},
      series:[{type:'radar',data:[
        {name:'Game reference (100%)',value:axes.map(()=>100),symbol:'none',lineStyle:{type:'dashed'}},
        ...groups.map((group,index)=>({name:group.name,value:axes.map(axis=>axis.percentages[index])})),
      ]}],
    },
  };
  return `<figure class="tl-analysis-plot">
    <figcaption>Component intensity vs. game reference (100%)${plot ? ' · '+escapeHtml(axes[0].reference.table) : ''}</figcaption>
    ${plot ? `<optimove-dashboard-chart data-chart="${escapeAttr(JSON.stringify(plot))}">
      <div class="tl-analysis-echarts" aria-hidden="true"></div>
      <p class="muted tl-analysis-chart-failure" role="status" hidden>Chart unavailable. See component averages.</p>
    </optimove-dashboard-chart>` : '<p class="muted">At least three common intensity metrics with a game reference are needed.</p>'}
  </figure>
  <div class="tl-analysis-table-wrap" role="region" aria-label="Component averages" tabindex="0"><table class="tl-analysis-table">
    <caption>Component averages</caption><thead><tr><th scope="col">Component</th><th scope="col">Players</th>${columns.map(({label,unit,metric}) =>
      `<th scope="col">${renderMetricIconHtml(metricIcon({metric}),{className:'tl-metric-icon'})} ${escapeHtml(label)}${unit ? ' ('+escapeHtml(unit)+')' : ''}</th>`).join('')}</tr></thead>
    <tbody>${groups.map(group=>`<tr><th scope="row">${escapeHtml(group.name)}</th><td>${group.players}</td>${group.values.map(item=>
      item ? `<td title="${item.count} measured players">${item.average.toFixed(1)}</td>` : '<td>—</td>').join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}
