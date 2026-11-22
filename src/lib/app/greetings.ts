import "server-only";
import { db } from "../db";
import { appReady } from "./schema";
import { notify } from "./push";
import { indiaToday } from "./admin";

type Lang = "en" | "te" | "hi";
const GREETINGS: { kind: string; column: string; text: Record<Lang, { title: string; body: string }> }[] = [
  {
    kind: "birthday",
    column: "birthday",
    text: {
      en: { title: "Happy birthday, {name}! 🎉", body: "The Paralokanestham family is praying for you today. May God bless you abundantly." },
      te: { title: "పుట్టినరోజు శుభాకాంక్షలు, {name}! 🎉", body: "పరలోకనేస్తం కుటుంబం ఈ రోజు మీ కోసం ప్రార్థిస్తోంది. దేవుడు మిమ్మల్ని సమృద్ధిగా ఆశీర్వదించును గాక." },
      hi: { title: "जन्मदिन मुबारक, {name}! 🎉", body: "पारलोकनेस्तम परिवार आज आपके लिए प्रार्थना कर रहा है। परमेश्वर आपको भरपूर आशीष दे।" },
    },
  },
  {
    kind: "anniversary",
    column: "anniversary",
    text: {
      en: { title: "Happy wedding anniversary, {name}! 💐", body: "We thank God for your marriage and pray His blessings over your family." },
      te: { title: "వివాహ వార్షికోత్సవ శుభాకాంక్షలు, {name}! 💐", body: "మీ వివాహం కోసం దేవునికి స్తోత్రం. మీ కుటుంబంపై ఆయన ఆశీర్వాదాల కోసం ప్రార్థిస్తున్నాం." },
      hi: { title: "शादी की सालगिरह मुबारक, {name}! 💐", body: "आपके विवाह के लिए परमेश्वर का धन्यवाद। आपके परिवार पर उसकी आशीष के लिए प्रार्थना करते हैं।" },
    },
  },
  {
    kind: "baptism",
    column: "baptism_date",
    text: {
      en: { title: "Happy baptism anniversary, {name}! 🕊️", body: "Celebrating the day you followed Jesus in baptism. Keep walking with Him!" },
      te: { title: "బాప్తిస్మ వార్షికోత్సవ శుభాకాంక్షలు, {name}! 🕊️", body: "మీరు బాప్తిస్మంలో యేసును వెంబడించిన రోజును జరుపుకుంటున్నాం. ఆయనతో నడుస్తూ ఉండండి!" },
      hi: { title: "बपतिस्मा की सालगिरह मुबारक, {name}! 🕊️", body: "जिस दिन आपने बपतिस्मा लेकर यीशु का अनुसरण किया, उसका उत्सव। उसके साथ चलते रहें!" },
    },
  },
  {
    kind: "joined",
    column: "joined_date",
    text: {
      en: { title: "Happy church anniversary, {name}! 🙌", body: "Thank you for being part of the Paralokanestham family." },
      te: { title: "సంఘ వార్షికోత్సవ శుభాకాంక్షలు, {name}! 🙌", body: "పరలోకనేస్తం కుటుంబంలో భాగమైనందుకు ధన్యవాదాలు." },
      hi: { title: "कलीसिया सालगिरह मुबारक, {name}! 🙌", body: "पारलोकनेस्तम परिवार का हिस्सा होने के लिए धन्यवाद।" },
    },
  },
];

const g = globalThis as { __plnmLastGreet?: number };

/**
 * Sends each member their greeting on their birthday, wedding anniversary, baptism and church anniversary
 * (7 am to 9 pm India time, checked at most every 30 minutes). app_greetings makes each one go out once a year.
 * shortcut: 29 February dates are only greeted in leap years; greet them on 28 February if anyone asks.
 */
export async function maybeSendGreetings() {
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false }).format(new Date())) % 24;
  if (hour < 7 || hour >= 21 || Date.now() - (g.__plnmLastGreet ?? 0) < 30 * 60_000) return 0;
  g.__plnmLastGreet = Date.now();
  await appReady();
  const sql = db();
  const today = indiaToday();
  let sent = 0;
  for (const k of GREETINGS) {
    const due = await sql`
      with due as (
        select id, name, lang from app_users where not blocked and ${sql(k.column)} is not null and to_char(${sql(k.column)}, 'MM-DD') = ${today.slice(5)}
      ), claimed as (
        insert into app_greetings (user_id, kind, year) select id, ${k.kind}, ${Number(today.slice(0, 4))} from due on conflict do nothing returning user_id
      )
      select d.id, d.name, d.lang from due d join claimed c on c.user_id = d.id`;
    for (const u of due) {
      const t = k.text[(u.lang as Lang) in k.text ? (u.lang as Lang) : "en"];
      const first = String(u.name || "").split(" ")[0];
      await notify(`user:${Number(u.id)}`, t.title.replace("{name}", first), t.body, { kind: "custom" }).catch(() => 0);
      sent++;
    }
  }
  return sent;
}
