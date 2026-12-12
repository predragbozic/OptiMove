// Both the club table and the component radar use the dashboard's table grid.
export const tableWidgetLimits = Object.freeze({minWidth:3,maxWidth:12,minHeight:3,maxHeight:12});
export const dashboardRowStep = 56;

// The first athlete drafts stored the chart/table viewport in pixels. Preserve it until resized.
const oldHeights = new Map([[300,6],[420,8],[560,10]]);
export const heightInRows = height => oldHeights.get(height) ?? height;
export const heightInPixels = height => oldHeights.has(height) ? height : height*dashboardRowStep-28;
export function validReportSize({width,height}) {
  const {minWidth,maxWidth,minHeight,maxHeight}=tableWidgetLimits;
  const rows=heightInRows(height);
  return Number.isInteger(width)&&width>=minWidth&&width<=maxWidth
    &&Number.isInteger(rows)&&rows>=minHeight&&rows<=maxHeight;
}
