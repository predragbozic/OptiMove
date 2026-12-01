import React, { useEffect, useState } from "react";

export function CalendarDefaults({ platform, load, save, onSaved }) {
  const [data, setData] = useState(null);
  const [selection, setSelection] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    load().then(value => {
      if (!active) return;
      setData(value);
      setSelection(value.selectedId ?? "");
    }).catch(() => {
      if (active) setError("Calendar defaults could not be loaded.");
    });
    return () => { active = false; };
  }, [load, retry]);

  async function submit(event) {
    event.preventDefault();
    event.stopPropagation();
    if (pending) return;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await save(selection || null);
      setNotice("Default event type saved.");
      onSaved();
      setData(null);
      setRetry(index => index + 1);
    } catch {
      setError("The save could not be confirmed. Check the current default and try again.");
    } finally {
      setPending(false);
    }
  }

  const effective = data?.types.find(type => type.id === data.effectiveId);
  const unavailable = data?.selectedId && !data.types.some(type => type.id === data.selectedId);
  return <section className="manage-account-section" aria-labelledby="calendar-default-type-title">
    <h4 id="calendar-default-type-title">Default event type</h4>
    <p className="muted">{platform ? "Preselected for new events in workspaces that use the platform default." : "Choose the type preselected when someone creates a club or team event."}</p>
    {error && <p className="data-sources-error" role="alert">{error}</p>}
    {!data && (error
      ? <button type="button" className="plain-button" onClick={() => { setError(""); setRetry(retry + 1); }}>Try again</button>
      : <p className="muted" role="status">Loading default event type…</p>)}
    {data && <form onSubmit={submit}>
      <label className="search-field">
        <span>Event type</span>
        <select value={selection} onChange={event => { setSelection(event.target.value); setNotice(""); }} disabled={pending}>
          <option value="">{platform ? "First available type" : "Use platform default"}</option>
          {unavailable && <option value={data.selectedId} disabled>Saved type is archived</option>}
          {data.types.map(type => <option key={type.id} value={type.id}>{type.label}</option>)}
        </select>
      </label>
      <p className="muted">Currently used: {effective?.label || data.types[0]?.label || "No event types available"}</p>
      <button className="plain-button" type="submit" disabled={pending || selection === (data.selectedId ?? "")}>{pending ? "Saving…" : "Save default"}</button>
      {notice && <p role="status">{notice}</p>}
    </form>}
  </section>;
}
