import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api.js";
import { estimateHydration } from "../weather-hydration.js";
import { weatherTime } from "../event-weather-panel.js";
import { AthleteHydration, HydrationIcon } from "./athlete-hydration.jsx";

const empty = { temperature: "", humidity: "", uv: "" };
const number = value => value === "" ? null : Number(value);
const formatTime = (value, timeZone = "UTC") => {
  if (!value) return "Unavailable";
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone }).format(value * 1000) + " · " + timeZone; }
  catch { return formatTime(value, "UTC"); }
};
const formatClock = (value, timeZone = "UTC") => {
  if (!value) return "Unavailable";
  try { return new Intl.DateTimeFormat(undefined, { timeStyle: "short", timeZone }).format(value * 1000); }
  catch { return formatClock(value, "UTC"); }
};

const activityKey = item => String(item?.id ?? item?.eventId ?? "");

function WeatherSource({ weather, viewerId }) {
  const noticeId = useId();
  const trigger = useRef(null);
  const panel = useRef(null);
  const preference = viewerId ? "optimove:weather-notice:v1:" + viewerId : null;
  const [expanded, setExpanded] = useState(() => {
    try { return !preference || localStorage.getItem(preference) !== "dismissed"; }
    catch { return true; }
  });
  const timestamp = weather.forecast ? weather.fetchedAt : weather.updatedAt;

  function closeNotice() {
    if (preference) {
      try { localStorage.setItem(preference, "dismissed"); }
      catch { /* Keep the toggle usable when storage is blocked. */ }
    }
    setExpanded(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!expanded) return;
    const button = trigger.current;
    const notice = panel.current;
    const card = button.closest(".weather-hydration");
    // Leave the readings and the water estimate clear when either side of the card fits.
    function positionNotice() {
      if (notice.hidden) return;
      const anchor = button.getBoundingClientRect();
      const bounds = card.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const { offsetHeight: height, offsetWidth: width } = notice;
      const top = bounds.bottom + 8 + height <= clientHeight - 80 ? bounds.bottom + 8
        : bounds.top - 8 - height >= 80 ? bounds.top - 8 - height
        : anchor.top < clientHeight / 2 ? anchor.bottom + 4 : anchor.top - height - 4;
      notice.style.top = Math.max(8, Math.min(top, clientHeight - height - 8)) + "px";
      notice.style.left = Math.max(8, Math.min(anchor.right - width, clientWidth - width - 8)) + "px";
    }
    const observer = new IntersectionObserver(([entry]) => {
      notice.hidden = !entry.isIntersecting;
      positionNotice();
    });
    observer.observe(button);
    const resize = new ResizeObserver(positionNotice);
    resize.observe(card);
    window.addEventListener("resize", positionNotice);
    window.addEventListener("scroll", positionNotice, true);
    return () => {
      observer.disconnect();
      resize.disconnect();
      window.removeEventListener("resize", positionNotice);
      window.removeEventListener("scroll", positionNotice, true);
    };
  }, [expanded]);

  const message = "For guidance only. Estimates may be inaccurate for your place or time. For safety, flights, marine navigation or emergencies, always check official weather services and authorities.";
  return <>
    <div className="weather-source">
      <span>
        <span title={formatTime(timestamp, weather.timezone)}>
          {weather.forecast ? "Fetched" : "Updated"} {formatClock(timestamp, weather.timezone)}
        </span>{" · "}<a href="https://www.weatherapi.com/" target="_blank" rel="noopener noreferrer">WeatherAPI.com</a>
      </span>
      <button type="button" className="weather-notice-toggle" ref={trigger}
        aria-label="Weather notice" aria-expanded={expanded}
        aria-controls={expanded ? noticeId : undefined}
        onKeyDown={event => { if (expanded && event.key === "Escape") { event.stopPropagation(); closeNotice(); } }}
        onClick={() => expanded ? closeNotice() : setExpanded(true)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.5" />
        </svg>
      </button>
    </div>
    {expanded && <aside className="weather-notice" id={noticeId} ref={panel} hidden
      onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); closeNotice(); } }}>
      <p className="weather-advisory">{message}</p>
      <button type="button" aria-label="Close weather notice" onClick={closeNotice}>×</button>
    </aside>}
  </>;
}

export function WeatherHydration(props) {
  // Keep the choice across a keyed form reset. A planned row can have an id but no calendar eventId.
  const [selection, setSelection] = useState("");
  const selected = selection ? props.events?.find(item => activityKey(item) === selection) : null;
  const ready = !props.athlete || props.locationReady;
  const relevant = props.activity || (ready && (selected || (props.athlete && props.upcoming))) || null;
  useEffect(() => {
    if (selection && !selected) setSelection("");
  }, [selection, selected]);

  // Re-entering an athlete's event always starts with a fresh place and revision check.
  // Keep the coach's standalone calculator draft while browsing the schedule.
  const context = props.athlete || props.activity ? relevant : null;
  const key = JSON.stringify([props.athlete, activityKey(context), context?.eventId, context?.at,
    context?.localAt, context?.day, context?.startTime, context?.timezone,
    context?.city, context?.coordinates, context?.placeKnown, context?.revision]);
  return <WeatherForm key={key} {...props} relevant={relevant} onSelect={setSelection} />;
}

function WeatherForm({ events = [], clubCity: suppliedCity, athlete = false, athleteId, viewerId = athleteId, locationReady = false, activity = null, recovery = false, relevant, onSelect }) {
  const [resolvedCity, setResolvedCity] = useState(null);
  const clubCity = suppliedCity || resolvedCity;
  const [city, setCity] = useState("");
  const [draft, setDraft] = useState(empty);
  const [minutes, setMinutes] = useState(() => String(relevant?.duration ?? activity?.duration ?? 60));
  const [intensity, setIntensity] = useState("medium");
  const [estimateRequested, setEstimateRequested] = useState(false);
  const [weather, setWeather] = useState(null);
  const [status, setStatus] = useState("");
  const [manual, setManual] = useState(false);
  const [configured, setConfigured] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [phonePlace, setPhonePlace] = useState(null);
  const root = useRef(null);
  const gps = useRef(null);
  const edited = useRef(false);
  const [confirming, setConfirming] = useState(false);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    if (recovery) return;
    const controller = new AbortController();
    const finish = enabled => {
      if (controller.signal.aborted) return;
      setConfigured(enabled);
      if (!enabled) setManual(true);
    };
    void api("/api/weather/availability", { signal: controller.signal })
      .then(data => finish(data?.configured === true), () => finish(false));
    return () => controller.abort();
  }, [attempt, recovery]);
  useEffect(() => {
    if (!configured || suppliedCity || athlete || activity) return;
    const controller = new AbortController();
    void api("/api/weather/club-location", { signal: controller.signal }).then(({ city }) => {
      if (!controller.signal.aborted) setResolvedCity(city);
    }, () => {});
    return () => controller.abort();
  }, [configured, suppliedCity, athlete, activity]);

  const [checked, setChecked] = useState(null);
  const [savedPlace, setSavedPlace] = useState(null);
  const eventKey = relevant?.eventId;
  const known = Boolean((athlete || activity) && (relevant?.city || relevant?.coordinates || relevant?.placeKnown));
  const checkRequired = configured && athlete && !recovery && eventKey && !known;
  const canLocate = configured && !recovery && !known && !savedPlace && (!athlete || activity || locationReady)
    && (!checkRequired || (checked?.id === eventKey && checked.place === null));
  const eventZone = relevant?.timezone || checked?.timezone;
  const scheduled = weatherTime({ ...relevant, timezone: eventZone,
    day: relevant?.day || checked?.day, startTime: relevant?.startTime || checked?.startTime });
  const upcoming = scheduled.at != null ? scheduled.at * 1000 > Date.now() : Boolean(scheduled.localAt);
  const placeConfirmed = Boolean(savedPlace && !checked?.place?.name && !checked?.place?.address && !checked?.place?.text);
  function visible() {
    const element = root.current;
    return !document.hidden && element?.isConnected && !element.closest("details:not([open]), [hidden]");
  }

  useEffect(() => {
    if (!checkRequired) return;
    const controller = new AbortController();
    void api("/api/calendar/events/" + eventKey + "/my-weather-place", { signal: controller.signal }).then(({ event }) => {
      if (controller.signal.aborted) return;
      if (event?.id !== eventKey || !Number.isSafeInteger(event.revision) || event.revision < 1 || event.place === undefined) {
        throw new Error("Incomplete location check");
      }
      if ((event.day && relevant.day && event.day !== relevant.day)
          || (event.startTime && relevant.startTime && event.startTime.slice(0, 5) !== relevant.startTime.slice(0, 5))
          || (event.timezone && relevant.timezone && event.timezone !== relevant.timezone)) throw new Error("Training changed");
      setChecked(event);
      const place = event.place;
      if (Number.isFinite(place?.latitude) && Number.isFinite(place?.longitude)) {
        setSavedPlace({ latitude: Number(place.latitude.toFixed(2)), longitude: Number(place.longitude.toFixed(2)) });
      } else if (place?.address || place?.text) setSavedPlace({ city: place.address || place.text });
    }).catch(() => {
      if (controller.signal.aborted || edited.current) return;
      setStatus("Could not check the training location.");
      setManual(true);
    });
    return () => controller.abort();
  }, [checkRequired, eventKey]);

  useEffect(() => {
    if (!athlete || !eventKey || !upcoming || !canLocate || !visible()) return;
    let active = true;
    const cancel = () => { if (document.hidden) active = false; };
    document.addEventListener("visibilitychange", cancel);
    void Promise.resolve().then(() => {
      if (active && visible() && !edited.current && !pending.current) return navigator.permissions?.query({ name: "geolocation" });
    }).then(permission => {
      if (!permission || !active || !visible() || edited.current || pending.current) return;
      if (permission.state === "granted") locate(permission);
      else if (permission.state === "denied") setManual(true);
    }).catch(() => { if (active && !edited.current) setManual(true); });
    return () => { active = false; document.removeEventListener("visibilitychange", cancel); };
  }, [athlete, eventKey, upcoming, canLocate]);

  useEffect(() => {
    if (!configured || (!activity && !athlete) || recovery || !visible() || edited.current) return;
    const place = savedPlace || relevant?.coordinates || (relevant?.city ? { city: relevant.city } : null);
    if (!place) return;
    const controller = start("Loading weather…");
    void lookup({ ...place, ...scheduled }, controller);
    return () => controller.abort();
  }, [configured, savedPlace, recovery, scheduled.at, scheduled.localAt]);

  function abandonDevice() {
    edited.current = true;
    gps.current?.abort();
    gps.current = null;
    setPhonePlace(null);
  }

  function pauseDevice() {
    if (!gps.current) return;
    abandonDevice();
    setStatus("Location was paused. Tap Use device location to try again.");
  }

  useEffect(() => {
    const pause = () => { if (document.hidden) pauseDevice(); };
    document.addEventListener("visibilitychange", pause);
    window.addEventListener("pagehide", pauseDevice);
    return () => {
      document.removeEventListener("visibilitychange", pause);
      window.removeEventListener("pagehide", pauseDevice);
    };
  }, []);

  function manualLookup(input) {
    abandonDevice();
    setWeather(null);
    void lookup(input);
  }

  function start(message) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setStatus(message);
    return controller;
  }

  async function lookup(input, controller = start("Loading weather…")) {
    if (controller.signal.aborted) return;
    setStatus("Loading weather…");
    try {
      const data = await api("/api/weather/conditions", {
        method: "POST", body: JSON.stringify(input), signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setWeather(data);
      setManual(false);
      setStatus("");
      return data;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 503) {
        setConfigured(false);
        setWeather(null);
        setPhonePlace(null);
        setStatus("");
        setManual(true);
        return;
      }
      const message = athlete ? "Weather is unavailable for this training." : error.data?.error === "weather_forecast_hour_missing"
        ? "No forecast for this time. The free plan covers today and the next two days. Enter conditions or try closer to the activity."
        : error.status === 422 ? "Weather unavailable for this place. Try a nearby city or enter conditions."
        : "Could not load weather. Try again or enter conditions.";
      setStatus(message);
      setWeather(null);
      setManual(true);
    }
  }

  function locate(permission) {
    if (!canLocate || !visible() || confirming) return;
    const controller = start("Locating device…");
    gps.current = controller;
    setPhonePlace(null);
    setWeather(null);
    const denied = () => {
      if (controller.signal.aborted) return;
      gps.current = null;
      setStatus(athlete ? "Device location is unavailable. Check your browser permissions." : "Device location is unavailable. Enter a city or enter conditions.");
      setWeather(null);
      setManual(true);
    };
    const positioned = ({ coords }) => {
      if (controller.signal.aborted) return;
      if (!visible()) return pauseDevice();
      if (permission && permission.state !== "granted") return denied();
      if (!Number.isFinite(coords?.latitude) || !Number.isFinite(coords?.longitude)) return denied();
      const position = { latitude: Number(coords.latitude.toFixed(2)), longitude: Number(coords.longitude.toFixed(2)) };
      void lookup(position, controller).then(data => {
        if (controller.signal.aborted || !visible() || (permission && permission.state !== "granted")) return;
        // The phone supplies a place only. The forecast clock always comes from the training.
        if (!data) return;
        try {
          if (typeof data.timezone !== "string" || !data.timezone) throw new Error("Missing zone");
          new Intl.DateTimeFormat("en", { timeZone: data.timezone });
        } catch {
          if (eventKey) setStatus("The training time zone could not be verified.");
          return;
        }
        if (eventKey) setPhonePlace({ ...position, timezone: data.timezone });
      });
    };
    try {
      if (!navigator.geolocation?.getCurrentPosition) return denied();
      navigator.geolocation.getCurrentPosition(positioned, denied, { timeout: 8000, maximumAge: 0 });
    } catch { denied(); }
  }

  async function confirmTrainingPlace() {
    if (!athlete || !eventKey || checked?.id !== eventKey || !phonePlace || !canLocate || !visible() || confirming || !upcoming) return;
    if (scheduled.at != null && scheduled.at * 1000 <= Date.now()) return;
    const controller = start("Confirming place…");
    gps.current = controller;
    setConfirming(true);
    try {
      await api("/api/calendar/events/" + eventKey + "/my-weather-place", {
        method: "PUT", signal: controller.signal,
        body: JSON.stringify({ ...phonePlace, eventRevision: checked.revision }),
      });
      if (controller.signal.aborted || !visible()) return;
      gps.current = null;
      edited.current = false;
      setPhonePlace(null);
      setWeather(null);
      setSavedPlace({ latitude: phonePlace.latitude, longitude: phonePlace.longitude });
    } catch {
      if (!controller.signal.aborted) {
        setPhonePlace(null);
        setStatus("Could not confirm this place. Reopen the event to check its time and place.");
        setManual(true);
      }
    } finally { setConfirming(false); }
  }

  function enterConditions() {
    abandonDevice();
    pending.current?.abort();
    setWeather(null);
    setManual(true);
    setStatus("");
  }

  const conditions = weather ? {
    temperature: String(weather.temperature), humidity: String(weather.humidity), uv: weather.uv == null ? "" : String(weather.uv),
  } : draft;
  const result = (!athlete || estimateRequested) && estimateHydration({
    temperature: athlete && !weather ? 20 : number(conditions.temperature),
    humidity: athlete && !weather ? 60 : number(conditions.humidity),
    uv: number(conditions.uv), minutes: number(minutes), intensity,
  });

  if (recovery) return athlete && <div className="weather-hydration weather-hydration-athlete">
    <AthleteHydration athleteId={athleteId} minutes={minutes} intensity={intensity} recovery />
  </div>;
  const forecastCity = relevant?.city || clubCity;
  const forecastPlace = savedPlace || relevant?.coordinates || (forecastCity ? { city: forecastCity } : null);
  const choices = events.filter(item => activityKey(item) && (athlete || item.coordinates || item.city || clubCity));
  const sessionFields = <div className="weather-hydration-fields">
    <label>Duration (minutes)<input type="number" min="15" max="180" step="1" value={minutes}
      onChange={event => setMinutes(event.target.value)} /></label>
    <label>Intensity<select value={intensity} onChange={event => setIntensity(event.target.value)}>
      <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
    </select></label>
  </div>;
  return <section ref={root} className={athlete ? "weather-hydration weather-hydration-athlete" : "weather-hydration"} aria-label="Weather and hydration">
    {activity ? <p>{activity.label}</p> : <h2>Weather and hydration</h2>}
    {athlete && !activity && relevant && <p>{relevant.title || relevant.label}</p>}
    {configured === false && <div className="weather-offline">
      <p role="status">{athlete ? "Weather unavailable." : "Live weather is unavailable. Enter conditions below to use the calculator."}</p>
      <button type="button" onClick={() => {
        setConfigured(null);
        setAttempt(value => value + 1);
      }} className="plain-button compact-button">Retry weather</button>
    </div>}
    {configured && !athlete && <form onSubmit={event => {
      event.preventDefault();
      manualLookup({ city: city.trim(), ...scheduled });
    }}>
      <label>City or training location<input value={city} onChange={event => {
        abandonDevice();
        pending.current?.abort();
        setStatus("");
        setWeather(null);
        setCity(event.target.value);
      }} maxLength={160} required /></label>
      <button type="submit" disabled={!city.trim()}>Check weather</button>
    </form>}
    {!athlete && configured !== false && <div className="weather-hydration-actions">
      {configured && clubCity && <button type="button" onClick={() => manualLookup({ city: clubCity, ...scheduled })}><HydrationIcon name="place" />Use club location</button>}
      {configured && <button type="button" disabled={!canLocate || confirming} onClick={() => locate()}><HydrationIcon name="device" />Use device location</button>}
      <button type="button" onClick={enterConditions}><HydrationIcon name="edit" />Enter conditions</button>
    </div>}
    {athlete && canLocate && !weather && <div className="weather-hydration-actions">
      <button className="plain-button compact-button" type="button" disabled={confirming || status === "Locating device…" || status === "Loading weather…"} onClick={() => locate()}>
        <HydrationIcon name="device" />Use my location
      </button>
    </div>}
    {configured && !athlete && !activity && choices.length > 0 && <form onSubmit={event => {
      event.preventDefault();
      if (relevant && forecastPlace) manualLookup({ ...forecastPlace, ...scheduled });
    }}>
      <label>Planned activity<select value={activityKey(relevant)} disabled={athlete && !locationReady} onChange={event => {
        abandonDevice();
        pending.current?.abort();
        setWeather(null);
        setStatus("");
        onSelect(event.target.value);
      }}>
        <option value="">{athlete ? "Next training" : "Choose an activity"}</option>
        {choices.map(item => <option key={activityKey(item)} value={activityKey(item)}>{item.label}</option>)}
      </select></label>
      <button type="submit" disabled={!relevant || !forecastPlace}>Check forecast</button>
    </form>}
    {configured && (!athlete || (canLocate && !weather)) && <details className="weather-location-info">
      <summary>Location privacy</summary>
      <p>WeatherAPI.com receives the selected place or approximate coordinates.</p>
    </details>}
    <div role="status">{status}</div>
    {athlete && eventKey && phonePlace && canLocate && upcoming && <div>
      <p>Device conditions are current. Confirm this place for your training at {relevant.startTime?.slice(0, 5)} ({eventZone || "local time at venue"}).</p>
      <button type="button" disabled={confirming} onClick={confirmTrainingPlace}>Confirm this training place</button>
    </div>}
    {placeConfirmed && <p>Training place confirmed for you.</p>}
    {weather && <div className="weather-result">
      <strong>{weather.forecast ? "Forecast" : "Current conditions"} · {weather.location}</strong>
      <div className="weather-metrics">
        <span><HydrationIcon name="temperature" />{conditions.temperature} °C</span>
        <span><HydrationIcon name="drop" />{conditions.humidity}% humidity</span>
        <span><HydrationIcon name="sun" />UV {conditions.uv || "unavailable"}</span>
      </div>
      {weather.forecast && <p>Forecast hour {weather.timezone ? formatTime(weather.validAt, weather.timezone) : weather.localTime ? weather.localTime + " · local time at venue" : formatTime(weather.validAt)}</p>}
      <WeatherSource key={viewerId} weather={weather} viewerId={viewerId} />
    </div>}
    {manual && !athlete && <div className="weather-hydration-fields">
      {[["temperature", "Temperature (°C)", -90, 65], ["humidity", "Humidity (%)", 0, 100], ["uv", "UV index (optional)", 0, 30]]
        .map(([key, label, min, max]) => <label key={key}>{label}<input type="number" min={min} max={max} step="any"
          value={conditions[key]} onChange={event => {
            edited.current = true;
            setDraft({ ...draft, [key]: event.target.value });
          }} /></label>)}
    </div>}
    {athlete && <AthleteHydration athleteId={athleteId} minutes={minutes} intensity={intensity}
      preparation={result && result.rate < 1200 ? result.total : null} hasWeather={Boolean(weather)} />}
    {athlete ? <details className="weather-location-info weather-session-options">
      <summary>Estimate water for training</summary>
      <form onSubmit={event => {
        event.preventDefault();
        setEstimateRequested(true);
      }}>
        {sessionFields}
        <button type="submit" className="plain-button compact-button">Calculate</button>
      </form>
    </details> : sessionFields}
    {!athlete && result && <div className="hydration-note" aria-live="polite">
        <HydrationIcon name="glass" />
        <div>
          <strong>{result.rate >= 1200 ? "Measure sweat loss for a closer estimate" : "Approximate hydration estimate · " + result.total + " mL"}</strong>
          {result.electrolytes && <p>Consider electrolytes if sweating heavily.</p>}
        </div>
      </div>}
  </section>;
}
