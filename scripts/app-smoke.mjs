// End-to-end check of the app API as a member, a volunteer and an admin. It creates accounts and rows, so it only
// runs against a local server and a local database:
//   npm run dev -- -p 3200   then   DATABASE_URL=postgres://postgres@127.0.0.1:5436/plnm node scripts/app-smoke.mjs
import assert from "node:assert/strict";
import postgres from "postgres";

const API = process.env.API_URL || "http://127.0.0.1:3200";
const DB = process.env.DATABASE_URL || "";
const PASSWORD = process.env.SMOKE_PASSWORD || "smoke-test-pw";
for (const u of [API, DB]) assert(["127.0.0.1", "localhost"].includes(new URL(u).hostname), "Local server and database only");
const sql = postgres(DB, { max: 1, onnotice: () => {} });

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failures.push(`${name}: ${e.message.split("\n").slice(0, 4).join(" ")}`);
  }
}
async function call(method, path, { token, body, status = 200 } = {}) {
  const r = await fetch(`${API}/api/app${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token && { authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  assert.equal(r.status, status, `${method} ${path} → ${r.status} ${json.error || ""}`);
  return json;
}
const GET = (p, o) => call("GET", p, o);
const POST = (p, o) => call("POST", p, o);
const PUT = (p, o) => call("PUT", p, o);

const run = Date.now().toString().slice(-6);
const phones = { admin: `91${run}01`, member: `92${run}02`, volunteer: `93${run}03`, extra: `94${run}04` };
const T = {};
const ID = {};
await GET("/home"); // creates the tables on a fresh database

for (const who of Object.keys(phones)) {
  await check(`sign up ${who}`, async () => {
    const name = { admin: "Asha Admin", member: "Mary Member", volunteer: "Vijay Volunteer", extra: "Esther Extra" }[who];
    const r = await POST("/auth/signup", { body: { name, phone: phones[who], password: PASSWORD, invitedBy: phones.admin }, status: 201 });
    T[who] = r.token;
    ID[who] = r.user.id;
  });
}
await sql`update app_users set role = 'admin' where id = ${ID.admin}`;

await check("sign-up rules", async () => {
  await POST("/auth/signup", { body: { name: "X Y", phone: phones.member, password: PASSWORD }, status: 409 });
  await POST("/auth/signup", { body: { name: "X Y", phone: `+91 ${phones.member}`, password: PASSWORD }, status: 409 });
  await POST("/auth/signup", { body: { name: "X Y", phone: "12345", password: PASSWORD }, status: 400 });
  await POST("/auth/signup", { body: { name: "X Y", phone: `95${run}05`, password: "short" }, status: 400 });
  await POST("/auth/signup", { body: { name: "", phone: `95${run}05`, password: PASSWORD }, status: 400 });
});
await check("sign in by mobile, with and without +91", async () => {
  await POST("/auth/login", { body: { identifier: phones.member, password: PASSWORD } });
  await POST("/auth/login", { body: { identifier: `+91 ${phones.member}`, password: PASSWORD } });
  await POST("/auth/login", { body: { identifier: phones.member, password: "wrong-password" }, status: 401 });
  await GET("/me", { status: 401 });
});
await check("someone imported from Excel signs up and keeps their dates; a team number can't be claimed", async () => {
  const [phone, helper] = [`96${run}06`, `97${run}07`];
  const [row] = await sql`insert into app_users (name, phone, birthday, imported_at) values ('From Excel', ${phone}, '1980-03-04', now()) returning id`;
  await sql`insert into app_users (name, phone, role, imported_at) values ('Helper', ${helper}, 'volunteer', now())`;
  await POST("/auth/login", { body: { identifier: phone, password: PASSWORD }, status: 401 }); // no password yet
  const { user } = await POST("/auth/signup", { body: { name: "Full Name", phone: `+91 ${phone}`, password: PASSWORD }, status: 201 });
  assert.equal(String(user.id), String(row.id), "same person, not a second one");
  assert.equal(user.birthday, "1980-03-04");
  await POST("/auth/login", { body: { identifier: phone, password: PASSWORD } });
  await POST("/auth/signup", { body: { name: "Someone Else", phone, password: PASSWORD }, status: 409 });
  await POST("/auth/signup", { body: { name: "Someone Else", phone: helper, password: PASSWORD }, status: 409 });
  const add = { token: T.admin, body: { name: "Helper One", phone: helper, password: PASSWORD, role: "volunteer" } };
  await POST("/admin/users", { ...add, status: 201 }); // the admin gives the imported volunteer a password
  await POST("/auth/login", { body: { identifier: helper, password: PASSWORD } });
  await POST("/admin/users", { ...add, status: 409 });
});
const email = `smoke${run}@example.com`;
await check("profile: add email, celebration dates, no duplicates", async () => {
  const { user } = await PUT("/me", { token: T.member, body: { email: email.toUpperCase(), birthday: "1990-08-15", joinedDate: "2020-01-05" } });
  assert.equal(user.email, email);
  assert.equal(user.birthday, "1990-08-15");
  assert.equal(user.phone, phones.member, "phone untouched");
  await PUT("/me", { token: T.extra, body: { email }, status: 409 });
  await PUT("/me", { token: T.extra, body: { phone: `+91${phones.member}` }, status: 409 });
  await PUT("/me", { token: T.extra, body: { phone: "" }, status: 400 });
  await PUT("/me", { token: T.extra, body: { email: "nope" }, status: 400 });
  await PUT("/me", { token: T.extra, body: { birthday: "2990-01-01" }, status: 400 });
  assert.equal((await PUT("/me", { token: T.member, body: { lang: "te" } })).user.email, email, "a language change keeps the email");
});
await check("forgot password with the email added in Profile", async () => {
  const { devCode } = await POST("/auth/forgot", { body: { identifier: phones.member } });
  assert.match(devCode || "", /^\d{6}$/);
  await POST("/auth/reset", { body: { identifier: phones.member, code: devCode === "000000" ? "111111" : "000000", newPassword: PASSWORD }, status: 401 });
  const r = await POST("/auth/reset", { body: { identifier: phones.member, code: devCode, newPassword: PASSWORD } });
  T.member = r.token || (await POST("/auth/login", { body: { identifier: email, password: PASSWORD } })).token;
});
await check("members can't reach volunteer or admin endpoints", async () => {
  for (const p of ["/attendance", "/roster", "/followups", "/prayer-requests/inbox", "/admin/summary", "/admin/users", "/admin/attendance"]) await GET(p, { token: T.member, status: 403 });
  await POST("/attendance", { token: T.member, body: { lat: 17.4, lng: 78.4 }, status: 403 });
  await POST("/admin/notify", { token: T.member, body: { title: "x", body: "y", audience: "all" }, status: 403 });
});
await check("become a volunteer: request, approve, check in and out", async () => {
  const { request } = await POST("/volunteer-request", { token: T.volunteer, body: { note: "Ushering" }, status: 201 });
  const list = await GET("/admin/volunteer-requests", { token: T.admin });
  assert((list.requests || []).some((r) => Number(r.id) === Number(request.id)), "admin sees the request");
  await POST(`/admin/volunteer-requests/${request.id}`, { token: T.admin, body: { decision: "approve" } });
  await POST(`/admin/volunteer-requests/${request.id}`, { token: T.admin, body: { decision: "approve" }, status: 409 });
  assert.equal((await GET("/me", { token: T.volunteer })).user.role, "volunteer");
  await GET("/admin/summary", { token: T.volunteer, status: 403 });
  await POST("/attendance", { token: T.volunteer, body: {}, status: 400 });
  await POST("/attendance", { token: T.volunteer, body: { lat: 17.48, lng: 78.41, accuracy: 12, biometric: true } });
  assert((await GET("/attendance", { token: T.volunteer })).open, "open check-in");
  await POST("/attendance/check-out", { token: T.volunteer });
  assert.equal((await GET("/attendance", { token: T.volunteer })).open, null);
});
await check("prayer request: send, volunteer replies, member sees it", async () => {
  await POST("/prayer-requests", { token: T.member, body: { text: "hi" }, status: 400 });
  const { request } = await POST("/prayer-requests", { token: T.member, body: { text: "Please pray for my family's health" } });
  const inbox = await GET("/prayer-requests/inbox", { token: T.volunteer });
  assert((inbox.requests || []).some((r) => Number(r.id) === Number(request.id)));
  await POST(`/prayer-requests/${request.id}/reply`, { token: T.volunteer, body: { reply: "We are praying with you" } });
  const mine = (await GET("/prayer-requests", { token: T.member })).requests.find((r) => Number(r.id) === Number(request.id));
  assert.equal(mine.reply, "We are praying with you");
  const note = (await GET("/notifications", { token: T.member })).notifications || [];
  assert(note.some((n) => n.body === "We are praying with you"), "member is notified");
  const other = (await GET("/notifications", { token: T.extra })).notifications || [];
  assert(!other.some((n) => n.body === "We are praying with you"), "nobody else sees the private reply");
});
await check("admin content: verse, update, announcement, people", async () => {
  await POST("/admin/verse", { token: T.admin, body: { text: "భయపడకుము నేను నీకు తోడైయున్నాను", reference: "యెషయా 41:10" }, status: 201 });
  const { verse } = await GET("/home");
  assert.equal(verse?.reference, "యెషయా 41:10");
  await POST("/admin/updates", { token: T.admin, body: { title: "Youth meeting", body: "Saturday 6 pm", notify: true }, status: 201 });
  assert((await GET("/updates")).updates.some((u) => u.title === "Youth meeting"));
  await POST("/admin/notify", { token: T.admin, body: { title: "Volunteers only", body: "Come early", audience: "volunteers" } });
  const seen = async (who) => ((await GET("/notifications", { token: T[who] })).notifications || []).some((n) => n.title === "Volunteers only");
  assert.equal(await seen("volunteer"), true);
  assert.equal(await seen("member"), false);
  await PATCHuser(ID.extra, { blocked: true });
  await POST("/auth/login", { body: { identifier: phones.extra, password: PASSWORD }, status: 403 });
  await GET("/me", { token: T.extra, status: 401 });
  await PATCHuser(ID.extra, { blocked: false });
  await GET("/me", { token: T.extra, status: 401 }); // blocking ended the old session for good
  T.extra = (await POST("/auth/login", { body: { identifier: phones.extra, password: PASSWORD } })).token;
});
function PATCHuser(id, body) {
  return call("PATCH", `/admin/users/${id}`, { token: T.admin, body });
}
await check("church QR: today's code only, once a day", async () => {
  const [{ today }] = await sql`select (now() at time zone 'Asia/Kolkata')::date::text as today`;
  await sql`insert into app_checkin_codes values (${today}::date, 'smoke-code') on conflict (service_date) do update set code = 'smoke-code'`;
  await POST("/church-checkin", { token: T.member, body: { code: "yesterday" }, status: 400 });
  assert.equal((await POST("/church-checkin", { token: T.member, body: { code: "https://www.paralokanestham.in/app?checkin=smoke-code" } })).already, false);
  assert.equal((await POST("/church-checkin", { token: T.member, body: { code: "smoke-code" } })).already, true);
});
await check("roster: assigned volunteer confirms, others can't", async () => {
  const [team] = await sql`select id from app_teams order by id limit 1`;
  await sql`insert into app_team_members values (${team.id}, ${ID.volunteer}) on conflict do nothing`;
  const [row] = await sql`insert into app_roster (team_id, user_id, service_date, service_label) values (${team.id}, ${ID.volunteer}, current_date + 7, '1st Service') returning id`;
  assert(JSON.stringify(await GET("/roster", { token: T.volunteer })).includes("1st Service"));
  await POST(`/roster/${row.id}`, { token: T.admin, body: { status: "confirmed" }, status: 404 });
  await POST(`/roster/${row.id}`, { token: T.volunteer, body: { status: "confirmed" } });
  await sql`update app_users set followup_by = ${ID.volunteer}, followed_up_at = null where id = ${ID.extra}`;
  assert(JSON.stringify(await GET("/followups", { token: T.volunteer })).includes("Esther"));
  await POST(`/followups/${ID.extra}`, { token: T.volunteer });
});
await check("testimony waits for approval; RSVP counts", async () => {
  await POST("/testimonies", { token: T.member, body: { text: "Too short" }, status: 400 });
  const text = `God healed my mother after we prayed together (${run}).`;
  const isPublic = async () => (await GET("/testimonies", { token: T.extra })).testimonies.some((t) => t.text === text);
  await POST("/testimonies", { token: T.member, body: { text }, status: 201 });
  assert.equal(await isPublic(), false, "not public before approval");
  await sql`update app_testimonies set status = 'approved', decided_at = now() where user_id = ${ID.member}`;
  assert.equal(await isPublic(), true);
  const a = await POST("/rsvps", { token: T.member, body: { eventId: `smoke-${run}`, going: true } });
  const b = await POST("/rsvps", { token: T.member, body: { eventId: `smoke-${run}`, going: true } });
  assert.deepEqual([a.count, b.count], [1, 1]);
  assert.equal((await POST("/rsvps", { token: T.member, body: { eventId: `smoke-${run}`, going: false } })).count, 0);
});
await check("photo upload says so when storage isn't set up", async () => {
  if (!process.env.R2_ACCOUNT_ID) await POST("/uploads/avatar", { token: T.member, body: {}, status: 503 });
});
await check("sign out everywhere and delete account", async () => {
  await POST("/auth/logout-all", { token: T.extra });
  await GET("/me", { token: T.extra, status: 401 });
  const { token } = await POST("/auth/login", { body: { identifier: phones.extra, password: PASSWORD } });
  await POST("/auth/delete-account", { token, body: { password: "wrong-password" }, status: 401 });
  await POST("/auth/delete-account", { token, body: { password: PASSWORD } });
  await GET("/me", { token, status: 401 });
  await POST("/auth/login", { body: { identifier: phones.extra, password: PASSWORD }, status: 401 });
});
await check("public feeds and cron protection", async () => {
  for (const p of ["/home", "/daily", "/updates", "/prayers", "/content"]) await GET(p);
  await POST("/cron", { status: 401 });
});

await sql.end();
console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`✗ ${f}`);
console.log(`accounts: ${JSON.stringify(phones)}`);
process.exit(failures.length ? 1 : 0);
