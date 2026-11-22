import { db } from "@/lib/db";
import { publicUser } from "@/lib/app/schema";
import { HttpError, body, fail, handler, requireUser, str } from "@/lib/app/http";

export const GET = handler(async (req) => Response.json({ user: publicUser(await requireUser(req)) }));

// Update own profile (name, phone, language, celebration dates). The photo changes through POST /api/app/uploads/avatar (+ confirm).
export const PUT = handler(async (req) => {
  const user = await requireUser(req);
  const b = await body(req);
  const name = b.name !== undefined ? str(b.name, 80) : user.name;
  const phone = b.phone !== undefined ? str(b.phone, 20).replace(/[^\d+ ]/g, "") : user.phone;
  const lang = ["en", "te", "hi"].includes(String(b.lang)) ? String(b.lang) : user.lang;
  if (b.photo !== undefined) return fail("Use /api/app/uploads/avatar to change the photo");
  if (b.name !== undefined && name.length < 2) return fail("Please enter your name");
  const sql = db();
  // celebration dates: YYYY-MM-DD, "" clears, missing leaves the stored value
  const date = (key: string, column: string) => {
    if (b[key] === undefined) return sql(column);
    const v = str(b[key], 10);
    if (!v) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)) || v > new Date().toISOString().slice(0, 10)) throw new HttpError(400, "Please check the date (DD-MM-YYYY)");
    return v;
  };
  const rows = await sql`update app_users set name = ${name}, phone = ${phone || null}, lang = ${lang},
      birthday = ${date("birthday", "birthday")}, anniversary = ${date("anniversary", "anniversary")},
      baptism_date = ${date("baptismDate", "baptism_date")}, joined_date = ${date("joinedDate", "joined_date")}
    where id = ${user.id} returning *`;
  return Response.json({ user: publicUser(rows[0] as never) });
});

// Sign out everywhere (invalidates every token for this account).
export const DELETE = handler(async (req) => {
  const user = await requireUser(req);
  await db()`update app_users set token_version = token_version + 1 where id = ${user.id}`;
  await db()`delete from app_push_tokens where user_id = ${user.id}`;
  return Response.json({ ok: true });
});
