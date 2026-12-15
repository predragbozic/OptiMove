import { useState } from "react";

const steps = ["Account", "Team", "Confirm"];

export function GpsSourceIdentity({ name, profile, logo, step }) {
  const [failed, setFailed] = useState(false);
  const active = steps.indexOf(step);
  return <>
    <div className="gps-source-sign">
      {logo && !failed
        ? <span className="gps-source-mark"><img src={logo} alt={name} onError={() => setFailed(true)} /></span>
        : <strong>{name}</strong>}
      {profile && <small>{profile}</small>}
    </div>
    {active >= 0 && <ol className="gps-source-steps" aria-label="Connect a team">
      {steps.map((label, index) => <li key={label} aria-current={index === active ? "step" : undefined}>
        <span aria-hidden="true">{index < active ? "✓" : index + 1}</span>{label}
      </li>)}
    </ol>}
  </>;
}
