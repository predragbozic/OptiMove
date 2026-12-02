import { useEffect, useState } from "react";

const compactWeek = "(max-width: 760px)";
const layouts = [
  ["horizontal", "Horizontal"],
  ["vertical", "Vertical"],
];

export function WeeklyLayoutControls({ initialLayout, onChange }) {
  const [explicitLayout, setExplicitLayout] = useState(initialLayout);
  const [compact, setCompact] = useState(() => window.matchMedia(compactWeek).matches);
  useEffect(() => {
    const query = window.matchMedia(compactWeek);
    const update = () => setCompact(query.matches);
    query.addEventListener("change", update);
    update();
    return () => query.removeEventListener("change", update);
  }, []);
  const selected = explicitLayout || (compact ? "vertical" : "horizontal");

  return (
    <div className="weekly-layout-controls" role="group" aria-label="Weekly plan layout">
      {layouts.map(([layout, label]) => (
        <button
          key={layout}
          type="button"
          className={`chip layout-chip${selected === layout ? " is-active" : ""}`}
          aria-pressed={selected === layout}
          onClick={() => {
            if (explicitLayout === layout) return;
            setExplicitLayout(layout);
            onChange(layout);
          }}
        >
          <span className={`layout-icon layout-icon-${layout}`} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}
