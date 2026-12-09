// التحقق من مدخلات المستخدم: أي خطأ هنا يصل إلى الواجهة رسالةً مفهومة (رمز 400) بلغة المستخدم

/** خطأ في المدخلات: مفتاح الرسالة ومعطياتها، وتُترجم عند الإرسال (انظر messages.ts) */
export class InputError extends Error {
  constructor(public key: string, public params: Record<string, string | number> = {}) {
    super(key);
  }
}

export const text = (v: unknown, label: string) => {
  if (typeof v !== "string" || !v.trim()) throw new InputError("required", { label: `label.${label}` });
  return v.trim();
};

export const optional = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export const int = (v: unknown, label: string, min: number, max: number) => {
  const n = Number(v);
  if (v === "" || v === null || v === undefined || !Number.isInteger(n) || n < min || n > max)
    throw new InputError("range", { label: `label.${label}`, min, max });
  return n;
};

export const id = (v: unknown) => int(v, "id", 1, 2 ** 31 - 1);

/** الجلسات المطلوبة في الأسبوع: لكل جلسة يوم وساعة مفضّلة؛ من جلسة إلى سبع، ولا يتكرر اليوم في الطلب الواحد */
export const sessionsOf = (v: unknown) => {
  if (!Array.isArray(v) || v.length === 0) throw new InputError("sessions_required");
  if (v.length > 7) throw new InputError("range", { label: "label.count", min: 1, max: 7 });
  const sessions = v.map((s) => ({ day: int(s?.day, "pref_day", 0, 6), hour: int(s?.hour, "pref_hour", 0, 23) }));
  if (new Set(sessions.map((s) => s.day)).size !== sessions.length) throw new InputError("day_repeated");
  return sessions.sort((a, b) => a.day - b.day);
};

/** مبلغ مالي غير سالب (رسم الساعة) */
export const money = (v: unknown, label: string) => {
  const n = v === "" || v === null || v === undefined ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e9) throw new InputError("range", { label: `label.${label}`, min: 0, max: 1_000_000_000 });
  return Math.round(n * 100) / 100;
};
