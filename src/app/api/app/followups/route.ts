import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { handler, requireUser } from "@/lib/app/http";

// New members an admin asked this volunteer to call and welcome.
export const GET = handler(async (req) => {
  const user = await requireUser(req, ["volunteer", "admin"]);
  await appReady();
  const rows = await db()`select id, name, phone, email, invited_by, created_at from app_users
                          where followup_by = ${user.id} and followed_up_at is null order by created_at desc limit 50`;
  return Response.json({ people: rows.map((r) => ({ ...r, id: Number(r.id) })) }, { headers: { "Cache-Control": "private, no-store" } });
});
