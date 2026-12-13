import { query } from "./db.js";
import { resolveActiveWorkspaceReadOnly } from "./workspace.js";

export async function weatherClubLocation(req) {
  const { workspace } = await resolveActiveWorkspaceReadOnly(req.user.id, req.authz);
  let rows = [];
  if (workspace?.type === "club" || workspace?.type === "club_view") {
    ({ rows } = await query("select city, country from public.clubs where id = $1 and is_active", [workspace.scopeId]));
  } else if (workspace?.type === "team" || workspace?.type === "team_view") {
    ({ rows } = await query(
      `select c.city, c.country
         from public.teams t
         join public.clubs c on c.id = t.club_id and c.is_active
        where t.id = $1 and t.club_id = $2 and t.is_active`, [workspace.scopeId, workspace.clubId],
    ));
  } else if (workspace?.type === "athlete" && req.authz.athleteId) {
    ({ rows } = await query(
      `select distinct c.id, c.city, c.country
         from public.athlete_memberships m
         join public.athletes a on a.id = m.athlete_id and a.user_id = $2 and a.is_active
         join public.teams t on t.id = m.team_id and t.club_id = m.club_id and t.is_active
         join public.clubs c on c.id = m.club_id and c.is_active
        where m.athlete_id = $1 and m.membership_type = 'team' and m.status = 'active'
          and m.archived_at is null and m.starts_at <= statement_timestamp()
          and (m.ends_at is null or m.ends_at > statement_timestamp())
        limit 2`, [req.authz.athleteId, req.user.id],
    ));
  }
  const row = rows.length === 1 ? rows[0] : null;
  return row?.city?.trim() ? [row.city, row.country].filter(Boolean).join(", ") : null;
}
