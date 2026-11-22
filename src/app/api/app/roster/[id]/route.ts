import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { notifyAdmins } from "@/lib/app/admin";
import { body, fail, handler, requireUser } from "@/lib/app/http";

// Confirm or decline a serving slot. Declining tells the admins so they can find someone else.
export const POST = handler(async (req, ctx: RouteContext<"/api/app/roster/[id]">) => {
  const user = await requireUser(req, ["volunteer", "admin"]);
  const { id } = await ctx.params;
  const status = (await body(req)).status === "declined" ? "declined" : "confirmed";
  if (!/^\d+$/.test(id)) return fail("Not found", 404);
  await appReady();
  const rows = await db()`update app_roster r set status = ${status} from app_teams t
                          where r.id = ${Number(id)} and r.user_id = ${user.id} and t.id = r.team_id
                          returning r.service_date::text as service_date, r.service_label, t.name as team`;
  if (!rows.length) return fail("Not found", 404);
  const r = rows[0];
  if (status === "declined") await notifyAdmins("Volunteer can't serve", `${user.name} can't serve on ${r.service_date} (${r.team}${r.service_label ? `, ${r.service_label}` : ""}).`).catch(() => {});
  return Response.json({ ok: true, status });
});
