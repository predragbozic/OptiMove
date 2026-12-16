// The selected team and the name being confirmed come from the parent.
// The password lives only in the browser field until the final submission.
export function GpsCoach({ team, users, canCreate, target, newAccount }) {
  const cancel = <button type="button" className="plain-button ghost" data-action="data-sources-cancel">Cancel</button>;
  if (target) {
    return <form className="data-sources-confirm" data-data-sources-form="save-coach" autoComplete="off">
      <p><strong>{target.userName}</strong> → <strong>{team}</strong></p>
      <p>This gives the full Team coach role for this team only.</p>
      <p>{target.previousRight ? "This coach’s previous import right can take effect immediately, including Undo if permitted."
        : target.teamMode ? "Team rules may allow approval immediately."
        : "You can give this coach import rights in the next step."}</p>
      {target.email && <label className="search-field"><span>New account password</span>
        <input name="password" type="password" required minLength={8} autoComplete="new-password" placeholder="At least 8 characters"/>
      </label>}
      <div className="data-sources-form-actions">
        <button type="submit" className="plain-button data-sources-primary">{target.email ? "Create account & add coach" : "Add as team coach"}</button>
        {cancel}
      </div>
    </form>;
  }
  return <form className="data-sources-form" data-data-sources-form={newAccount ? "new-coach" : "coach"}>
    {newAccount ? <>
      <strong>New account · {team}</strong>
      <label className="search-field"><span>Full name</span><input name="fullName" required maxLength={160}/></label>
      <label className="search-field"><span>Email</span><input type="email" name="email" required autoComplete="off"/></label>
    </> : users.length ? <label className="search-field"><span>Existing account</span>
      <select name="userId" required defaultValue="">
        <option value="">Choose a person</option>
        {users.map(row => <option key={row.value} value={row.value}>{row.label}</option>)}
      </select>
    </label> : <p>No other active accounts in this workspace.</p>}
    <div className="data-sources-form-actions">
      {(newAccount || users.length > 0) && <button type="submit" className="plain-button data-sources-primary">Review</button>}
      {cancel}
    </div>
    {!newAccount && canCreate && <button type="button" className="plain-button ghost" data-action="data-sources-new-coach">Create a new account</button>}
    {!newAccount && <p className="muted">Already registered but missing here? Ask a platform admin to check the account.</p>}
  </form>;
}
