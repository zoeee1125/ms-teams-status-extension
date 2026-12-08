const test = require('node:test');
const assert = require('node:assert');
const TSC = require('../schedule.js');
const { createRunner } = require('../runner.js');
const { makeChrome, deferred, flush, fakeTimers } = require('./helpers/fake-chrome.js');

// 2026-12-07 是週一
const MON_10 = new Date('2026-12-07T10:00:00').getTime();
const rule = (over) => TSC.newRule({ id: 'w', name: '上班', status: 'busy', start: '09:00', end: '18:00', ...over });
const cfgStore = (rules, extra = {}) => ({ enabled: true, rules, skipDates: [], ...extra });

// ---- 步驟 1：搬到 runner.js 後行為不變 ----
test('runner：tick 套用生效規則並寫入 schedState 與 lastResult', async () => {
  const c = makeChrome({ storage: cfgStore([rule()]) });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  await r.tick();
  assert.equal(c.sent.length, 1);
  assert.equal(c.sent[0].msg.type, 'SET_STATUS');
  assert.equal(c.sent[0].msg.status, 'busy');
  assert.equal(c.data.schedState.activeKey, 'w@2026-12-07');
  assert.match(c.data.lastResult, /上班.*忙碌.*成功/);
});

test('runner：sendMessage 失敗時注入 content.js 後重試', async () => {
  let n = 0;
  const c = makeChrome({ storage: cfgStore([rule()]), send: () => { if (n++ === 0) throw new Error('no receiver'); return { ok: true }; } });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  await r.tick();
  assert.equal(c.injected.length, 1);
  assert.deepEqual(c.injected[0].files, ['content.js']);
  assert.equal(c.sent.length, 2);
});

// ---- 步驟 3：onInstalled 把遷移後的規則寫回 storage ----
test('runner：onInstalled 把舊設定遷移後寫回 storage', async () => {
  const c = makeChrome({ storage: { autoEnabled: true, status: 'busy', startTime: '09:00', endTime: '18:00', intervalMin: 5 } });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  await r.onInstalled({ reason: 'update' });
  assert.ok(Array.isArray(c.data.rules));
  assert.equal(c.data.rules.length, 1);
  assert.equal(c.data.rules[0].status, 'busy');
  assert.equal(c.data.enabled, true);
});

// ---- 步驟 4：P4 / P5 併發與卡死 ----
const TICK_ALARM = { name: 'tsc-tick' };

test('P4：tick 進行中送 TICK_NOW，最後的 schedState 反映新設定', async () => {
  const first = deferred();
  let n = 0;
  const c = makeChrome({ storage: cfgStore([rule({ id: 'a', status: 'busy' })]), send: () => (n++ === 0 ? first.promise : { ok: true }) });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  r.onAlarm(TICK_ALARM);
  await flush();
  assert.equal(c.sent.length, 1);
  // 使用者在 tick 進行中儲存新設定
  await c.chrome.storage.local.set({ rules: [rule({ id: 'b', status: 'away' })] });
  let resp;
  assert.equal(r.onMessage({ type: 'TICK_NOW' }, {}, (x) => { resp = x; }), true);
  await flush();
  first.resolve({ ok: true });
  await flush(30);
  assert.deepEqual(resp, { ok: true });
  assert.equal(c.data.schedState.activeKey, 'b@2026-12-07');
  assert.equal(c.sent.at(-1).msg.status, 'away');
});

test('P4：tick 套用中按「立即套用」，兩個套用不重疊', async () => {
  const first = deferred();
  let n = 0;
  const c = makeChrome({ storage: cfgStore([rule()]), send: () => (n++ === 0 ? first.promise : { ok: true }) });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  r.onAlarm(TICK_ALARM);
  await flush();
  let resp;
  assert.equal(r.onMessage({ type: 'APPLY_NOW', status: 'dnd' }, {}, (x) => { resp = x; }), true);
  await flush();
  assert.equal(c.sent.length, 1, '立即套用要等 tick 完成');
  first.resolve({ ok: true });
  await flush(30);
  assert.equal(c.sent.length, 2);
  assert.equal(c.sent[1].msg.status, 'dnd');
  assert.equal(c.maxInflight(), 1);
  assert.equal(resp.ok, true);
});

test('P5：sendMessage 永不回應時，90 秒逾時後下一個工作照跑', async () => {
  const timers = fakeTimers();
  let t = MON_10;
  let n = 0;
  const c = makeChrome({ storage: cfgStore([rule({ reapplyMin: 1 })]), send: () => (n++ === 0 ? new Promise(() => {}) : { ok: true }) });
  const r = createRunner(c.chrome, { TSC, now: () => t, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  r.onAlarm(TICK_ALARM);
  await flush();
  t += 2 * 60000;
  r.onAlarm(TICK_ALARM);
  await flush();
  assert.equal(c.sent.length, 1);
  timers.fireAll(); // 90 秒到
  await flush(30);
  assert.equal(c.sent.length, 2, '逾時後下一個 tick 要照跑');
});

test('P5：sendMessage 逾時 90 秒記為失敗', async () => {
  const timers = fakeTimers();
  const c = makeChrome({ storage: cfgStore([rule()]), send: () => new Promise(() => {}) });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const p = r.applyStatus('busy');
  await flush();
  timers.fireAll();
  const res = await Promise.race([p, flush(30).then(() => 'still pending')]);
  assert.equal(res.ok, false);
  assert.match(res.error, /逾時/);
});

test('P5：SET_STATUS 帶 deadline（現在 + 60 秒）', async () => {
  const c = makeChrome({ storage: cfgStore([rule()]) });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  await r.applyStatus('busy');
  assert.equal(c.sent[0].msg.deadline, MON_10 + 60000);
});

test('選分頁時跳過 discarded / frozen', async () => {
  const c = makeChrome({ storage: cfgStore([rule()]), tabs: [{ id: 1, active: true, discarded: true }, { id: 2, frozen: true }, { id: 3 }] });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  await r.applyStatus('busy');
  assert.deepEqual(c.sent.map((s) => s.tabId), [3]);
});

test('P4：佇列最多留一個待執行的 tick，待執行的 TICK_NOW 取代一般 tick', async () => {
  const first = deferred();
  let n = 0;
  const c = makeChrome({ storage: cfgStore([rule()]), send: () => (n++ === 0 ? first.promise : { ok: true }) });
  let runs = 0;
  const get = c.chrome.storage.local.get;
  c.chrome.storage.local.get = (k) => { if (k === 'schedState') runs++; return get(k); };
  let removes = 0;
  const remove = c.chrome.storage.local.remove;
  c.chrome.storage.local.remove = (k) => { removes++; return remove(k); };
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  r.onAlarm(TICK_ALARM);
  await flush();
  r.onAlarm(TICK_ALARM);
  r.onAlarm(TICK_ALARM);
  let resp;
  r.onMessage({ type: 'TICK_NOW' }, {}, (x) => { resp = x; });
  r.onAlarm(TICK_ALARM);
  first.resolve({ ok: true });
  await flush(30);
  assert.equal(runs, 2, '進行中的 tick + 一個重置工作');
  assert.equal(removes, 1);
  assert.deepEqual(resp, { ok: true });
});

// ---- 步驟 5：content 回 busy 不計入失敗次數 ----
test('runner：content 回 busy 時不累加 failCount、不排退避', async () => {
  const c = makeChrome({ storage: cfgStore([rule()]), send: () => ({ ok: false, busy: true, error: '上一個要求仍在執行' }) });
  const r = createRunner(c.chrome, { TSC, now: () => MON_10 });
  await r.tick();
  assert.equal(c.data.schedState.failCount || 0, 0);
  assert.equal(c.data.schedState.nextRetryAt || 0, 0);
});

// ---- 通話 / 會議中略過 ----
const IN_CALL_RES = { ok: false, inCall: true, error: '通話或會議中，未變更狀態' };

test('通話中：不算失敗、不退避，下一分鐘再試，掛斷後套用', async () => {
  let now = MON_10;
  let inCall = true;
  const c = makeChrome({ storage: cfgStore([rule()]), send: () => (inCall ? IN_CALL_RES : { ok: true }) });
  const r = createRunner(c.chrome, { TSC, now: () => now });
  for (let i = 0; i < 5; i++) { await r.tick(); now += 60000; }
  assert.equal(c.sent.length, 5);
  assert.equal(c.data.schedState.failCount, 0);
  assert.equal(c.data.schedState.appliedKey, null);
  assert.match(c.data.lastResult, /忙碌：通話或會議中，未變更狀態$/);
  inCall = false;
  await r.tick();
  assert.equal(c.data.schedState.appliedKey, 'w@2026-12-07');
});

test('通話中：規則在通話中結束且通話超過 10 分鐘，掛斷後仍套用結束狀態', async () => {
  let now = new Date('2026-12-07T17:59:00').getTime();
  let inCall = false;
  const c = makeChrome({ storage: cfgStore([rule({ endStatus: 'offline' })]), send: () => (inCall ? IN_CALL_RES : { ok: true }) });
  const r = createRunner(c.chrome, { TSC, now: () => now });
  await r.tick();
  inCall = true;
  for (let i = 0; i < 30; i++) { now += 60000; await r.tick(); }
  assert.equal(c.data.schedState.pendingEnd.status, 'offline');
  inCall = false;
  now += 60000;
  await r.tick();
  assert.equal(c.sent.at(-1).msg.status, 'offline');
  assert.equal(c.data.schedState.pendingEnd, null);
});
