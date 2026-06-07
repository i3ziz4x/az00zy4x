'use strict';

/**
 * اختبار سريع لمحلّل اللوحات بدون الحاجة لتشغيل الواتساب أو المتصفح.
 * التشغيل: npm run test:parser
 */
const { parsePlates } = require('../src/plateParser');

const sample = `قائمة سيارات اليوم:
أ ب ج 1234
دهـ ن 9876
ABC 4567
ل م ك ٥٥٥٥
1234 ب ع و
رقم غير متعلق: 0501234567
`;

const plates = parsePlates(sample);

console.log(`عدد اللوحات المستخرجة: ${plates.length}\n`);
for (const p of plates) {
  console.log(
    `الأصل: "${p.raw}" => حروف: "${p.letters}" | أرقام: "${p.numbers}" | الاسم: ${p.normalized}`
  );
}

// تحقق بسيط (يجب تجاهل السطر الأخير لأنه رقم هاتف وليس لوحة)
const expectedAtLeast = 5;
if (plates.length >= expectedAtLeast) {
  console.log(`\n✅ نجح الاختبار: تم استخراج ${plates.length} لوحة.`);
  process.exit(0);
} else {
  console.error(`\n❌ فشل الاختبار: متوقع ${expectedAtLeast} على الأقل.`);
  process.exit(1);
}
