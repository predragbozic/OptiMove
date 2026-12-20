import React, { useEffect, useRef } from "react";

export function ActivityAttendanceControl({ label, reason, pending, open, optionsHtml }) {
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
      <summary onClick={toggleOptions}>
        {reason ? <span>{label}<small data-attendance-reason="">{reason}</small></span> : label}
      </summary>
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
  const options = [{ id: "", name: "Whole session" }, ...parts];
  const compact = parts.length <= 2 && parts.every(part => part.name.length <= 10);
  return (
    <div className="tl-activity-metrics-controls">
      {parts.length > 0 && (compact ? (
        <div className="tl-recorded-parts" role="group" aria-label="Session part">
          {options.map(({ id, name }) => (
            <button key={id} type="button" className="plain-button compact-button"
              aria-pressed={selectedPart === id} data-action="training-load-calendar-select-component" data-component-id={id}>{name}</button>
          ))}
        </div>
      ) : (
        <select aria-label="Session part" defaultValue={selectedPart} data-action="training-load-calendar-select-component">
          {options.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      ))}
      <button type="button" className="plain-button compact-button tl-recorded-metrics-button" aria-label="Choose metrics"
        data-action="training-load-calendar-metric-picker-open">
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="4" width="14" height="12" rx="2" /><path d="M3 8h14M8 8v8M12 8v8" />
        </svg>
        <span>Metrics</span>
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

export function ActivityCalendarNavigation({ mode, range }) {
  return <>
    <button type="button" className="plain-button icon-button training-load-weekly-arrow" data-action="training-load-calendar-prev" aria-label={`Previous ${mode}`}>&larr;</button>
    <div className="training-load-weekly-range">
      <strong>{range}</strong>
      <button type="button" className="plain-button compact-button training-load-weekly-today-button" data-action="training-load-calendar-today">Today</button>
    </div>
    <button type="button" className="plain-button icon-button training-load-weekly-arrow" data-action="training-load-calendar-next" aria-label={`Next ${mode}`}>&rarr;</button>
    <div className="tl-calendar-view-switch" role="group" aria-label="Calendar view">
      {["week", "month"].map(view => <button type="button" key={view} className="plain-button compact-button" data-action="training-load-calendar-toggle-month" data-calendar-view={view} aria-pressed={view === mode}>{view === "week" ? "Week" : "Month"}</button>)}
    </div>
  </>;
}
