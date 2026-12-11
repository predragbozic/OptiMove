import { pickFallbackWorkspace, resolveActiveWorkspaceReadOnly } from "./workspace.js";
import { can, clubScope, teamScope } from "./permissions.js";

const workspaceReads = new WeakMap();

export async function currentProgramWorkspace(req, runQuery) {
  if (req.workspace) return req.workspace;
  const authz = req.authz;
  if (!authz?.clubRoles?.length && !authz?.teamRoles?.length
      && !(authz?.isAthlete && (authz?.isIndependentCoach || authz?.platformRoles?.length))) return null;
  if (!workspaceReads.has(req)) {
    workspaceReads.set(req, resolveActiveWorkspaceReadOnly(req.user.id, authz, runQuery)
      .then(({ workspace, availableWorkspaces }) => workspace ?? pickFallbackWorkspace(availableWorkspaces)));
  }
  return workspaceReads.get(req);
}

// Private organization templates are bound to their recorded workspace.
// Keep the existing policy for legacy templates without such ownership and
// for templates deliberately published under a broader visibility.
export async function privateOrganizationTemplateScopeSql(req, params, runQuery, alias = "p") {
  const active = await currentProgramWorkspace(req, runQuery);
  const team = active?.type === "team";
  const club = active?.type === "club";
  const canRead = active?.scopeId && ((team && can(req.authz, "programs.view", teamScope(active.scopeId)))
    || (club && can(req.authz, "programs.view", clubScope(active.scopeId))));
  const ownerMatch = canRead
    ? `and not (ownership.owner_scope = '${team ? "team" : "club"}' and ownership.${team ? "owner_team_id" : "owner_club_id"} = $${params.push(active.scopeId)}::uuid)`
    : "";
  return `(
    ${alias}.plan_type <> 'program' or ${alias}.is_template is not true
    or coalesce(${alias}.visibility, 'private') <> 'private'
    or not exists (
      select 1 from training_load.plan_workspace_ownership ownership
      where ownership.plan_id = ${alias}.id and ownership.owner_scope in ('club', 'team')
      ${ownerMatch}
    )
  )`;
}
