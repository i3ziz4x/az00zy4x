'use strict';

/**
 * انتظار لفترة زمنية محددة.
 * @param {number} ms عدد المللي ثانية
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * انتظار لفترة عشوائية بين حدّين (لتجنب الحظر بسبب الطلبات المتسارعة).
 * @param {number} minMs الحد الأدنى بالمللي ثانية
 * @param {number} maxMs الحد الأقصى بالمللي ثانية
 */
function randomDelay(minMs, maxMs) {
  const ms = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  return sleep(ms);
}

/**
 * تنظيف اسم الملف من الرموز غير المسموح بها.
 * @param {string} name
 * @returns {string}
 */
function sanitizeFilename(name) {
  return String(name)
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .trim();
}

module.exports = { sleep, randomDelay, sanitizeFilename };
