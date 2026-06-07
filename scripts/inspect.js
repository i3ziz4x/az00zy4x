'use strict';

/**
 * سكربت فاحص لبنية الموقع (basher.sa) لاستخراج المحددات (Selectors).
 *
 * الاستخدام:
 *   1) npm run inspect
 *   2) سجّل دخولك وأدخل OTP، ثم افتح صفحة البحث عن الحوادث.
 *   3) ارجع للطرفية واضغط Enter لالتقاط بنية الصفحة الحالية.
 *      (كرّر بعد البحث لالتقاط صفحة النتائج أيضاً، ثم اكتب q ثم Enter للخروج.)
 *
 * يُنشئ ملف "inspect-output.txt" — أرسل محتواه للمساعد لضبط المحددات.
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { chromium } = require('playwright');

const OUTPUT = path.resolve('./inspect-output.txt');
const START_URL = process.env.TARGET_URL || 'https://basher.sa/login';

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(question, (ans) => {
      rl.close();
      resolve(ans);
    })
  );
}

/** تجميع وصف العناصر المهمة من الصفحة الحالية. */
async function snapshot(page) {
  return page.evaluate(() => {
    const cssPath = (el) => {
      if (el.id) return `#${el.id}`;
      const parts = [];
      let node = el;
      while (node && node.nodeType === 1 && parts.length < 4) {
        let sel = node.tagName.toLowerCase();
        if (node.className && typeof node.className === 'string') {
          const cls = node.className.trim().split(/\s+/).slice(0, 2).join('.');
          if (cls) sel += '.' + cls;
        }
        parts.unshift(sel);
        node = node.parentElement;
      }
      return parts.join(' > ');
    };

    const inputs = [...document.querySelectorAll('input, select, textarea')].map((el) => ({
      tag: el.tagName.toLowerCase(),
      type: el.type || '',
      id: el.id || '',
      name: el.getAttribute('name') || '',
      placeholder: el.getAttribute('placeholder') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      css: cssPath(el),
    }));

    const buttons = [...document.querySelectorAll('button, a[role="button"], input[type="submit"], input[type="button"]')].map((el) => ({
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.value || '').trim().slice(0, 40),
      id: el.id || '',
      css: cssPath(el),
    }));

    const tables = [...document.querySelectorAll('table')].map((t) => ({
      headers: [...t.querySelectorAll('th')].map((th) => th.innerText.trim()).filter(Boolean),
      rowCount: t.querySelectorAll('tbody tr').length,
      css: cssPath(t),
    }));

    // صفوف محتملة لنتائج بدون <table> (قوائm/divs متكررة).
    const repeatedRows = [...document.querySelectorAll('[class*="row"], [role="row"], tr')]
      .slice(0, 5)
      .map((el) => ({ css: cssPath(el), text: el.innerText.trim().slice(0, 60) }));

    return { url: location.href, inputs, buttons, tables, repeatedRows };
  });
}

function format(snap, label) {
  let out = `\n${'='.repeat(60)}\n[${label}] ${snap.url}\n${'='.repeat(60)}\n`;
  out += '\n--- الحقول (inputs/select/textarea) ---\n';
  snap.inputs.forEach((i, n) => {
    out += `${n + 1}. <${i.tag}> type=${i.type} id="${i.id}" name="${i.name}" placeholder="${i.placeholder}" aria="${i.ariaLabel}"\n   css: ${i.css}\n`;
  });
  out += '\n--- الأزرار/الروابط ---\n';
  snap.buttons.forEach((b, n) => {
    out += `${n + 1}. <${b.tag}> "${b.text}" id="${b.id}"\n   css: ${b.css}\n`;
  });
  out += '\n--- الجداول ---\n';
  snap.tables.forEach((t, n) => {
    out += `${n + 1}. أعمدة: [${t.headers.join(' | ')}] عدد الصفوف: ${t.rowCount}\n   css: ${t.css}\n`;
  });
  out += '\n--- صفوف متكررة محتملة ---\n';
  snap.repeatedRows.forEach((r, n) => {
    out += `${n + 1}. css: ${r.css}\n   نص: ${r.text}\n`;
  });
  return out;
}

async function main() {
  console.log('تشغيل المتصفح...');
  const browser = await chromium.launch({
    headless: false,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' }).catch(() => {});

  fs.writeFileSync(OUTPUT, `فحص الموقع — ${new Date().toISOString()}\n`);
  console.log(`\nسجّل دخولك وافتح صفحة البحث، ثم ارجع هنا.`);

  let i = 1;
  for (;;) {
    const ans = await ask(
      `\nاضغط Enter لالتقاط الصفحة الحالية (أو اكتب q للخروج): `
    );
    if (ans.trim().toLowerCase() === 'q') break;
    try {
      const snap = await snapshot(page);
      const text = format(snap, `لقطة ${i}`);
      fs.appendFileSync(OUTPUT, text);
      console.log(text);
      console.log(`✅ حُفظت اللقطة ${i} في ${OUTPUT}`);
      i++;
    } catch (err) {
      console.error('تعذّر التقاط الصفحة:', err.message);
    }
  }

  await browser.close();
  console.log(`\nانتهى. أرسل محتوى الملف: ${OUTPUT}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('خطأ:', err.message);
  process.exit(1);
});
