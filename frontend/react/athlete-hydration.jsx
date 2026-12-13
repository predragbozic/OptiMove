import { useEffect, useState } from "react";
import { makeHydrationMeasurement, similarHydrationMeasurement } from "../hydration-measurement.js";

const paths = {
  cloud: "M7 18h11a4 4 0 1 0-1-7.9A6 6 0 0 0 5.5 10 4.1 4.1 0 0 0 7 18Z",
  glass: "M5 4h14l-2 16H7L5 4Zm1 7c2-2 4 2 6 0s4 2 6 0",
  temperature: "M9 14.8V6a3 3 0 1 1 6 0v8.8a5 5 0 1 1-6 0ZM12 10v8",
  drop: "M12 3c3 4 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 3-7 6-11Z",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19",
  device: "M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 1v4m0 14v4M1 12h4m14 0h4M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  place: "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM9 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  edit: "M14 5l5 5M4 15 16 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L9 20l-6 1 1-6Z",
};

export function HydrationIcon({ name }) {
  return <svg className="weather-line-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

const measurementEvent = "optimove:hydration-measurement";
const sessionNotes = {
  warm: "Warm conditions. Keep water nearby and use drink breaks.",
  demanding: "Demanding session. Plan when you can take drink breaks.",
  warmAndDemanding: "Warm, demanding session. Plan drink breaks in advance.",
};

export function HydrationPreparationNotes({ guidance }) {
  if (!guidance) return null;
  return <>
    <p>{sessionNotes[guidance]}</p>
    <p>Consider bringing an electrolyte drink, especially if you usually sweat heavily.</p>
  </>;
}
function readMeasurements(key) {
  try {
    const records = key && JSON.parse(localStorage.getItem(key));
    return Array.isArray(records) ? records : [];
  } catch { return []; }
}

export function AthleteHydration({ athleteId, minutes, intensity, preparation, estimateLimited, hasWeather, guidance, recovery = false }) {
  const key = athleteId ? "optimove:hydration:" + athleteId : null;
  const [, refresh] = useState(0);
  const [status, setStatus] = useState("");
  const [completed, setCompleted] = useState(null);
  const sample = similarHydrationMeasurement(readMeasurements(key), Number(minutes), intensity);

  useEffect(() => {
    const update = () => refresh(value => value + 1);
    window.addEventListener(measurementEvent, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(measurementEvent, update);
      window.removeEventListener("storage", update);
    };
  }, []);

  function save(event) {
    event.preventDefault();
    if (!key) return;
    setCompleted(null);
    const fields = new FormData(event.currentTarget);
    const before = Number(fields.get("before"));
    const after = Number(fields.get("after"));
    const sample = makeHydrationMeasurement({
      before, after,
      drank: Number(fields.get("drank")), urine: Number(fields.get("urine")),
      minutes: Number(fields.get("minutes")), intensity: fields.get("intensity"),
    });
    if (!sample) return setStatus("Check the measurements. They did not show a usable sweat loss.");
    try {
      localStorage.setItem(key, JSON.stringify([sample, ...readMeasurements(key)].slice(0, 20)));
    } catch {
      return setStatus("This browser could not save the measurement.");
    }
    event.currentTarget.reset();
    setStatus("Measurement saved on this device.");
    setCompleted({
      sweatLoss: Math.round(sample.rate * sample.minutes / 60),
      rate: sample.rate,
      massChangePercent: (after - before) / before * 100,
    });
    window.dispatchEvent(new Event(measurementEvent));
  }

  if (!recovery && !sample && preparation == null && !guidance && !estimateLimited) return null;
  const canLog = key && (recovery || guidance || estimateLimited);
  return <div className="hydration-note">
    <HydrationIcon name="glass" />
    <div>
      <div aria-live="polite">
        {recovery ? <strong>Review your fluid loss after training</strong> : sample
          ? <><strong>Estimated sweat loss · {Math.round(sample.rate * Number(minutes) / 60)} mL</strong>
            <p>Based on your {sample.minutes}-minute {sample.intensity}-intensity session ({sample.rate} mL/h).</p></>
          : preparation != null ? <><strong>Water to bring · about {preparation} mL</strong>
            {!hasWeather && <p>Based on duration and intensity only.</p>}</>
          : <strong>{estimateLimited ? "Measure sweat loss for a closer estimate" : "Training hydration"}</strong>}
        {!recovery && <HydrationPreparationNotes guidance={guidance} />}
        {canLog && !recovery && <p>For a more precise estimate, weigh yourself before and after training and log what you drank.</p>}
      </div>
      {canLog && <details className="weather-location-info">
        <summary>Log a completed session</summary>
        <p>See your estimated sweat loss, sweat rate and body mass change after logging the session.</p>
        <p>Use the same scale and similar dry clothing. Only the calculated measurement is saved on this device.</p>
        <form className="hydration-measurement" onSubmit={save}>
          <label>Before (kg)<input name="before" type="number" min="1" step="any" required /></label>
          <label>After (kg)<input name="after" type="number" min="1" step="any" required /></label>
          <label>Drank (L)<input name="drank" type="number" min="0" step="any" required /></label>
          <label>Urine during session (L)<input name="urine" type="number" min="0" step="any" placeholder="0 if none" /></label>
          <label>Duration (minutes)<input name="minutes" type="number" min="15" max="180" defaultValue={minutes} required /></label>
          <label>Intensity<select name="intensity" defaultValue={intensity}>
            <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
          </select></label>
          <button type="submit" className="plain-button compact-button">Save measurement</button>
        </form>
        <div role="status">
          <p>{status}</p>
          {completed && <>
            <p>Estimated sweat loss · {completed.sweatLoss} mL ({completed.rate} mL/h)</p>
            <p>Body mass change · {Math.abs(completed.massChangePercent).toFixed(1)}% {completed.massChangePercent < 0 ? "lower" : completed.massChangePercent > 0 ? "higher" : "(unchanged)"}</p>
            <p>OptiMove can use this measurement to estimate sweat loss for a similar session.</p>
          </>}
        </div>
      </details>}
    </div>
  </div>;
}
