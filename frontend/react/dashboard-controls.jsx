import { useEffect, useRef, useState } from "react";
import { mountDashboardTableSorting } from "../dashboard-table-sort.js";

function scrollDashboardTableWithKeyboard(event) {
  if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const element = event.currentTarget;
  const max = element.scrollWidth - element.clientWidth;
  if (max <= 0) return;
  const step = Math.max(40, Math.round(element.clientWidth / 8));
  switch (event.key) {
    case "ArrowLeft": element.scrollLeft -= step; break;
    case "ArrowRight": element.scrollLeft += step; break;
    case "Home": element.scrollLeft = 0; break;
    case "End": element.scrollLeft = max; break;
    default: return;
  }
  event.preventDefault();
}

export function DashboardTableScroll({ scroller }) {
  const top = useRef(null);
  const touchTrack = useRef(null);
  const topWrite = useRef(null);
  const tableWrite = useRef(null);
  const [overflow, setOverflow] = useState(0);
  useEffect(() => {
    const table = scroller?.querySelector("table");
    if (!table) return;
    const freezeSecond = scroller.parentElement?.dataset.freezeColumns === "2";
    const firstColumn = table.tHead?.rows[table.tHead.rows.length - 1]?.cells[0];
    const sync = () => {
      setOverflow(Math.max(0, scroller.scrollWidth - scroller.clientWidth));
      if (freezeSecond && firstColumn) {
        scroller.style.setProperty("--tl-first-column-width", `${firstColumn.getBoundingClientRect().width}px`);
      }
    };
    const syncFromTable = () => {
      const left = scroller.scrollLeft;
      if (touchTrack.current) touchTrack.current.value = String(Math.round(left));
      const fromTop = tableWrite.current === left;
      tableWrite.current = null;
      if (!fromTop && top.current && top.current.scrollLeft !== left) {
        top.current.scrollLeft = left;
        topWrite.current = top.current.scrollLeft;
      }
    };
    scroller.addEventListener("scroll", syncFromTable, { passive: true });
    scroller.addEventListener("keydown", scrollDashboardTableWithKeyboard);
    const disposeSorting = mountDashboardTableSorting(table);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    observer?.observe(scroller);
    observer?.observe(table);
    if (freezeSecond && firstColumn) observer?.observe(firstColumn);
    sync();
    return () => {
      disposeSorting();
      observer?.disconnect();
      if (freezeSecond) scroller.style.removeProperty("--tl-first-column-width");
      scroller.removeEventListener("scroll", syncFromTable);
      scroller.removeEventListener("keydown", scrollDashboardTableWithKeyboard);
    };
  }, [scroller]);
  useEffect(() => {
    if (touchTrack.current) touchTrack.current.value = String(Math.round(scroller.scrollLeft));
    if (top.current && top.current.scrollLeft !== scroller.scrollLeft) {
      top.current.scrollLeft = scroller.scrollLeft;
      topWrite.current = top.current.scrollLeft;
    }
  }, [overflow, scroller]);
  if (!overflow) return null;
  const componentAverages = scroller.getAttribute("aria-label") === "Component averages";
  return <><div ref={top} className={`tl-dashboard-table-top-track${componentAverages ? " tl-radar-desktop-track" : ""}`} role="region" tabIndex={0}
    aria-label="Scroll table horizontally"
    onKeyDown={scrollDashboardTableWithKeyboard}
    onScroll={event => {
      const left = event.currentTarget.scrollLeft;
      const fromTable = topWrite.current === left;
      topWrite.current = null;
      if (!fromTable && scroller.scrollLeft !== left) {
        scroller.scrollLeft = left;
        tableWrite.current = scroller.scrollLeft;
      }
    }}>
    <div className="tl-dashboard-table-track-spacer" aria-hidden="true" style={{ width: `calc(100% + ${overflow}px)` }} />
  </div>
    {componentAverages && <input type="range" ref={touchTrack} className="tl-radar-touch-track"
      aria-label="Scroll component averages horizontally"
      min={0} max={overflow} step={1} defaultValue={0}
      onInput={event => { scroller.scrollLeft = event.currentTarget.valueAsNumber; }} />}
  </>;
}

export function DashboardOrganizationButton({ label, count, open }) {
  return <button type="button" className={`plain-button compact-button training-load-filter-button tl-compact-organization${count ? " is-active" : ""}`}
    data-action="training-load-filter-open" aria-haspopup="dialog" aria-expanded={open}>
    {label}{count ? ` (${count})` : ""}
  </button>;
}

export function DashboardPeriodButton({ label, open, activeFilter, onToggle }) {
  return <button type="button" className="plain-button tl-compact-period" aria-expanded={open}
    aria-controls="dashboard-period-panel" onClick={onToggle} aria-label={`Period: ${label}${activeFilter ? ", activity selected" : ""}`}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg>
    <span>{label}</span>{activeFilter && <span aria-hidden="true" className="tl-compact-filter-dot"/>}
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
  </button>;
}

export function DashboardOrganizationFilter({ workspace, orgData, filter }) {
  const [clubId, setClubId] = useState(() => filter.clubIds[0] ?? "");
  const [teamId, setTeamId] = useState(() => filter.teamIds[0] ?? "");
  if (!orgData) return <p className="muted" role="status">Loading filter options…</p>;
  const platform = workspace.type === "platform";
  const activeClubId = platform ? clubId : workspace.scopeId;
  const teams = (orgData.teams ?? []).filter(team => team.club_id === activeClubId && team.club_active !== false);
  return <div className="tl-compact-date-range tl-dashboard-org-filter">
    {platform && <label>Club<select value={clubId} onChange={event => {
      const id = event.target.value;
      filter.clubIds = id ? [id] : [];
      filter.teamIds = [];
      setClubId(id);
      setTeamId("");
    }}>
      <option value="">All clubs</option>
      {(orgData.clubs ?? []).map(club => <option key={club.id} value={club.id}>{club.name}</option>)}
    </select></label>}
    <label>Team<select value={teams.some(team => team.id === teamId) ? teamId : ""}
      disabled={!activeClubId} onChange={event => {
        const id = event.target.value;
        filter.teamIds = id ? [id] : [];
        setTeamId(id);
      }}>
      <option value="">All teams</option>
      {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
    </select></label>
  </div>;
}

export function DashboardPeriodFields({ presets, selected, dateFrom, dateTo, onClose, mode = "menu", onModeChange }) {
  const title = mode === "calendar" ? "Calendar" : mode === "period" ? "Period" : "Date filter";
  return <div className="tl-compact-period-fields">
    <div className="tl-compact-panel-heading">
      {mode !== "menu" && <button type="button" className="plain-button" onClick={() => onModeChange("menu")} aria-label="Back to date filter">‹</button>}
      <strong>{title}</strong>
      <button type="button" className="plain-button" onClick={onClose} aria-label="Close period and activity">×</button>
    </div>
    {mode === "menu" && <div className="tl-dashboard-date-choices">
      <button type="button" className="plain-button" onClick={() => onModeChange("calendar")}><strong>Calendar</strong><small>Choose an activity</small></button>
      <button type="button" className="plain-button" onClick={() => onModeChange("period")}><strong>Period</strong><small>Choose a date range</small></button>
    </div>}
    {mode === "period" && <div data-dashboard-period-content>
    <div className="tl-compact-presets" role="group" aria-label="Period presets">{presets.map(preset =>
      <button key={preset.key} type="button" className="plain-button" data-action="training-load-analysis-period-preset"
        data-preset={preset.key} aria-pressed={selected === preset.key}>{preset.label}</button>)}</div>
    <div className="tl-compact-date-range">
      <label>From<input type="date" key={`from-${dateFrom}`} defaultValue={dateFrom} data-action="training-load-analysis-period-from"/></label>
      <label>To<input type="date" key={`to-${dateTo}`} defaultValue={dateTo} data-action="training-load-analysis-period-to"/></label>
    </div>
    </div>}
  </div>;
}

export function DashboardPageStrip({ pages, selectedPageId, page, busy, canManage, menuOpen = false, onMenuOpenChange }) {
  const menu = useRef(null);
  const tabs = useRef(null);
  useEffect(() => {
    const close = event => { if (menu.current && !menu.current.contains(event.target)) { menu.current.open = false; onMenuOpenChange?.(false); } };
    document.addEventListener("pointerdown",close);
    return () => document.removeEventListener("pointerdown",close);
  },[onMenuOpenChange]);
  useEffect(() => {
    const strip=tabs.current;
    const active=strip?.querySelector("[aria-current='page']");
    if(!active) return;
    const left=active.offsetLeft, right=left+active.offsetWidth;
    if(left<strip.scrollLeft) strip.scrollLeft=left;
    else if(right>strip.scrollLeft+strip.clientWidth) strip.scrollLeft=right-strip.clientWidth;
  },[selectedPageId]);
  const closeMenu = () => { if (menu.current) menu.current.open = false; onMenuOpenChange?.(false); };
  return <div className="tl-compact-page-row">
    <label className="tl-compact-page-picker">Page
      <select value={selectedPageId ?? ""} disabled={busy || !pages.length} onChange={event => {
        const pageId = event.currentTarget.value;
        // Route through the same delegated action as the desktop tabs.
        Array.from(tabs.current?.children ?? []).find(button => button.dataset.pageId === pageId)?.click();
      }}>
        {pages.map(item => <option key={item.id} value={item.id}>
          {item.name}{item.is_home && item.name !== "Home" ? " · Home" : ""}
        </option>)}
      </select>
    </label>
    <nav ref={tabs} aria-label="Dashboard pages" className="tl-compact-page-tabs">{pages.map(item =>
      <button type="button" key={item.id} data-action="training-load-pages-select" data-page-id={item.id}
        aria-current={item.id === selectedPageId ? "page" : undefined} disabled={busy}>{item.name}{item.is_home && item.name !== "Home" ? " · Home" : ""}</button>)}</nav>
    {canManage && <div className="tl-compact-page-tools">
      <button type="button" data-action="training-load-pages-create" disabled={busy} aria-label="New page" title="New page">+</button>
      {page && <details className="tl-compact-page-menu" ref={menu} open={menuOpen} onKeyDown={event => {
        if (event.key === "Escape") { event.stopPropagation(); closeMenu(); menu.current?.querySelector("summary")?.focus(); }
      }}>
        <summary aria-label="Page actions" title="Page actions" aria-disabled={busy} onClick={event => { event.preventDefault(); if(busy) return; const next=!menu.current.open; menu.current.open=next; onMenuOpenChange?.(next); }}>⋯</summary>
        <div className="tl-compact-page-menu-items" onClick={closeMenu}>
          <button type="button" data-action="training-load-pages-rename" disabled={busy}>Rename page</button>
          <button type="button" data-action="training-load-pages-copy-page" disabled={busy}>Copy page</button>
          <button type="button" data-action="training-load-pages-defaults" disabled={busy}>Default period</button>
          {!page.is_home && <>
            <button type="button" data-action="training-load-pages-up" disabled={busy || page.position <= 1}>Move left</button>
            <button type="button" data-action="training-load-pages-down" disabled={busy || page.position >= pages.length-1}>Move right</button>
            <button type="button" data-action="training-load-pages-delete" className="is-danger" disabled={busy}>Delete page</button>
          </>}
        </div>
      </details>}
    </div>}
  </div>;
}

function ClubTemplateMetricReview({ review, clubName, existing = false, saving = false, draft, onCancel, onConfirm }) {
  const dialog = useRef(null);
  const recommendedReference = !existing && review.mayImportReference ? review.recommendedReference ?? "" : "";
  const sourceMetric = column => column.options.find(item => item.id===item.sourceId && review.referenceMetricIds?.includes(item.id));
  const [clubReference, setClubReference] = useState(recommendedReference);
  const [selections, setSelections] = useState(() => Object.fromEntries(
    review.columns.map(column => [column.seriesId, draft?.[column.seriesId] ?? (recommendedReference ? sourceMetric(column)?.id : undefined) ?? column.suggestedId ?? (existing || !column.options.length ? "unmatched" : "")]),
  ));
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} className="panel builder-rpe-review" aria-label="Review club metrics"
    onCancel={event => { event.preventDefault(); if (!saving) onCancel(); }}>
    <h2>Review club metrics</h2>
    {existing ? <p>Save the selected metrics on this dashboard. The selected-activity option uses the supported system metric.</p>
      : <p>Confirm the metrics to save with the dashboard for {clubName}. Unmatched columns will have no values.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      onConfirm({ revision: review.revision, selections: review.columns.map(({ seriesId }) => ({
        seriesId, metricDefinitionId: selections[seriesId] === "unmatched" ? null : selections[seriesId],
      })) }, clubReference || undefined);
    }}>
      <fieldset disabled={saving}>
      {!existing && review.referenceOffer && <label className="search-field">
        <span>Reference table</span>
        <select value={clubReference} onChange={event => {
          const value = event.target.value;
          setClubReference(value);
          if (value) setSelections(previous => {
            const next = { ...previous };
            for (const column of review.columns) {
              const option = sourceMetric(column);
              if (option) next[column.seriesId] = option.id;
            }
            return next;
          });
        }}>
          <option value="">Choose later</option>
          {review.mayImportReference && <option value="system">Use system reference · {review.referenceOffer.name}{review.referenceOffer.sourceLabel ? " · " + review.referenceOffer.sourceLabel : ""}{review.referenceOffer.recommended ? " · Recommended" : ""}</option>}
          {review.mayImportReference && (review.alternatives ?? []).map(reference => <option key={reference.id} value={"system:"+reference.id}>
            {reference.name} · {reference.sourceLabel}{review.recommendedReference==="system:"+reference.id ? " · Recommended" : ""}
          </option>)}
          {review.referenceChoices.map(reference => <option key={reference.id} value={reference.id}>{reference.name}</option>)}
        </select>
      </label>}
      {review.columns.map(column => <label className="search-field" key={column.seriesId}>
        <span>{column.widget} · {column.label} ({column.scopeLevel})</span>
        {!column.options.length && <small>No compatible metric found</small>}
        <select required style={{ width: "100%", minWidth: 0, minHeight: 44, fontSize: 16 }} value={selections[column.seriesId]} onChange={event => {
          const value = event.target.value;
          if (draft) draft[column.seriesId] = value;
          setSelections(previous => ({ ...previous, [column.seriesId]: value }));
        }}>
          {column.options.length > 0 && <option value="">Choose a metric</option>}
          <option value="unmatched">{existing ? "Keep current setting" : "Leave unmatched"}</option>
          {column.options.map(option => <option key={option.id} value={option.id}>
            {option.label} {option.unit ? `(${option.unit})` : ""} · {option.ownerScope === "club" ? "Club" : "System"}
            {existing && option.selectedActivityFallback ? " · Selected activity" : ""}
          </option>)}
        </select>
      </label>)}
      </fieldset>
      <div className="builder-rpe-review-actions">
        <button type="button" className="plain-button" style={{ minHeight: 44 }} disabled={saving} onClick={onCancel}>Cancel</button>
        <button type="submit" className="plain-button" style={{ minHeight: 44 }} disabled={saving}>{existing ? "Confirm metrics" : "Confirm and add"}</button>
      </div>
    </form>
  </dialog>;
}

export function DashboardTemplateDestination({ destinations, busy, onAdopt }) {
  const [teamId, setTeamId] = useState("");
  const [referenceTableId, setReferenceTableId] = useState("");
  const [review, setReview] = useState(null);
  const [linkTemplate, setLinkTemplate] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const club = destinations.find(destination => destination.scope === "club");
  const team = destinations.find(destination => destination.id === teamId);
  async function reviewClub(linked) {
    setLinkTemplate(linked);
    setLoading(true);
    setError("");
    try {
      const result = await onAdopt(club, { preview: true, ...(linked ? { linkTemplate: true } : {}) });
      if (result?.alreadyAdded) await onAdopt(club, linked ? { linkTemplate: true } : {});
      else if (result?.metricReview) setReview(result.metricReview);
    } catch {
      setError("Could not load club metrics. Try again.");
    } finally {
      setLoading(false);
    }
  }
  if (club) return <>
    {club.publishClub ? <button type="button" className="plain-button" style={{ minHeight: 44 }} disabled={busy}
      onClick={() => { if (club.added || globalThis.confirm("Copy this dashboard’s layout and metric settings to club templates?")) onAdopt(club); }}>
      {club.added ? "Open club template" : "Save as club template"}</button> : <>
      {club.linkingAvailable && <button type="button" className="plain-button" style={{ minHeight: 44 }}
        disabled={busy || loading || club.linkedAdded} onClick={() => reviewClub(true)}>{club.linkedAdded ? "Linked in club templates" : "Link to club"}</button>}
      <button type="button" className="plain-button" style={{ minHeight: 44 }} disabled={busy || loading || club.added}
        onClick={() => reviewClub(false)}>{club.added ? "Copy added to club templates" : "Add independent club copy"}</button>
    </>}
    {loading && <p role="status">Loading metrics…</p>}
    {error && <p role="alert">{error}</p>}
    {review && <ClubTemplateMetricReview review={review} clubName={club.name} onCancel={() => setReview(null)} onConfirm={(metricConfirmation, clubReference) => {
      setReview(null);
      onAdopt(club, { metricConfirmation, ...(clubReference ? { clubReference } : {}), ...(linkTemplate ? { linkTemplate: true } : {}) });
    }} />}
  </>;
  return <div className="tl-analysis-layout-actions">
    <label style={{ minWidth: 0, maxWidth: "100%" }}>Team
      <select value={teamId} onChange={event => { setTeamId(event.target.value); setReferenceTableId(""); }} disabled={busy}
        style={{ fontSize: 16, minHeight: 44, maxWidth: "100%" }}>
        <option value="">Select a team</option>
        {destinations.map(destination => <option key={destination.id} value={destination.id}>{destination.name}{destination.assignment ? " (assigned)" : ""}</option>)}
      </select>
    </label>
    {team?.referenceTables?.length > 0 && !team.assignment && <label>Reference table
      <select value={referenceTableId} onChange={event => setReferenceTableId(event.target.value)} disabled={busy}>
        <option value="">Use club reference</option>
        {team.referenceTables.map(reference => <option key={reference.id} value={reference.id}>{reference.name}</option>)}
      </select>
    </label>}
    <button type="button" className="plain-button" style={{ minHeight: 44 }} disabled={!team || busy}
      onClick={() => {
        if (team.assignment && !globalThis.confirm(`Remove this dashboard assignment from ${team.name}?`)) return;
        onAdopt(team, { revoke: Boolean(team.assignment), referenceTableId: referenceTableId || undefined });
      }}>{team?.assignment ? "Remove assignment" : "Assign dashboard"}</button>
  </div>;
}

export function ExistingClubMetricReview({ busy, onReview, flow, onUpdate }) {
  const [localFlow] = useState(() => ({}));
  const [, refresh] = useState(0);
  const state = flow ?? localFlow;
  const { review, pending, error, draft } = state;

  function publish(changes) {
    Object.assign(state, changes);
    if (onUpdate) onUpdate();
    else refresh(version => version + 1);
  }

  async function request(body) {
    if (state.pending) return;
    publish({ pending: true, error: "" });
    try {
      const reply = await onReview(body);
      publish({ review: reply?.metricReview ?? null, draft: {}, pending: false });
    } catch (failure) {
      publish({
        review: null, pending: false,
        error: failure.status === 409 ? "The dashboard changed. Review the metrics again." : "Could not review dashboard metrics. Try again.",
      });
    }
  }

  return <>
    <button type="button" className="plain-button compact-button" style={{ minHeight: 44 }} disabled={busy || pending}
      onClick={() => request({ previewMetrics: true })}>Review metrics</button>
    {error && <p role="alert">{error}</p>}
    {review && <ClubTemplateMetricReview existing review={review} saving={pending} draft={draft} onCancel={() => publish({ review: null })}
      onConfirm={metricConfirmation => request({ metricConfirmation })} />}
  </>;
}
