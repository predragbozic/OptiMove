import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";
import { localDateIso, addDaysIso } from "../utils.js";
import { weatherTime } from "../event-weather-panel.js";
import { WeatherHydration, checkTrainingPlace } from "./weather-hydration.jsx";
import { HydrationIcon } from "./athlete-hydration.jsx";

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
  const inRange = item.day >= today && item.day <= addDaysIso(today, 2);
  const place = usePlace(item, inRange ? config : null, athlete);
  const input = inRange && config?.enabled && place?.input && { ...place.input, ...weatherTime(item) };
  const reading = useLookup(input && JSON.stringify([config.version, input]), signal => api("/api/weather/conditions", {
    method: "POST", body: JSON.stringify(input), signal,
  }));
  const value = reading?.data?.forecast && Number.isFinite(reading.data.temperature)
    ? "Forecast · " + Math.round(reading.data.temperature) + "°C"
    : !config?.enabled || reading?.failed ? "Weather and hydration"
    : !inRange ? "Forecast later" : place && !place.input ? "Check location" : "Forecast";
  return <button type="button" className="home-forecast-link" onClick={() => open(item.id)}
    aria-haspopup="dialog" title={item.label}>
    <HydrationIcon name="cloud" />{showTitle && <span>{item.startTime.slice(0, 5)} · {item.title}</span>}
    <strong>{value}</strong><span aria-hidden="true">›</span>
  </button>;
}

export function HomeWeather({ events, scope, viewerId, athleteId, athlete, slots, clubCity, locationReady, failed, privateDay }) {
  const [attempt, retry] = useState(0);
  const [summary, setSummary] = useState(null);
  const [selected, select] = useState("");
  const dialog = useRef(null);
  useEffect(() => {
    // Keep a partially filled hydration log intact while the dialog is open.
    const resume = () => {
      if (!document.hidden && !dialog.current?.open) retry(n => n + 1);
    };
    document.addEventListener("visibilitychange", resume);
    return () => document.removeEventListener("visibilitychange", resume);
  }, []);
  const configRead = useLookup(JSON.stringify([scope, clubCity, attempt]), async signal => {
    const { configured } = await api("/api/weather/availability", { signal });
    if (!configured) return { enabled: false };
    if (clubCity) return { enabled: true, city: clubCity };
    try {
      const { city } = await api("/api/weather/club-location", { signal });
      return { enabled: true, city };
    } catch { return { enabled: true, failed: true }; }
  });
  const config = configRead && { version: attempt, ...(configRead.failed ? { enabled: false } : configRead.data) };
  const today = localDateIso();
  const now = Date.now() / 1000;
  const matches = events.filter(item => item.day === today && !item.planned);
  const next = matches.find(item => item.at != null && item.at <= now && item.duration && now < item.at + item.duration * 60)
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
  const target = current?.weather;
  const identity = viewerId || athleteId;
  const home = { key: nowKey, update: setSummary, ready, enabled: config?.enabled, place,
    blocked: failed || place?.blocked, preference: identity && "optimove:weather-source:v1:" + scope,
    retry: () => retry(n => n + 1) };
  const sub = target ? [target.location?.split(",")[0], current.source].filter(Boolean).join(" · ")
    : config?.enabled === false ? "Unavailable" : !ready ? "Checking…" : current?.label || "Choose location";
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
        {events.length > 0 && <div className="home-weather-tabs">
          <button type="button" aria-pressed={!selectedEvent} onClick={() => select("")}>Now</button>
          <button type="button" aria-pressed={Boolean(selectedEvent)} onClick={() => select(selectedEvent?.id || events[0].id)}>Training forecast</button>
        </div>}
        <div hidden={Boolean(selectedEvent)}>
          <WeatherHydration key={nowKey} home={home} athlete={athlete} viewerId={identity} athleteId={athleteId}
            locationReady={ready} clubCity={config?.city} />
        </div>
        {selectedEvent && <>
          <label className="home-weather-select">Planned activity
            <select value={selectedEvent.id} onChange={e => select(e.target.value)}>
              {events.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </label>
          <WeatherHydration activity={selectedEvent} key={JSON.stringify(selectedEvent)} homeForecast
            onPlaceConfirmed={() => retry(n => n + 1)}
            athlete={athlete} athleteId={athleteId} viewerId={identity} clubCity={config?.city} />
        </>}
      </div>
    </dialog>
    {slots.map(({ element, id }) => {
      const items = id ? events.filter(item => item.id === id) : events.filter(item => item.day === privateDay);
      return createPortal(items.map(item => <ForecastLink key={item.id} item={item} showTitle={!id}
        athlete={athlete} config={config} open={open} />), element);
    })}
  </>;
}
