'use strict';

const { normalizeDigits } = require('./plateParser');

/**
 * محلّل طلبات الاستعلام عن الحوادث.
 *
 * يحلّل رسائل الواتساب بالصيغة الحقيقية المستخدمة في المجموعة، مثل:
 *   "س أ 3371 استعلام من تاريخ 12/04/2026 الي تاريخ 07/06/2026"
 *   "أ ر ي 3657 استعلام علي اخر حادث السيارة ليموزين"
 *   "أ ر و 1748استعلام علي اخر حادث السيارة ليموزين"  (قد تلتصق الأرقام بكلمة استعلام)
 *
 * نوعا الاستعلام:
 *   - 'range' : نطاق تاريخي (من تاريخ ... الى تاريخ ...)
 *   - 'last'  : آخر حادث للسيارة
 *
 * يعيد لكل طلب كائناً:
 *   {
 *     raw, letters, numbers, plate, normalized,
 *     queryType, fromDate, toDate, isLimousine
 *   }
 */

const DATE_RE = /(\d{1,2})\/(\d{1,2})\/(\d{4})/g;

/**
 * تحليل طلب واحد من سطر نصي.
 * @param {string} line
 * @returns {object|null}
 */
function parseRequest(line) {
  const raw = (line || '').trim();
  if (!raw) return null;

  const text = normalizeDigits(raw);

  // نوع الاستعلام: آخر حادث أم نطاق تاريخي.
  const isLast = /اخر\s*حادث/.test(text);
  const isLimousine = /ليموزين/.test(text);

  // استخراج التواريخ (DD/MM/YYYY).
  const dates = [];
  let m;
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(text)) !== null) {
    const dd = m[1].padStart(2, '0');
    const mm = m[2].padStart(2, '0');
    const yyyy = m[3];
    dates.push(`${dd}/${mm}/${yyyy}`);
  }

  // الجزء الخاص باللوحة = ما قبل كلمة "استعلام" (أو كامل النص إن لم تُذكر).
  const idx = text.search(/استعلام/);
  const head = idx >= 0 ? text.slice(0, idx) : text;

  // الحروف العربية للّوحة، والأرقام (3 إلى 4 خانات عادةً).
  const letters = (head.match(/[ء-ي]/g) || []).join('');
  const numMatch = head.match(/\d{3,4}/);
  const numbers = numMatch ? numMatch[0] : '';

  // طلب صالح يجب أن يحتوي على أرقام لوحة على الأقل.
  if (!numbers) return null;

  // تحديد نوع الاستعلام النهائي.
  let queryType;
  if (isLast) queryType = 'last';
  else if (dates.length >= 1) queryType = 'range';
  else queryType = 'unknown';

  const plate = letters
    ? `${letters.split('').join(' ')} ${numbers}`
    : numbers;

  return {
    raw,
    letters,
    numbers,
    plate, // للعرض: "س أ 3371"
    normalized: `${letters}${numbers}`, // لاسم الملف: "سأ3371"
    queryType,
    fromDate: dates[0] || null,
    toDate: dates[1] || null,
    isLimousine,
  };
}

/**
 * تحليل نص يحتوي على عدة طلبات (طلب في كل سطر).
 * @param {string} text
 * @returns {object[]}
 */
function parseRequests(text) {
  if (!text || typeof text !== 'string') return [];
  const lines = text
    .split(/[\n\r]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const out = [];
  for (const line of lines) {
    const req = parseRequest(line);
    if (req) out.push(req);
  }
  return out;
}

module.exports = { parseRequest, parseRequests };
