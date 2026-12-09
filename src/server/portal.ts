// بوابة الفرق: الفريق يقدّم طلبه بنفسه ويتابعه برمز، والإدارة تقبل أو ترفض.
// لا حسابات للفرق: الفريق يتعامل مع النظام مرات قليلة في الموسم، والإدارة تراجع كل طلب قبل أن يدخل الجدول.
import { randomInt } from "node:crypto";
import { pool } from "./db.ts";
import { InputError, optional, sessionsOf, text } from "./http.ts";
import { log } from "./scheduling.ts";

export const TYPES = ["football", "basketball", "volleyball", "tennis", "handball"];
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // بلا الأحرف المتشابهة (O و0، I و1)

/** رمز متابعة عشوائي مثل 7KQ2-MX4P: نحو 852 مليار احتمال، فلا يُخمَّن */
export function trackingCode(): string {
  const part = () => Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join("");
  return `${part()}-${part()}`;
}

type TypeHours = { type: string; open: number; close: number };

/** التحقق من طلب الفريق وتوحيد صيغته. أي خطأ يصل إلى الصفحة رسالةً مفهومة */
export function validateSubmission(body: Record<string, unknown>, available: TypeHours[]) {
  const teamName = text(body.teamName, "team_name");
  const coach = text(body.coach, "coach");
  if (teamName.length > 80 || coach.length > 60) throw new InputError("too_long");
  const phone = text(body.phone, "phone").replace(/[\s-]/g, "");
  if (!/^\+?\d{9,15}$/.test(phone)) throw new InputError("phone_format");
  const facilityType = text(body.facilityType, "facility_type");
  const hours = available.find((t) => t.type === facilityType);
  if (!TYPES.includes(facilityType) || !hours) throw new InputError("unknown_type");
  // كل جلسة: يوم وساعة مفضّلة داخل ساعات عمل مرافق هذه الرياضة
  const sessions = sessionsOf(body.sessions);
  if (sessions.some((s) => s.hour < hours.open || s.hour >= hours.close))
    throw new InputError("hour_outside", { open: hours.open, close: hours.close });
  const note = optional(body.note);
  if (note && note.length > 300) throw new InputError("too_long");
  return { teamName, coach, phone, facilityType, sessions, note };
}

/** حدّ بسيط لعدد المحاولات من الجهاز نفسه، يمنع إغراق الصندوق بطلبات آلية وتخمين كلمات المرور.
 *  record = false: فحص فقط دون احتساب المحاولة (يُحتسب في الدخول الفاشل وحده) */
const hits = new Map<string, number[]>();
export function rateLimit(key: string, max: number, windowMs: number, record = true) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) throw new InputError("too_many");
  if (record) recent.push(now);
  hits.set(key, recent);
}

/** أنواع المرافق العاملة وساعاتها: الصفحة لا تعرض إلا ما يمكن حجزه فعلاً */
export async function portalInfo() {
  const { rows } = await pool.query(
    "SELECT type, MIN(open_hour) AS open, MAX(close_hour) AS close FROM facilities WHERE active GROUP BY type ORDER BY MIN(id)");
  return rows.map((r) => ({ type: r.type as string, open: r.open as number, close: r.close as number }));
}

export async function submit(body: Record<string, unknown>) {
  const s = validateSubmission(body, await portalInfo());
  for (;;) {
    const code = trackingCode();
    const { rowCount } = await pool.query(
      `INSERT INTO submissions (code, team_name, coach, phone, facility_type, sessions, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (code) DO NOTHING`,
      [code, s.teamName, s.coach, s.phone, s.facilityType, JSON.stringify(s.sessions), s.note]);
    if (rowCount) return code; // تكرار الرمز نادر جداً؛ عندها يُولَّد رمز آخر
  }
}

/** ما يراه الفريق برمزه: حالة الطلب، ثم جدول الفريق بعد القبول. لا تُعرض بيانات اتصال */
export async function track(code: string) {
  const { rows } = await pool.query("SELECT * FROM submissions WHERE code = $1", [code.trim().toUpperCase()]);
  const s = rows[0];
  if (!s) throw new InputError("submission_not_found");
  const result = {
    code: s.code, teamName: s.team_name, facilityType: s.facility_type, requested: s.sessions as { day: number; hour: number }[],
    status: s.status, rejectReason: s.reject_reason, createdAt: s.created_at,
    sessions: [] as { facility: string; day: number; hour: number }[], waiting: 0, unmet: 0,
  };
  if (s.status === "accepted" && s.team_id) {
    const sessions = await pool.query(
      `SELECT f.name AS facility, a.day, a.hour FROM assignments a JOIN facilities f ON f.id = a.facility_id
       WHERE a.team_id = $1 ORDER BY a.day, a.hour`, [s.team_id]);
    result.sessions = sessions.rows;
    const counts = await pool.query(
      `SELECT COUNT(*) FILTER (WHERE a.request_id IS NULL AND u.request_id IS NULL) AS waiting,
              COUNT(u.request_id) AS unmet
       FROM requests r LEFT JOIN assignments a ON a.request_id = r.id LEFT JOIN unscheduled u ON u.request_id = r.id
       WHERE r.team_id = $1`, [s.team_id]);
    result.waiting = Number(counts.rows[0].waiting);
    result.unmet = Number(counts.rows[0].unmet);
  }
  return result;
}

/** قبول الطلب: في معاملة واحدة يُسجَّل الفريق (أو يُربط بفريق مسجّل بالاسم نفسه) وتُنشأ طلبات الحجز */
export async function accept(id: number, username: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT * FROM submissions WHERE id = $1 FOR UPDATE", [id]);
    const s = rows[0];
    if (!s) throw new InputError("submission_not_found");
    if (s.status !== "pending") throw new InputError("already_decided");
    if (!s.sessions.length) throw new InputError("sessions_required");
    let team = (await client.query("SELECT id FROM teams WHERE name = $1", [s.team_name])).rows[0];
    if (!team) team = (await client.query(
      "INSERT INTO teams (name, coach, phone) VALUES ($1,$2,$3) RETURNING id", [s.team_name, s.coach, s.phone])).rows[0];
    for (const x of s.sessions as { day: number; hour: number }[]) // كل جلسة طلبُ حجز مستقل بوقته المفضّل
      await client.query("INSERT INTO requests (team_id, facility_type, pref_day, pref_hour) VALUES ($1,$2,$3,$4)",
        [team.id, s.facility_type, x.day, x.hour]);
    await client.query("UPDATE submissions SET status = 'accepted', team_id = $1, decided_by = $2, decided_at = now() WHERE id = $3",
      [team.id, username, id]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  await log(username, "submission_accepted", await summary(id));
}

export async function reject(id: number, reason: unknown, username: string) {
  const why = text(reason, "reject_reason");
  const { rowCount } = await pool.query(
    "UPDATE submissions SET status = 'rejected', reject_reason = $1, decided_by = $2, decided_at = now() WHERE id = $3 AND status = 'pending'",
    [why, username, id]);
  if (!rowCount) throw new InputError("already_decided");
  await log(username, "submission_rejected", { ...(await summary(id)), reason: why });
}

const summary = async (id: number) => {
  const s = (await pool.query("SELECT team_name, facility_type, sessions FROM submissions WHERE id = $1", [id])).rows[0];
  return { team: s.team_name, type: s.facility_type, count: s.sessions.length };
};
