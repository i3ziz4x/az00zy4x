'use strict';

const { config, validateConfig } = require('./config');
const { WhatsAppBot } = require('./whatsapp');
const { WebAutomation } = require('./webAutomation');
const { parsePlates } = require('./plateParser');
const { randomDelay } = require('./utils');
const log = require('./logger');

const LOGIN_ONLY = process.argv.includes('--login-only');

let isProcessing = false; // قفل لمنع تشغيل دورتين في آن واحد

/**
 * معالجة دفعة لوحات: تسجيل الدخول، استخراج التقارير، إرسالها، ثم الملخص.
 * @param {WhatsAppBot} bot
 * @param {Array} plates
 */
async function processPlates(bot, plates) {
  if (isProcessing) {
    log.warn('هناك دورة معالجة جارية بالفعل، تم تجاهل الطلب الجديد.');
    await bot.sendText('⏳ هناك عملية فحص جارية حالياً، الرجاء الانتظار حتى تكتمل.');
    return;
  }
  isProcessing = true;

  const web = new WebAutomation();
  const succeeded = [];
  const failed = [];

  try {
    await bot.sendText(
      `📋 تم استلام ${plates.length} لوحة. جارٍ بدء استخراج التقارير...`
    );

    await web.launch();
    await web.login(() => bot.requestOtp(config.general.otpWaitMs));

    for (let i = 0; i < plates.length; i++) {
      const plate = plates[i];
      const label = plate.normalized;
      log.info(`(${i + 1}/${plates.length}) معالجة اللوحة: ${label}`);

      try {
        const filePath = await web.fetchReport(plate);
        await bot.sendFile(filePath, `✅ تقرير اللوحة: ${plate.raw}`);
        succeeded.push(label);
        log.success(`تم استخراج وإرسال تقرير اللوحة ${label}`);
      } catch (err) {
        failed.push({ plate: label, reason: err.message });
        log.error(`فشل استخراج تقرير اللوحة ${label}: ${err.message}`);
      }

      // فترة انتظار عشوائية بين اللوحات لتجنب الحظر (Rate Limiting).
      if (i < plates.length - 1) {
        await randomDelay(config.general.delayMinMs, config.general.delayMaxMs);
      }
    }

    // رسالة الملخص النهائية.
    let summary = `🏁 تم الانتهاء من فحص جميع السيارات.\n`;
    summary += `✅ ناجحة: ${succeeded.length}\n`;
    summary += `❌ فاشلة: ${failed.length}\n`;
    if (failed.length > 0) {
      summary += '\nاللوحات التي فشل استخراجها:\n';
      summary += failed.map((f) => `• ${f.plate} — ${f.reason}`).join('\n');
    } else {
      summary += '\nتم الانتهاء من فحص جميع السيارات بنجاح. 🎉';
    }
    await bot.sendText(summary);
  } catch (err) {
    log.error('خطأ عام أثناء المعالجة:', err.message);
    await bot
      .sendText(`⚠️ حدث خطأ عام أوقف العملية: ${err.message}`)
      .catch(() => {});
  } finally {
    await web.close();
    isProcessing = false;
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
  await bot.resolveTargetGroup();

  if (LOGIN_ONLY) {
    log.success('تم تسجيل الدخول للواتساب بنجاح. (وضع تسجيل الدخول فقط)');
    log.info('يمكنك الآن تشغيل البوت عبر: npm start');
    await bot.destroy();
    process.exit(0);
  }

  await bot.sendText(
    '🤖 بوت تقارير السيارات يعمل الآن.\n' +
      'أرسل قائمة لوحات السيارات (لوحة في كل سطر) لبدء استخراج التقارير.'
  );

  // الاستماع لرسائل المجموعة وبدء المعالجة عند استلام لوحات.
  bot.onGroupMessage(async (message) => {
    if (message.fromMe) return; // تجاهل رسائل البوت نفسه
    const plates = parsePlates(message.body);
    if (plates.length === 0) return; // لا توجد لوحات في الرسالة

    log.info(`تم اكتشاف ${plates.length} لوحة في رسالة جديدة.`);
    await processPlates(bot, plates);
  });

  log.success(
    `البوت يستمع الآن لمجموعة "${config.whatsapp.groupName}". في انتظار قائمة اللوحات...`
  );
}

// إيقاف نظيف عند الإغلاق.
process.on('SIGINT', () => {
  log.info('تم استلام إشارة الإيقاف. وداعاً.');
  process.exit(0);
});

main().catch((err) => {
  log.error('فشل بدء التشغيل:', err.message);
  process.exit(1);
});
