# Sources pool build tags

The application pool can expose its service build as PostgreSQL connection
metadata for the Sources operator inventory. The database gate controls
provider admission independently.

## Configuration

Set `OPTIMOVE_DB_BUILD_TAGS=true` only on the existing application deployment
when preparing a supervised drain. The application uses the same full lowercase
`RENDER_GIT_COMMIT` served by `/api/health`. The resulting
`optimove-sources-build:<sha>` label uses
exactly 63 ASCII bytes. Environment values and database connection strings
remain out of error messages.

Unset, empty or `false` retains the existing pool settings. An explicit
`application_name` in the connection URL or `PGAPPNAME` keeps its existing
precedence. If enabling the option would conflict with a configured name or a
startup option that sets the name, startup reports that configuration conflict
without overriding it. Resolve the conflict in the operator configuration or
leave tagging off.

## Deployment sequence

1. Deploy the code with the opt-in unset. Check that health reports the exact
   deployed SHA and the existing Sources Test still follows the legacy path.
2. In a separate operator change, set only `OPTIMOVE_DB_BUILD_TAGS=true` on the
   existing application service. Restart that service and check its health SHA
   again. Run the read-only query below from the app's actual database access
   path, including any pooler used by the service. Confirm that its new
   connections report the exact tag. If the pooler replaces or hides the
   tag, hold the drain check until the operator can identify those callers
   through an independently verified mechanism.
3. Keep the Sources admission setting closed throughout this sequence. If the
   tag check fails or the service cannot start, remove the opt-in, restart the
   same service, and confirm healthy legacy traffic.

## Read-only verification

Compare the exact health build SHA with the pooled connections in the target
database. Keep the existing deployment and database accounts; do not enable
Sources provider admission during this check.

```sql
select nullif(application_name, '') as application_name, count(*) as connections
from pg_stat_activity
where datname=current_database() and backend_type='client backend'
  and pid <> pg_backend_pid()
group by application_name
order by application_name nulls first;
```

A tag reports client-supplied connection metadata. Untagged sessions may be old jobs,
raw scripts or other applications. Ensure the deployment system prevents retired
instances from reconnecting, finish in-flight work, and reconcile the approved
owner and superuser writer inventory independently. Keep admission closed when
any required caller, writer or audited build cannot be verified.

Removing the opt-in setting restores the prior naming configuration on new
pool checkouts after the affected service restarts. Existing pool sessions
retain their connected name until they close.
