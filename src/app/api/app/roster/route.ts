import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { indiaToday } from "@/lib/app/admin";
import { handler, requireUser } from "@/lib/app/http";

// A volunteer's teams and upcoming serving schedule.
export const GET = handler(async (req) => {
  const user = await requireUser(req, ["volunteer", "admin"]);
  await appReady();
  const sql = db();
  const [roster, teams] = await Promise.all([
    sql`select r.id, r.service_date::text as service_date, r.service_label, r.status, t.name as team
        from app_roster r join app_teams t on t.id = r.team_id
        where r.user_id = ${user.id} and r.service_date >= ${indiaToday()}::date order by r.service_date, r.service_label limit 20`,
    sql`select t.name from app_team_members m join app_teams t on t.id = m.team_id where m.user_id = ${user.id} order by t.name`,
  ]);
  return Response.json({ roster: roster.map((r) => ({ ...r, id: Number(r.id) })), teams: teams.map((t) => t.name) }, { headers: { "Cache-Control": "private, no-store" } });
});
