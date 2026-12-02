import { useEffect, useRef, useState } from "react";
import { renderPhoneInstallGuideHtml } from "../phone-install-guide.js";

export function ProgramPushInvite({ installBrowser, offerPush, onDismiss, onEnable, manualInstall = false }) {
  const [browser, setBrowser] = useState(installBrowser);
  const dialog = useRef(null);
  useEffect(() => {
    if (manualInstall && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [manualInstall]);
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

  const content = (
    <>
      {installBrowser && <div className="app-update-text">
        <strong>Add OptiMove to your Home screen.</strong>
        <label className="phone-install-picker">
          Browser
          <select value={browser} onChange={(event) => setBrowser(event.target.value)}>
            <option value="safari">Safari on iPhone</option>
            <option value="chrome">Chrome on Android</option>
            <option value="samsung">Samsung Internet</option>
          </select>
        </label>
        <div dangerouslySetInnerHTML={{ __html: renderPhoneInstallGuideHtml(browser) }} />
      </div>}
      {offerPush && <p className="app-update-text">Get alerts on this device when a program is assigned or updated.</p>}
      <div className="app-update-actions">
        {offerPush && <button type="button" className="plain-button compact-button app-update-refresh" onClick={enable} disabled={busy}>Enable alerts</button>}
        {installBrowser && !manualInstall && <button type="button" className="plain-button compact-button" onClick={onDismiss}>Got it</button>}
        <button type="button" className="text-action app-update-later" onClick={onDismiss} disabled={busy}>{manualInstall ? "Close" : "Skip"}</button>
      </div>
      {error && <p className="form-error app-update-busy" role="status">Alerts could not be enabled. Check your device permissions or try again from the bell.</p>}
    </>
  );
  return manualInstall
    ? <dialog ref={dialog} className="install-app-dialog" aria-label="Install OptiMove" onCancel={(event) => { event.preventDefault(); onDismiss(); }}>{content}</dialog>
    : <section className="app-update-banner program-push-invite" aria-label="OptiMove setup">{content}</section>;
}
