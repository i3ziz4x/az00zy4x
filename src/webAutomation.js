'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dayjs = require('dayjs');
const { config } = require('./config');
const { sanitizeFilename } = require('./utils');
const log = require('./logger');

const SESSION_DIR = path.resolve('./.browser-session');
const STORAGE_STATE = path.join(SESSION_DIR, 'storageState.json');

/**
 * وحدة التحكم بالمتصفح عبر Playwright:
 *  - تسجيل الدخول للموقع المستهدف.
 *  - التعامل مع رمز OTP عبر دالة خارجية.
 *  - استخراج تقرير لكل لوحة وحفظه كملف PDF.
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

    log.info(`تشغيل المتصفح (headless=${config.general.headless})...`);
    this.browser = await chromium.launch({
      headless: config.general.headless,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    // استعادة الجلسة المحفوظة إن وُجدت (لتجنب إعادة تسجيل الدخول/OTP كل مرة).
    const contextOptions = { acceptDownloads: true };
    if (fs.existsSync(STORAGE_STATE)) {
      contextOptions.storageState = STORAGE_STATE;
      log.info('تم العثور على جلسة متصفح محفوظة، سيتم استخدامها.');
    }

    this.context = await this.browser.newContext(contextOptions);
    this.page = await this.context.newPage();
  }

  /**
   * تسجيل الدخول للموقع. يتعامل مع شاشة OTP إن ظهرت.
   * @param {() => Promise<string>} getOtp دالة تُرجع رمز OTP من المستخدم
   */
  async login(getOtp) {
    const { selectors } = config;
    log.info(`فتح صفحة تسجيل الدخول: ${config.site.url}`);
    await this.page.goto(config.site.url, { waitUntil: 'domcontentloaded' });

    // إذا كانت الجلسة المحفوظة لا تزال صالحة، قد لا تظهر حقول تسجيل الدخول.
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

    // انتظار ظهور حقل OTP أو اكتمال الدخول.
    await this._handleOtpIfNeeded(getOtp);

    // حفظ الجلسة لإعادة استخدامها لاحقاً.
    await this.context.storageState({ path: STORAGE_STATE });
    log.success('تم تسجيل الدخول وحفظ الجلسة.');
  }

  async _handleOtpIfNeeded(getOtp) {
    const { selectors } = config;
    if (!selectors.otpInput) return;

    // انتظار قصير لاحتمال ظهور حقل OTP.
    const otpVisible = await this.page
      .locator(selectors.otpInput)
      .first()
      .waitFor({ state: 'visible', timeout: 15000 })
      .then(() => true)
      .catch(() => false);

    if (!otpVisible) {
      log.info('لم يُطلب رمز OTP.');
      return;
    }

    log.info('الموقع يطلب رمز OTP. جارٍ طلبه من المستخدم عبر الواتساب...');
    const otp = await getOtp();
    log.info('إدخال رمز OTP في الموقع...');
    await this.page.fill(selectors.otpInput, otp);
    if (selectors.otpSubmit) {
      await this.page.click(selectors.otpSubmit).catch(() => {});
    } else {
      await this.page.keyboard.press('Enter');
    }
    await this.page.waitForLoadState('networkidle').catch(() => {});
  }

  /**
   * استخراج تقرير لوحة واحدة وحفظه كملف.
   * @param {{letters:string, numbers:string, normalized:string, raw:string}} plate
   * @returns {Promise<string>} مسار ملف التقرير المحفوظ
   */
  async fetchReport(plate) {
    const { selectors, general } = config;
    const today = dayjs().format(general.dateFormat);

    // الانتقال لصفحة البحث/النموذج من جديد لكل لوحة (حالة نظيفة).
    if (config.site.url) {
      await this.page.goto(config.site.url, { waitUntil: 'domcontentloaded' });
    }

    // إدخال بيانات اللوحة.
    if (selectors.plateLettersInput) {
      await this.page.fill(selectors.plateLettersInput, plate.letters);
      await this.page.fill(selectors.plateNumbersInput, plate.numbers);
    } else {
      // حقل واحد للوحة كاملة.
      await this.page.fill(selectors.plateNumbersInput, plate.normalized);
    }

    // إدخال تاريخ اليوم إن وُجد حقل تاريخ.
    if (selectors.dateInput) {
      await this.page.fill(selectors.dateInput, today).catch(async () => {
        // بعض حقول التاريخ لا تقبل fill، نجرّب الكتابة.
        await this.page.locator(selectors.dateInput).type(today);
      });
    }

    // الضغط على زر البحث.
    await this.page.click(selectors.searchButton);

    // انتظار ظهور التقرير أو رسالة الخطأ.
    await this._waitForResult();

    // حفظ التقرير.
    const filename = `Report_${sanitizeFilename(plate.normalized)}.pdf`;
    const filePath = path.join(general.reportsDir, filename);

    if (selectors.downloadButton) {
      // التقرير يُحمَّل عبر زر تحميل.
      const downloadPromise = this.page.waitForEvent('download', {
        timeout: general.reportTimeoutMs,
      });
      await this.page.click(selectors.downloadButton);
      const download = await downloadPromise;
      await download.saveAs(filePath);
    } else {
      // لا يوجد زر تحميل: نحفظ الصفحة الظاهرة كملف PDF.
      // ملاحظة: page.pdf متاح في chromium بوضع headless فقط.
      try {
        await this.page.pdf({ path: filePath, format: 'A4', printBackground: true });
      } catch (err) {
        // كحل بديل عند فشل توليد PDF (مثلاً في الوضع المرئي): حفظ لقطة شاشة.
        const pngPath = filePath.replace(/\.pdf$/, '.png');
        await this.page.screenshot({ path: pngPath, fullPage: true });
        log.warn(
          `تعذّر توليد PDF (${err.message}). تم الحفظ كصورة بدلاً من ذلك.`
        );
        return pngPath;
      }
    }

    return filePath;
  }

  /**
   * انتظار ظهور نتيجة التقرير، أو رمي خطأ إذا ظهرت رسالة فشل/عدم وجود نتائج.
   */
  async _waitForResult() {
    const { selectors, general } = config;

    // إذا لم تُحدَّد عناصر النجاح/الفشل، ننتظر استقرار الشبكة فقط.
    if (!selectors.reportReady && !selectors.reportError) {
      await this.page.waitForLoadState('networkidle', {
        timeout: general.reportTimeoutMs,
      });
      return;
    }

    const locators = [];
    if (selectors.reportReady) {
      locators.push(
        this.page
          .locator(selectors.reportReady)
          .first()
          .waitFor({ state: 'visible', timeout: general.reportTimeoutMs })
          .then(() => 'ready')
      );
    }
    if (selectors.reportError) {
      locators.push(
        this.page
          .locator(selectors.reportError)
          .first()
          .waitFor({ state: 'visible', timeout: general.reportTimeoutMs })
          .then(() => 'error')
      );
    }

    const result = await Promise.race(locators);
    if (result === 'error') {
      throw new Error('الموقع أظهر رسالة عدم وجود نتائج / لوحة غير صحيحة.');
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
