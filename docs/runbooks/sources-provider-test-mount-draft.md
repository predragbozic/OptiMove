# Sources checked Test mount draft

The separate server setting `OPTIMOVE_SOURCES_TEST_ROUTE=true` arms the
reviewed route on the existing service. The default remains off. Do not set it
on production as part of this code-only draft. Verify the role of the actual
app pool can access the approved claim/control path while admission is
physically closed, with no customer-visible behavior change.

At epoch zero the armed service still runs the legacy attempt. Legacy Test,
Connect, Reconnect and Bind hold admission FOR SHARE inside their existing
bounded transaction before any source request. The later operator opening
needs the exclusive lock and cannot cross in-flight opted-in legacy work.
A Test that observed epoch zero before the transaction and enters after it
changed refuses without sending. After any admitted epoch, armed Test selects
the checked path even when admission is re-closed. The armed legacy
Connect/Reconnect/Bind handlers apply their existing participant checks at a
nonzero epoch. Re-closing the database stops new Test reservations and
preserves the settled or ambiguous evidence under the separate operator plan.

All old or unarmed server and operator paths must be independently retired
before any opening. Keep the route armed on every active process after the
first epoch; the database close procedure is the brake. A production cutover
must prove an older or accidentally unarmed process cannot reconnect and fall
back to legacy. This release does not open admission or attach any client
parameter to the choice.

The real-route test uses a disposable PostgreSQL 17 database, a generated
fixture key, and fake source fetch. It proves one legacy result at epoch zero,
a blocked exclusivity attempt during that request, one durable result at an
admitted fixture epoch and a no-send response after closure. It invokes the
existing route, standing checks, decryptor, GPEXE adapter and result sink.

```text
node scripts/test-runner.mjs --project backend --kind disposable --file source-provider-mounted-cutover-disposable.test.mjs
```
