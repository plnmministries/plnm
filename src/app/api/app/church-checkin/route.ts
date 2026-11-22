import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { indiaToday } from "@/lib/app/admin";
import { body, fail, handler, requireUser, str } from "@/lib/app/http";

// A member scans today's QR at church (shown in the admin → Church check-in) and is marked present for today.
// The QR holds a link with ?checkin=<code>; the code changes every day, so an old photo of it doesn't work.
export const POST = handler(async (req) => {
  const user = await requireUser(req);
  const raw = str((await body(req)).code, 400);
  let code = raw;
  try {
    code = new URL(raw).searchParams.get("checkin") || raw;
  } catch {
    // not a link: the code itself
  }
  await appReady();
  const sql = db();
  const today = indiaToday();
  const valid = await sql`select 1 from app_checkin_codes where service_date = ${today}::date and code = ${code.trim()}`;
  if (!valid.length) return fail("This isn't today's church QR code. Please scan the code shown at church today.");
  const rows = await sql`insert into app_church_attendance (user_id, service_date) values (${user.id}, ${today}::date) on conflict do nothing returning user_id`;
  return Response.json({ ok: true, already: rows.length === 0, date: today });
});
