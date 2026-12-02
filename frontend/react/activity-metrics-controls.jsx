import React from "react";

export function ActivityMetricsControls({ parts, selectedPart }) {
  return (
    <div className="tl-activity-metrics-controls">
      {parts.length > 0 && (
        <label>
          Session part
          <select aria-label="Session part" defaultValue={selectedPart}
            data-action="training-load-calendar-select-component">
            <option value="">Whole session</option>
            {parts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      )}
      <button type="button" className="plain-button compact-button" data-action="training-load-calendar-metric-picker-open">
        Choose metrics
      </button>
    </div>
  );
}
