export const FIXED_ZONE_TONES = Object.freeze([
  'neutral', 'positive', 'caution', 'negative',
  'recovery', 'low', 'moderate', 'high', 'very-high', 'maximal',
]);

export const GAME_LOAD_ZONES = Object.freeze([
  { label: 'Recovery', tone: 'recovery', lower: 0, upper: 25, lowerInclusive: false },
  { label: 'Low', tone: 'low', lower: 25, upper: 40 },
  { label: 'Moderate', tone: 'moderate', lower: 40, upper: 57.5 },
  { label: 'High', tone: 'high', lower: 57.5, upper: 72.5 },
  { label: 'Very high', tone: 'very-high', lower: 72.5, upper: 85, upperInclusive: true },
  { label: 'Maximal', tone: 'maximal', lower: 85, upper: null, lowerInclusive: false },
].map(Object.freeze));

export function fixedZonePercentRange(band) {
  const { lower, upper, lowerInclusive, upperInclusive } = band;
  if (lower === upper && lower !== null) return `= ${lower}%`;
  if (lower === null && upper === null) return 'Any value';
  if (lower === null) return `${upperInclusive ? '≤' : '<'} ${upper}%`;
  if (upper === null) return `${lowerInclusive ? '≥' : '>'} ${lower}%`;
  return `${lowerInclusive ? '≥' : '>'} ${lower}% to ${upperInclusive ? '≤' : '<'} ${upper}%`;
}

export const SYSTEM_HISTORY_ACTIVITY_TYPES = Object.freeze([
  {key:"match",label:"Match",active:true}, {key:"friendly_match",label:"Friendly match",active:true},
]);

export const DEFAULT_REFERENCE_NAMES = Object.freeze([
  {key:'normal',name:'Normal'}, {key:'rtp',name:'RTP'}, {key:'prep',name:'Prep'},
]);
export const hiddenReferenceNameKey = key => 'ref__off__'+key;

export function availableReferenceNames(draft) {
  const kinds = draft?.valueKinds ?? [];
  return [
    ...DEFAULT_REFERENCE_NAMES.filter(item=>!kinds.some(kind=>kind.key===hiddenReferenceNameKey(item.key))),
    ...kinds.filter(kind=>kind.key.startsWith('ref__')&&!kind.key.startsWith('ref__off__'))
      .map(item=>({key:item.key.slice(5),name:item.name.replace(/^Reference name: /,'')})),
  ];
}

export function referenceNameInUse(draft, key) {
  return draft.cells.some(cell=>[key,'ref__'+key,'fixed__'+key].includes(cell.valueKey)) ||
    Object.values(draft.fixedThresholds??{}).some(policy=>namedReferencePolicy(policy).targets.some(target=>target.name===key));
}

const numeric = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e15;

export function referenceMetricChoices(definition) {
  const supported = definition.calculation?.kind==='ratio' ? ['ratio','max','last','none'] : ['sum','avg','min','max','last','none'];
  return { aggregations:supported.filter(method=>!Array.isArray(definition.allowedAggregations)||definition.allowedAggregations.includes(method)),
    levels:definition.scope_capabilities?.length?definition.scope_capabilities:['session'] };
}

export function namedReferencePolicy(value) {
  if (!Array.isArray(value)) return value ?? { sharedZones: [], targets: [] };
  // Existing versions keep their individual zones when first opened as cards.
  return { sharedZones: [], targets: value.map(rule => ({ ...rule, name: 'normal' })) };
}

export function namedReferenceRules(value, name) {
  if (Array.isArray(value)) return !name || name === 'normal' ? value : [];
  const targets = value?.targets ?? [];
  const selected = name ?? (targets.some(target=>target.name==='normal') ? 'normal' : targets[0]?.name);
  return targets.filter(target => target.name === selected)
    .map(({name: _name, zones, ...rule}) => ({...rule, zones: zones ?? value.sharedZones}));
}

export function referenceKindsForMetric(version, metricId) {
  const targets=version?.fixedThresholds?.[metricId]?.targets??[];
  const legacyKeys=new Set((version?.cells??[]).filter(cell=>cell.definition_id===metricId).map(cell=>cell.value_key));
  return (version?.valueKinds??[]).filter(kind=>!kind.key.startsWith('ref__')&&(kind.key.startsWith('fixed__')
    ? targets.some(target=>target.name===kind.key.slice(7)) : !targets.length||legacyKeys.has(kind.key)));
}

export function fixedZoneBounds(zone) {
  if (!zone || typeof zone !== 'object' || Array.isArray(zone)) return null;
  if (zone.lower !== null && !numeric(zone.lower) || zone.upper !== null && !numeric(zone.upper)) return null;
  if ([zone.lowerInclusive, zone.upperInclusive].some(value => value !== undefined && typeof value !== 'boolean')) return null;
  const lower = zone.lower ?? -Infinity;
  const upper = zone.upper ?? Infinity;
  const lowerInclusive = zone.lower !== null && (zone.lowerInclusive ?? true);
  const upperInclusive = zone.upper !== null && (zone.upperInclusive ?? false);
  if (zone.exact !== undefined && (zone.exact !== true || !numeric(zone.lower) || lower !== upper || !lowerInclusive || !upperInclusive)) return null;
  if (lower > upper || lower === upper && !(lowerInclusive && upperInclusive)) return null;
  return { lower, upper, lowerInclusive, upperInclusive };
}

function contains(bounds, value) {
  return (value > bounds.lower || value === bounds.lower && bounds.lowerInclusive)
    && (value < bounds.upper || value === bounds.upper && bounds.upperInclusive);
}

export function fixedZoneIssues(zones) {
  const bounds = zones.map(fixedZoneBounds);
  const issues = [];
  bounds.forEach((first, index) => {
    if (!first) { issues.push({ index }); return; }
    for (let next = index + 1; next < bounds.length; next++) {
      const second = bounds[next];
      if (!second) continue;
      const lower = Math.max(first.lower, second.lower);
      const upper = Math.min(first.upper, second.upper);
      if (lower < upper || lower === upper && contains(first, lower) && contains(second, lower)) {
        issues.push({ index, next, boundary: lower === upper ? lower : null });
      }
    }
  });
  return issues;
}

export function fixedZoneBands(zones, baseline) {
  return zones.map(zone => {
    const bounds = fixedZoneBounds(zone);
    return { ...zone, lowerInclusive: bounds?.lowerInclusive ?? false, upperInclusive: bounds?.upperInclusive ?? false,
      min: zone.lower === null ? null : baseline * zone.lower / 100, max: zone.upper === null ? null : baseline * zone.upper / 100 };
  });
}

export function fixedZoneForValue(bands, value) {
  if (!Number.isFinite(value)) return undefined;
  // Multiplying a decimal baseline by a decimal percentage can move the
  // boundary by a rounding step. Snap once so all intervals compare the same value.
  let snapped = value;
  let closest = Infinity;
  for (const band of bands) {
    for (const bound of [band.min, band.max]) {
      if (!Number.isFinite(bound)) continue;
      const distance = Math.abs(value - bound);
      if (distance < closest && distance <= 2 * Number.EPSILON * Math.max(Math.abs(value), Math.abs(bound))) {
        snapped = bound;
        closest = distance;
      }
    }
  }
  return bands.find(band => contains({ lower:band.min??-Infinity, upper:band.max??Infinity,
    lowerInclusive:band.lowerInclusive, upperInclusive:band.upperInclusive },snapped));
}
