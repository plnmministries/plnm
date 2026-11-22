import { db } from "@/lib/db";
import { appReady } from "@/lib/app/schema";
import { notifyAdmins } from "@/lib/app/admin";
import { body, fail, handler, requireUser, str } from "@/lib/app/http";
import { parseYouTubeId } from "@/lib/util";

// Approved testimonies from the church family, plus this person's own latest one (to show "waiting for approval").
export const GET = handler(async (req) => {
  const user = await requireUser(req);
  await appReady();
  const sql = db();
  const [list, mine] = await Promise.all([
    sql`select t.id, t.text, t.video_url, t.created_at, u.name from app_testimonies t join app_users u on u.id = t.user_id
        where t.status = 'approved' order by t.decided_at desc nulls last, t.id desc limit 50`,
    sql`select id, status, created_at from app_testimonies where user_id = ${user.id} order by id desc limit 1`,
  ]);
  return Response.json({ testimonies: list.map((t) => ({ ...t, id: Number(t.id) })), mine: mine[0] ?? null }, { headers: { "Cache-Control": "private, no-store" } });
});

// Share a testimony; an admin approves it before anyone else sees it.
export const POST = handler(async (req) => {
  const user = await requireUser(req);
  const b = await body(req);
  const text = str(b.text, 3000);
  if (text.length < 20) return fail("Please write a few lines about what God has done");
  const videoUrl = str(b.videoUrl, 300);
  if (videoUrl && !parseYouTubeId(videoUrl)) return fail("The video link should be a YouTube link");
  await appReady();
  const sql = db();
  const today = await sql`select count(*)::int as n from app_testimonies where user_id = ${user.id} and created_at > now() - interval '1 day'`;
  if (Number(today[0].n) >= 3) return fail("You've shared 3 testimonies today. Please try again tomorrow.", 429);
  await sql`insert into app_testimonies (user_id, text, video_url) values (${user.id}, ${text}, ${videoUrl || null})`;
  await notifyAdmins("New testimony", `${user.name || "A member"} shared a testimony. Approve it in the admin.`).catch(() => {});
  return Response.json({ ok: true }, { status: 201 });
});
