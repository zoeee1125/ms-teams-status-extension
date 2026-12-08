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

  const DEFAULT_CFG = { enabled: false, rules: [], skipDates: [] };
  const DEFAULT_STATE = { activeKey: null, lastAt: 0, pendingEnd: null };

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
    const state = { ...DEFAULT_STATE, ...(stateIn || {}) };
    if (!cfg.enabled) return { apply: null, state };

    const act = pickActive(cfg, now);
    if (act) {
      const { rule } = act;
      const key = `${rule.id}@${act.startKey}`;
      state.pendingEnd = null;
      const reapply = rule.reapplyMin > 0 && now.getTime() - state.lastAt >= rule.reapplyMin * 60000;
      if (state.activeKey !== key || reapply) {
        return { apply: { status: rule.status, kind: 'active', key, rule }, state };
      }
      return { apply: null, state };
    }

    // 沒有任何規則生效：處理剛結束的規則
    if (state.activeKey) {
      const ruleId = state.activeKey.split('@')[0];
      const rule = (cfg.rules || []).find((r) => r.id === ruleId);
      state.activeKey = null;
      state.pendingEnd = rule && rule.endStatus && rule.endStatus !== 'none'
        ? { status: rule.endStatus, until: now.getTime() + 10 * 60000, name: rule.name }
        : null;
    }
    if (state.pendingEnd) {
      if (now.getTime() > state.pendingEnd.until) state.pendingEnd = null;
      else return { apply: { status: state.pendingEnd.status, kind: 'end', key: null, rule: { name: state.pendingEnd.name } }, state };
    }
    return { apply: null, state };
  }

  // 點擊完成後更新狀態；失敗時不更新，下一分鐘會自動重試
  function afterApply(state, apply, ok, now) {
    const s = { ...state };
    if (!ok) return s;
    if (apply.kind === 'active') { s.activeKey = apply.key; s.lastAt = now.getTime(); }
    else if (apply.kind === 'end') { s.pendingEnd = null; s.lastAt = now.getTime(); }
    return s;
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

  // 舊版設定（單一時段）轉成規則
  function migrate(stored) {
    if (Array.isArray(stored.rules)) return stored;
    const rules = [];
    if (stored.startTime || stored.status) {
      rules.push(newRule({
        name: '上班時段', status: stored.status || 'available',
        days: stored.weekdaysOnly === false ? [0, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5],
        start: stored.startTime || '09:00', end: stored.endTime || '18:00',
        reapplyMin: Number(stored.intervalMin) || 5,
      }));
    }
    return { ...stored, enabled: !!stored.autoEnabled, rules, skipDates: stored.skipDates || [] };
  }

  const api = { STATUS_LABEL, DAY_LABEL, DEFAULT_CFG, DEFAULT_STATE, newRule, activeWindow, pickActive, decide, afterApply, nextChange, describeNow, migrate, dateKey };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TSC = api;
})(typeof self !== 'undefined' ? self : globalThis);
