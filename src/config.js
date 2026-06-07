'use strict';

require('dotenv').config();
const path = require('path');

/**
 * تحميل الإعدادات من متغيرات البيئة مع قيم افتراضية آمنة.
 */
function int(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function bool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

function oneOf(value, allowed, fallback) {
  const v = (value || '').trim().toLowerCase();
  return allowed.includes(v) ? v : fallback;
}

const config = {
  // أوضاع التشغيل
  modes: {
    // مصدر الطلبات: 'whatsapp' أو 'file' أو 'both'
    input: oneOf(process.env.INPUT_MODE, ['whatsapp', 'file', 'both'], 'both'),
    // طريقة الدخول: 'manual' (تسجّل أنت ثم يبدأ البوت) أو 'auto'
    login: oneOf(process.env.LOGIN_MODE, ['manual', 'auto'], 'manual'),
  },

  whatsapp: {
    // مجموعة قراءة الطلبات (المصدر)
    groupName: process.env.WHATSAPP_GROUP_NAME || 'الاستعلام عن الحوادث',
    // وجهة إرسال التقارير الناتجة (محادثة خاصة للمراجعة قبل التحويل اليدوي).
    // يمكن وضع رقم (9665XXXXXXXX) أو اسم محادثة/مجموعة. اتركه فارغاً للإرسال
    // إلى محادثتك مع نفسك (الرسائل المحفوظة).
    resultsChat: (process.env.RESULTS_CHAT || '').trim(),
    // رقم الشخص المخوّل بإرسال رمز OTP (يُستخدم في وضع الدخول التلقائي).
    otpAuthorizedNumber: (process.env.OTP_AUTHORIZED_NUMBER || '').replace(/\D/g, ''),
  },

  file: {
    // ملف الطلبات في وضع الملف
    requestsPath: path.resolve(process.env.REQUESTS_FILE || './requests.txt'),
  },

  site: {
    url: process.env.TARGET_URL || 'https://basher.sa/login',
    username: process.env.SITE_USERNAME || '',
    password: process.env.SITE_PASSWORD || '',
  },

  selectors: {
    // الدخول (تُستخدم في الوضع التلقائي فقط)
    usernameInput: process.env.SEL_USERNAME_INPUT || '#username',
    passwordInput: process.env.SEL_PASSWORD_INPUT || '#password',
    loginButton: process.env.SEL_LOGIN_BUTTON || 'button[type="submit"]',
    otpInput: process.env.SEL_OTP_INPUT || '#otp',
    otpSubmit: process.env.SEL_OTP_SUBMIT || '#otp-submit',
    // عنصر يدل على نجاح الدخول (للكشف عن انتهاء الدخول اليدوي)
    loggedIn: process.env.SEL_LOGGED_IN || '',

    // نموذج البحث
    plateLettersInput: process.env.SEL_PLATE_LETTERS_INPUT || '',
    plateNumbersInput: process.env.SEL_PLATE_NUMBERS_INPUT || '#plate-numbers',
    // خيار/زر "آخر حادث" (لاستعلام آخر حادث)
    lastAccidentToggle: process.env.SEL_LAST_ACCIDENT_TOGGLE || '',
    // حقول نطاق التاريخ
    dateFromInput: process.env.SEL_DATE_FROM_INPUT || '',
    dateToInput: process.env.SEL_DATE_TO_INPUT || '',
    searchButton: process.env.SEL_SEARCH_BUTTON || '#search-btn',

    // نتائج البحث (جدول الحوادث)
    resultRow: process.env.SEL_RESULT_ROW || '',
    // رابط/زر داخل الصف لفتح تفاصيل الحادث
    rowOpen: process.env.SEL_ROW_OPEN || '',
    // أزرار تحميل التقارير داخل صفحة التفاصيل (باشر / نجم وغيرها).
    // يمكن وضع أكثر من محدد مفصولة بـ "|" لتحميل عدة ملفات.
    downloadButtons: (process.env.SEL_DOWNLOAD_BUTTONS || '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean),
    // عنصر يدل على عدم وجود نتائج (لوحة غير صحيحة / لا حوادث)
    noResults: process.env.SEL_NO_RESULTS || '',
  },

  general: {
    headless: bool(process.env.HEADLESS, false),
    reportsDir: path.resolve(process.env.REPORTS_DIR || './reports'),
    delayMinMs: int(process.env.DELAY_MIN_MS, 3000),
    delayMaxMs: int(process.env.DELAY_MAX_MS, 5000),
    reportTimeoutMs: int(process.env.REPORT_TIMEOUT_MS, 60000),
    otpWaitMs: int(process.env.OTP_WAIT_MS, 300000),
    // مهلة انتظار إتمام الدخول اليدوي
    manualLoginWaitMs: int(process.env.MANUAL_LOGIN_WAIT_MS, 600000),
    // صيغة التاريخ المُدخلة في الموقع
    dateFormat: process.env.DATE_FORMAT || 'DD/MM/YYYY',
    // أمر بدء المعالجة بعد الدخول اليدوي (يُكتب في محادثة المخرجات)
    startCommand: (process.env.START_COMMAND || 'ابدأ').trim(),
  },
};

/**
 * التحقق من اكتمال الإعدادات الأساسية قبل التشغيل.
 * @returns {string[]} قائمة بالأخطاء (فارغة إذا كانت الإعدادات سليمة)
 */
function validateConfig() {
  const errors = [];
  if (!config.site.url) errors.push('TARGET_URL غير محدد في ملف .env');

  // في وضع الدخول التلقائي فقط نحتاج بيانات الدخول.
  if (config.modes.login === 'auto') {
    if (!config.site.username) errors.push('SITE_USERNAME مطلوب في وضع الدخول التلقائي');
    if (!config.site.password) errors.push('SITE_PASSWORD مطلوب في وضع الدخول التلقائي');
  }

  // في وضع قراءة من الواتساب نحتاج اسم المجموعة.
  if (config.modes.input !== 'file' && !config.whatsapp.groupName) {
    errors.push('WHATSAPP_GROUP_NAME مطلوب لقراءة الطلبات من الواتساب');
  }

  return errors;
}

module.exports = { config, validateConfig };
