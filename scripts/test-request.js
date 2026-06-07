'use strict';

/**
 * اختبار محلّل الطلبات على الأمثلة الحقيقية من صور المجموعة.
 * التشغيل: npm run test:request
 */
const { parseRequests } = require('../src/requestParser');

const sample = `س أ 3371 استعلام من تاريخ 12/04/2026 الي تاريخ 07/06/2026
ر م ه 6336 استعلام من تاريخ 25/04/2026 الي تاريخ 07/06/2026
أ ر ي 3657 استعلام علي اخر حادث السيارة ليموزين
أ ط م 5629 استعلام علي اخر حادث السيارة ليموزين
أ ر و 1748استعلام علي اخر حادث السيارة ليموزين
ر ع ص 7830  استعلام من تاريخ 07/10/2025 الي تاريخ 25/05/2026
س ح د 8660 استعلام من تاريخ 19/04/2026 الي تاريخ 07/06/2026
ر ن س 7301 استعلام من تاريخ 09/01/2026 الي تاريخ 07/06/2026`;

const reqs = parseRequests(sample);
console.log(`عدد الطلبات المستخرجة: ${reqs.length}\n`);
for (const r of reqs) {
  const dates =
    r.queryType === 'range' ? `${r.fromDate} ← ${r.toDate}` : 'آخر حادث';
  console.log(
    `لوحة: ${r.plate.padEnd(12)} | نوع: ${r.queryType.padEnd(6)} | ${dates}`
  );
}

let ok = reqs.length === 8;
ok = ok && reqs[0].normalized === 'سأ3371' && reqs[0].queryType === 'range';
ok = ok && reqs[0].fromDate === '12/04/2026' && reqs[0].toDate === '07/06/2026';
ok = ok && reqs[2].queryType === 'last' && reqs[2].normalized === 'أري3657';
ok = ok && reqs[4].normalized === 'أرو1748' && reqs[4].queryType === 'last';

if (ok) {
  console.log('\n✅ نجح الاختبار: كل الطلبات حُلّلت بشكل صحيح.');
  process.exit(0);
} else {
  console.error('\n❌ فشل الاختبار.');
  process.exit(1);
}
