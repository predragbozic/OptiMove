import { useState } from "react";

const steps = ["Account", "Team", "Confirm"];

export function GpsTeamList({ teams, logo }) {
  const linked = teams.filter(t => t.provider).length;
  return <>
    <div className="gps-team-title"><h4>GPS by team</h4><span>{linked} of {teams.length} assigned</span></div>
    {teams.map(team => {
      const action = team.provider ? "Manage" : "Assign GPS";
      const contents = <>
        <strong>{team.name}</strong>
        {team.provider && <span className="gps-team-system">
          {team.other ? team.provider : <GpsSourceIdentity name={team.provider} logo={logo} />}
          {team.warning && <small>{team.warning}</small>}
        </span>}
      </>;
      return team.other
        ? <div className="gps-team-row" key={team.id}>{contents}<small>Assigned</small></div>
        : <button className="gps-team-row" key={team.id} type="button" data-action="source-connections-gps-team" data-team-id={team.id}>
          {contents}
          <span className="gps-team-action">{action}<svg viewBox="0 0 20 20" aria-hidden="true" width="18" height="18"><path d="m7 4 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg></span>
        </button>;
    })}
  </>;
}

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
