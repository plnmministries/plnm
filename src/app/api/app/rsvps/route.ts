import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { body, fail, handler, requireUser, str } from "@/lib/app/http";

// "I'll attend" on events: how many are coming to each event, and which ones this person said yes to.
export const GET = handler(async (req) => {
  const user = await requireUser(req);
  await appReady();
  const sql = db();
  const [counts, mine] = await Promise.all([
    sql`select event_id, count(*)::int as n from app_rsvps group by event_id`,
    sql`select event_id from app_rsvps where user_id = ${user.id}`,
  ]);
  return Response.json({ counts: Object.fromEntries(counts.map((c) => [c.event_id, Number(c.n)])), mine: mine.map((m) => m.event_id) }, { headers: { "Cache-Control": "private, no-store" } });
});

export const POST = handler(async (req) => {
  const user = await requireUser(req);
  const b = await body(req);
  const eventId = str(b.eventId, 80);
  if (!eventId) return fail("eventId is required");
  await appReady();
  const sql = db();
  if (b.going === false) await sql`delete from app_rsvps where event_id = ${eventId} and user_id = ${user.id}`;
  else await sql`insert into app_rsvps (event_id, user_id) values (${eventId}, ${user.id}) on conflict do nothing`;
  const [c] = await sql`select count(*)::int as n from app_rsvps where event_id = ${eventId}`;
  return Response.json({ going: b.going !== false, count: Number(c.n) });
});
