const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { makeChrome, flush } = require('./helpers/fake-chrome.js');

const ROOT = path.join(__dirname, '..');
const read = (file, dir = ROOT) => fs.readFileSync(path.join(dir, file), 'utf8');
const chromeManifest = JSON.parse(read('manifest.json'));
const firefoxManifest = () => JSON.parse(read('manifest.firefox.json'));

test('firefox：manifest 除 background、browser_specific_settings 與 power 權限外和 Chrome 版一致', () => {
  const shared = ({ background, browser_specific_settings, permissions, ...rest }) => ({ ...rest, permissions: permissions.filter((p) => p !== 'power') });
  assert.deepStrictEqual(shared(firefoxManifest()), shared(chromeManifest));
});

test('power 權限只在 Chrome 版（Firefox 沒有 chrome.power，加了會出現 manifest 警告）', () => {
  assert.ok(chromeManifest.permissions.includes('power'));
  assert.equal(firefoxManifest().permissions.includes('power'), false);
});

test('firefox：background.scripts 與 gecko 設定', () => {
  const m = firefoxManifest();
  assert.deepStrictEqual(m.background, { scripts: ['schedule.js', 'runner.js', 'background.js'] });
  assert.deepStrictEqual(m.browser_specific_settings, {
    gecko: {
      id: 'teams-status-clicker@zoeee1125',
      strict_min_version: '140.0',
      data_collection_permissions: { required: ['none'] },
    },
  });
});

test('firefox：建置輸出包含 manifest 與 HTML 引用的所有檔案，且會清掉舊檔', (t) => {
  const { build } = require('../scripts/build-firefox.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tsc-firefox-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const out = path.join(tmp, 'firefox');
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, 'stale.js'), '');

  build(out);

  assert.equal(read('manifest.json', out), read('manifest.firefox.json'));
  assert.equal(fs.existsSync(path.join(out, 'stale.js')), false);

  const m = JSON.parse(read('manifest.json', out));
  const pages = [m.action.default_popup, m.options_ui.page];
  const refs = [...m.background.scripts, ...m.content_scripts.flatMap((c) => c.js), ...pages];
  for (const page of pages) {
    const found = [...read(page, out).matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/g)].map((x) => x[1]);
    assert.ok(found.length, `${page} 應引用腳本`);
    refs.push(...found);
  }
  for (const file of new Set(refs)) assert.equal(read(file, out), read(file), file);
});

// 在 vm 裡模擬背景頁：記錄註冊的監聽器與建立的鬧鐘
function backgroundContext() {
  const fake = makeChrome();
  const listeners = {};
  const alarms = [];
  const event = (name) => ({ addListener: (fn) => { listeners[name] = fn; } });
  fake.chrome.runtime = { onMessage: event('onMessage'), onInstalled: event('onInstalled'), onStartup: event('onStartup') };
  fake.chrome.alarms.onAlarm = event('onAlarm');
  fake.chrome.alarms.create = (name) => alarms.push(name);
  const context = vm.createContext({ chrome: fake.chrome, setTimeout, clearTimeout, console });
  context.self = context;
  const load = (file) => vm.runInContext(read(file), context, { filename: file });
  return { ...fake, context, load, listeners, alarms };
}

async function assertBackgroundWorks(bg) {
  await flush();
  assert.deepStrictEqual(Object.keys(bg.listeners).sort(), ['onAlarm', 'onInstalled', 'onMessage', 'onStartup']);
  assert.deepStrictEqual(bg.alarms, ['tsc-tick']);
  let resp;
  assert.equal(bg.listeners.onMessage({ type: 'APPLY_NOW', status: 'busy' }, {}, (x) => { resp = x; }), true);
  await flush(20);
  assert.equal(resp.ok, true);
  assert.equal(bg.sent[0].msg.status, 'busy');
  assert.match(bg.data.lastResult, /忙碌.*成功/);
}

test('firefox：沒有 importScripts 時依 background.scripts 順序載入即可運作', async () => {
  const bg = backgroundContext();
  for (const file of firefoxManifest().background.scripts) bg.load(file);
  await assertBackgroundWorks(bg);
});

test('chrome：service worker 仍以 importScripts 載入依賴並運作', async () => {
  const bg = backgroundContext();
  const imported = [];
  bg.context.importScripts = (...files) => { for (const f of files) { imported.push(f); bg.load(f); } };
  bg.load(chromeManifest.background.service_worker);
  assert.deepStrictEqual(imported, ['schedule.js', 'runner.js']);
  await assertBackgroundWorks(bg);
});
