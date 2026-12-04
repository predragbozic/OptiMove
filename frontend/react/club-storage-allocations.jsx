import { useState } from "react";
import { api } from "../api.js";
import { bytesToGigabytes, gigabytesToBytes } from "../media-storage-admin-data.js";
import { formatBytes } from "../utils.js";

export function ClubStorageAllocations({ accountId, onSaved }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [userId, setUserId] = useState("");
  const [limit, setLimit] = useState("");
  const [reason, setReason] = useState("");
  const path = `/api/admin/media/storage-accounts/${encodeURIComponent(accountId)}/allocations`;

  async function load() {
    setBusy(true);
    setError("");
    try { setData(await api(path)); }
    catch { setError("Could not read club allocations."); }
    finally { setBusy(false); }
  }

  async function save(event) {
    event.preventDefault();
    const limitBytes = gigabytesToBytes(limit);
    if (busy || !userId || limitBytes === null || !reason.trim()) return;
    setBusy(true);
    setError("");
    try {
      const next = await api(`${path}/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        body: JSON.stringify({ limitBytes, expectedRevision: data.revision, reason }),
      });
      setData(next);
      setReason("");
      onSaved(next.revision);
    } catch (failure) {
      const code = failure.data?.code;
      if (code === "revision_conflict") {
        await load();
        setError("Allocations changed elsewhere. Review the current totals before saving again.");
      } else if (code === "club_allocations_exceed_limit") {
        setError("The allocations would exceed the club’s total storage.");
      } else if (code === "allocation_has_pending_uploads") {
        setError("This coach has uploads in progress. Wait for them to finish before lowering the allocation.");
      } else {
        setError("Could not save the allocation.");
      }
    } finally { setBusy(false); }
  }

  return <div className="storage-admin-form">
    <button type="button" className="text-action" aria-expanded={open} onClick={() => {
      setOpen(!open);
      if (!open) void load();
    }}>Coach allocations</button>
    {open && <>
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert" className="builder-error">{error}</p>}
      {data && <>
        <p>Club total {formatBytes(data.clubLimitBytes)} · Allocated {formatBytes(data.allocatedBytes)} · Unallocated {formatBytes(data.unallocatedBytes)}</p>
        <form className="storage-admin-form" onSubmit={save}>
          <label className="search-field"><span>Coach</span>
            <select required value={userId} onChange={event => {
              const id = event.target.value;
              setUserId(id);
              setLimit(bytesToGigabytes(data.members.find(member => member.userId === id)?.limitBytes ?? "0"));
            }}>
              <option value="">Choose coach</option>
              {data.members.map(member => <option key={member.userId} value={member.userId}>
                {member.name} · {formatBytes(member.limitBytes)}{member.eligible ? "" : " (inactive)"}
              </option>)}
            </select>
          </label>
          <label className="search-field"><span>Allocation (GB, 0 disables uploads)</span>
            <input required inputMode="decimal" value={limit} onChange={event => setLimit(event.target.value)} />
          </label>
          <label className="search-field"><span>Reason</span>
            <input required maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} />
          </label>
          <button type="submit" className="plain-button" disabled={busy || !userId || !reason.trim() || gigabytesToBytes(limit) === null}>Save allocation</button>
        </form>
      </>}
    </>}
  </div>;
}
