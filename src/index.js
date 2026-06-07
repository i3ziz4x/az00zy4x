'use strict';

const fs = require('fs');
const { config, validateConfig } = require('./config');
const { WhatsAppBot } = require('./whatsapp');
const { WebAutomation } = require('./webAutomation');
const { parseRequest, parseRequests } = require('./requestParser');
const { randomDelay } = require('./utils');
const log = require('./logger');

const LOGIN_ONLY = process.argv.includes('--login-only');

/**
 * تجميع الطلبات من المصادر المفعّلة (ملف و/أو واتساب) مع إزالة التكرار.
 * @param {WhatsAppBot} bot
 * @returns {Promise<object[]>}
 */
async function collectRequests(bot) {
  const all = [];

  // من الملف.
  if (config.modes.input === 'file' || config.modes.input === 'both') {
    if (fs.existsSync(config.file.requestsPath)) {
      const text = fs.readFileSync(config.file.requestsPath, 'utf8');
      const fromFile = parseRequests(text);
      log.info(`طلبات من الملف: ${fromFile.length}`);
      all.push(...fromFile);
    } else {
      log.warn(`ملف الطلبات غير موجود: ${config.file.requestsPath}`);
    }
  }

  // من الواتساب (آخر رسائل المجموعة).
  if (config.modes.input === 'whatsapp' || config.modes.input === 'both') {
    const bodies = await bot.getRecentSourceMessages(100);
    let count = 0;
    for (const body of bodies) {
      const req = parseRequest(body);
      if (req) {
        all.push(req);
        count++;
      }
    }
    log.info(`طلبات من الواتساب: ${count}`);
  }

  // إزالة التكرار (نفس اللوحة + نوع الاستعلام + التواريخ).
  const seen = new Set();
  const unique = [];
  for (const r of all) {
    const key = `${r.normalized}|${r.queryType}|${r.fromDate || ''}|${r.toDate || ''}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(r);
    }
  }
  return unique;
}

/**
 * معالجة دفعة الطلبات: استخراج كل التقارير وإرسالها لمحادثة المخرجات.
 */
async function processRequests(bot, requests) {
  const web = new WebAutomation();
  const succeeded = [];
  const failed = [];
  let totalFiles = 0;

  try {
    await web.launch();

    // تسجيل الدخول حسب الوضع.
    if (config.modes.login === 'manual') {
      await bot.sendResult(
        '🌐 تم فتح المتصفح. سجّل الدخول للموقع وأدخل رمز OTP يدوياً،\n' +
          `ثم أرسل هنا كلمة «${config.general.startCommand}» لبدء استخراج التقارير.`
      );
      await web.manualLogin(() =>
        bot.waitForCommand(config.general.startCommand, config.general.manualLoginWaitMs)
      );
    } else {
      await web.autoLogin(() => bot.requestOtp(config.general.otpWaitMs));
    }

    await bot.sendResult(`📋 بدء معالجة ${requests.length} استعلام...`);

    for (let i = 0; i < requests.length; i++) {
      const req = requests[i];
      log.info(`(${i + 1}/${requests.length}) معالجة: ${req.normalized} [${req.queryType}]`);

      try {
        const { files, accidents } = await web.fetchReports(req);
        for (const filePath of files) {
          await bot.sendResultFile(filePath, `🚗 ${req.plate}`);
        }
        totalFiles += files.length;
        succeeded.push({ plate: req.normalized, accidents, files: files.length });
        log.success(`اللوحة ${req.normalized}: ${files.length} ملف (${accidents} حادث).`);
      } catch (err) {
        failed.push({ plate: req.normalized, reason: err.message });
        log.error(`فشل اللوحة ${req.normalized}: ${err.message}`);
      }

      if (i < requests.length - 1) {
        await randomDelay(config.general.delayMinMs, config.general.delayMaxMs);
      }
    }

    // رسالة الملخص.
    let summary = '🏁 تم الانتهاء من المعالجة.\n';
    summary += `✅ ناجحة: ${succeeded.length} (${totalFiles} ملف)\n`;
    summary += `❌ فاشلة: ${failed.length}\n`;
    if (failed.length > 0) {
      summary += '\nاللوحات التي فشلت:\n';
      summary += failed.map((f) => `• ${f.plate} — ${f.reason}`).join('\n');
    } else {
      summary += '\nتم استخراج جميع التقارير بنجاح. 🎉';
    }
    summary += '\n\nراجع التقارير ثم حوّلها للمجموعة يدوياً.';
    await bot.sendResult(summary);
  } catch (err) {
    log.error('خطأ عام أثناء المعالجة:', err.message);
    await bot.sendResult(`⚠️ حدث خطأ أوقف العملية: ${err.message}`).catch(() => {});
  } finally {
    await web.close();
  }
}

async function main() {
  const errors = validateConfig();
  if (errors.length > 0) {
    log.error('إعدادات ناقصة في ملف .env:');
    errors.forEach((e) => log.error(' - ' + e));
    log.error('انسخ .env.example إلى .env واملأ القيم المطلوبة.');
    process.exit(1);
  }

  const bot = new WhatsAppBot();
  await bot.initialize();

  if (config.modes.input !== 'file') {
    await bot.resolveSourceGroup();
  }
  await bot.resolveResultsChat();

  if (LOGIN_ONLY) {
    log.success('تم تسجيل الدخول للواتساب بنجاح. (وضع تسجيل الدخول فقط)');
    await bot.destroy();
    process.exit(0);
  }

  log.info(
    `الأوضاع → المصدر: ${config.modes.input} | الدخول: ${config.modes.login}`
  );

  // تجميع طلبات اليوم ثم معالجتها دفعةً واحدة.
  const requests = await collectRequests(bot);
  if (requests.length === 0) {
    const msg =
      'لم يتم العثور على أي طلبات استعلام صالحة. ' +
      (config.modes.input !== 'whatsapp'
        ? `تأكد من ملف الطلبات: ${config.file.requestsPath}`
        : 'تأكد من رسائل المجموعة.');
    log.warn(msg);
    await bot.sendResult('⚠️ ' + msg);
    await bot.destroy();
    process.exit(0);
  }

  log.success(`إجمالي الطلبات للمعالجة: ${requests.length}`);
  await processRequests(bot, requests);

  log.success('انتهى التشغيل.');
  await bot.destroy();
  process.exit(0);
}

process.on('SIGINT', () => {
  log.info('تم استلام إشارة الإيقاف. وداعاً.');
  process.exit(0);
});

main().catch((err) => {
  log.error('فشل بدء التشغيل:', err.message);
  process.exit(1);
});
