const $ = (id) => document.getElementById(id);
let rules = [];

const PRESETS = {
  work:  () => TSC.newRule({ name: '上班', status: 'available', start: '09:00', end: '18:00', reapplyMin: 5 }),
  lunch: () => TSC.newRule({ name: '午休', status: 'away', start: '12:00', end: '13:00', reapplyMin: 10, endStatus: 'available' }),
  off:   () => TSC.newRule({ name: '下班後', status: 'offline', days: [0, 1, 2, 3, 4, 5, 6], start: '18:00', end: '09:00', reapplyMin: 0 }),
};

const statusOpts = (withNone, sel) =>
  (withNone ? [['none', '不變更']] : []).concat(Object.entries(TSC.STATUS_LABEL))
    .map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${v}</option>`).join('');

const REAPPLY = [[0, '只在開始時套用一次'], [1, '每 1 分鐘'], [5, '每 5 分鐘'], [10, '每 10 分鐘'], [15, '每 15 分鐘'], [30, '每 30 分鐘'], [60, '每 60 分鐘']];

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function renderRules() {
  $('rules').innerHTML = rules.map((r, i) => `
    <div class="rule${r.enabled ? '' : ' off'}" data-i="${i}">
      <div class="row">
        <label><input type="checkbox" data-f="enabled"${r.enabled ? ' checked' : ''}> 啟用</label>
        <input type="text" data-f="name" value="${esc(r.name)}" size="16" placeholder="規則名稱">
        <span style="flex:1"></span>
        <button class="sec" data-a="up">↑</button><button class="sec" data-a="down">↓</button>
        <button class="sec" data-a="dup">複製</button><button class="danger" data-a="del">刪除</button>
      </div>
      <div class="row days">${TSC.DAY_LABEL.map((d, n) =>
        `<label><input type="checkbox" data-day="${n}"${r.days.includes(n) ? ' checked' : ''}>${d}</label>`).join('')}
        <button class="sec" data-a="weekdays">週一至五</button><button class="sec" data-a="all">每天</button>
      </div>
      <div class="row">
        <label>從 <input type="time" data-f="start" value="${r.start}"></label>
        <label>到 <input type="time" data-f="end" value="${r.end}"></label>
        <span class="hint">（結束時間早於開始時間 = 跨夜）</span>
      </div>
      <div class="row">
        <label>設定為 <select data-f="status">${statusOpts(false, r.status)}</select></label>
        <label>重複套用 <select data-f="reapplyMin">${REAPPLY.map(([v, t]) => `<option value="${v}"${v === r.reapplyMin ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>結束後切換為 <select data-f="endStatus">${statusOpts(true, r.endStatus)}</select></label>
      </div>
    </div>`).join('') || '<p class="hint">尚未建立規則，請按「新增規則」或使用範本。</p>';
}

function collect() {
  // 目前畫面上的欄位寫回 rules
  document.querySelectorAll('.rule').forEach((el) => {
    const r = rules[Number(el.dataset.i)];
    el.querySelectorAll('[data-f]').forEach((inp) => {
      const f = inp.dataset.f;
      r[f] = inp.type === 'checkbox' ? inp.checked : (f === 'reapplyMin' ? Number(inp.value) : inp.value);
    });
    r.days = [...el.querySelectorAll('[data-day]')].filter((c) => c.checked).map((c) => Number(c.dataset.day));
  });
}

function validate() {
  for (const r of rules) {
    if (!r.name.trim()) return '規則名稱不能空白';
    if (!r.days.length) return `「${r.name}」沒有選任何星期`;
    if (!r.start || !r.end) return `「${r.name}」缺少起訖時間`;
  }
  const bad = $('skip').value.split(/[\s,]+/).filter(Boolean).find((s) => !/^\d{4}-\d{2}-\d{2}$/.test(s));
  return bad ? `略過日期格式錯誤：${bad}` : '';
}

async function load() {
  const cfg = { ...TSC.DEFAULT_CFG, ...TSC.migrate(await chrome.storage.local.get(null)) };
  rules = cfg.rules;
  $('enabled').checked = cfg.enabled;
  $('keepAwake').checked = !!cfg.keepAwake;
  $('skip').value = (cfg.skipDates || []).join('\n');
  renderRules();
  $('summary').textContent = TSC.describeNow(cfg, new Date());
}

$('rules').addEventListener('click', (e) => {
  const a = e.target.dataset.a;
  if (!a) return;
  collect();
  const el = e.target.closest('.rule');
  const i = Number(el.dataset.i);
  if (a === 'del') rules.splice(i, 1);
  else if (a === 'dup') rules.splice(i + 1, 0, { ...rules[i], id: TSC.newRule().id, name: rules[i].name + ' 副本', days: [...rules[i].days] });
  else if (a === 'up' && i > 0) [rules[i - 1], rules[i]] = [rules[i], rules[i - 1]];
  else if (a === 'down' && i < rules.length - 1) [rules[i + 1], rules[i]] = [rules[i], rules[i + 1]];
  else if (a === 'weekdays') rules[i].days = [1, 2, 3, 4, 5];
  else if (a === 'all') rules[i].days = [0, 1, 2, 3, 4, 5, 6];
  renderRules();
});

$('add').addEventListener('click', () => { collect(); rules.push(TSC.newRule()); renderRules(); });
document.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { collect(); rules.push(PRESETS[b.dataset.preset]()); renderRules(); }));

$('save').addEventListener('click', async () => {
  collect();
  const err = validate();
  if (err) { $('msg').style.color = '#d13438'; $('msg').textContent = err; return; }
  const skipDates = [...new Set($('skip').value.split(/[\s,]+/).filter(Boolean))].sort();
  await chrome.storage.local.set({ enabled: $('enabled').checked, keepAwake: $('keepAwake').checked, rules, skipDates });
  await chrome.storage.local.remove(['autoEnabled', 'startTime', 'endTime', 'weekdaysOnly', 'intervalMin']);
  await chrome.runtime.sendMessage({ type: 'TICK_NOW' });
  $('msg').style.color = '#107c10';
  $('msg').textContent = '已儲存 ✔';
  load();
});

// 只有 Chrome 有 chrome.power（Firefox 沒有）
$(chrome.power ? 'keepAwakeBox' : 'noKeepAwake').hidden = false;
load();
