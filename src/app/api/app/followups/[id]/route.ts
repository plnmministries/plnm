import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { fail, handler, requireUser } from "@/lib/app/http";

// The volunteer has called and welcomed this new member.
export const POST = handler(async (req, ctx: RouteContext<"/api/app/followups/[id]">) => {
  const user = await requireUser(req, ["volunteer", "admin"]);
  const { id } = await ctx.params;
  if (!/^\d+$/.test(id)) return fail("Not found", 404);
  await appReady();
  const rows = await db()`update app_users set followed_up_at = now() where id = ${Number(id)} and followup_by = ${user.id} returning id`;
  if (!rows.length) return fail("Not found", 404);
  return Response.json({ ok: true });
});
