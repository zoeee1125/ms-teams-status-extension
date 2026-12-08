const test = require('node:test');
const assert = require('node:assert');
const { makeTeams, run } = require('./helpers/teams-dom.js');

const STATUSES = ['available', 'busy', 'dnd', 'brb', 'away', 'offline'];

// ---- 步驟 1：正向對照（完整假選單，6 種狀態各點中正確項目一次）----
for (const target of STATUSES) {
  test(`正向對照：完整選單設為 ${target}`, async () => {
    const t = makeTeams({ current: target === 'available' ? 'busy' : 'available' });
    const r = await run(t, target);
    assert.deepEqual(r, { ok: true });
    assert.deepEqual(t.statusClicks(), [target]);
    assert.equal(t.state.current, target);
  });
}

// ---- 步驟 2：誤點熱修（P1、P7）----
// 斷言：干擾元素（data-bad）點擊 0 次；沒有真選單時失敗原因是找不到狀態按鈕 / 狀態項目，不是找不到頭像
const NOT_FOUND_BTN = /找不到狀態按鈕/;
const NOT_FOUND_ITEM = /狀態清單中找不到/;
const assertFail = (r, re) => {
  assert.equal(r.ok, false);
  assert.match(r.error, re);
  assert.doesNotMatch(r.error, /頭像/);
};

const LEAVE_DIALOG = '<div role="dialog"><button data-bad>離開</button><button data-bad>取消</button></div>';
const LEAVE_POPOVER = '<div data-tid="call-popover"><button data-bad>離開會議</button><button data-bad>離開團隊</button><button data-bad>請幫忙</button></div>';

test('(a) 只有「離開」「取消」的對話框：不點，回報找不到狀態按鈕', async () => {
  const t = makeTeams({ realMenu: false, extra: LEAVE_DIALOG });
  const r = await run(t, 'away');
  assertFail(r, NOT_FOUND_BTN);
  assert.equal(t.badClicks().length, 0);
});

test('(a) 正向對照：同樣的對話框加上真選單 → 只點「顯示為離開」', async () => {
  const t = makeTeams({ extra: LEAVE_DIALOG });
  assert.deepEqual(await run(t, 'away'), { ok: true });
  assert.deepEqual(t.statusClicks(), ['away']);
  assert.equal(t.badClicks().length, 0);
});

for (const target of ['away', 'busy']) {
  test(`(b) 「離開會議」「離開團隊」「請幫忙」彈出層，目標 ${target}：不點`, async () => {
    const t = makeTeams({ realMenu: false, extra: LEAVE_POPOVER });
    const r = await run(t, target);
    assertFail(r, NOT_FOUND_BTN);
    assert.equal(t.badClicks().length, 0);
  });

  test(`(b) 正向對照：同樣的彈出層加上真選單，目標 ${target}`, async () => {
    const t = makeTeams({ extra: LEAVE_POPOVER });
    assert.deepEqual(await run(t, target), { ok: true });
    assert.deepEqual(t.statusClicks(), [target]);
    assert.equal(t.badClicks().length, 0);
  });
}

test('(c) 個人選單已開、狀態子選單沒出現、旁邊有「離開」對話框：不點，回報找不到狀態項目', async () => {
  const t = makeTeams({ menuOpen: true, subMenu: false, extra: LEAVE_DIALOG });
  const r = await run(t, 'away');
  assertFail(r, NOT_FOUND_ITEM);
  assert.equal(t.badClicks().length, 0);
  assert.deepEqual(t.statusClicks(), []);
});

test('(c) 正向對照：個人選單已開、子選單正常、旁邊有「離開」對話框', async () => {
  const t = makeTeams({ menuOpen: true, extra: LEAVE_DIALOG });
  assert.deepEqual(await run(t, 'away'), { ok: true });
  assert.deepEqual(t.statusClicks(), ['away']);
  assert.equal(t.badClicks().length, 0);
  // 選單已開著時不再點頭像
  assert.equal(t.clicks.filter((el) => el.matches('[data-tid="me-control-avatar"]')).length, 0);
});

test('(d) 較早開啟的「離開團隊」「離開會議」menuitem 與真的狀態子選單同時可見 → 只點「顯示為離開」', async () => {
  const t = makeTeams({ extra: '<div role="menu"><div role="menuitem" data-bad>離開團隊</div><div role="menuitem" data-bad>離開會議</div></div>' });
  assert.deepEqual(await run(t, 'away'), { ok: true });
  assert.deepEqual(t.statusClicks(), ['away']);
  assert.equal(t.badClicks().length, 0);
});

test('(e) 較早開啟的選單裡有文字恰為「離開」的 menuitem → 不點它', async () => {
  const t = makeTeams({ extra: '<div role="menu"><div role="menuitem" data-bad>離開</div></div>' });
  assert.deepEqual(await run(t, 'away'), { ok: true });
  assert.deepEqual(t.statusClicks(), ['away']);
  assert.equal(t.badClicks().length, 0);
});

for (const target of ['available', 'away']) {
  test(`(f) 只有英文「Set status message」menuitem，目標 ${target}：不點（回歸防護）`, async () => {
    const t = makeTeams({ statusBtn: false, meItems: '<div role="menuitem" data-bad>Set status message</div>' });
    const r = await run(t, target);
    assertFail(r, NOT_FOUND_BTN);
    assert.equal(t.badClicks().length, 0);
  });
}

test('(f) 正向對照：「Set status message」與真的狀態按鈕並存', async () => {
  const t = makeTeams({ meItems: '<div role="menuitem" data-bad>Set status message</div>' });
  assert.deepEqual(await run(t, 'away'), { ok: true });
  assert.deepEqual(t.statusClicks(), ['away']);
  assert.equal(t.badClicks().length, 0);
});

test('P7：會議中（狀態按鈕文字不是任何已知狀態）仍找得到狀態按鈕', async () => {
  const t = makeTeams();
  // 會議中頭像與狀態按鈕顯示活動狀態
  t.doc.querySelector('#status-btn').setAttribute('aria-label', '在會議中，變更狀態');
  t.doc.querySelector('#status-btn').textContent = '在會議中';
  const btn = t.doc.querySelector('#status-btn');
  t.doc.querySelector('#me-menu').hidden = false;
  assert.equal(t.api.findStatusBtn(), btn);
});

test('狀態子選單原本就開著：點狀態按鈕會收起、沒有新元素 → 不點任何狀態項目，回報失敗', async () => {
  const t = makeTeams({ menuOpen: true });
  t.doc.querySelector('#status-menu').hidden = false;
  const r = await run(t, 'away');
  assertFail(r, NOT_FOUND_ITEM);
  assert.deepEqual(t.statusClicks(), []);
});

// ---- 步驟 4：期限、busy、重新注入 ----
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const { flush } = require('./helpers/fake-chrome.js');

test('P5：已過期限 → 點擊 0 次', async () => {
  const t = makeTeams();
  const r = await run(t, 'away', { deadline: t.clock.t - 1 });
  assert.equal(r.ok, false);
  assert.match(r.error, /期限/);
  assert.equal(t.clicks.length, 0);
});

test('P5：點完頭像後才過期 → 不再點狀態按鈕與狀態項目', async () => {
  const t = makeTeams();
  t.doc.querySelector('[data-tid="me-control-avatar"]').addEventListener('click', () => { t.clock.t += 61000; });
  const r = await run(t, 'away', { deadline: t.clock.t + 60000 });
  assert.equal(r.ok, false);
  assert.equal(t.clicks.length, 1);
  assert.deepEqual(t.statusClicks(), []);
});

test('P5：onMessage 把 deadline 傳給 setStatus', async () => {
  const t = makeTeams();
  let res;
  t.api.onMessage({ type: 'SET_STATUS', status: 'away', deadline: t.clock.t - 1 }, {}, (x) => { res = x; });
  await flush(20);
  assert.equal(res.ok, false);
  assert.equal(t.clicks.length, 0);
});

test('P4：執行中收到第二個要求 → 回 busy', async () => {
  const t = makeTeams();
  const res = [];
  t.api.onMessage({ type: 'SET_STATUS', status: 'away' }, {}, (x) => res.push(['1', x]));
  t.api.onMessage({ type: 'SET_STATUS', status: 'busy' }, {}, (x) => res.push(['2', x]));
  await flush(50);
  const second = res.find(([k]) => k === '2')[1];
  assert.equal(second.busy, true);
  assert.equal(second.ok, false);
  assert.deepEqual(res.find(([k]) => k === '1')[1], { ok: true });
  assert.deepEqual(t.statusClicks(), ['away']);
  // 完成後可以再接受新要求
  let third;
  t.api.onMessage({ type: 'SET_STATUS', status: 'busy' }, {}, (x) => { third = x; });
  await flush(50);
  assert.deepEqual(third, { ok: true });
});

test('P4：content.js 注入兩次只有後者回應', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
  const listeners = [];
  dom.window.chrome = { runtime: { onMessage: { addListener: (fn) => listeners.push(fn) } } };
  const src = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
  dom.window.eval(src);
  dom.window.eval(src);
  assert.equal(listeners.length, 2, '每次注入都要註冊監聽');
  const responses = [];
  // 未知狀態會立刻回應失敗，不必跑完整點擊流程
  const rets = listeners.map((fn, i) => fn({ type: 'SET_STATUS', status: 'nope' }, {}, (x) => responses.push([i, x])));
  await flush(10);
  assert.notEqual(rets[0], true, '舊的監聽器不可占住回應通道');
  assert.equal(rets[1], true);
  assert.deepEqual(responses.map(([i]) => i), [1]);
});

// ---- 步驟 6：背景分頁（P6）waitFor 改用 MutationObserver ----
const { create } = require('../content.js');
const { fakeTimers } = require('./helpers/fake-chrome.js');
const realDelay = (ms) => new Promise((r) => setTimeout(r, ms));

test('P6：waitFor 不推進計時器，元素加入後即解析', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body></body>');
  const timers = fakeTimers();
  // 背景分頁計時器被降速：sleep 與 setTimeout 都不會觸發
  const api = create({
    win: dom.window, visible: () => true, now: () => 0,
    sleep: () => new Promise(() => {}), setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
  });
  const fn = () => dom.window.document.querySelector('#x');
  const p = api.waitFor(fn, 4000);
  const el = dom.window.document.createElement('div');
  el.id = 'x';
  dom.window.document.body.append(el);
  const r = await Promise.race([p, realDelay(300).then(() => 'still pending')]);
  assert.equal(r, el);
  assert.equal(timers.pending(), 0, '解析後要清掉逾時計時器');
});

test('P6：waitFor 只觸發逾時、元素已存在 → 回傳元素（逾時時再查一次）', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body><div id="x"></div></body>');
  const timers = fakeTimers();
  const clock = { t: 0 };
  let ready = false; // 例如以 CSS 變成可見：沒有 DOM 變動
  const api = create({
    win: dom.window, visible: () => true, now: () => clock.t,
    sleep: async (ms) => { clock.t += ms; if (clock.t >= 4000) ready = true; await new Promise((r) => setImmediate(r)); },
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
  });
  const el = dom.window.document.querySelector('#x');
  const p = api.waitFor(() => (ready ? el : null), 4000);
  await realDelay(50);
  ready = true;
  timers.fireAll();
  const r = await Promise.race([p, realDelay(300).then(() => 'still pending')]);
  assert.equal(r, el);
});

test('P6：waitFor 逾時且仍找不到 → null，並停止監看', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body></body>');
  const timers = fakeTimers();
  let calls = 0;
  const api = create({ win: dom.window, visible: () => true, now: () => 0, sleep: () => new Promise(() => {}), setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
  const p = api.waitFor(() => { calls++; return null; }, 4000);
  timers.fireAll();
  assert.equal(await Promise.race([p, realDelay(300).then(() => 'still pending')]), null);
  const before = calls;
  dom.window.document.body.append(dom.window.document.createElement('p'));
  await realDelay(10);
  assert.equal(calls, before, '逾時後不再監看');
});

// ---- 審查退回修正 ----
const avatarOf = (t) => t.doc.querySelector('[data-tid="me-control-avatar"]');
const tags = (t) => t.clicks.map((el) => (el === t.doc.body ? 'body' : el.id || el.getAttribute('data-tid') || el.textContent));

test('M1 (i)：點頭像後過期、找不到狀態按鈕 → 只點過頭像一次，不再收合也不點 body', async () => {
  const t = makeTeams({ realMenu: false });
  avatarOf(t).addEventListener('click', () => { t.clock.t += 61000; });
  const r = await run(t, 'away', { deadline: t.clock.t + 60000 });
  assert.equal(r.ok, false);
  assert.deepEqual(tags(t), ['me-control-avatar']);
});

test('M1 (ii)：使用者原本已開著個人選單、子選單失敗 → 沒有任何收合點擊', async () => {
  const t = makeTeams({ menuOpen: true, subMenu: false });
  const r = await run(t, 'away');
  assertFail(r, NOT_FOUND_ITEM);
  assert.deepEqual(tags(t), ['status-btn']);
  assert.equal(t.doc.querySelector('#me-menu').hidden, false, '使用者的選單保持開啟');
});

test('M1：本次流程自己點開頭像、未過期而失敗 → 再點一次頭像收起，不點 body', async () => {
  const t = makeTeams({ subMenu: false });
  const r = await run(t, 'away');
  assertFail(r, NOT_FOUND_ITEM);
  assert.deepEqual(tags(t), ['me-control-avatar', 'status-btn', 'me-control-avatar']);
  assert.equal(t.doc.querySelector('#me-menu').hidden, true);
});

const OTHER_MENU = '<div id="other" role="menu" hidden><div role="menuitem" data-bad>離開</div><div role="menuitem" data-bad>釘選</div></div>';

test('M2：點狀態按鈕後同時新出現 DOM 順序在前的其他選單（含「離開」）→ 只點狀態子選單項目', async () => {
  const t = makeTeams({ extra: OTHER_MENU });
  t.doc.querySelector('#status-btn').addEventListener('click', () => { t.doc.querySelector('#other').hidden = false; });
  assert.deepEqual(await run(t, 'away'), { ok: true });
  assert.equal(t.badClicks().length, 0);
  assert.deepEqual(t.statusClicks(), ['away']);
});

test('M2：只新出現其他選單（含「離開」）→ 點 0 次，回報找不到狀態項目', async () => {
  const t = makeTeams({ subMenu: false, extra: OTHER_MENU });
  t.doc.querySelector('#status-btn').addEventListener('click', () => { t.doc.querySelector('#other').hidden = false; });
  const r = await run(t, 'away');
  assertFail(r, NOT_FOUND_ITEM);
  assert.equal(t.badClicks().length, 0);
  assert.deepEqual(t.statusClicks(), []);
});

test('O1：重新注入後，舊流程仍在執行時新監聽器回 busy', async () => {
  const dom = new JSDOM('<!DOCTYPE html><body></body>', { runScripts: 'outside-only' });
  const listeners = [];
  dom.window.chrome = { runtime: { onMessage: { addListener: (fn) => listeners.push(fn) } } };
  const src = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
  dom.window.eval(src);
  const res = [];
  listeners[0]({ type: 'SET_STATUS', status: 'away' }, {}, (x) => res.push(['A', x])); // 等頭像，會一直執行中
  dom.window.eval(src);
  listeners[1]({ type: 'SET_STATUS', status: 'busy' }, {}, (x) => res.push(['B', x]));
  await flush(5);
  dom.window.close(); // 清掉第一個流程的計時器
  const b = res.find(([k]) => k === 'B');
  assert.ok(b, '新監聽器要立即回應');
  assert.equal(b[1].busy, true);
});

for (const when of ['observer', 'timeout']) {
  test(`O2：waitFor 的判斷函式在 ${when} 回呼中丟錯 → 結束並回傳 null`, async () => {
    const dom = new JSDOM('<!DOCTYPE html><body></body>');
    const timers = fakeTimers();
    const api = create({ win: dom.window, visible: () => true, now: () => 0, sleep: () => new Promise(() => {}), setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout });
    let n = 0;
    const p = api.waitFor(() => { if (n++ > 0) throw new Error('boom'); return null; }, 4000);
    if (when === 'observer') dom.window.document.body.append(dom.window.document.createElement('p'));
    else { try { timers.fireAll(); } catch (e) { assert.fail(`逾時回呼丟出例外：${e.message}`); } }
    const r = await Promise.race([p, realDelay(300).then(() => 'still pending')]);
    assert.equal(r, null);
  });
}

// ---- 通話 / 會議中不變更狀態（實測回報：頭像顯示「您的設定檔，狀態 通話中 」）----
const IN_CALL = /通話或會議中/;

for (const activity of ['通話中', '在會議中', '簡報中', '通话中', '会议中', 'In a call', 'In a meeting', 'Presenting']) {
  test(`通話中：頭像顯示「${activity}」時什麼都不點`, async () => {
    const t = makeTeams({ activity });
    const r = await run(t, 'busy');
    assert.equal(r.ok, false);
    assert.match(r.error, IN_CALL);
    assert.equal(t.clicks.length, 0);
  });
}

test('通話中：個人選單已經開著也什麼都不點', async () => {
  const t = makeTeams({ activity: '通話中', menuOpen: true });
  assert.match((await run(t, 'away')).error, IN_CALL);
  assert.equal(t.clicks.length, 0);
});

test('通話中：流程進行到一半才進入通話 → 不點狀態項目', async () => {
  const t = makeTeams();
  t.doc.addEventListener('click', (e) => {
    if (e.target.id === 'status-btn') { t.state.activity = '通話中'; t.render(); }
  }, true);
  assert.match((await run(t, 'away')).error, IN_CALL);
  assert.deepEqual(t.statusClicks(), []);
});

test('通話中：回應帶 inCall，讓背景端不當成失敗', async () => {
  const t = makeTeams({ activity: '通話中' });
  const res = await new Promise((resolve) => t.api.onMessage({ type: 'SET_STATUS', status: 'busy' }, {}, resolve));
  assert.equal(res.ok, false);
  assert.equal(res.inCall, true);
  assert.match(res.error, IN_CALL);
});

test('通話中：實測到的頭像元素（me-control-avatar-trigger）也認得', async () => {
  const t = makeTeams({ extra: '<button data-tid="me-control-avatar-trigger" id="idna-me-control-avatar-trigger" aria-label="您的設定檔，狀態 通話中 "></button>' });
  assert.match((await run(t, 'busy')).error, IN_CALL);
  assert.equal(t.clicks.length, 0);
});

test('通話中：頭像被遮住、個人選單開著，仍不點', async () => {
  const t = makeTeams({ activity: '通話中', menuOpen: true });
  t.doc.querySelector('header').hidden = true;
  assert.match((await run(t, 'busy')).error, IN_CALL);
  assert.equal(t.clicks.length, 0);
});

test('通話中：流程中途進入通話時，收起本次自己開的個人選單', async () => {
  const t = makeTeams();
  t.doc.addEventListener('click', (e) => {
    if (e.target.id === 'status-btn') { t.state.activity = '通話中'; t.render(); }
  }, true);
  await run(t, 'away');
  assert.equal(t.doc.querySelector('#me-menu').hidden, true);
});
