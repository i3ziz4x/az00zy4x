'use strict';

const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { config } = require('./config');
const log = require('./logger');

/**
 * غلاف حول عميل whatsapp-web.js يوفّر:
 *  - تسجيل الدخول عبر QR مع حفظ الجلسة (LocalAuth).
 *  - تحديد مجموعة قراءة الطلبات (المصدر) ومحادثة إرسال المخرجات (وجهة منفصلة).
 *  - إرسال رسائل/ملفات لمحادثة المخرجات.
 *  - التقاط رمز OTP (في وضع الدخول التلقائي).
 *  - انتظار أمر بدء المعالجة (في وضع الدخول اليدوي).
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

    this.sourceChat = null; // مجموعة قراءة الطلبات
    this.resultsChat = null; // محادثة إرسال المخرجات
    this._otpResolver = null;
    this._commandResolver = null; // { command, resolve }
    this._messageHandlers = [];
    this._ready = false;

    this._bindEvents();
  }

  _bindEvents() {
    this.client.on('qr', (qr) => {
      log.info('امسح رمز QR التالي بتطبيق الواتساب لتسجيل الدخول:');
      qrcode.generate(qr, { small: true });
    });

    this.client.on('authenticated', () => log.success('تم توثيق الواتساب بنجاح.'));
    this.client.on('auth_failure', (msg) => log.error('فشل توثيق الواتساب:', msg));
    this.client.on('disconnected', (reason) => log.warn('انقطع اتصال الواتساب:', reason));
    this.client.on('ready', () => {
      this._ready = true;
      log.success('عميل الواتساب جاهز.');
    });
    this.client.on('message', (message) => this._onMessage(message));
    // التقاط رسائلك أنت أيضاً (للأوامر من محادثتك مع نفسك / المخرجات).
    this.client.on('message_create', (message) => {
      if (message.fromMe) this._onMessage(message, true);
    });
  }

  async _onMessage(message, fromMe = false) {
    try {
      const chat = await message.getChat();
      const chatId = chat.id._serialized;

      // أمر بدء المعالجة (يُكتب في محادثة المخرجات).
      if (this._commandResolver) {
        const body = (message.body || '').trim();
        const inResults =
          this.resultsChat && chatId === this.resultsChat.id._serialized;
        if (inResults && body === this._commandResolver.command) {
          const resolve = this._commandResolver.resolve;
          this._commandResolver = null;
          resolve();
          return;
        }
      }

      // التقاط رمز OTP (وضع الدخول التلقائي).
      if (this._otpResolver && !fromMe) {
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

      // تمرير رسائل مجموعة المصدر للمستمعين.
      if (
        !fromMe &&
        this.sourceChat &&
        chatId === this.sourceChat.id._serialized
      ) {
        for (const handler of this._messageHandlers) handler(message);
      }
    } catch (err) {
      log.error('خطأ أثناء معالجة رسالة واردة:', err.message);
    }
  }

  _extractOtp(body) {
    if (!body) return null;
    const match = String(body).match(/\b(\d{4,8})\b/);
    return match ? match[1] : null;
  }

  async initialize() {
    log.info('جارٍ تهيئة عميل الواتساب...');
    await this.client.initialize();
    if (!this._ready) {
      await new Promise((resolve) => this.client.once('ready', resolve));
    }
  }

  /**
   * تحديد مجموعة المصدر بالاسم (لقراءة الطلبات).
   */
  async resolveSourceGroup() {
    const chats = await this.client.getChats();
    const group = chats.find(
      (c) => c.isGroup && c.name === config.whatsapp.groupName
    );
    if (!group) {
      throw new Error(
        `لم يتم العثور على مجموعة باسم "${config.whatsapp.groupName}". ` +
          'تأكد من أن البوت عضو فيها ومن صحة الاسم في .env'
      );
    }
    this.sourceChat = group;
    log.success(`مجموعة المصدر: ${group.name}`);
    return group;
  }

  /**
   * تحديد محادثة المخرجات (وجهة إرسال التقارير).
   * - فارغ: محادثتك مع نفسك (الرسائل المحفوظة).
   * - رقم: محادثة خاصة مع هذا الرقم.
   * - غير ذلك: محادثة/مجموعة بهذا الاسم.
   */
  async resolveResultsChat() {
    const target = config.whatsapp.resultsChat;

    if (!target) {
      // محادثة المستخدم مع نفسه.
      const me = this.client.info.wid._serialized;
      this.resultsChat = await this.client.getChatById(me);
      log.success('محادثة المخرجات: (محادثتك مع نفسك)');
      return this.resultsChat;
    }

    const digits = target.replace(/\D/g, '');
    if (digits && digits === target.replace(/[\s+]/g, '')) {
      // رقم هاتف.
      const numberId = await this.client.getNumberId(digits);
      if (!numberId) {
        throw new Error(`الرقم ${target} غير مسجّل في الواتساب.`);
      }
      this.resultsChat = await this.client.getChatById(numberId._serialized);
      log.success(`محادثة المخرجات: ${target}`);
      return this.resultsChat;
    }

    // بالاسم.
    const chats = await this.client.getChats();
    const chat = chats.find((c) => c.name === target);
    if (!chat) throw new Error(`لم يتم العثور على محادثة باسم "${target}".`);
    this.resultsChat = chat;
    log.success(`محادثة المخرجات: ${chat.name}`);
    return chat;
  }

  onGroupMessage(handler) {
    this._messageHandlers.push(handler);
  }

  /**
   * جلب نصوص آخر الرسائل من مجموعة المصدر (لتجميع طلبات اليوم دفعةً واحدة).
   * @param {number} limit عدد الرسائل
   * @returns {Promise<string[]>}
   */
  async getRecentSourceMessages(limit = 100) {
    if (!this.sourceChat) return [];
    const messages = await this.sourceChat.fetchMessages({ limit });
    return messages
      .filter((m) => !m.fromMe && m.body)
      .map((m) => m.body);
  }

  /** إرسال نص لمحادثة المخرجات. */
  async sendResult(text) {
    if (!this.resultsChat) throw new Error('محادثة المخرجات غير محددة.');
    await this.client.sendMessage(this.resultsChat.id._serialized, text);
  }

  /** إرسال ملف (PDF/صورة) لمحادثة المخرجات. */
  async sendResultFile(filePath, caption = '') {
    if (!this.resultsChat) throw new Error('محادثة المخرجات غير محددة.');
    const media = MessageMedia.fromFilePath(filePath);
    await this.client.sendMessage(this.resultsChat.id._serialized, media, {
      caption,
    });
  }

  /**
   * انتظار أمر بدء المعالجة من محادثة المخرجات (للدخول اليدوي).
   * @param {string} command الأمر المتوقع
   * @param {number} timeoutMs المهلة
   */
  async waitForCommand(command, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._commandResolver = null;
        reject(new Error('انتهت مهلة انتظار أمر البدء.'));
      }, timeoutMs);
      this._commandResolver = {
        command,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      };
    });
  }

  /**
   * طلب رمز OTP من المستخدم والانتظار حتى يرسله (وضع الدخول التلقائي).
   */
  async requestOtp(timeoutMs) {
    await this.sendResult(
      '🔐 يتطلب الموقع رمز تحقق (OTP).\n' +
        'الرجاء إرسال الرمز هنا الآن (4 إلى 8 أرقام).'
    );
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._otpResolver = null;
        reject(new Error('انتهت مهلة انتظار رمز OTP.'));
      }, timeoutMs);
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
