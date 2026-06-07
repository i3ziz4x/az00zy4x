'use strict';

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { config } = require('./config');
const log = require('./logger');

/**
 * غلاف حول عميل whatsapp-web.js يوفّر:
 *  - تسجيل الدخول عبر QR مع حفظ الجلسة (LocalAuth).
 *  - تحديد المجموعة المستهدفة.
 *  - إرسال رسائل وملفات للمجموعة.
 *  - التقاط رمز OTP من رسالة قادمة من الشخص المخوّل.
 *  - استقبال رسائل المجموعة عبر دالة رد (callback).
 */
class WhatsAppBot {
  constructor() {
    this.client = new Client({
      authStrategy: new LocalAuth({ dataPath: './.wwebjs_auth' }),
      puppeteer: {
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
        ],
      },
    });

    this.targetChat = null;
    this._otpResolver = null; // دالة لحل وعد انتظار الـ OTP
    this._messageHandlers = []; // مستمعو رسائل المجموعة
    this._ready = false;

    this._bindEvents();
  }

  _bindEvents() {
    this.client.on('qr', (qr) => {
      log.info('امسح رمز QR التالي بتطبيق الواتساب لتسجيل الدخول:');
      qrcode.generate(qr, { small: true });
    });

    this.client.on('authenticated', () => log.success('تم توثيق الواتساب بنجاح.'));

    this.client.on('auth_failure', (msg) =>
      log.error('فشل توثيق الواتساب:', msg)
    );

    this.client.on('disconnected', (reason) =>
      log.warn('انقطع اتصال الواتساب:', reason)
    );

    this.client.on('ready', () => {
      this._ready = true;
      log.success('عميل الواتساب جاهز.');
    });

    this.client.on('message', (message) => this._onMessage(message));
  }

  async _onMessage(message) {
    try {
      const chat = await message.getChat();

      // التقاط رمز OTP إذا كنا ننتظره (من رسالة خاصة أو من المجموعة).
      if (this._otpResolver) {
        const contact = await message.getContact();
        const senderNumber = (contact.number || '').replace(/\D/g, '');
        const authorized =
          !config.whatsapp.otpAuthorizedNumber ||
          senderNumber.endsWith(config.whatsapp.otpAuthorizedNumber);

        const otp = this._extractOtp(message.body);
        if (authorized && otp) {
          log.info('تم استلام رمز OTP من المستخدم.');
          const resolve = this._otpResolver;
          this._otpResolver = null;
          resolve(otp);
          return;
        }
      }

      // تمرير رسائل المجموعة المستهدفة للمستمعين.
      if (
        this.targetChat &&
        chat.id._serialized === this.targetChat.id._serialized
      ) {
        for (const handler of this._messageHandlers) {
          handler(message);
        }
      }
    } catch (err) {
      log.error('خطأ أثناء معالجة رسالة واردة:', err.message);
    }
  }

  /**
   * استخراج رمز OTP من نص الرسالة (تسلسل من 4 إلى 8 أرقام).
   */
  _extractOtp(body) {
    if (!body) return null;
    const match = String(body).match(/\b(\d{4,8})\b/);
    return match ? match[1] : null;
  }

  /**
   * تهيئة العميل والانتظار حتى يصبح جاهزاً.
   */
  async initialize() {
    log.info('جارٍ تهيئة عميل الواتساب...');
    await this.client.initialize();
    // الانتظار حتى الحدث ready.
    if (!this._ready) {
      await new Promise((resolve) => this.client.once('ready', resolve));
    }
  }

  /**
   * تحديد المجموعة المستهدفة بالاسم.
   */
  async resolveTargetGroup() {
    const chats = await this.client.getChats();
    const group = chats.find(
      (c) => c.isGroup && c.name === config.whatsapp.groupName
    );
    if (!group) {
      throw new Error(
        `لم يتم العثور على مجموعة باسم "${config.whatsapp.groupName}". ` +
          'تأكد من أن البوت عضو في المجموعة ومن صحة الاسم في .env'
      );
    }
    this.targetChat = group;
    log.success(`تم العثور على المجموعة المستهدفة: ${group.name}`);
    return group;
  }

  /**
   * تسجيل دالة لاستقبال رسائل المجموعة.
   * @param {(message: import('whatsapp-web.js').Message) => void} handler
   */
  onGroupMessage(handler) {
    this._messageHandlers.push(handler);
  }

  /**
   * إرسال رسالة نصية للمجموعة المستهدفة.
   */
  async sendText(text) {
    if (!this.targetChat) throw new Error('المجموعة المستهدفة غير محددة.');
    await this.client.sendMessage(this.targetChat.id._serialized, text);
  }

  /**
   * إرسال ملف (PDF/صورة) للمجموعة المستهدفة.
   * @param {string} filePath مسار الملف
   * @param {string} [caption] تعليق مرفق
   */
  async sendFile(filePath, caption = '') {
    if (!this.targetChat) throw new Error('المجموعة المستهدفة غير محددة.');
    const media = MessageMedia.fromFilePath(filePath);
    await this.client.sendMessage(this.targetChat.id._serialized, media, {
      caption,
    });
  }

  /**
   * طلب رمز OTP من المستخدم والانتظار حتى يرسله في الواتساب.
   * @param {number} timeoutMs مهلة الانتظار بالمللي ثانية
   * @returns {Promise<string>} رمز OTP
   */
  async requestOtp(timeoutMs) {
    await this.sendText(
      '🔐 يتطلب الموقع رمز تحقق (OTP).\n' +
        'الرجاء إرسال الرمز في هذه المجموعة الآن (4 إلى 8 أرقام).'
    );

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._otpResolver = null;
        reject(new Error('انتهت مهلة انتظار رمز OTP.'));
      }, timeoutMs);

      // يُستدعى من معالج الرسائل عند التقاط الرمز.
      this._otpResolver = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
    });
  }

  async destroy() {
    try {
      await this.client.destroy();
    } catch (_) {
      /* تجاهل */
    }
  }
}

module.exports = { WhatsAppBot };
