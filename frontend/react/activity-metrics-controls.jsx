import React, { useEffect, useRef } from "react";

export function ActivityAttendanceControl({ label, pending, open, optionsHtml }) {
  const placementListeners = useRef(null);
  useEffect(() => () => placementListeners.current?.abort(), []);

  function toggleOptions(event) {
    const trigger = event.currentTarget;
    const details = trigger.parentElement;
    const panel = details.lastElementChild;
    if (open || typeof panel.showPopover !== "function") return;
    event.preventDefault();
    if (panel.matches(":popover-open")) {
      panel.hidePopover();
      return;
    }
    details.open = true;
    panel.showPopover({ source: trigger });
    placementListeners.current?.abort();
    const listeners = new AbortController();
    placementListeners.current = listeners;
    const closeIfMoved = (scrollEvent) => {
      if (!panel.matches(":popover-open")) return;
      if (scrollEvent.type === "scroll" && scrollEvent.target instanceof Node && panel.contains(scrollEvent.target)) return;
      panel.hidePopover();
    };
    window.addEventListener("scroll", closeIfMoved, { capture: true, passive: true, signal: listeners.signal });
    window.addEventListener("resize", closeIfMoved, { passive: true, signal: listeners.signal });
    const anchor = trigger.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const gap = 8;
    const roomRight = document.documentElement.clientWidth - anchor.right;
    const side = roomRight >= width + gap || anchor.left >= width + gap;
    const left = roomRight >= width + gap ? anchor.right + gap : side ? anchor.left - width - gap : anchor.left;
    const below = anchor.bottom + gap + height <= window.innerHeight;
    const top = side ? anchor.top : below ? anchor.bottom + gap : anchor.top - height - gap;
    panel.style.left = `${Math.max(gap, Math.min(left, document.documentElement.clientWidth - width - gap))}px`;
    panel.style.top = `${Math.max(gap, Math.min(top, window.innerHeight - height - gap))}px`;
  }

  return (
    <details className="tl-inline-attendance-details" data-pending={pending} open={open}>
      <summary onClick={toggleOptions}>{label}</summary>
      <div className="tl-attendance-options" popover={open ? undefined : "auto"}
        onToggle={(event) => {
          if (event.nativeEvent.newState === "closed") {
            placementListeners.current?.abort();
            event.currentTarget.parentElement.open = false;
          }
        }}
        dangerouslySetInnerHTML={{ __html: optionsHtml }} />
    </details>
  );
}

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

export function ActivityMetricChoices({ groups }) {
  return groups.map(({ title, options }) => (
    <div className="tl-metric-picker-group" key={title}>
      <h4 className="tl-metric-picker-group-label">{title}</h4>
      {options.map(({ id, name, unit, icon, action, checked }) => (
        <label className="tl-metric-picker-option" key={id}>
          <input type="checkbox" data-action={action} data-metric-id={id} defaultChecked={checked} />
          <span className="tl-metric-picker-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon }} />
          <span className="tl-metric-picker-option-label">{name}</span>
          {unit && <span className="tl-metric-picker-option-unit">{unit}</span>}
        </label>
      ))}
    </div>
  ));
}
