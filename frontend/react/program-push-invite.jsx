import { useState } from "react";

export function ProgramPushInvite({ installSteps, offerPush, onDismiss, onEnable }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function enable() {
    setBusy(true);
    setError(false);
    if (await onEnable()) {
      onDismiss();
      return;
    }
    setBusy(false);
    setError(true);
  }

  return (
    <section className="app-update-banner program-push-invite" aria-label="OptiMove setup">
      {installSteps && <p className="app-update-text"><strong>Add OptiMove to your Home screen.</strong> {installSteps}</p>}
      {offerPush && <p className="app-update-text">Get alerts on this device when a program is assigned or updated.</p>}
      <div className="app-update-actions">
        {offerPush && <button type="button" className="plain-button compact-button app-update-refresh" onClick={enable} disabled={busy}>Enable alerts</button>}
        <button type="button" className="text-action app-update-later" onClick={onDismiss} disabled={busy}>{offerPush ? "Skip" : "Got it"}</button>
      </div>
      {error && <p className="form-error app-update-busy" role="status">Alerts could not be enabled. Check your device permissions or try again from the bell.</p>}
    </section>
  );
}
