// اختبارات بوابة الفرق: التحقق من مدخلات الطلب ورمز المتابعة (لا تحتاج قاعدة بيانات)
import { test } from "node:test";
import assert from "node:assert/strict";
import { rateLimit, trackingCode, validateSubmission } from "../src/server/portal.ts";
import { InputError } from "../src/server/http.ts";

const FOOTBALL = [{ type: "football", open: 16, close: 22 }];
const valid = {
  teamName: " أكاديمية الرواد ", coach: "عمر", phone: "0914 817 263", facilityType: "football",
  sessions: [{ day: 4, hour: 19 }, { day: 0, hour: 18 }, { day: 2, hour: "18" }],
};
const key = (fn: () => unknown) => { try { fn(); return "ok"; } catch (e) { return e instanceof InputError ? e.key : String(e); } };

test("طلب البوابة الصحيح يُقبل وتُوحَّد صيغته: جلسة لكل يوم مختار، مرتبة بالأيام", () => {
  const s = validateSubmission(valid, FOOTBALL);
  assert.deepEqual(s, {
    teamName: "أكاديمية الرواد", coach: "عمر", phone: "0914817263", facilityType: "football",
    sessions: [{ day: 0, hour: 18 }, { day: 2, hour: 18 }, { day: 4, hour: 19 }], note: null,
  });
});

test("طلب البوابة: يُرفض الهاتف غير الصحيح، والرياضة بلا مرفق، والجلسات الفارغة أو المكررة أو خارج ساعات العمل", () => {
  assert.equal(key(() => validateSubmission({ ...valid, phone: "12ab" }, FOOTBALL)), "phone_format");
  assert.equal(key(() => validateSubmission({ ...valid, facilityType: "tennis" }, FOOTBALL)), "unknown_type");
  assert.equal(key(() => validateSubmission({ ...valid, teamName: "" }, FOOTBALL)), "required");
  assert.equal(key(() => validateSubmission({ ...valid, sessions: [] }, FOOTBALL)), "sessions_required");
  assert.equal(key(() => validateSubmission({ ...valid, sessions: [{ day: 1, hour: 18 }, { day: 1, hour: 20 }] }, FOOTBALL)), "day_repeated");
  assert.equal(key(() => validateSubmission({ ...valid, sessions: [{ day: 1, hour: 23 }] }, FOOTBALL)), "hour_outside");
  assert.equal(key(() => validateSubmission({ ...valid, sessions: [{ day: 9, hour: 18 }] }, FOOTBALL)), "range");
});

test("رمز المتابعة بصيغة XXXX-XXXX ولا يتكرر في ألف رمز، والمحاولات المتكررة تُوقف", () => {
  const codes = new Set(Array.from({ length: 1000 }, trackingCode));
  assert.equal(codes.size, 1000);
  for (const c of codes) assert.match(c, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  for (let i = 0; i < 3; i++) rateLimit("test-ip", 3, 60000);
  assert.equal(key(() => rateLimit("test-ip", 3, 60000)), "too_many");
});
