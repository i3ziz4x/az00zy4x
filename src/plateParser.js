'use strict';

/**
 * محلّل لوحات السيارات.
 *
 * يستخرج لوحات السيارات من نص رسالة الواتساب. يدعم:
 *  - لوحة في كل سطر، أو مفصولة بفواصل/فواصل منقوطة.
 *  - اللوحات العربية (حروف عربية + أرقام) والإنجليزية (حروف لاتينية + أرقام).
 *  - ترتيب الحروف قبل الأرقام أو العكس.
 *
 * كل لوحة تُعاد ككائن يحتوي على:
 *   { raw, letters, numbers, normalized }
 */

// حروف عربية (مع تجاهل التشكيل)، وحروف لاتينية، وأرقام عربية وهندية.
const ARABIC_LETTERS = 'ء-ي';
const ARABIC_INDIC_DIGITS = '٠-٩'; // ٠-٩

/**
 * تحويل الأرقام العربية الهندية (٠١٢٣...) إلى أرقام لاتينية (0123...).
 */
function normalizeDigits(str) {
  return str.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/**
 * تقسيم النص الكامل للرسالة إلى أسطر/مدخلات مرشّحة للوحات.
 */
function splitCandidates(text) {
  return text
    .split(/[\n\r,؛;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * محاولة استخراج لوحة واحدة من سطر نصي.
 * @param {string} line
 * @returns {{raw:string, letters:string, numbers:string, normalized:string}|null}
 */
function parseSingle(line) {
  const raw = line.trim();
  if (!raw) return null;

  const normalized = normalizeDigits(raw);

  // استخراج كل الحروف (عربية أو لاتينية) وكل الأرقام بشكل منفصل.
  const letterMatches = normalized.match(
    new RegExp(`[${ARABIC_LETTERS}A-Za-z]+`, 'g')
  );
  const numberMatches = normalized.match(/\d+/g);

  const letters = letterMatches ? letterMatches.join('').toUpperCase() : '';
  const numbers = numberMatches ? numberMatches.join('') : '';

  // لوحة صالحة يجب أن تحتوي على أرقام على الأقل.
  if (!numbers) return null;
  // تجاهل أرقام الهواتف والهويات (أكثر من 6 أرقام) ولو رافقتها حروف.
  if (numbers.length > 6) return null;
  // تجاهل الجُمل الوصفية (تجمّع حروف أطول من المعتاد للوحة).
  if (letters.length > 6) return null;

  return {
    raw,
    letters,
    numbers,
    normalized: `${letters}${numbers}`,
  };
}

/**
 * استخراج كل اللوحات من نص الرسالة.
 * @param {string} text نص رسالة الواتساب
 * @returns {Array<{raw:string, letters:string, numbers:string, normalized:string}>}
 */
function parsePlates(text) {
  if (!text || typeof text !== 'string') return [];

  const candidates = splitCandidates(text);
  const plates = [];
  const seen = new Set();

  for (const line of candidates) {
    const plate = parseSingle(line);
    if (plate && !seen.has(plate.normalized)) {
      seen.add(plate.normalized);
      plates.push(plate);
    }
  }

  return plates;
}

module.exports = { parsePlates, parseSingle, normalizeDigits };
