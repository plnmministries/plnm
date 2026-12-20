import { db } from "@/lib/db";
import { PASSWORD_RULE, USERNAME_RULE, hashPassword, issueToken, normalizeUsername, readPassword } from "@/lib/app/auth";
import { appReady, publicUser, type AppUser } from "@/lib/app/schema";
import { body, fail, handler, str } from "@/lib/app/http";

// Create an account: name, mobile number and password; email is optional (it receives "forgot password" codes).
// They sign in with the mobile number or the email. A username is still accepted from older app versions.
export const POST = handler(async (req) => {
  const b = await body(req);
  const rawUsername = typeof b.username === "string" ? b.username.trim() : "";
  const username = rawUsername ? normalizeUsername(rawUsername) : null;
  if (rawUsername && !username) return fail(USERNAME_RULE);
  const password = readPassword(b.password);
  if (!password) return fail(PASSWORD_RULE);
  const name = str(b.name, 80);
  if (name.length < 2) return fail("Please enter your name");
  const email = str(b.email, 200).toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("Please enter a valid email address");
  const phone = str(b.phone, 20).replace(/[^\d+ ]/g, "") || null;
  const digits = (phone || "").replace(/\D/g, "");
  if (!username && digits.length < 10) return fail("Please enter your 10-digit mobile number");

  await appReady();
  const sql = db();
  if (username && (await sql`select 1 from app_users where username = ${username}`).length) return fail("That username is taken. Please pick another.", 409);
  const known = digits ? await sql`select id, role, blocked, password_hash, imported_at from app_users where right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${digits.slice(-10)}` : [];
  // someone the admin imported from the church's list, who has no password yet: signing up sets it and keeps their dates
  const imported = known.length === 1 && known[0].imported_at && !known[0].password_hash ? known[0] : null;
  if (known.length && !imported) return fail("An account with this mobile number already exists. Try signing in, or “Forgot password”.", 409);
  // nothing proves the number is theirs yet (no SMS code), so a number the admin gave more access can't be claimed this way
  if (imported && (imported.role !== "member" || imported.blocked)) return fail("This number is already on our team list. Please ask the church office to set your password.", 409);
  if (email && (await sql`select 1 from app_users where email = ${email} and id <> ${imported?.id ?? 0}`).length) return fail("An account with this email already exists. Try “Forgot password”.", 409);

  const { salt, hash } = await hashPassword(password);
  try {
    // the first account ever created becomes the admin, so the client can manage the app from day one
    const invitedBy = str(b.invitedBy, 20).replace(/[^\d+ ]/g, "");
    if (imported) {
      const claimed = await sql`update app_users set password_hash = ${hash}, password_salt = ${salt}, name = ${name}, email = coalesce(${email}, email), invited_by = ${invitedBy}
        where id = ${imported.id} and password_hash is null and role = 'member' returning *`;
      if (!claimed.length) return fail("An account with this mobile number already exists. Try signing in, or “Forgot password”.", 409); // lost a race
      const user = claimed[0] as AppUser;
      return Response.json({ token: await issueToken(user), user: publicUser(user) }, { status: 201 });
    }
    const rows = await sql`insert into app_users (username, password_hash, password_salt, name, email, phone, invited_by, role)
      values (${username}, ${hash}, ${salt}, ${name}, ${email}, ${phone}, ${invitedBy},
              case when (select count(*) from app_users) = 0 then 'admin' else 'member' end) returning *`;
    const user = rows[0] as AppUser;
    return Response.json({ token: await issueToken(user), user: publicUser(user) }, { status: 201 });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return fail("That username, email or phone is already in use.", 409); // lost a race
    throw e;
  }
});
