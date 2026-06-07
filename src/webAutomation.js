'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dayjs = require('dayjs');
const customParseFormat = require('dayjs/plugin/customParseFormat');
const { config } = require('./config');
const { sanitizeFilename, sleep } = require('./utils');
const log = require('./logger');

dayjs.extend(customParseFormat);

const SESSION_DIR = path.resolve('./.browser-session');
const STORAGE_STATE = path.join(SESSION_DIR, 'storageState.json');

/**
 * وحدة التحكم بالمتصفح عبر Playwright.
 * تدعم وضعَي الدخول (يدوي/تلقائي) واستعلامَي (نطاق تاريخي / آخر حادث)،
 * وتحميل عدة ملفات (تقارير) لكل سيارة.
 */
class WebAutomation {
  constructor() {
    this.browser = null;
    this.context = null;
    this.page = null;
  }

  async launch() {
    if (!fs.existsSync(SESSION_DIR)) fs.mkdirSync(SESSION_DIR, { recursive: true });
    if (!fs.existsSync(config.general.reportsDir)) {
      fs.mkdirSync(config.general.reportsDir, { recursive: true });
    }

    // في الدخول اليدوي نُجبر المتصفح على الوضع المرئي.
    const headless =
      config.modes.login === 'manual' ? false : config.general.headless;

    log.info(`تشغيل المتصفح (headless=${headless})...`);
    this.browser = await chromium.launch({
      headless,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const contextOptions = { acceptDownloads: true };
    if (fs.existsSync(STORAGE_STATE)) {
      contextOptions.storageState = STORAGE_STATE;
      log.info('تم العثور على جلسة متصفح محفوظة، سيتم استخدامها.');
    }

    this.context = await this.browser.newContext(contextOptions);
    this.page = await this.context.newPage();
  }

  /** فتح الصفحة المستهدفة. */
  async goto() {
    await this.page.goto(config.site.url, { waitUntil: 'domcontentloaded' });
  }

  /**
   * الدخول اليدوي: يفتح الموقع، ثم ينتظر إشارة خارجية (waitSignal)
   * تعني أن المستخدم أكمل تسجيل الدخول (وأدخل OTP) وجاهز للبدء.
   * @param {() => Promise<void>} waitSignal دالة تنتظر أمر البدء من المستخدم
   */
  async manualLogin(waitSignal) {
    await this.goto();
    log.info('في انتظار إتمامك لتسجيل الدخول يدوياً في نافذة المتصفح...');
    await waitSignal();
    // حفظ الجلسة بعد الدخول اليدوي.
    try {
      await this.context.storageState({ path: STORAGE_STATE });
    } catch (_) {
      /* تجاهل */
    }
    log.success('تم تأكيد الدخول اليدوي. بدء المعالجة.');
  }

  /**
   * الدخول التلقائي مع التعامل مع OTP.
   * @param {() => Promise<string>} getOtp
   */
  async autoLogin(getOtp) {
    const { selectors } = config;
    await this.goto();

    const needsLogin = await this.page
      .locator(selectors.usernameInput)
      .first()
      .isVisible()
      .catch(() => false);

    if (!needsLogin) {
      log.success('يبدو أننا مسجّلون بالفعل (جلسة محفوظة).');
      return;
    }

    log.info('إدخال بيانات تسجيل الدخول...');
    await this.page.fill(selectors.usernameInput, config.site.username);
    await this.page.fill(selectors.passwordInput, config.site.password);
    await this.page.click(selectors.loginButton);

    // التعامل مع OTP إن ظهر.
    if (selectors.otpInput) {
      const otpVisible = await this.page
        .locator(selectors.otpInput)
        .first()
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(() => true)
        .catch(() => false);
      if (otpVisible) {
        const otp = await getOtp();
        await this.page.fill(selectors.otpInput, otp);
        if (selectors.otpSubmit) {
          await this.page.click(selectors.otpSubmit).catch(() => {});
        } else {
          await this.page.keyboard.press('Enter');
        }
        await this.page.waitForLoadState('networkidle').catch(() => {});
      }
    }

    await this.context.storageState({ path: STORAGE_STATE });
    log.success('تم تسجيل الدخول التلقائي وحفظ الجلسة.');
  }

  /**
   * تنفيذ استعلام لسيارة واحدة وتحميل كل تقاريرها.
   * @param {object} req كائن الطلب من requestParser
   * @returns {Promise<{files:string[], accidents:number}>}
   */
  async fetchReports(req) {
    const { selectors } = config;

    // العودة لنموذج البحث لكل استعلام (حالة نظيفة).
    await this.goto();

    // إدخال بيانات اللوحة.
    if (selectors.plateLettersInput) {
      await this.page.fill(selectors.plateLettersInput, req.letters);
      await this.page.fill(selectors.plateNumbersInput, req.numbers);
    } else {
      await this.page.fill(selectors.plateNumbersInput, req.normalized);
    }

    // تحديد نوع الاستعلام.
    if (req.queryType === 'last') {
      if (selectors.lastAccidentToggle) {
        await this.page.click(selectors.lastAccidentToggle).catch(() => {});
      }
    } else if (req.queryType === 'range') {
      await this._fillDate(selectors.dateFromInput, req.fromDate);
      await this._fillDate(selectors.dateToInput, req.toDate);
    }

    // البحث.
    await this.page.click(selectors.searchButton);
    await this._waitForResults();

    // تحميل تقارير كل الحوادث الظاهرة.
    return this._downloadAllReports(req);
  }

  async _fillDate(selector, dateStr) {
    if (!selector || !dateStr) return;
    // dateStr بصيغة DD/MM/YYYY، نحوّله لصيغة الموقع.
    const parsed = dayjs(dateStr, 'DD/MM/YYYY');
    const formatted = parsed.isValid()
      ? parsed.format(config.general.dateFormat)
      : dateStr;
    await this.page.fill(selector, formatted).catch(async () => {
      await this.page.locator(selector).type(formatted);
    });
  }

  /** انتظار ظهور نتائج البحث أو رسالة عدم وجود نتائج. */
  async _waitForResults() {
    const { selectors, general } = config;

    if (!selectors.resultRow && !selectors.noResults) {
      await this.page
        .waitForLoadState('networkidle', { timeout: general.reportTimeoutMs })
        .catch(() => {});
      return;
    }

    const races = [];
    if (selectors.resultRow) {
      races.push(
        this.page
          .locator(selectors.resultRow)
          .first()
          .waitFor({ state: 'visible', timeout: general.reportTimeoutMs })
          .then(() => 'ok')
      );
    }
    if (selectors.noResults) {
      races.push(
        this.page
          .locator(selectors.noResults)
          .first()
          .waitFor({ state: 'visible', timeout: general.reportTimeoutMs })
          .then(() => 'none')
      );
    }
    const result = await Promise.race(races);
    if (result === 'none') {
      throw new Error('لا توجد حوادث / لوحة غير صحيحة.');
    }
  }

  /**
   * تحميل كل تقارير كل الحوادث في جدول النتائج.
   * @param {object} req
   * @returns {Promise<{files:string[], accidents:number}>}
   */
  async _downloadAllReports(req) {
    const { selectors, general } = config;
    const files = [];

    // إن لم تُحدَّد صفوف النتائج، نعتبر أن صفحة التقرير ظهرت مباشرة.
    if (!selectors.resultRow) {
      const file = await this._saveCurrentReport(req, 1, 1);
      if (file) files.push(file);
      return { files, accidents: 1 };
    }

    const rowCount = await this.page.locator(selectors.resultRow).count();
    log.info(`عدد الحوادث للوحة ${req.normalized}: ${rowCount}`);

    for (let i = 0; i < rowCount; i++) {
      try {
        const row = this.page.locator(selectors.resultRow).nth(i);

        // فتح تفاصيل الحادث.
        if (selectors.rowOpen) {
          await row.locator(selectors.rowOpen).first().click();
        } else {
          await row.click();
        }
        await this.page.waitForLoadState('domcontentloaded').catch(() => {});

        // تحميل كل أزرار التقارير (باشر/نجم...) أو حفظ الصفحة كـ PDF.
        if (selectors.downloadButtons.length > 0) {
          for (let k = 0; k < selectors.downloadButtons.length; k++) {
            const btn = this.page.locator(selectors.downloadButtons[k]).first();
            const visible = await btn.isVisible().catch(() => false);
            if (!visible) continue;
            const file = await this._clickAndDownload(btn, req, i + 1, k + 1);
            if (file) files.push(file);
            await sleep(800);
          }
        } else {
          const file = await this._saveCurrentReport(req, i + 1, 1);
          if (file) files.push(file);
        }

        // العودة لجدول النتائج للحادث التالي.
        await this.page.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await this._waitForResults().catch(() => {});
      } catch (err) {
        log.warn(
          `تعذّر تحميل تقرير الحادث رقم ${i + 1} للوحة ${req.normalized}: ${err.message}`
        );
      }
    }

    if (files.length === 0) {
      throw new Error('لم يُحمَّل أي تقرير رغم وجود حوادث.');
    }
    return { files, accidents: rowCount };
  }

  /** الضغط على زر تحميل والتقاط الملف الناتج. */
  async _clickAndDownload(locator, req, accidentNo, fileNo) {
    const { general } = config;
    const downloadPromise = this.page.waitForEvent('download', {
      timeout: general.reportTimeoutMs,
    });
    await locator.click();
    const download = await downloadPromise;
    const suggested = download.suggestedFilename() || '';
    const ext = path.extname(suggested) || '.pdf';
    const name = `Report_${sanitizeFilename(req.normalized)}_acc${accidentNo}_${fileNo}${ext}`;
    const filePath = path.join(general.reportsDir, name);
    await download.saveAs(filePath);
    log.success(`حُفظ: ${name}`);
    return filePath;
  }

  /** حفظ الصفحة الحالية كـ PDF (عند عدم وجود زر تحميل). */
  async _saveCurrentReport(req, accidentNo, fileNo) {
    const { general } = config;
    const name = `Report_${sanitizeFilename(req.normalized)}_acc${accidentNo}_${fileNo}.pdf`;
    const filePath = path.join(general.reportsDir, name);
    try {
      await this.page.pdf({ path: filePath, format: 'A4', printBackground: true });
      log.success(`حُفظ: ${name}`);
      return filePath;
    } catch (err) {
      const pngPath = filePath.replace(/\.pdf$/, '.png');
      await this.page.screenshot({ path: pngPath, fullPage: true });
      log.warn(`تعذّر توليد PDF (${err.message})، حُفظ كصورة.`);
      return pngPath;
    }
  }

  async close() {
    try {
      if (this.context) await this.context.storageState({ path: STORAGE_STATE });
    } catch (_) {
      /* تجاهل */
    }
    try {
      if (this.browser) await this.browser.close();
    } catch (_) {
      /* تجاهل */
    }
  }
}

module.exports = { WebAutomation };
