// P4: the period chooser that "Find new sessions" opens (gpexe-period-data.js holds its state). Pure template strings.
import { escapeAttr, escapeHtml, formatDate } from "./utils.js";
import { candidateGroup, coverStart, inboxBucket, isHiddenVersion } from "./gpexe-import-data.js";
import { dayOff, daysInPeriod, localDay, missingWindow, periodMonth, periodOf, periodRange, PERIOD_MAX_DAYS, sessionDay, todayDay } from "./gpexe-period-data.js";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
// One state per session: colour, glyph and word (never colour alone); "stays out" a quiet grey mark.
const CHIP = {
  attention: { cls: "needs", glyph: "!", word: "needs you" },
  ready: { cls: "ready", glyph: "→", word: "ready" },
  imported: { cls: "done", glyph: "✓", word: "imported or up to date" },
  // P4c: a quiet grey mark, so a coach finds the day of a session that stays out (it is no longer a list of its own).
  out: { cls: "out", glyph: "–", word: "stays out" },
};
const CHIPS_SHOWN = 3;

// The server groups imported and unchanged sessions together. A calendar
// count alone cannot tell which happened. Only a loaded row can do that.
function sessionState({ c, chip }) {
  if (chip !== CHIP.imported || !c) return chip.word;
  return candidateGroup(c) === "imported" ? "GPS imported" : "No changes";
}

const short = (day) => `${day.slice(8, 10)}.${day.slice(5, 7)}.`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "12.11. - 14.11." / "12.11."; the year only when the period leaves this year.
export function periodText(from, to, now = new Date()) {
  const year = String(now.getFullYear());
  const fmt = (d) => (d.startsWith(year) ? short(d) : formatDate(d));
  return from === to ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
}

// The sessions found so far, by the day the server searches them under (sessionDay), in start-time order, each with its state.
// #540: the server's state words, in this chooser's chip keys.
const SERVER_WORD = { needs: "attention", ready: "ready", imported: "imported", out: "out" };

// #540: a day the list does not hold in full, from the server's calendar read: its first three states in start order,
// then the rest of its counts. These items have no session (c: null); the chosen days' list reads them on their own.
function serverItems(sd) {
  const left = { needs: 0, ready: 0, imported: 0, out: 0, ...(sd.counts || {}) };
  const words = [];
  for (const w of Array.isArray(sd.chips) ? sd.chips : []) {
    if (!SERVER_WORD[w] || left[w] <= 0) continue;
    words.push(w);
    left[w] -= 1;
  }
  for (const w of ["needs", "ready", "imported", "out"]) for (let i = 0; i < left[w]; i += 1) words.push(w);
  return words.map((w) => ({ c: null, chip: CHIP[SERVER_WORD[w]] }));
}

function sessionsByDay(gx) {
  const byDay = new Map();
  const start = coverStart(gx);
  // The sessions read on their own for the chosen older days join the list for those days only.
  const ids = new Set((gx.candidates || []).map((c) => c.id));
  const older = start && Array.isArray(gx.older?.candidates) ? gx.older.candidates.filter((c) => !ids.has(c.id) && sessionDay(c.sessionStartedAt) <= start) : [];
  const list = [...(gx.candidates || []), ...older].filter((c) => !isHiddenVersion(c, gx)).sort((a, b) => String(a.sessionStartedAt).localeCompare(String(b.sessionStartedAt)));
  for (const c of list) {
    const day = sessionDay(c.sessionStartedAt);
    if (!day) continue;
    const bucket = inboxBucket(c, gx);
    if (bucket === "hidden" || (gx.status?.gpsBlock && bucket !== "imported")) continue;
    if (!CHIP[bucket]) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push({ c, chip: CHIP[bucket] });
  }
  // #540: from the list's first day back, a day not read on its own is the server's calendar day.
  if (start && gx.calendars) {
    const olderRead = Array.isArray(gx.older?.candidates) ? gx.older : null;
    // An older read the server cut (code review) holds its newest days only: before its first listed day, the
    // calendar's marks stay.
    let olderFrom = olderRead?.from || "";
    if (olderRead?.truncated) {
      olderFrom = "";
      for (const c of olderRead.candidates) { const d = sessionDay(c.sessionStartedAt); if (d && (!olderFrom || d < olderFrom)) olderFrom = d; }
      olderFrom = olderFrom || olderRead.to;
    }
    const days = Object.values(gx.calendars).flatMap((entry) => (Array.isArray(entry?.days) ? entry.days : []));
    for (const sd of days) {
      if (!sd?.day || sd.day > start) continue;
      if (olderRead && sd.day > olderFrom && sd.day <= olderRead.to) continue;
      if (olderRead && !olderRead.truncated && sd.day === olderFrom) continue;
      // A day the list holds only in part keeps its listed sessions; the server adds a mark for each one it does not hold.
      const listed = byDay.get(sd.day) || [];
      const missing = serverItems(sd).filter(item => !gx.status?.gpsBlock || item.chip === CHIP.imported);
      for (const x of listed) {
        // By the server's own word (code review): the screen's mark may carry the browser's facts (a link change).
        const mark = x.c && SERVER_WORD[x.c.state] ? CHIP[SERVER_WORD[x.c.state]] : x.chip;
        const i = missing.findIndex((m) => m.chip === mark);
        if (i >= 0) missing.splice(i, 1);
      }
      const items = [...listed, ...missing];
      if (items.length) byDay.set(sd.day, items);
    }
  }
  return byDay;
}

function chipsHtml(items) {
  const marked = items;
  if (!marked.length) return "";
  const shown = marked.slice(0, CHIPS_SHOWN).map((x) => `<i class="period-chip is-${x.chip.cls}">${x.chip.glyph}</i>`).join("");
  const more = marked.length > CHIPS_SHOWN ? `<i class="period-chip is-more">+${marked.length - CHIPS_SHOWN}</i>` : "";
  const needs = marked.filter((x) => x.chip === CHIP.attention).length;
  const reminder = needs && marked.length > CHIPS_SHOWN
    ? `<span class="period-needs-total">! ${needs}</span>` : "";
  return `<span class="period-chips" aria-hidden="true">${shown}${more}${reminder}</span>`;
}

function dayLabel(day, items, flags) {
  const [y, m, d] = day.split("-").map(Number);
  const name = `${d} ${MONTH_NAMES[m - 1]}${y !== new Date().getFullYear() ? ` ${y}` : ""}`;
  const found = items.length ? `${plural(items.length, "session", "sessions")}: ${items.map(sessionState).join(", ")}` : "nothing found yet";
  return [name, found, ...flags].join(", ");
}

function gridHtml(gx, byDay, now, range, suggestedTo, monthFacts = "") {
  const month = periodMonth(gx, now, suggestedTo);
  const [y, m] = month.split("-").map(Number);
  const days = new Date(y, m, 0).getDate();
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const today = localDay(now);
  const isPeriod = periodOf(gx).mode === "period";
  const cells = [];
  for (let i = 0; i < lead; i += 1) cells.push(`<span class="period-day is-blank" aria-hidden="true"></span>`);
  for (let d = 1; d <= days; d += 1) {
    const day = `${month}-${String(d).padStart(2, "0")}`;
    const items = byDay.get(day) || [];
    const off = dayOff(day, gx, now);
    const inRange = Boolean(range && day >= range.from && day <= range.to);
    const edge = Boolean(range && (day === range.from || day === range.to));
    const flags = [day === today ? "today" : "", inRange ? "chosen" : "", off ? (day > todayDay(now) ? "in the future" : `more than ${PERIOD_MAX_DAYS} days from the first day`) : ""].filter(Boolean);
    const cls = ["period-day", day === today ? "is-today" : "", inRange ? "is-in" : "", edge ? "is-edge" : "", off ? "is-off" : "", items.length ? "is-found" : ""].filter(Boolean).join(" ");
    cells.push(`<button type="button" class="${cls}" data-action="training-load-gpexe-period-day" data-day="${day}" aria-label="${escapeAttr(dayLabel(day, items, flags))}" aria-pressed="${inRange ? "true" : "false"}"${off ? ' aria-disabled="true"' : ""}><span class="period-num">${d}</span>${chipsHtml(items)}</button>`);
  }
  return `
    <div class="period-modes" role="group" aria-label="Date selection">
      <button type="button" class="plain-button gpexe-button" data-action="training-load-gpexe-period-mode" data-mode="day" aria-pressed="${!isPeriod}">Day</button>
      <button type="button" class="plain-button gpexe-button" data-action="training-load-gpexe-period-mode" data-mode="period" aria-pressed="${isPeriod}">Period</button>
    </div>
    <div class="period-nav">
      <button type="button" class="plain-button gpexe-button period-turn" data-action="training-load-gpexe-period-month" data-delta="-1" aria-label="Previous month">&lsaquo;</button>
      <strong class="period-month" aria-live="polite">${escapeHtml(`${MONTH_NAMES[m - 1]} ${y}`)}</strong>
      <button type="button" class="plain-button gpexe-button period-turn" data-action="training-load-gpexe-period-month" data-delta="1" aria-label="Next month">&rsaquo;</button>
    </div>
    ${monthFacts ? `<p class="muted period-month-facts">${escapeHtml(monthFacts)}</p>` : ""}
    <div class="period-grid" role="group" aria-label="${escapeAttr(`Days of ${MONTH_NAMES[m - 1]} ${y}. ${isPeriod ? "Choose the first and last day." : "Choose one day."}`)}">
      ${WEEKDAYS.map((w) => `<span class="period-weekday" aria-hidden="true">${w}</span>`).join("")}
      ${cells.join("")}
    </div>
  `;
}

// UX review (MEDIUM): the sessions of the chosen (or suggested) days, grouped by date, each opening its review; at most
// SESSIONS_LISTED, then how many more. Nothing while no day is chosen.
const SESSIONS_LISTED = 8;
// Reuse the calendar's visibility, date and cut-list rules above the work list.
// A placeholder in the calendar is never turned into an actionable session.
// Date scope is reliable even when an older imported session is retained
// after it disappears from the provider. Call it the last search only when
// the response, the candidate read and each displayed observation agree.
function matchesLastSearch(gx, range, days) {
  const check = gx.check || gx.status?.lastCheck;
  const end = Date.parse(check?.finishedAt);
  if (!check?.id || check.status !== "succeeded" || gx.candidatesCheckId !== check.id
      || !Number.isFinite(end) || gx.checkStarting || gx.checkError || gx.error || gx.pollStopped
      || gx.status?.gpsBlock || gx.candidatesTruncated || check.window?.from !== range.from || check.window?.to !== range.to) return false;
  const rows = [...days].filter(([day]) => day >= range.from && day <= range.to).flatMap(([, items]) => items);
  return rows.length > 0 && rows.every(({ c }) => c && Date.parse(c.lastSeenAt) === end);
}

export function chosenSessionsHtml(gx, nameOf, timeOf, issueOf) {
  const range = periodRange(gx);
  if (!range || periodOf(gx).open || !gx.candidates) return "";
  if (periodOf(gx).browseAll) return `<div class="gps-chosen-head"><button type="button" class="plain-button gpexe-button" data-action="training-load-gpexe-period-scope">Back to ${escapeHtml(periodText(range.from, range.to))} UTC</button></div>`;
  const days = sessionsByDay(gx);
  const body = rangeListHtml(range, days, nameOf, timeOf, gx.older, periodOf(gx).expanded, true, issueOf);
  const failed = gx.checkError || (gx.check || gx.status?.lastCheck)?.status === "failed";
  const title = failed ? "Previously listed" : matchesLastSearch(gx, range, days) ? "Last search" : "Sessions";
  const date = range.from === range.to ? formatDate(range.from) : periodText(range.from, range.to);
  const empty = gx.error || gx.older?.error ? "Could not load all sessions for these dates."
    : gx.older?.loading || gx.checkStarting || gx.check?.status === "running" ? "Looking for sessions…"
    : "No sessions listed for these dates yet.";
  return `<section class="gps-chosen" tabindex="-1" aria-label="Sessions on selected dates">
    <div class="gps-chosen-head"><h3>${title} · ${escapeHtml(date)} UTC</h3>
    <button type="button" class="plain-button gpexe-button" data-action="training-load-gpexe-period-scope">All dates</button></div>
    ${body || `<p class="muted" role="status">${empty}</p>`}
  </section>`;
}

// Only actual candidates can be opened. Do not turn calendar totals into
// sessions or pretend the loaded list covers earlier dates when it is cut.
export function otherReviewsHtml(gx, nameOf, timeOf, issueOf) {
  const range = periodRange(gx);
  if (!range || gx.status?.gpsBlock || gx.error) return "";
  const other = (gx.candidates || []).filter(c => {
    const day = sessionDay(c.sessionStartedAt);
    return day && (day < range.from || day > range.to) && !isHiddenVersion(c, gx) && inboxBucket(c, gx) === "attention";
  }).sort((a, b) => String(b.sessionStartedAt).localeCompare(String(a.sessionStartedAt)));
  if (!other.length) return "";
  const s = periodOf(gx);
  const shown = s.moreReviews ? other : other.slice(0, SESSIONS_LISTED);
  return `<section class="gps-other-reviews" aria-label="Other dates">
    <button type="button" class="gps-reviews-heading" data-action="training-load-gpexe-other-toggle"
      aria-expanded="${Boolean(s.otherOpen)}" aria-controls="gps-reviews-list">
      <strong>Other dates</strong><span>${other.length}${gx.candidatesTruncated ? "+" : ""} to review</span>
    </button>
    <div id="gps-reviews-list" ${s.otherOpen ? "" : "hidden"}>
      <ul>${shown.map(c => `<li>${reviewRow(c, CHIP.attention,
        `${formatDate(sessionDay(c.sessionStartedAt))} · ${nameOf(c)} · ${timeOf(c.sessionStartedAt, c)}`, issueOf)}</li>`).join("")}</ul>
      ${other.length > SESSIONS_LISTED ? `<button type="button" class="plain-button gpexe-button gps-reviews-more"
        data-action="training-load-gpexe-other-more" aria-expanded="${Boolean(s.moreReviews)}">${s.moreReviews ? "Show fewer" : "Show " + (other.length - SESSIONS_LISTED) + " more"}</button>` : ""}
    </div>
  </section>`;
}

function reviewRow(c, chip, label, issueOf) {
  const imported = chip === CHIP.imported && candidateGroup(c) === "imported";
  const word = chip === CHIP.attention ? "Review GPS" : chip === CHIP.ready ? "GPS ready" : sessionState({ c, chip });
  const issue = imported ? "Check attendance" : chip === CHIP.attention ? issueOf?.(c) : "";
  const recorded = Number.isInteger(c.athleteCount) ? `${c.athleteCount} recorded by GPEXE` : "";
  const caption = [recorded, issue].filter(Boolean).join(" · ");
  return `<button type="button" class="plain-button gpexe-button period-daylist-open" data-action="training-load-gpexe-open" data-candidate-id="${escapeAttr(c.id)}"><span>${escapeHtml(label)}${caption ? `<small>${escapeHtml(caption)}</small>` : ""}</span><span class="period-chip is-${chip.cls}" aria-hidden="true">${chip.glyph}</span><span class="period-daylist-state${chip.cls === "out" ? " muted" : ""}">${escapeHtml(word)}</span></button>`;
}

function rangeListHtml(range, byDay, nameOf, timeOf, older = null, expanded = false, summary = false, issueOf = null) {
  if (!range) return "";
  const days = [...byDay.keys()].filter((d) => d >= range.from && d <= range.to).sort();
  const every = days.flatMap((d) => byDay.get(d).map((x) => ({ ...x, day: d })));
  // #540: a session known only from the server's calendar is listed once its days are read.
  const unread = every.filter((x) => !x.c).length;
  const all = every.filter((x) => x.c);
  // "Reading" only while the read is in flight (code review); a cut read says that some are not listed.
  const unreadText = !unread ? "" : older?.loading ? `Reading ${plural(unread, "older session", "older sessions")} on these days...`
    : older?.error ? `${plural(unread, "older session", "older sessions")} on these days could not be read. Choose the days again.`
    : `${plural(unread, "older session is", "older sessions are")} not listed here.`;
  const unreadNote = unreadText ? `<p class="muted period-daylist-more" role="status">${escapeHtml(unreadText)}</p>` : "";
  if (!all.length) return unreadNote ? `<div class="period-daylist" role="group" aria-label="Sessions already found on these days">${unreadNote}</div>` : "";
  const shown = expanded ? all : all.slice(0, SESSIONS_LISTED);
  const groups = [];
  for (const x of shown) {
    if (!groups.length || groups[groups.length - 1].day !== x.day) groups.push({ day: x.day, items: [] });
    groups[groups.length - 1].items.push(x);
  }
  return `
    <div class="period-daylist" role="group" aria-label="Sessions already found on these days">
      ${summary ? "" : '<p class="period-daylist-title">Already found on these days</p>'}
      ${groups.map((grp) => `
        ${summary && range.from === range.to ? "" : `<p class="period-daylist-date">${escapeHtml(formatDate(grp.day))} UTC</p>`}
        <ul>
          ${grp.items.map(({ c, chip }) => summary ? `<li>${reviewRow(c, chip, `${nameOf(c)} · ${timeOf(c.sessionStartedAt, c)}`, issueOf)}</li>` : `<li><button type="button" class="plain-button gpexe-button period-daylist-open" data-action="training-load-gpexe-open" data-candidate-id="${escapeAttr(c.id)}"><span>${escapeHtml(`${nameOf(c)} · ${timeOf(c.sessionStartedAt, c)}`)}</span><span class="period-chip is-${chip.cls}" aria-hidden="true">${chip.glyph}</span><span class="period-daylist-state${chip.cls === "out" ? " muted" : ""}">${escapeHtml(sessionState({ c, chip }))}</span></button></li>`).join("")}
        </ul>`).join("")}
      ${unreadNote}
      ${all.length > SESSIONS_LISTED ? `<button type="button" class="plain-button gpexe-button period-expand" data-action="training-load-gpexe-period-expand" aria-expanded="${Boolean(expanded)}">${expanded ? "Show fewer" : "Show all (" + all.length + ")"}</button>` : ""}
    </div>
  `;
}

// What the first button covers, in plain words beside it (the button itself is always "Find new sessions", the action's one
// name on every width). It starts on the last day the last search read, which the bar names.
function missingText(missing, now) {
  if (!missing) return "The last 14 days.";
  if (missing.clipped) return `The latest ${PERIOD_MAX_DAYS} days; tap earlier days below to search them too.`;
  if (missing.from === missing.to) return "Today.";
  return `From ${periodText(missing.from, missing.from, now)} to today.`;
}

// The period chooser. On a computer it is always on the page, before the work list; on a phone "Find new sessions" opens it
// as a full-screen sheet (CSS: .imports-period is hidden there unless .is-open). `running` turns every search button
// off (one search at a time). `suggested` is the days a session needs to be found again (datesNeededFor): shown as
// chosen until the person taps a day.
export function renderPeriodHtml(gx, status, { nameOf, timeOf, running = false, now = new Date(), suggested = null, quiet = false, capped = false, monthFacts = "" } = {}) {
  const s = periodOf(gx);
  const byDay = sessionsByDay(gx);
  const missing = missingWindow(status, now);
  const chosen = periodRange(gx);
  const suggestedRange = !chosen && suggested ? { from: suggested.from, to: suggested.to, days: daysInPeriod(suggested.from, suggested.to) } : null;
  const range = chosen || suggestedRange;
  const off = running ? "disabled" : "";
  // One main action inside the chooser: the chosen days' Search once days are chosen, otherwise the first button - unless
  // a group's own step leads the screen (`quiet`, code review: one main action per screen).
  const lead = range || quiet ? "plain-button" : "primary-button";
  const days = missing ? `data-from="${escapeAttr(missing.from)}" data-to="${escapeAttr(missing.to)}"` : "";
  // Without a previous check the server defaults to the last 14 UTC days.
  const end = now.toISOString().slice(0, 10);
  const start = new Date(Date.parse(end + "T00:00:00Z") - 13 * 86400000).toISOString().slice(0, 10);
  const automaticDates = periodText(missing?.from || start, missing?.to || end, now);
  const first = status?.viewer?.canCheck === false ? "" : `<button type="button" class="${lead} gpexe-button period-missing" data-action="training-load-gpexe-check" ${days} aria-describedby="period-missing-days" ${off}>Find new sessions</button>`
    + `<p class="muted period-days" id="period-missing-days">${escapeHtml(missingText(missing, now))}</p><span class="muted period-days">${escapeHtml(automaticDates)}</span>`
;
  const why = suggestedRange
    ? (suggested.clipped ? "The latest 31 days of the sessions that need finding again; search the earlier ones afterwards." : "These days hold the sessions that need finding again.")
    : "";
  const search = range && status?.viewer?.canCheck !== false ? `<button type="button" class="${quiet ? "plain-button" : "primary-button"} gpexe-button" data-action="training-load-gpexe-check" data-from="${escapeAttr(range.from)}" data-to="${escapeAttr(range.to)}" ${off}>${escapeHtml(`${chosen ? "Search selected dates" : "Search suggested dates"} · ${periodText(range.from, range.to, now)}`)}</button>` : "";
  const rangeControls = range ? `
    <div class="period-range" role="group" aria-label="Chosen days">
      ${why ? `<p class="period-range-note">${escapeHtml(why)}</p>` : ""}
      <span class="period-range-text">${escapeHtml(`${periodText(range.from, range.to, now)} · ${plural(range.days, "day", "days")}`)}</span>
      <span class="period-range-actions">${search}${chosen ? `<button type="button" class="plain-button gpexe-button" data-action="training-load-gpexe-period-clear">Clear</button>` : ""}</span>
    </div>` : "";
  // Keep the action for the chosen dates first. A second, independent window
  // must never look like the way to search the highlighted day.
  const explicitSearch = Boolean(chosen && search);
  return `
    <section class="gpexe-panel imports-period${s.open ? " is-open" : ""}" id="imports-period" ${s.open ? 'role="dialog" aria-modal="true" aria-labelledby="imports-period-title"' : status?.gpsBlock ? 'aria-label="Previous GPS imports"' : 'aria-label="Find new sessions"'}>
      <div class="period-head">
        <h3 id="imports-period-title">${status?.gpsBlock ? "Previous GPS imports" : "Find new sessions"}</h3>
        <button type="button" class="plain-button gpexe-button period-close" data-action="training-load-gpexe-period-toggle" aria-label="Close">×</button>
      </div>
      <div class="period-first">
        ${explicitSearch ? `${rangeControls}<details class="gps-other-dates"><summary>Quick search · ${escapeHtml(automaticDates)}</summary>${first}</details>` : first}
        <p class="muted period-days">${status?.gpsBlock ? "Calendar" : "Search"} dates use UTC. Session times show their own time zone.</p>
      </div>
      <div class="period-cal">
        ${gridHtml(gx, byDay, now, range, suggestedRange?.to || "", monthFacts)}
        <ul class="period-legend" aria-hidden="true">
          ${status?.gpsBlock ? "" : `<li><i class="period-chip is-needs">!</i> needs you</li>
          <li><i class="period-chip is-ready">→</i> ready</li>`}
          <li><i class="period-chip is-done">✓</i> ${CHIP.imported.word}</li>
          ${status?.gpsBlock ? "" : '<li><i class="period-chip is-out">–</i> stays out (not imported)</li>'}
        </ul>
        ${capped ? `<p class="muted period-cap">Older sessions may not be shown.</p>` : ""}
      </div>
      <div class="period-side">
        ${explicitSearch && s.mode !== "period" ? "" : s.anchor && !status?.gpsBlock
          ? `<p class="period-wait" role="status">${escapeHtml(`Find new sessions for ${periodText(s.anchor, s.anchor, now)}, or tap another day to make the period longer (at most ${PERIOD_MAX_DAYS} days).`)}</p>`
          : s.mode !== "period"
            ? `<p class="muted period-note">Choose one day. Switch to Period to select up to 31 days.</p>`
            : `<p class="muted period-note">Tap the first and the last day (at most ${PERIOD_MAX_DAYS} days)<span class="period-fine">, or drag across them</span>.</p>`}
        ${explicitSearch ? "" : rangeControls}
        ${chosen && !s.open && gx.candidates ? "" : rangeListHtml(range, byDay, nameOf, timeOf, gx.older, s.expanded)}
      </div>
    </section>
  `;
}

// P4c: the month the calendar shows ("2026-11"), and its name - the quiet line under the chooser counts that month.
export function shownMonth(gx, now = new Date(), suggestedTo = "") {
  const month = periodMonth(gx, now, suggestedTo);
  const [y, m] = month.split("-").map(Number);
  return { month, name: `${MONTH_NAMES[m - 1]}${y !== now.getFullYear() ? ` ${y}` : ""}` };
}

// P4c (UX review): the day of the latest imported session in the loaded list ("2026-10-28"), or "".
export function lastImportedDay(gx) {
  let last = "";
  for (const [day, items] of sessionsByDay(gx)) if (day > last && items.some(({ c, chip }) => c && chip === CHIP.imported && candidateGroup(c) === "imported")) last = day;
  return last;
}

// P4c: what the calendar holds of a month, by state, from the loaded list (no request).
export function monthCounts(gx, month) {
  const n = { imported: 0, unchanged: 0, unknown: 0, out: 0 };
  for (const [day, items] of sessionsByDay(gx)) {
    if (!day.startsWith(month)) continue;
    for (const { c, chip } of items) {
      if (chip === CHIP.out) n.out += 1;
      if (chip !== CHIP.imported) continue;
      if (!c) n.unknown += 1;
      else if (candidateGroup(c) === "imported") n.imported += 1;
      else n.unchanged += 1;
    }
  }
  return n;
}
