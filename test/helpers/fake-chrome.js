// 測試用的假 chrome API（只實作 runner.js 用到的部分）
function makeChrome({ storage = {}, tabs = [{ id: 1, active: true, url: 'https://teams.microsoft.com/' }], send, power = false, powerThrows = false } = {}) {
  const data = JSON.parse(JSON.stringify(storage));
  const sent = [];
  const injected = [];
  let inflight = 0;
  let maxInflight = 0;
  const pick = (keys) => {
    if (keys == null) return JSON.parse(JSON.stringify(data));
    const list = Array.isArray(keys) ? keys : [keys];
    const out = {};
    for (const k of list) if (k in data) out[k] = JSON.parse(JSON.stringify(data[k]));
    return out;
  };
  const chrome = {
    storage: {
      local: {
        get: async (keys) => pick(keys),
        set: async (obj) => { Object.assign(data, JSON.parse(JSON.stringify(obj))); },
        remove: async (keys) => { for (const k of [].concat(keys)) delete data[k]; },
      },
    },
    tabs: {
      query: async () => tabs.map((t) => ({ ...t })),
      sendMessage: async (tabId, msg) => {
        sent.push({ tabId, msg });
        inflight++;
        maxInflight = Math.max(maxInflight, inflight);
        try {
          return await (send ? send(msg, tabId) : { ok: true });
        } finally {
          inflight--;
        }
      },
    },
    scripting: { executeScript: async (opts) => { injected.push(opts); } },
    alarms: { clear: async () => true, get: async () => null, create: () => {} },
  };
  // power：true 才有 chrome.power；powerCalls 依序記錄 'request:<level>' / 'release'
  const powerCalls = [];
  if (power) {
    const call = (entry) => { if (powerThrows) throw new Error('power api failed'); powerCalls.push(entry); };
    chrome.power = { requestKeepAwake: (level) => call(`request:${level}`), releaseKeepAwake: () => call('release') };
  }
  return { chrome, data, sent, injected, powerCalls, maxInflight: () => maxInflight };
}

// 可手動完成的 promise
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

// 讓排隊中的 promise / 計時器跑完
const flush = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

// 可手動觸發的計時器
function fakeTimers() {
  const list = [];
  return {
    setTimeout: (cb, ms) => { const t = { cb, ms, done: false }; list.push(t); return t; },
    clearTimeout: (t) => { if (t) t.done = true; },
    fireAll: () => { for (const t of list.splice(0)) if (!t.done) { t.done = true; t.cb(); } },
    pending: () => list.filter((t) => !t.done).length,
  };
}

module.exports = { makeChrome, deferred, flush, fakeTimers };
