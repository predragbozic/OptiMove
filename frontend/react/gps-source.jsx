import { useState } from "react";

const steps = ["Account", "Team", "Confirm"];

function Shirt() {
  return <span className="gps-shirt" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M8 3a4 4 0 0 0 8 0l5 2 2 5-4 2-1-2v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V10l-1 2-4-2 2-5z"/>
    </svg>
  </span>;
}

function Edit() {
  return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <path d="m4 16 13-13a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1zM15 5l4 4M4 16l4 4"/>
  </svg>;
}

export function GpsTeamList({ teams, logo }) {
  const linked = teams.filter(t => t.provider).length;
  return <>
    <div className="gps-team-title"><h4>GPS by team</h4><span>{linked} of {teams.length} assigned</span></div>
    <p>Coaches see sessions from their team’s GPS.</p>
    {teams.map(team => {
      const contents = <>
        <span className="gps-team-label"><Shirt/><span><strong>{team.name}</strong>
          {Number.isInteger(team.athletes) && <small>{team.athletes} {team.athletes === 1 ? "athlete" : "athletes"}</small>}
        </span></span>
        <span className="gps-team-system">
          {team.other ? team.provider : team.provider
            ? <GpsSourceIdentity name={team.provider} logo={logo}/>
            : <span className="gps-assign"><span aria-hidden="true">＋</span> Assign GPS</span>}
          {team.warning ? <small className="gps-team-warning">{team.warning}</small>
            : team.squad && <small>{team.squad}</small>}
        </span>
      </>;
      return team.other
        ? <div className="gps-team-row" key={team.id}>{contents}<small>Assigned</small></div>
        : <div className="gps-team-item" key={team.id}>
          <button className="gps-team-row" type="button" data-action="source-connections-gps-team" data-team-id={team.id}>
          {contents}
          <span className="gps-team-action"><span className="visually-hidden">{team.provider ? "Manage GPS" : "Edit"}</span><Edit/></span>
          </button>
          {team.access && <button className="gps-coach-link" type="button" data-action="data-sources-coaches"
            data-team-id={team.id} aria-label={team.access + " · " + team.name}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <circle cx="9" cy="7" r="3.5"/><path d="M2 20v-2a7 6 0 0 1 14 0v2M17 9l2 2 4-5"/>
            </svg>{team.access}
          </button>}
        </div>;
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
