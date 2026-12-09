// اختبارات بوابة الفرق: التحقق من مدخلات الطلب ورمز المتابعة (لا تحتاج قاعدة بيانات)
import { test } from "node:test";
import assert from "node:assert/strict";
import { rateLimit, trackingCode, validateSubmission } from "../src/server/portal.ts";
import { InputError } from "../src/server/http.ts";

const valid = { teamName: " أكاديمية الرواد ", coach: "عمر", phone: "0914 817 263", facilityType: "football", count: "3", prefDay: "2", prefHour: "18" };
const key = (fn: () => unknown) => { try { fn(); return "ok"; } catch (e) { return e instanceof InputError ? e.key : String(e); } };

test("طلب البوابة الصحيح يُقبل وتُوحَّد صيغته", () => {
  const s = validateSubmission(valid, ["football"]);
  assert.deepEqual(s, { teamName: "أكاديمية الرواد", coach: "عمر", phone: "0914817263", facilityType: "football", count: 3, prefDay: 2, prefHour: 18, note: null });
});

test("طلب البوابة: يُرفض الهاتف غير الصحيح، والرياضة بلا مرفق، والعدد خارج المدى", () => {
  assert.equal(key(() => validateSubmission({ ...valid, phone: "12ab" }, ["football"])), "phone_format");
  assert.equal(key(() => validateSubmission({ ...valid, facilityType: "tennis" }, ["football"])), "unknown_type");
  assert.equal(key(() => validateSubmission({ ...valid, count: "9" }, ["football"])), "range");
  assert.equal(key(() => validateSubmission({ ...valid, teamName: "" }, ["football"])), "required");
  // بلا يوم مفضّل: لا ساعة مفضّلة أيضاً
  assert.equal(validateSubmission({ ...valid, prefDay: "" }, ["football"]).prefHour, null);
});

test("رمز المتابعة بصيغة XXXX-XXXX ولا يتكرر في ألف رمز، والمحاولات المتكررة تُوقف", () => {
  const codes = new Set(Array.from({ length: 1000 }, trackingCode));
  assert.equal(codes.size, 1000);
  for (const c of codes) assert.match(c, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  for (let i = 0; i < 3; i++) rateLimit("test-ip", 3, 60000);
  assert.equal(key(() => rateLimit("test-ip", 3, 60000)), "too_many");
});
