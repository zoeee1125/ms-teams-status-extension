importScripts('schedule.js');

const TICK = 'tsc-tick';
const TEAMS_URLS = [
  'https://teams.microsoft.com/*',
  'https://teams.cloud.microsoft/*',
  'https://teams.live.com/*',
];

async function getCfg() {
  const stored = TSC.migrate(await chrome.storage.local.get(null));
  return { ...TSC.DEFAULT_CFG, ...stored };
}

async function applyStatus(status) {
  const tabs = await chrome.tabs.query({ url: TEAMS_URLS });
  if (!tabs.length) return { ok: false, error: '找不到已開啟的 Teams 分頁' };
  const tab = tabs.find((t) => t.active) || tabs[0];
  try {
    return await chrome.tabs.sendMessage(tab.id, { type: 'SET_STATUS', status });
  } catch {
    // content script 尚未注入（例如擴充功能剛安裝/更新）→ 動態注入後重試
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    return await chrome.tabs.sendMessage(tab.id, { type: 'SET_STATUS', status });
  }
}

async function record(res, note = '') {
  const stamp = new Date().toLocaleString();
  await chrome.storage.local.set({ lastResult: `${stamp} ${note}${res.ok ? '成功' : '失敗：' + res.error}` });
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const cfg = await getCfg();
    const { schedState } = await chrome.storage.local.get('schedState');
    const now = new Date();
    const { apply, state } = TSC.decide(cfg, schedState, now);
    let next = state;
    if (apply) {
      const res = await applyStatus(apply.status).catch((e) => ({ ok: false, error: String(e.message || e) }));
      next = TSC.afterApply(state, apply, res.ok, now);
      const label = apply.kind === 'end' ? `規則「${apply.rule.name}」結束 → ` : `規則「${apply.rule.name}」→ `;
      await record(res, `${label}${TSC.STATUS_LABEL[apply.status]}：`);
    }
    await chrome.storage.local.set({ schedState: next });
  } finally {
    ticking = false;
  }
}

async function ensureAlarm() {
  await chrome.alarms.clear('tsc-reapply'); // 舊版
  if (!(await chrome.alarms.get(TICK))) chrome.alarms.create(TICK, { delayInMinutes: 0.1, periodInMinutes: 1 });
}

chrome.alarms.onAlarm.addListener((a) => { if (a.name === TICK) tick(); });

chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
  if (msg?.type === 'APPLY_NOW') {
    applyStatus(msg.status)
      .catch((e) => ({ ok: false, error: String(e.message || e) }))
      .then(async (res) => { await record(res, `手動 ${TSC.STATUS_LABEL[msg.status]}：`); sendResponse(res); });
    return true;
  }
  if (msg?.type === 'TICK_NOW') {
    // 設定變更後：清掉狀態，立刻重新評估
    chrome.storage.local.remove('schedState').then(tick).then(() => sendResponse({ ok: true }));
    return true;
  }
});

chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
ensureAlarm();
