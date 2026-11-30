// Roles R4-4, PR B: Settings > Users > Access in this club (docs/ai/roles-r4-4-screens-contract.md 5.4, 5.5). Choose a
// person; see their roles in the club, each with its permissions grouped by module and what differs for this person
// ("<Role> (custom)", O4); change one person's permissions, or go back to the role. On top, the people whose custom
// version still has permissions their role no longer gives (Q15), with Take it from them too. A pure view over
// roles-layers-data.js; every change goes back through a callback.
import { useEffect, useId, useRef, useState } from "react";
import { RoleWords } from "./role-words.jsx";
import { wordsText } from "../roles-layers-rules.js";
import { canEditNativeClubHolding, personImportApproval } from "../roles-import-approval.js";

const ddmmyyyy = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.${d.getFullYear()}`; };

function Drift({ drift, busy, ask, onDriftAsk, onDriftReason, onDriftCancel, onDriftRemove }) {
  const reasonId = useId();
  const [open, setOpen] = useState(false);
  if (!drift?.length) return null;
  const byRoleWord = [];
  for (const c of drift) for (const w of c.words) {
    let entry = byRoleWord.find((e) => e.roleId === c.roleId && e.word === w);
    if (!entry) byRoleWord.push(entry = { roleId: c.roleId, roleName: c.roleName, word: w, names: [] });
    entry.names.push(c.name || "Someone");
  }
  const peopleCount = new Set(drift.map((c) => c.userId)).size;
  return (
    <details className="person-access-drift" data-person-drift open={open || Boolean(ask)} onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary>{`${peopleCount} ${peopleCount === 1 ? "person still has" : "people still have"} permissions their role no longer gives`}</summary>
      <ul>
        {byRoleWord.map((e) => (
          <li key={`${e.roleId}-${e.word}`} className="person-access-drift-row">
            <span>{`${e.roleName}: ${wordsText([e.word])} – ${e.names.join(", ")}`}</span>
            {ask && ask.roleId === e.roleId && ask.word === e.word ? (
              <div className="person-access-drift-ask" data-drift-ask>
                <p>{`Take ${wordsText([e.word])} from: ${ask.names.join(", ")}?`}</p>
                <label className="search-field" htmlFor={reasonId}>
                  <span>Reason (kept in each person's history)</span>
                  <textarea id={reasonId} rows={2} maxLength={500} value={ask.reason} disabled={busy} onChange={(ev) => onDriftReason(ev.target.value)} />
                </label>
                <div className="data-sources-form-actions">
                  <button className="plain-button data-sources-primary" type="button" disabled={busy || !ask.reason.trim()} onClick={() => onDriftRemove()}>{`Take it from ${ask.names.length} ${ask.names.length === 1 ? "person" : "people"}`}</button>
                  <button className="plain-button" type="button" disabled={busy} onClick={() => onDriftCancel()}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="plain-button" type="button" disabled={busy || Boolean(ask)} onClick={() => onDriftAsk(e.roleId, e.word)}>Take it from them</button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function ImportApproval({ policy, operation, disabled, onSave, focusOnOpen = false }) {
  const reasonId = useId();
  const [editing, setEditing] = useState(false);
  const [reason, setReason] = useState("");
  const undo = operation === "undo";
  const label = undo ? "Import undo" : "Import approval";
  const allowed = undo ? policy.undoAllowed : policy.approveAllowed;
  const action = `${allowed ? "Restrict" : "Allow"} ${label.toLowerCase()}`;
  const actionButton = useRef(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (editing || !returnFocus.current) return;
    returnFocus.current = false;
    actionButton.current?.focus();
  }, [editing]);
  const close = () => { setEditing(false); setReason(""); };
  return (
    <div className="person-access-end" data-person-import-approval={undo ? undefined : ""} data-person-import-undo={undo ? "" : undefined}>
      <p><strong>{label}</strong> · {allowed ? "Allowed" : "Restricted"}</p>
      {editing ? (
        <>
          <label className="search-field" htmlFor={reasonId}>
            <span>Reason (kept in this person's history)</span>
            <textarea id={reasonId} rows={2} maxLength={500} value={reason} disabled={disabled} autoFocus onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="data-sources-form-actions">
            <button className="plain-button" type="button" disabled={disabled} onClick={() => { returnFocus.current = true; close(); }}>Cancel</button>
            <button className="plain-button data-sources-primary" type="button" disabled={disabled || !reason.trim()} onClick={() => { onSave(policy, reason); close(); }}>{action}</button>
          </div>
        </>
      ) : (
        <button className="plain-button" type="button" disabled={disabled} autoFocus={focusOnOpen} ref={actionButton} onClick={() => setEditing(true)}>{action}</button>
      )}
      {policy.effectiveImportsClosed ? <p className="muted">Imports are closed for this club.</p> : null}
      {!undo && !policy.enforcementActive ? <p className="muted">This setting takes effect when approval restrictions are turned on.</p> : null}
      {undo && !policy.undoEnforcementActive ? <p className="muted">This setting takes effect when undo restrictions are turned on.</p> : null}
    </div>
  );
}

function Holding(props) {
  const { h, name, teamName, catalog, closedModules, platform, blocked, editing, draft, changes, reason, ending, endReason, command, onEdit, onCancel, onToggle, onReason, onSave, onAskEnd, onEndReason, onEnd } = props;
  const reasonId = useId();
  const endId = useId();
  const busy = Boolean(command);
  const custom = h.custom?.live ? h.custom : null;
  const changed = changes.add.length + changes.remove.length;
  const stillHeld = Object.fromEntries((h.stillHeldThrough || []).map((s) => [s.word, s.roles]));
  const clubAdmin = h.scopeType === "club" && h.source === "basic";
  const importOperations = blocked ? [] : ["approve", "undo"].flatMap((operation) => {
    const policy = personImportApproval(h, operation);
    return policy ? [{ operation, policy }] : [];
  });
  const canChange = !blocked && (props.directClubAccess ? h.actions?.change === true : h.actions?.change !== false);
  return (
    <section className="person-access-holding" data-person-holding={`${h.roleId}|${h.scopeType}|${h.scopeId}`}>
      <div className="person-access-holding-head">
        <div>
          <strong>{custom ? `${h.roleName} (custom)` : h.roleName}</strong>
          <small>{h.scopeType === "team" ? `Team · ${teamName || "a team"}` : "Whole club"}</small>
        </div>
        {!editing && !ending && canChange ? (
          <div className="person-access-holding-actions">
            <button className="plain-button" type="button" disabled={busy} onClick={() => onEdit()}>{`Change for ${name}`}</button>
            {custom ? <button className="plain-button" type="button" disabled={busy} onClick={() => onAskEnd()}>{`Back to ${h.roleName}`}</button> : null}
          </div>
        ) : null}
      </div>
      {blocked ? <p className="muted person-access-blocked">{blocked}</p> : null}
      {custom && (custom.added?.length || custom.removed?.length) ? (
        <ul className="person-access-diff">
          {custom.added?.length ? <li>{`Added for ${name}: ${wordsText(custom.added)}`}</li> : null}
          {custom.removed?.length ? <li>{`Taken away for ${name}: ${wordsText(custom.removed)}`}</li> : null}
        </ul>
      ) : null}
      {editing && !custom ? <p className="muted">{`Only ${name} gets this. Later changes of ${h.roleName} will not reach ${name}.`}</p> : null}
      {ending ? (
        <div className="person-access-end" data-person-end>
          <p>{`${name} gets ${h.roleName} as it is in this club again; the changes made for ${name} end.`}</p>
          <label className="search-field" htmlFor={endId}>
            <span>Reason (kept in this person's history)</span>
            <textarea id={endId} rows={2} maxLength={500} value={endReason} disabled={busy} onChange={(e) => onEndReason(e.target.value)} />
          </label>
          <div className="data-sources-form-actions">
            <button className="plain-button" type="button" disabled={busy} onClick={() => onCancel()}>Cancel</button>
            <button className="plain-button data-sources-primary" type="button" disabled={busy || !endReason.trim()} onClick={() => onEnd()}>{`Back to ${h.roleName}`}</button>
          </div>
        </div>
      ) : null}
      {importOperations.map(({ operation, policy }, index) => (
        <ImportApproval
          key={`${operation}|${policy.holdingId}|${policy.holdingVersion}|${policy.revision}`}
          policy={policy}
          operation={operation}
          disabled={busy || editing || ending || props.loading || Boolean(props.error) || props.noRole}
          focusOnOpen={props.directClubAccess && index === 0}
          onSave={(policy, reason) => props.onSaveImportApproval(`${h.roleId}|${h.scopeType}|${h.scopeId}`, policy, reason, operation)}
        />
      ))}
      <RoleWords
        catalog={catalog}
        items={editing && draft ? draft : (custom ? custom.items : h.roleItems)}
        closedModules={closedModules}
        basicKey={clubAdmin ? "club_admin" : ""}
        scopeTypes={[h.scopeType]}
        platform={platform}
        readOnly={!editing || busy}
        onToggle={onToggle}
        stillHeld={stillHeld}
      />
      {editing ? (
        <div className="club-roles-save" data-person-save>
          {changed ? (
            <p className="club-roles-changes">
              {changes.add.length ? `Add for ${name}: ${wordsText(changes.add)}. ` : ""}
              {changes.remove.length ? `Take away for ${name}: ${wordsText(changes.remove)}.` : ""}
            </p>
          ) : <p className="muted">Tick or untick a permission to change it for this person.</p>}
          {changed ? (
            <label className="search-field" htmlFor={reasonId}>
              <span>Reason (kept in this person's history)</span>
              <textarea id={reasonId} rows={2} maxLength={500} value={reason} disabled={busy} onChange={(e) => onReason(e.target.value)} />
            </label>
          ) : null}
          <div className="data-sources-form-actions">
            <button className="plain-button" type="button" disabled={busy} onClick={() => onCancel()}>Cancel</button>
            {changed ? (
              <button className="plain-button data-sources-primary" type="button" disabled={busy || !reason.trim()} onClick={() => onSave()}>
                {command?.busy ? "Saving…" : `Save for ${name} (${changed} ${changed === 1 ? "change" : "changes"})`}
              </button>
            ) : null}
          </div>
          {changed && !reason.trim() ? <p className="muted club-roles-save-hint">Write a reason to save.</p> : null}
        </div>
      ) : null}
    </section>
  );
}

export function PersonAccess(props) {
  const {
    clubName = "", people = [], userId = "", selfId = "", catalog = null, view = null, loading = false, error = "", noRole = false, editKey = "",
    endKey = "", command = null, notice = "", noticeTone = "ok", drift = null, driftError = "", platform = false, teams = [],
    driftAsk = null, onPick, onCheck, onDriftAsk, onDriftReason, onDriftCancel, onDriftRemove, onRetry, directClubAccess = false,
  } = props;
  const titleId = useId();
  const pickId = useId();
  const busy = Boolean(command);
  const name = view?.name || "this person";
  const clubAdminHolder = (view?.holdings || []).some((h) => h.scopeType === "club" && h.source === "basic");
  const blockedFor = () => {
    if (userId && userId === selfId) return "You can't change your own access.";
    if (clubAdminHolder && !platform) return "Only OptiMove can change a club administrator.";
    return "";
  };
  const teamName = (id) => teams.find((t) => String(t.id) === String(id))?.name || "";
  const holdings = directClubAccess ? (view?.holdings || []).filter(canEditNativeClubHolding) : (view?.holdings || []);
  return (
    <section className="panel person-access" aria-labelledby={titleId} data-person-access>
      {directClubAccess ? (
        <button className="plain-button" type="button" data-action="organization-manage-account-access-back" disabled={busy}>Back to account</button>
      ) : null}
      <div className="person-access-head">
        <p className="eyebrow">Access</p>
        <h3 id={titleId}>{`Access in ${clubName || "this club"}`}</h3>
        {directClubAccess ? null : <p className="muted">Choose a person to see their roles here and change what one person may do.</p>}
      </div>
      {command?.unconfirmed ? (
        <div className="data-sources-error" role="alert">
          <p><strong>Result not confirmed.</strong> The answer was lost, so it is not known whether this was saved.</p>
          <div className="data-sources-form-actions"><button className="plain-button data-sources-primary" type="button" disabled={command.busy} onClick={() => onCheck?.()}>Check result</button></div>
        </div>
      ) : null}
      {notice ? <p className={`club-roles-notice ${noticeTone === "error" ? "builder-error" : "muted"}`} role={noticeTone === "error" ? "alert" : "status"}>{notice}</p> : null}
      {driftError || error ? (
        <div className="data-sources-error" role="alert">
          <p>{error || driftError}</p>
          <div className="data-sources-form-actions"><button className="plain-button" type="button" disabled={busy} onClick={() => onRetry?.()}>Try again</button></div>
        </div>
      ) : null}
      {!directClubAccess ? <>
      <Drift drift={drift} busy={busy} ask={driftAsk} onDriftAsk={onDriftAsk} onDriftReason={onDriftReason} onDriftCancel={onDriftCancel} onDriftRemove={onDriftRemove} />
      <label className="search-field person-access-pick" htmlFor={pickId}>
        <span>Person</span>
        <select id={pickId} value={userId} disabled={busy} onChange={(e) => onPick(e.target.value)}>
          <option value="">Choose a person</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      </> : null}
      {loading ? <p className="muted" role="status">Loading…</p> : null}
      {noRole ? <p className="muted" role="status">This person has no role in this club you can change.</p> : null}
      {view && !noRole && catalog ? (
        <div className="person-access-holdings">
          {!holdings.length ? <p className="muted">{directClubAccess ? "Access for this person is no longer available." : `${name} has no role in this club yet.`}</p> : null}
          {holdings.map((h) => {
            const key = `${h.roleId}|${h.scopeType}|${h.scopeId}`;
            return (
              <Holding
                key={key}
                {...props}
                h={h}
                name={name}
                teamName={teamName(h.scopeId)}
                closedModules={view.closedModules || []}
                blocked={blockedFor()}
                editing={editKey === key}
                ending={endKey === key}
                onEdit={() => props.onEdit(key)}
                onAskEnd={() => props.onAskEnd(key)}
              />
            );
          })}
          {!directClubAccess && view.customHistory?.length ? (
            <details className="person-access-history">
              <summary>{`Earlier custom versions (${view.customHistory.length})`}</summary>
              <ul>{view.customHistory.map((c) => <li key={c.id}>{`${c.name}${c.endedAt ? ` · ended ${ddmmyyyy(c.endedAt)}` : ""}`}</li>)}</ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
