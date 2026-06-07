'use strict';

const fs = require('fs');
const path = require('path');

const LOG_DIR = path.resolve('./logs');
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

const logFile = path.join(LOG_DIR, `bot-${new Date().toISOString().slice(0, 10)}.log`);

function timestamp() {
  return new Date().toISOString();
}

function write(level, args) {
  const line = `[${timestamp()}] [${level}] ${args
    .map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a)))
    .join(' ')}`;
  // الطباعة على الشاشة
  if (level === 'ERROR') console.error(line);
  else console.log(line);
  // الكتابة في ملف السجل
  try {
    fs.appendFileSync(logFile, line + '\n');
  } catch (_) {
    /* تجاهل أخطاء الكتابة في السجل */
  }
}

module.exports = {
  info: (...args) => write('INFO', args),
  warn: (...args) => write('WARN', args),
  error: (...args) => write('ERROR', args),
  success: (...args) => write('OK', args),
};
