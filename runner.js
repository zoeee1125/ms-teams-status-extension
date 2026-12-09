// 背景排程流程：tick 與套用邏輯。以工廠函式接收 chrome，方便在 node 以假的 chrome 測試
(function (root) {
  const TICK = 'tsc-tick';
  const TEAMS_URLS = [
    'https://teams.microsoft.com/*',
    'https://teams.cloud.microsoft/*',
    'https://teams.live.com/*',
  ];

  const CLICK_DEADLINE_MS = 60000; // content 端點擊期限
  const SEND_TIMEOUT_MS = 90000;   // 等待 content 回應的上限

  const failure = (e) => ({ ok: false, error: String(e.message || e) });

  // deps 可注入：TSC（schedule.js）、now、setTimeout、clearTimeout
  function createRunner(chrome, deps = {}) {
    const TSC = deps.TSC || root.TSC;
    const nowMs = deps.now || (() => Date.now());
    const setTimer = deps.setTimeout || ((cb, ms) => setTimeout(cb, ms));
    const clearTimer = deps.clearTimeout || ((id) => clearTimeout(id));

    async function getCfg() {
      const stored = TSC.migrate(await chrome.storage.local.get(null));
      return { ...TSC.DEFAULT_CFG, ...stored };
    }

    async function applyStatus(status) {
      const all = await chrome.tabs.query({ url: TEAMS_URLS });
      if (!all.length) return { ok: false, error: '找不到已開啟的 Teams 分頁' };
      // 跳過已被捨棄（discarded）或凍結（frozen）的分頁
      const tabs = all.filter((t) => !t.discarded && !t.frozen);
      if (!tabs.length) return { ok: false, error: 'Teams 分頁已被瀏覽器休眠，請切換到該分頁' };
      const tab = tabs.find((t) => t.active) || tabs[0];
      const msg = { type: 'SET_STATUS', status, deadline: nowMs() + CLICK_DEADLINE_MS };
      const send = async () => {
        try {
          return await chrome.tabs.sendMessage(tab.id, msg);
        } catch {
          // content script 尚未注入（例如擴充功能剛安裝/更新）→ 動態注入後重試
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
          return await chrome.tabs.sendMessage(tab.id, msg);
        }
      };
      let timer;
      const timeout = new Promise((r) => {
        timer = setTimer(() => r({ ok: false, error: `逾時 ${SEND_TIMEOUT_MS / 1000} 秒沒有回應` }), SEND_TIMEOUT_MS);
      });
      try {
        return (await Promise.race([send(), timeout])) || { ok: false, error: '分頁沒有回應' };
      } finally {
        clearTimer(timer);
      }
    }

    async function record(res, note = '') {
      const stamp = new Date(nowMs()).toLocaleString();
      await chrome.storage.local.set({ lastResult: `${stamp} ${note}${res.ok ? '成功' : res.inCall ? res.error : '失敗：' + res.error}` });
    }

    // 工作佇列：tick、APPLY_NOW、TICK_NOW 依序執行，不會同時點擊。
    // 最多留一個待執行的 tick；待執行的重置工作（TICK_NOW）取代一般 tick。
    const queue = [];
    let draining = false;
    function enqueue(kind, run) {
      if (kind === 'tick' || kind === 'reset') {
        const pending = queue.find((j) => j.kind === 'tick' || j.kind === 'reset');
        if (pending) {
          if (kind === 'reset') { pending.kind = 'reset'; pending.run = run; }
          return pending.promise;
        }
      }
      const job = { kind, run };
      job.promise = new Promise((r) => { job.resolve = r; });
      queue.push(job);
      drain();
      return job.promise;
    }
    async function drain() {
      if (draining) return;
      draining = true;
      while (queue.length) {
        const job = queue.shift();
        let res;
        try { res = await job.run(); } catch (e) { res = failure(e); }
        job.resolve(res);
      }
      draining = false;
    }

    // Windows 鎖定約 30 秒後會進入待命（Modern Standby），瀏覽器被暫停、排程無法執行。
    // 規則生效（或結束後切換待處理）期間要求系統保持執行；螢幕仍可關閉。
    // 只有 Chrome 有 chrome.power；失敗不可影響排程
    function syncKeepAwake(cfg, state) {
      if (!chrome.power) return;
      try {
        if (cfg.enabled && cfg.keepAwake && (state.activeKey || state.pendingEnd)) chrome.power.requestKeepAwake('system');
        else chrome.power.releaseKeepAwake();
      } catch (e) {
        console.warn('[tsc] 保持喚醒設定失敗', e);
      }
    }

    async function runTick() {
      const cfg = await getCfg();
      const { schedState } = await chrome.storage.local.get('schedState');
      const now = new Date(nowMs());
      const { apply, state } = TSC.decide(cfg, schedState, now);
      let next = state;
      syncKeepAwake(cfg, state);
      if (apply) {
        const res = await applyStatus(apply.status).catch(failure);
        // content 回 busy（另一個要求執行中）或 inCall（通話中）不計入失敗次數，下次 tick 再試
        if (res.inCall) next = TSC.afterSkip(state, apply, now);
        else if (!res.busy) next = TSC.afterApply(state, apply, res.ok, now);
        const label = apply.kind === 'end' ? `規則「${apply.rule.name}」結束 → ` : `規則「${apply.rule.name}」→ `;
        await record(res, `${label}${TSC.STATUS_LABEL[apply.status]}：`);
      }
      syncKeepAwake(cfg, next);
      await chrome.storage.local.set({ schedState: next });
    }

    const tick = () => enqueue('tick', runTick);

    async function ensureAlarm() {
      await chrome.alarms.clear('tsc-reapply'); // 舊版
      if (!(await chrome.alarms.get(TICK))) chrome.alarms.create(TICK, { delayInMinutes: 0.1, periodInMinutes: 1 });
    }

    function onAlarm(a) { if (a.name === TICK) return tick(); }

    function onMessage(msg, _s, sendResponse) {
      if (msg?.type === 'APPLY_NOW') {
        enqueue('apply', async () => {
          const res = await applyStatus(msg.status).catch(failure);
          await record(res, `手動 ${TSC.STATUS_LABEL[msg.status]}：`);
          return res;
        }).then(sendResponse);
        return true;
      }
      if (msg?.type === 'TICK_NOW') {
        // 設定變更後：清掉狀態並立刻重新評估（同一個工作）
        enqueue('reset', async () => {
          await chrome.storage.local.remove('schedState');
          await runTick();
          return { ok: true };
        }).then(sendResponse);
        return true;
      }
    }

    // 安裝 / 更新時把遷移後的設定寫回 storage，之後不再重複遷移
    async function onInstalled() {
      const stored = await chrome.storage.local.get(null);
      if (!Array.isArray(stored.rules)) {
        const cfg = { ...TSC.DEFAULT_CFG, ...TSC.migrate(stored) };
        await chrome.storage.local.set({ enabled: cfg.enabled, rules: cfg.rules, skipDates: cfg.skipDates });
      }
      await ensureAlarm();
    }

    return { getCfg, applyStatus, tick, ensureAlarm, onAlarm, onMessage, onInstalled };
  }

  const api = { TICK, TEAMS_URLS, createRunner };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TSCRunner = api;
})(typeof self !== 'undefined' ? self : globalThis);
