import { renderStoredIconHtml, renderMetricIconHtml } from './icon-render.js';
import { escapeAttr, escapeHtml } from './utils.js';

const rates = new Set(['m/min', 'count/min', 'km/h']);
const value = cell => cell?.status === 'value' && Number.isFinite(cell.value);
const volumeUnits = new Set(['m', 'km', 'count', 'min', 's', 'au', 'j', 'kj', 'kg']);
export const componentMetricKey = metric => metric?.kind === 'metric' ? metric.id : metric?.kind === 'builtin' ? 'builtin:' + metric.key : null;
export const isComponentVolumeUnit = unit => volumeUnits.has(unit?.toLowerCase());
export const canSumComponentMetric = (unit, aggregation) => aggregation === 'sum' && isComponentVolumeUnit(unit);
export const isComponentTableMetric = definition => definition?.scopeCapabilities?.includes('component')
  && !['text', 'boolean'].includes(definition.valueType);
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
    values: columns.map(column => {
      if (column.key || column.mixed || column.status !== 'ready') return null;
      const cells = group.rows.map(row => row.cells[column.index]).filter(value);
      if (!cells.length) return null;
      const sum = cells.reduce((total, cell) => total + cell.value, 0);
      const average = sum / cells.length;
      const ref = cells[0].raw?.fixedReference?.gameBaseline;
      const sameReference = ref?.unit === column.unit && ref.value > 0 && cells.every(cell => {
        const candidate = cell.raw?.fixedReference?.gameBaseline;
        return candidate?.tableId === ref.tableId && candidate?.version === ref.version
          && candidate?.value === ref.value && candidate?.unit === ref.unit;
      });
      return { average, sum, count: cells.length, reference: sameReference ? ref : null };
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

export function radarAxisPresentation(columns, max, { icons, names }) {
  const rich = {};
  const indicator = columns.map((column, index) => {
    const label = column.shortLabel || column.label;
    const icon = icons && chartIcon(metricIcon(column));
    const name = names ? label : '';
    if (!icon) return {name: icons ? label : name, max};
    rich['metric'+index] = {height:22,width:22,backgroundColor:{image:icon}};
    return {name:'{metric'+index+'| }'+(name ? ' '+name : ''),max};
  });
  return { indicator, rich };
}

export function renderComponentRadar(columns, rows, components, options, wrapTable) {
  const settings = options.componentTableColumns ?? {};
  const radarColumns = columns.filter(column => settings[column.binding]?.tableOnly !== true);
  const radarRows = radarColumns.length === columns.length ? rows : rows.filter(row => radarColumns.some(column => row.cells[column.index]));
  const { groups, axes } = componentRadarModel(radarColumns, radarRows, components);
  if (!groups.length && !options.componentTableCustom) return '<p class="muted">Choose an activity with measured components.</p>';
  const max = Math.ceil(Math.max(100, ...axes.flatMap(axis => axis.percentages)) / 25) * 25;
  const { indicator, rich } = radarAxisPresentation(axes.map(axis => axis.column), max, options);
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
  const tableColumns = options.componentTableCustom
    ? columns.filter(column => settings[column.binding]?.aggregation)
    : axes.map(axis => axis.column);
  const chart = `<figure class="tl-analysis-plot tl-analysis-sizing-radar">
    <figcaption>Component intensity vs. game reference (100%)${plot ? ' · '+escapeHtml(axes[0].reference.table) : ''}</figcaption>
    ${plot ? `<optimove-dashboard-chart data-chart="${escapeAttr(JSON.stringify(plot))}">
      <div class="tl-analysis-echarts" aria-hidden="true"></div>
      <p class="muted tl-analysis-chart-failure" role="status" hidden>Chart unavailable. See component averages.</p>
    </optimove-dashboard-chart>` : '<p class="muted">At least three common intensity metrics with a game reference are needed.</p>'}
  </figure>`;
  if (!tableColumns.length) return chart + '<p class="muted">No component table metrics are available.</p>';
  const modelColumns = options.componentTableCustom ? columns : radarColumns;
  const selected = tableColumns.map(column => ({
    ...column,
    position: modelColumns.indexOf(column),
    method: options.componentTableCustom && settings[column.binding]?.aggregation === 'sum'
      && canSumComponentMetric(column.unit, column.aggregation) ? 'sum' : 'average',
  }));
  const tableGroups = options.componentTableCustom ? componentRadarModel(columns, rows, components).groups : groups;
  if (!tableGroups.length) return chart + '<p class="muted">Choose an activity with measured components.</p>';
  return chart + wrapTable(`<table class="tl-analysis-table">
    <caption>${options.componentTableCustom ? 'Component metrics' : 'Component averages'}</caption><thead><tr><th scope="col">Component</th>${selected.map(({label,unit,metric,method}) => {
      const summary = options.componentTableCustom ? (method === 'sum' ? 'Team sum' : 'Average per player') : '';
      return `<th scope="col" aria-label="${escapeAttr([label, unit, summary].filter(Boolean).join(', '))}">${options.icons ? renderMetricIconHtml(metricIcon({metric}),{className:'tl-metric-icon'}) : ''} ${options.names || !options.icons || !metricIcon({metric}) ? escapeHtml(label) : ''}${options.units && unit ? ' ('+escapeHtml(unit)+')' : ''}${summary ? `<br><small>${summary}</small>` : ''}</th>`;
    }).join('')}</tr></thead>
    <tbody>${tableGroups.map(group=>`<tr><th scope="row">${escapeHtml(group.name)}</th>${selected.map(({position,method})=>{
      const item = group.values[position];
      return item ? `<td>${item[method].toFixed(1)}</td>` : '<td>—</td>';
    }).join('')}</tr>`).join('')}</tbody>
  </table>`, "Component averages", options);
}
