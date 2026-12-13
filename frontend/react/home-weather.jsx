import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";
import { localDateIso, addDaysIso } from "../utils.js";
import { weatherTime } from "../event-weather-panel.js";
import { WeatherHydration, checkTrainingPlace } from "./weather-hydration.jsx";
import { HydrationIcon } from "./athlete-hydration.jsx";

async function checkSession(scope, signal) {
  const { user } = await api("/api/auth/me", { cache: "no-store", signal });
  const workspace = user?.activeWorkspace;
  const active = workspace?.type === "athlete"
    ? ["athlete", user.id, workspace.scopeId]
    : ["coach", user?.id, workspace?.type, workspace?.scopeId];
  return Boolean(user?.id && workspace && JSON.stringify(active) === scope);
}

function activeNow(item, now) {
  return item.at != null && item.at <= now && item.duration && now < item.at + item.duration * 60;
}

function useLookup(key, read) {
  const [state, set] = useState(null);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const finish = value => { if (!controller.signal.aborted) set({ key, ...value }); };
    read(controller.signal).then(data => finish({ data }), () => finish({ failed: true }));
    return () => controller.abort();
  }, [key]);
  return key && state?.key === key ? state : null;
}

// Missing places on real athlete events need an authorized, revision-checked read.
// A failed or incomplete response is never permission to start automatic GPS.
function usePlace(event, config, athlete) {
  const direct = event?.coordinates || (event?.city ? { city: event.city } : null);
  const needsCheck = config?.enabled && athlete && event?.eventId && !direct && !event.placeKnown;
  const checked = useLookup(needsCheck && JSON.stringify([config.version, event]), signal => checkTrainingPlace(event, signal));
  if (!config || (needsCheck && !checked)) return null;
  if (direct) return { input: direct, source: "Venue" };
  if (event?.placeKnown || checked?.failed) return { blocked: true };
  const place = checked?.data?.place;
  if (needsCheck && place !== null && !place) return { blocked: true };
  if (place) {
    const input = Number.isFinite(place.latitude) && Number.isFinite(place.longitude)
      ? { latitude: place.latitude, longitude: place.longitude }
      : place.address || place.text ? { city: place.address || place.text } : null;
    return input ? { input, source: place.name || place.text ? "Venue" : "Your place" } : { blocked: true };
  }
  if (config.city) return { input: { city: config.city }, source: "Club" };
  return { blocked: config.failed };
}

function ForecastLink({ item, config, athlete, open, showTitle }) {
  const today = localDateIso();
  const ongoing = activeNow(item, Date.now() / 1000);
  const inRange = item.day >= today && item.day <= addDaysIso(today, 2);
  const place = usePlace(item, inRange ? config : null, athlete);
  const input = inRange && config?.enabled && place?.input && { ...place.input, ...weatherTime(item) };
  const reading = useLookup(input && JSON.stringify([config.version, input]), signal => api("/api/weather/conditions", {
    method: "POST", body: JSON.stringify(input), signal,
  }));
  const value = reading?.data?.forecast && Number.isFinite(reading.data.temperature)
    ? "Forecast · " + Math.round(reading.data.temperature) + "°C"
    : !config?.enabled || reading?.failed ? "Weather and hydration"
    : item.day < today ? (ongoing ? "In progress" : "Weather and hydration")
    : !inRange ? "Forecast later" : place && !place.input ? "Check location" : "Forecast";
  return <button type="button" className="home-forecast-link" onClick={() => open(item.id)}
    aria-haspopup="dialog" title={item.label}>
    <HydrationIcon name="cloud" />{showTitle && <span>{item.startTime.slice(0, 5)} {item.timezone || "local"} · {item.title}</span>}
    <strong>{value}</strong><span aria-hidden="true">›</span>
  </button>;
}

export function HomeWeather({ events: supplied, scope, viewerId, athleteId, athlete, slots, clubCity, locationReady, failed, privateDay, refreshSchedule, teamId, clubId }) {
  const [attempt, retry] = useState(0);
  const [summary, setSummary] = useState(null);
  const [selected, select] = useState("");
  const dialog = useRef(null);
  const visit = useRef({});
  const [invalid, invalidate] = useState(false);
  useEffect(() => {
    let check;
    const resume = async () => {
      check?.abort();
      const sheet = dialog.current;
      if (!sheet || invalid) return;
      if (document.hidden) {
        if (sheet.open) sheet.inert = true;
        return;
      }
      if (sheet.open) {
        // Keep the draft only for the same account and workspace. Prevent
        // any interaction with the old location while the check is pending.
        sheet.inert = true;
        check = new AbortController();
        const { signal } = check;
        const same = await checkSession(scope, signal).catch(() => false);
        if (signal.aborted) return;
        if (!same) invalidate(true);
        sheet.inert = false;
      } else {
        sheet.inert = false;
        visit.current = { city: visit.current.city };
        retry(n => n + 1);
      }
    };
    document.addEventListener("visibilitychange", resume);
    return () => { check?.abort(); document.removeEventListener("visibilitychange", resume); };
  }, [scope, invalid]);
  const configRead = useLookup(!invalid && JSON.stringify([scope, clubCity, attempt, teamId, clubId]), async signal => {
    if (attempt && !await checkSession(scope, signal)) return { enabled: false, changed: true };
    const { configured } = await api("/api/weather/availability", { signal });
    if (!configured) return { enabled: false };
    if (!attempt && clubCity) return { enabled: true, city: clubCity };
    const schedule = attempt ? await refreshSchedule(signal) : null;
    try {
      const { city } = await api("/api/weather/club-location", { signal });
      return { enabled: true, city, schedule };
    } catch { return { enabled: true, failed: true, schedule }; }
  });
  const config = invalid ? { enabled: false, changed: true }
    : configRead && { version: attempt, ...(configRead.failed ? { enabled: false } : configRead.data) };
  const today = localDateIso();
  const now = Date.now() / 1000;
  // Club refresh reads events only, while the visible Training plan can
  // also contain independent Builder plans. Keep those authorized rows.
  const retained = item => item.day > today || (item.planned && !athlete && !privateDay && item.day === today);
  const events = config?.schedule
    ? [...new Map([...config.schedule, ...supplied.filter(retained)].map(item => [item.id, item])).values()]
    : supplied;
  const sessions = events.filter(item => !item.planned);
  const matches = sessions.filter(item => item.day === today || (item.at != null && localDateIso(new Date(item.at * 1000)) === today));
  const next = sessions.find(item => activeNow(item, now))
    || matches.find(item => item.at == null || item.at >= now)
    || matches.filter(item => !item.duration).at(-1) || null;
  const place = usePlace(locationReady ? next : null, config, athlete);
  const ready = Boolean(locationReady && place && config);
  const nowKey = JSON.stringify([scope, next, ready, place, config?.enabled, failed, attempt]);
  const current = summary?.key === nowKey ? summary : null;
  const selectedEvent = events.find(item => item.id === selected);
  const open = id => {
    select(id);
    if (!dialog.current.open) dialog.current.showModal();
  };
  const target = !config?.changed && current?.weather;
  const identity = viewerId || athleteId;
  const verify = signal => checkSession(scope, signal);
  const home = { key: nowKey, update: setSummary, ready, enabled: config?.enabled, place, visit, verify,
    blocked: failed || place?.blocked, preference: identity && "optimove:weather-source:v1:" + scope,
    retry: () => retry(n => n + 1) };
  const sub = target ? [target.location?.split(",")[0], current.source].filter(Boolean).join(" · ")
    : config?.changed ? "Reload Home" : config?.enabled === false ? "Unavailable" : !ready ? "Checking…" : current?.label || "Choose location";
  return <>
    <button type="button" className="home-weather-now" aria-haspopup="dialog" onClick={() => open("")}
      title={"Weather and hydration · " + sub}>
      <HydrationIcon name="cloud" />
      <span><strong>{target ? "Now · " + Math.round(target.temperature) + "°C" : "Weather"}</strong><small>{sub}</small></span>
      <span aria-hidden="true">›</span>
    </button>
    <dialog className="home-weather-dialog" ref={dialog} aria-label="Weather and hydration"
      onClose={() => select("")} onClick={event => { if (event.target === dialog.current) dialog.current.close(); }}>
      <div className="home-weather-sheet">
        <div className="home-weather-head">
          <strong>Weather and hydration</strong>
          <button type="button" aria-label="Close weather" onClick={() => dialog.current.close()}>×</button>
        </div>
        {events.length > 0 && !config?.changed && <div className="home-weather-tabs">
          <button type="button" aria-pressed={!selectedEvent} onClick={() => select("")}>Now</button>
          <button type="button" aria-pressed={Boolean(selectedEvent)} onClick={() => select(selectedEvent?.id || events.find(item => item.id === next?.id)?.id || events[0].id)}>Training forecast</button>
        </div>}
        {!config?.changed && <div hidden={Boolean(selectedEvent)}>
          <WeatherHydration key={nowKey} home={home} athlete={athlete} viewerId={identity} athleteId={athleteId}
            locationReady={ready} clubCity={config?.city} />
        </div>}
        {config?.changed && <p role="status">Your account or workspace changed. Reload Home to continue.</p>}
        {selectedEvent && !config?.changed && <>
          <label className="home-weather-select">Planned activity
            <select value={selectedEvent.id} onChange={e => select(e.target.value)}>
              {events.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <WeatherHydration activity={selectedEvent} key={JSON.stringify(selectedEvent)} homeForecast
            verify={verify} onPlaceConfirmed={() => retry(n => n + 1)}
            athlete={athlete} athleteId={athleteId} viewerId={identity} clubCity={config?.city} />
        </>}
      </div>
    </dialog>
    {!config?.changed && slots.map(({ element, id }) => {
      const items = id ? events.filter(item => item.id === id) : events.filter(item => item.day === privateDay);
      return createPortal(items.map(item => <ForecastLink key={item.id} item={item} showTitle={!id}
        athlete={athlete} config={config} open={open} />), element);
    })}
  </>;
}
