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

const config = {
  whatsapp: {
    groupName: process.env.WHATSAPP_GROUP_NAME || 'تقارير السيارات',
    otpAuthorizedNumber: (process.env.OTP_AUTHORIZED_NUMBER || '').replace(/\D/g, ''),
  },

  site: {
    url: process.env.TARGET_URL || '',
    username: process.env.SITE_USERNAME || '',
    password: process.env.SITE_PASSWORD || '',
  },

  selectors: {
    usernameInput: process.env.SEL_USERNAME_INPUT || '#username',
    passwordInput: process.env.SEL_PASSWORD_INPUT || '#password',
    loginButton: process.env.SEL_LOGIN_BUTTON || 'button[type="submit"]',
    otpInput: process.env.SEL_OTP_INPUT || '#otp',
    otpSubmit: process.env.SEL_OTP_SUBMIT || '#otp-submit',
    plateLettersInput: process.env.SEL_PLATE_LETTERS_INPUT || '',
    plateNumbersInput: process.env.SEL_PLATE_NUMBERS_INPUT || '#plate-numbers',
    dateInput: process.env.SEL_DATE_INPUT || '',
    searchButton: process.env.SEL_SEARCH_BUTTON || '#search-btn',
    downloadButton: process.env.SEL_DOWNLOAD_BUTTON || '',
    reportReady: process.env.SEL_REPORT_READY || '',
    reportError: process.env.SEL_REPORT_ERROR || '',
  },

  general: {
    headless: bool(process.env.HEADLESS, true),
    reportsDir: path.resolve(process.env.REPORTS_DIR || './reports'),
    delayMinMs: int(process.env.DELAY_MIN_MS, 3000),
    delayMaxMs: int(process.env.DELAY_MAX_MS, 5000),
    reportTimeoutMs: int(process.env.REPORT_TIMEOUT_MS, 60000),
    otpWaitMs: int(process.env.OTP_WAIT_MS, 300000),
    dateFormat: process.env.DATE_FORMAT || 'YYYY-MM-DD',
  },
};

/**
 * التحقق من اكتمال الإعدادات الأساسية قبل التشغيل.
 * @returns {string[]} قائمة بالأخطاء (فارغة إذا كانت الإعدادات سليمة)
 */
function validateConfig() {
  const errors = [];
  if (!config.site.url) errors.push('TARGET_URL غير محدد في ملف .env');
  if (!config.site.username) errors.push('SITE_USERNAME غير محدد في ملف .env');
  if (!config.site.password) errors.push('SITE_PASSWORD غير محدد في ملف .env');
  if (!config.whatsapp.groupName) errors.push('WHATSAPP_GROUP_NAME غير محدد في ملف .env');
  return errors;
}

module.exports = { config, validateConfig };
