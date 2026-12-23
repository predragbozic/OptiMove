import { createPagesDatabase } from "./dashboard-pages-db.mjs";
import { fixtures, startServer } from "./permission-roles-world.mjs";

export async function fitnessWorld() {
  const project = await createPagesDatabase({ through: "202701151307", label: "athlete_fitness" });
  const db = project.client, f = fixtures(db);
  let http;
  const close = async () => { try { await http?.stop(); } finally { await project.drop(); } };
  try {
    const club = await f.club("Javorik"), other = await f.club("Visitor");
    const team = await f.team(club,"First team"), youth = await f.team(club,"U19"), away = await f.team(other);
    const admin = await f.user("Ana Admin"), coach = await f.user("Team coach"), platform = await f.user("Platform");
    await f.grantClub(admin,club);
    await f.grantClub(admin,other);
    await f.grantTeam(coach,team);
    await f.grantPlatform(platform);
    await db.query(`insert into public.user_workspace_preferences(user_id,workspace_type,scope_id)
      values ($1,'club',$2),($3,'team',$4),($5,'platform',null)`, [admin,club,coach,team,platform]);
    const ids = [];
    let athleteUser;
    for (const name of ["Ana Kostić", "Igor Ilić", "Marko Šarić", "Zoran Antić", "Petar Nikolić"]) {
      const uid = await f.user(name);
      athleteUser ??= uid;
      await f.makeAthlete(uid);
      const { rows: [person] } = await db.query(`update public.athletes set display_name=$2,full_name=$2,birth_date='2003-10-19'
          where user_id=$1 returning id`, [uid,name]);
      const guest = ids.length === 4;
      ids.push(person.id);
      await db.query(`insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status)
        values ($1,$2,null,'club','active'),($1,$2,$3,'team','active')`,[person.id,guest ? other : club,guest ? away : team]);
    }
    await db.query("insert into public.athlete_memberships(athlete_id,club_id,team_id,membership_type,status) values ($1,$2,$3,'team','active')", [ids[0],club,youth]);
    http = await startServer(project.url);
    const cookies = {};
    for (const [name,id] of Object.entries({ admin,coach,platform,athleteUser })) cookies[name] = await http.cookieFor(id);
    const call = (role, target = team, body) => http.api(cookies[role], "/api/athlete-fitness/" + target, body ? {method:"POST",body} : {});
    return { db, close, club, team, youth, away, ids, admin, coach, platform, cookies, http, call };
  } catch (error) {
    await close();
    throw error;
  }
}
