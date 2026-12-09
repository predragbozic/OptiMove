export const radarLineStyles = ['solid', 'dashed', 'dotted'];

export function validRadarStyleKey(key) {
  return typeof key === 'string' && /^(?:reference|team|component-(?:[1-9]|[12][0-9]|3[0-2]))$/.test(key);
}

export function validRadarStyle(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === 2 && typeof value.color === 'string' && /^#[a-f0-9]{6}$/i.test(value.color)
    && radarLineStyles.includes(value.lineStyle);
}

export function validRadarStyles(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([key, style]) => validRadarStyleKey(key) && validRadarStyle(style));
}
