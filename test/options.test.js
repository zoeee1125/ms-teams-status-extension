const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { flush } = require('./helpers/fake-chrome.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

// 載入 options.html，腳本直接在 window 內執行；power=true 模擬 Chrome（有 chrome.power）
async function openOptions({ power, storage = {} }) {
  const html = read('options.html').replace(/<script src[^>]*><\/script>/g, '');
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  const data = JSON.parse(JSON.stringify(storage));
  const sent = [];
  window.chrome = {
    storage: {
      local: {
        get: async () => JSON.parse(JSON.stringify(data)),
        set: async (o) => { Object.assign(data, JSON.parse(JSON.stringify(o))); },
        remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; },
      },
    },
    runtime: { sendMessage: async (m) => { sent.push(m); return { ok: true }; } },
  };
  if (power) window.chrome.power = {};
  window.eval(read('schedule.js'));
  window.eval(read('options.js'));
  await flush();
  return { doc: window.document, data, sent };
}

test('設定頁（Chrome）：顯示保持喚醒選項、讀出已存設定，儲存後寫入 storage', async () => {
  const { doc, data, sent } = await openOptions({ power: true, storage: { enabled: true, rules: [], keepAwake: true } });
  assert.equal(doc.getElementById('keepAwakeBox').hidden, false);
  assert.equal(doc.getElementById('noKeepAwake').hidden, true);
  assert.equal(doc.getElementById('keepAwake').checked, true);

  doc.getElementById('keepAwake').checked = false;
  doc.getElementById('save').click();
  await flush(10);
  assert.equal(data.keepAwake, false);
  assert.deepEqual(sent, [{ type: 'TICK_NOW' }]);
});

test('設定頁（Chrome）：預設不勾選，勾選後儲存', async () => {
  const { doc, data } = await openOptions({ power: true, storage: { enabled: true, rules: [] } });
  assert.equal(doc.getElementById('keepAwake').checked, false);
  doc.getElementById('keepAwake').checked = true;
  doc.getElementById('save').click();
  await flush(10);
  assert.equal(data.keepAwake, true);
});

test('設定頁（Firefox，沒有 chrome.power）：隱藏選項、改顯示說明，儲存的 keepAwake 為 false', async () => {
  const { doc, data } = await openOptions({ power: false, storage: { enabled: true, rules: [] } });
  assert.equal(doc.getElementById('keepAwakeBox').hidden, true);
  assert.equal(doc.getElementById('noKeepAwake').hidden, false);
  doc.getElementById('save').click();
  await flush(10);
  assert.equal(data.keepAwake, false);
});
