// 排程核心邏輯（純函式，background / popup / options 共用，也可在 node 測試）
(function (root) {
  const STATUS_LABEL = {
    available: '可用',
    busy: '忙碌',
    dnd: '請勿打擾',
    brb: '馬上回來',
    away: '顯示為離開',
    offline: '顯示為離線',
  };
  const DAY_LABEL = ['日', '一', '二', '三', '四', '五', '六'];

  const toMin = (s) => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + m; };
  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  const newId = () => 'r' + Math.random().toString(36).slice(2, 9);
  function newRule(over = {}) {
    return {
      id: newId(), name: '新規則', enabled: true,
      days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00',
      status: 'available',
      reapplyMin: 5,        // 0 = 只在規則開始時套用一次
      endStatus: 'none',    // 規則結束後切換成的狀態，'none' = 不處理
      ...over,
    };
  }

  // keepAwake：規則生效期間要求系統保持執行（僅 Chrome 有 chrome.power）
  const DEFAULT_CFG = { enabled: false, rules: [], skipDates: [], keepAwake: false };
  // activeKey：目前生效時段（進入時段立即記錄）；appliedKey：該時段已套用成功
  // targetKey / failCount / nextRetryAt：退避用，目標 key 改變時歸零
  const DEFAULT_STATE = { activeKey: null, appliedKey: null, lastAt: 0, pendingEnd: null, targetKey: null, failCount: 0, nextRetryAt: 0 };
  const BACKOFF_MIN = [1, 2, 5, 10, 15]; // 連續失敗的重試間隔（分鐘），之後維持 15
  const DUE_TOLERANCE = 5000;            // 到期判斷容差（毫秒）
  const END_WINDOW_MS = 10 * 60000;      // 結束後切換的嘗試期限

  // 規則在 now 是否生效；回傳該次時段「開始日」的 yyyy-mm-dd（跨夜時為前一天），否則 null
  function activeWindow(rule, now) {
    if (!rule.enabled || !rule.days?.length) return null;
    const cur = now.getHours() * 60 + now.getMinutes();
    const s = toMin(rule.start), e = toMin(rule.end);
    const has = (d) => rule.days.includes(d);
    if (s < e) return has(now.getDay()) && cur >= s && cur < e ? dateKey(now) : null;
    if (s === e) return has(now.getDay()) ? dateKey(now) : null; // 全天
    if (cur >= s && has(now.getDay())) return dateKey(now);        // 跨夜：當天晚上
    if (cur < e) {                                                   // 跨夜：隔天凌晨
      const y = new Date(now); y.setDate(y.getDate() - 1);
      if (has(y.getDay())) return dateKey(y);
    }
    return null;
  }

  // 多條規則重疊時，清單中「越後面」的優先
  function pickActive(cfg, now) {
    const skip = new Set(cfg.skipDates || []);
    let hit = null;
    for (const rule of cfg.rules || []) {
      const k = activeWindow(rule, now);
      if (k && !skip.has(k)) hit = { rule, startKey: k };
    }
    return hit;
  }

  // 決定這一分鐘該不該點擊。回傳 { apply: {status, kind, key, rule} | null, state }
  function decide(cfg, stateIn, now) {
    // 舊版 state 沒有 appliedKey：視同 activeKey 已套用。必須在合併預設值之前判斷；
    // stateIn 為 null / undefined（首次執行、TICK_NOW 清掉之後）當成全新狀態
    const legacy = stateIn != null && !('appliedKey' in stateIn);
    const state = { ...DEFAULT_STATE, ...(stateIn || {}) };
    if (legacy) state.appliedKey = state.activeKey;
    if (!cfg.enabled) return { apply: null, state };

    const t = now.getTime();
    // 目標 key 改變（包含生效轉為結束）時退避歸零
    const target = (key) => {
      if (state.targetKey !== key) { state.targetKey = key; state.failCount = 0; state.nextRetryAt = 0; }
    };
    const due = () => t >= state.nextRetryAt - DUE_TOLERANCE;

    const act = pickActive(cfg, now);
    if (act) {
      const { rule } = act;
      const key = `${rule.id}@${act.startKey}`;
      state.pendingEnd = null;
      state.activeKey = key; // 進入新時段立即記錄，成功才記 appliedKey
      target(key);
      const reapply = rule.reapplyMin > 0 && t - state.lastAt >= rule.reapplyMin * 60000;
      if ((state.appliedKey !== key || reapply) && due()) {
        return { apply: { status: rule.status, kind: 'active', key, rule }, state };
      }
      return { apply: null, state };
    }

    // 沒有任何規則生效：處理剛結束的規則（即使該時段從未套用成功，也用它自己的 endStatus）
    if (state.activeKey) {
      const ruleId = state.activeKey.split('@')[0];
      const rule = (cfg.rules || []).find((r) => r.id === ruleId);
      state.pendingEnd = rule && rule.endStatus && rule.endStatus !== 'none'
        ? { status: rule.endStatus, until: t + END_WINDOW_MS, name: rule.name, key: `end:${state.activeKey}` }
        : null;
      state.activeKey = null;
    }
    if (state.pendingEnd) {
      if (t > state.pendingEnd.until) state.pendingEnd = null;
      else {
        const key = state.pendingEnd.key || 'end:';
        target(key);
        if (!due()) return { apply: null, state };
        return { apply: { status: state.pendingEnd.status, kind: 'end', key, rule: { name: state.pendingEnd.name } }, state };
      }
    }
    return { apply: null, state };
  }

  // 點擊完成後更新狀態；失敗時累加 failCount 並依退避間隔排下次重試
  function afterApply(state, apply, ok, now) {
    const s = { ...state };
    if (!ok) {
      s.failCount = (s.failCount || 0) + 1;
      s.nextRetryAt = now.getTime() + BACKOFF_MIN[Math.min(s.failCount, BACKOFF_MIN.length) - 1] * 60000;
      return s;
    }
    s.failCount = 0;
    s.nextRetryAt = 0;
    if (apply.kind === 'active') { s.appliedKey = apply.key; s.lastAt = now.getTime(); }
    else if (apply.kind === 'end') { s.pendingEnd = null; s.lastAt = now.getTime(); }
    return s;
  }

  // 通話中略過：不算失敗，下次 tick 再看；結束後切換的期限順延，掛斷後仍會套用
  function afterSkip(state, apply, now) {
    if (apply.kind !== 'end') return state;
    return { ...state, pendingEnd: { ...state.pendingEnd, until: now.getTime() + END_WINDOW_MS } };
  }

  // 未來 7 天內下一次「生效規則改變」的時間
  function nextChange(cfg, now) {
    const sig = (d) => { const a = pickActive(cfg, d); return a ? a.rule.id + '@' + a.startKey : ''; };
    const base = new Date(now); base.setSeconds(0, 0);
    const cur = sig(base);
    for (let i = 1; i <= 7 * 24 * 60; i++) {
      const d = new Date(base.getTime() + i * 60000);
      const s = sig(d);
      if (s !== cur) {
        const a = pickActive(cfg, d);
        return { at: d, rule: a ? a.rule : null };
      }
    }
    return null;
  }

  function describeNow(cfg, now) {
    if (!cfg.enabled) return '排程已停用';
    const act = pickActive(cfg, now);
    const nx = nextChange(cfg, now);
    const cur = act ? `目前：「${act.rule.name}」→ ${STATUS_LABEL[act.rule.status]}` : '目前：沒有生效的規則';
    if (!nx) return cur;
    const d = nx.at;
    const when = `週${DAY_LABEL[d.getDay()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const nxt = nx.rule ? `「${nx.rule.name}」→ ${STATUS_LABEL[nx.rule.status]}` : '無規則生效';
    return `${cur}\n下次變更：${when}（${nxt}）`;
  }

  // 舊版設定（單一時段）轉成規則。id 固定，否則每次遷移都是新規則、每分鐘都會重新套用
  function migrate(stored) {
    if (Array.isArray(stored.rules)) return stored;
    const rules = [];
    if (stored.startTime || stored.status) {
      rules.push(newRule({
        id: 'legacy', name: '上班時段', status: stored.status || 'available',
        days: stored.weekdaysOnly === false ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5],
        start: stored.startTime || '09:00', end: stored.endTime || '18:00',
        reapplyMin: Number(stored.intervalMin) || 5,
      }));
    }
    return { ...stored, enabled: !!stored.autoEnabled, rules, skipDates: stored.skipDates || [] };
  }

  const api = { STATUS_LABEL, DAY_LABEL, DEFAULT_CFG, DEFAULT_STATE, newRule, activeWindow, pickActive, decide, afterApply, afterSkip, nextChange, describeNow, migrate, dateKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TSC = api;
})(typeof self !== 'undefined' ? self : globalThis);
