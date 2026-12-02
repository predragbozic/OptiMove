import { renderAccountGuidesHtml } from "./phone-install-guide.js";
import { ICON_CALENDAR, ICON_SPECIFIC_PROGRAMS } from "./athlete-home.js";
import { renderContentLanguageSectionHtml } from "./account-language.js";
import { renderImage } from "./media.js";
import { sortAthletes } from "./athlete-list-tools.js";
import { escapeAttr, escapeHtml, initialsFor } from "./utils.js";

function avatarMarkup(athlete) {
  const initials = initialsFor(athlete.athlete);
  if (!athlete.athlete_image_url) return `<span class="avatar-fallback">${escapeHtml(initials)}</span>`;
  return renderImage(athlete.athlete_image_url, "avatar", initials);
}

// An empty list says why, in the shared empty state: a search that matched nothing, or a
// workspace with no athletes (a platform administrator's own workspace, a new team). A count of
// zero is shown quieter than a real count, so the plans an athlete has stand out.
// Roles V-2: `readOnly` (a view workspace with athletes.view) draws each athlete as a plain row, never a button: the
// athlete's plans and programs are programs.view, not athletes.view, so there is nothing to open, and the list carries
// no plan counts.
// Roles V-7: `noCounts` (a view workspace) leaves the plan counts out of a clickable row (the list carries none).
export function renderAthleteListHtml(athletes, selectedAthleteId, { searching = false, pending = false, readOnly = false, noCounts = false } = {}) {
  if (!athletes.length && pending) return "";
  if (!athletes.length) {
    return searching
      ? `<div class="om-empty athlete-list-empty" role="status"><p class="om-empty__title">No athlete matches</p><p class="om-empty__text">Try another name or ID.</p></div>`
      : `<div class="om-empty athlete-list-empty" role="status"><p class="om-empty__title">No athletes here</p><p class="om-empty__text">This workspace has no athletes. Switch to a club or team workspace, or add athletes in Settings.</p></div>`;
  }
  const count = (value, word) => {
    const n = Number(value) || 0;
    return `<span${n ? "" : ' class="is-zero"'}>${n} ${word}</span>`;
  };
  if (readOnly) {
    return sortAthletes(athletes).map((athlete) => `
    <div class="athlete-button-readonly">
      ${avatarMarkup(athlete)}
      <span>
        <span class="athlete-name">${escapeHtml(athlete.athlete)}</span>
        <span class="athlete-meta">ID ${escapeHtml(athlete.athlete_id)}</span>
      </span>
    </div>
  `).join("");
  }
  return sortAthletes(athletes).map((athlete) => `
    <button class="athlete-button ${athlete.athlete_id === selectedAthleteId ? "is-active" : ""}" data-athlete-id="${escapeAttr(athlete.athlete_id)}">
      ${avatarMarkup(athlete)}
      <span>
        <span class="athlete-name">${escapeHtml(athlete.athlete)}</span>
        <span class="athlete-meta">ID ${escapeHtml(athlete.athlete_id)}</span>
        ${noCounts ? "" : `<span class="athlete-counts">
          ${count(athlete.weekly_plan_count, "weekly")}
          ${count(athlete.program_count, "specific")}
        </span>`}
      </span>
    </button>
  `).join("");
}

export function renderAthleteHeaderToolbarHtml(athlete, { isAthleteMode }) {
  const imageMarkup = athlete.athlete_image_url
    ? renderImage(athlete.athlete_image_url, "athlete-hero-image", initialsFor(athlete.athlete))
    : `<div class="athlete-hero-fallback">${escapeHtml(initialsFor(athlete.athlete))}</div>`;
  const athleteDetailsMarkup = isAthleteMode ? `
    <div class="athlete-hero-copy">
      <p class="eyebrow">My program</p>
      <h3>${escapeHtml(athlete.athlete)}</h3>
    </div>
  ` : "";

  // A coach's header (design, A2): the athlete's picture beside the shared tab row (.om-tabs), the
  // same as Settings and Tests; the name is already the page's title. The buttons keep "tab" (renderTabs
  // marks the active one by it). The athlete's own app keeps its own header below.
  if (!isAthleteMode) {
    return `
    <div class="athlete-toolbar-row athlete-toolbar-coach">
      <section class="athlete-hero athlete-hero-compact" aria-label="Selected athlete">
        ${imageMarkup}
      </section>
      <nav class="tabs athlete-tabs om-tabs" aria-label="Athlete views">
        <button class="tab om-tab" data-tab="weekly">Weekly plans</button>
        <button class="tab om-tab" data-tab="programs">Specific programs</button>
      </nav>
    </div>
  `;
  }

  return `
    <div class="athlete-toolbar-row">
      <section class="athlete-hero ${isAthleteMode ? "" : "athlete-hero-compact"}" aria-label="Selected athlete">
        ${imageMarkup}
        ${athleteDetailsMarkup}
      </section>
      <nav class="tabs athlete-tabs" aria-label="Athlete views">
        <button class="tab tab-with-icon" data-tab="weekly">
          ${ICON_CALENDAR}
          <span>Weekly plan</span>
        </button>
        <button class="tab tab-with-icon" data-tab="programs">
          ${ICON_SPECIFIC_PROGRAMS}
          <span>Specific programs</span>
        </button>
      </nav>
    </div>
  `;
}

// security/verified-email-change: the old combined "Login and password"
// form let a typo'd or someone-else's email become the account's login
// identity on nothing more than the CURRENT password - proof of owning the
// old account, not proof of controlling the new address. Login email and
// password are now two separate forms/flows: changing the login email
// always requires confirming a link sent to the NEW address before
// anything changes (see data-account-form="email-change-request" below and
// POST /api/auth/account/email-change/request), and changing the password
// (data-account-form="password-change") can never touch the email, even via
// a hand-crafted request - see PUT /api/auth/me/credentials's own
// enforcement in backend/src/routes/auth.js.
//
// emailChangeStatus is either null (no pending request - render the
// request form) or { newEmail, expiresAt, requestSource } from
// GET /api/auth/account/email-change/status - the caller
// (renderAthleteSettings in app.js) fetches this after the initial render
// and re-renders with it, mirroring how every other async-status panel in
// this app is patched in.
// feature/athlete-programs-profile: profile is null while GET
// /api/athlete-profile is still loading, { error: true } if it failed, or
// { firstName, lastName, imageUrl } once loaded - the exact same
// null -> loaded two-pass pattern renderAthleteSettings() already uses for
// emailChangeStatus below. Only these 3 fields are ever shown/editable
// here - see backend/src/routes/athleteProfile.js's own header comment for
// exactly which real athletes.* columns were audited and excluded (no
// birth_date/phone/gender/address - confirmed zero consumers anywhere in
// the app today).
// hotfix/athlete-mobile-navigation: a compact identity strip - photo/
// initials + name, labeled "Profile" (matching the .athlete-settings-card
// panel's own eyebrow below it, not "My program" - that belonged to the
// now-removed Weekly/Specific toolbar hero this replaces on Account, see
// renderAthleteSettings() in app.js). Sticks directly under the main
// topbar on mobile (see .athlete-settings-identity in styles.css) while
// the rest of Settings scrolls underneath, so the athlete always knows
// whose profile they're editing without keeping the full, much taller
// .athlete-settings-card hero (with its multi-line description) pinned on
// screen. Desktop is unaffected - this is hidden there in CSS, since
// desktop already has the persistent sidebar for identity/orientation.
function renderAthleteSettingsIdentityHtml(athlete, profile) {
  const name = [profile?.firstName, profile?.lastName].filter(Boolean).join(" ") || athlete?.athlete || "Athlete";
  const imageUrl = profile && !profile.error ? profile.imageUrl : athlete?.athlete_image_url;
  const initials = initialsFor(name);
  const avatarMarkup = imageUrl
    ? renderImage(imageUrl, "avatar athlete-settings-identity-avatar", initials)
    : `<span class="avatar-fallback athlete-settings-identity-avatar">${escapeHtml(initials)}</span>`;
  return `
    <div class="athlete-settings-identity">
      ${avatarMarkup}
      <span class="athlete-settings-identity-copy">
        <span class="athlete-settings-identity-eyebrow">Account</span>
        <span class="athlete-settings-identity-name">${escapeHtml(name)}</span>
      </span>
    </div>
  `;
}

export function renderAthleteSettingsHtml(athlete, currentUser, emailChangeStatus, profile) {
  return `
    ${renderAthleteSettingsIdentityHtml(athlete, profile)}
    <section class="content-section athlete-simple-view">
      <section class="panel athlete-settings-card">
        <div>
          <p class="muted">Your coach manages your programs and teams. You can edit your own details below.</p>
        </div>
        <div class="athlete-setting-list">
          <article class="athlete-personal-data">
            <strong>Personal data</strong>
            ${renderPersonalDataFormHtml(profile)}
          </article>
          <article>
            <strong>Notifications</strong>
            <span>Future reminders for programs, wellness, and testing.</span>
          </article>
        </div>
      </section>
      ${renderAccountGuidesHtml()}
      ${renderContentLanguageSectionHtml(currentUser, { athlete: true })}
      ${renderAccountEmailPasswordSectionsHtml(currentUser, emailChangeStatus)}
    </section>
  `;
}

// Login-email-change and change-password panels: only ever depend on
// generic currentUser/emailChangeStatus and the role-agnostic backend
// endpoints (PUT /api/auth/me/credentials, POST/GET
// /api/auth/account/email-change/*) - never anything athlete-specific -
// so this is shared as-is between the athlete Account page above and the
// coach Account page (coach-account.js), instead of being duplicated.
export function renderAccountEmailPasswordSectionsHtml(currentUser, emailChangeStatus) {
  return `
    <section class="panel athlete-settings-card">
      <div>
        <p class="eyebrow">Account</p>
        <h3>Login email</h3>
        <p class="muted">The email you use to sign in. Changing it requires confirming the new address before it takes effect.</p>
      </div>
      <p class="account-current-email"><span>Current login email</span> <strong>${escapeHtml(currentUser?.email || "")}</strong></p>
      ${renderEmailChangeStatusHtml(emailChangeStatus)}
    </section>
    <section class="panel athlete-settings-card">
      <div>
        <p class="eyebrow">Account</p>
        <h3>Change password</h3>
        <p class="muted">Change the password you use to sign in. This never changes your login email.</p>
      </div>
      <form class="organization-form" data-account-form="password-change">
        <label class="search-field"><span>Current password</span><input name="currentPassword" type="password" required placeholder="Confirm with your current password" autocomplete="current-password"></label>
        <label class="search-field"><span>New password</span><input name="newPassword" type="password" required minlength="8" placeholder="At least 8 characters" autocomplete="new-password"></label>
        <label class="search-field"><span>Confirm new password</span><input name="confirmNewPassword" type="password" required minlength="8" autocomplete="new-password"></label>
        <p class="builder-error" aria-live="polite"></p>
        <p class="builder-success" aria-live="polite"></p>
        <button class="plain-button" type="submit">Change password</button>
      </form>
    </section>
  `;
}

function renderPersonalDataFormHtml(profile) {
  if (!profile) {
    return `<span class="muted">Loading your profile...</span>`;
  }
  if (profile.error) {
    return `<span class="muted">Could not load your profile. Try reopening Account.</span>`;
  }
  const initials = initialsFor([profile.firstName, profile.lastName].filter(Boolean).join(" ") || "Athlete");
  const preview = profile.imageUrl
    ? renderImage(profile.imageUrl, "avatar athlete-personal-data-preview", initials)
    : `<span class="avatar-fallback athlete-personal-data-preview">${escapeHtml(initials)}</span>`;
  return `
    <form class="organization-form athlete-personal-data-form" data-account-form="personal-data">
      <div class="athlete-personal-data-preview-row">${preview}</div>
      <label class="search-field"><span>First name</span><input name="firstName" required maxlength="100" value="${escapeAttr(profile.firstName)}" autocomplete="given-name"></label>
      <label class="search-field"><span>Last name</span><input name="lastName" maxlength="100" value="${escapeAttr(profile.lastName)}" autocomplete="family-name"></label>
      <label class="search-field"><span>Date of birth</span><input name="birthDate" type="date" max="${escapeAttr(todayIsoUtc())}" value="${escapeAttr(profile.birthDate)}"></label>
      <label class="search-field"><span>Phone</span><input name="phone" type="tel" maxlength="50" value="${escapeAttr(profile.phone)}" autocomplete="tel"></label>
      <label class="search-field"><span>Country</span><input name="country" maxlength="100" value="${escapeAttr(profile.country)}" autocomplete="country-name"></label>
      <label class="search-field"><span>City</span><input name="city" maxlength="100" value="${escapeAttr(profile.city)}" autocomplete="address-level2"></label>
      <label class="search-field">
        <span>Profile photo</span>
        <input name="imageUrl" type="url" maxlength="2000" placeholder="https://..." value="${escapeAttr(profile.imageUrl)}">
      </label>
      <p class="muted athlete-personal-data-photo-hint">Paste a link to an image.</p>
      <p class="builder-error" aria-live="polite"></p>
      <p class="builder-success" aria-live="polite"></p>
      <button class="plain-button" type="submit">Save personal data</button>
    </form>
  `;
}

function todayIsoUtc() {
  return new Date().toISOString().slice(0, 10);
}

function renderEmailChangeStatusHtml(status) {
  if (status?.pending) {
    return `
      <div class="account-email-pending" role="status">
        <p class="builder-success">Your login email has not changed yet. Confirm the link sent to <strong>${escapeHtml(status.newEmail || "")}</strong> to finish - it expires ${escapeHtml(formatExpiryLabel(status.expiresAt))}.</p>
        <div class="account-email-pending-actions">
          <button class="text-action" type="button" data-action="email-change-resend">Resend</button>
          <button class="text-action danger-action" type="button" data-action="email-change-cancel">Cancel request</button>
        </div>
        <p class="builder-error" aria-live="polite" data-role="email-change-pending-error"></p>
      </div>
    `;
  }
  return `
    <form class="organization-form" data-account-form="email-change-request">
      <label class="search-field"><span>New login email</span><input name="newEmail" type="email" required autocomplete="off"></label>
      <label class="search-field"><span>Current password</span><input name="currentPassword" type="password" required placeholder="Confirm with your current password" autocomplete="current-password"></label>
      <p class="builder-error" aria-live="polite"></p>
      <p class="builder-success" aria-live="polite"></p>
      <button class="plain-button" type="submit">Send verification link</button>
    </form>
  `;
}

function formatExpiryLabel(expiresAt) {
  if (!expiresAt) return "soon";
  try {
    return new Date(expiresAt).toLocaleString(undefined, { hour: "numeric", minute: "2-digit", month: "short", day: "numeric" });
  } catch {
    return "soon";
  }
}
