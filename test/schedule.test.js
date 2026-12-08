const test = require('node:test');
const assert = require('node:assert');
const S = require('../schedule.js');

// 2026-12-07 是週一
const at = (day, hm) => new Date(`2026-12-${String(day).padStart(2, '0')}T${hm}:00`);
const mk = (rules, extra = {}) => ({ enabled: true, skipDates: [], rules, ...extra });

test('一般時段：起訖與星期', () => {
  const r = S.newRule({ id: 'a', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' });
  assert.ok(S.activeWindow(r, at(7, '09:00')));
  assert.ok(S.activeWindow(r, at(7, '17:59')));
  assert.equal(S.activeWindow(r, at(7, '18:00')), null);
  assert.equal(S.activeWindow(r, at(7, '08:59')), null);
  assert.equal(S.activeWindow(r, at(12, '10:00')), null); // 週六
});

test('跨夜時段：開始日歸屬前一天', () => {
  const r = S.newRule({ id: 'n', days: [5], start: '22:00', end: '06:00' }); // 週五晚
  assert.equal(S.activeWindow(r, at(11, '23:00')), '2026-12-11');
  assert.equal(S.activeWindow(r, at(12, '05:59')), '2026-12-11'); // 週六凌晨仍屬週五
  assert.equal(S.activeWindow(r, at(12, '06:00')), null);
  assert.equal(S.activeWindow(r, at(12, '23:00')), null);          // 週六晚不在 days
});

test('重疊時後面的規則優先', () => {
  const work = S.newRule({ id: 'w', status: 'busy' });
  const lunch = S.newRule({ id: 'l', status: 'away', start: '12:00', end: '13:00' });
  const cfg = mk([work, lunch]);
  assert.equal(S.pickActive(cfg, at(7, '11:59')).rule.id, 'w');
  assert.equal(S.pickActive(cfg, at(7, '12:30')).rule.id, 'l');
  assert.equal(S.pickActive(cfg, at(7, '13:00')).rule.id, 'w');
});

test('略過日期', () => {
  const cfg = mk([S.newRule({ id: 'w' })], { skipDates: ['2026-12-07'] });
  assert.equal(S.pickActive(cfg, at(7, '10:00')), null);
  assert.ok(S.pickActive(cfg, at(8, '10:00')));
});

test('開始時套用一次、依間隔重複、失敗會重試', () => {
  const cfg = mk([S.newRule({ id: 'w', status: 'busy', reapplyMin: 5 })]);
  let st = { ...S.DEFAULT_STATE };
  let t = at(7, '09:00');
  let d = S.decide(cfg, st, t);
  assert.equal(d.apply.status, 'busy');
  st = S.afterApply(d.state, d.apply, false, t);             // 失敗
  d = S.decide(cfg, st, at(7, '09:01'));
  assert.ok(d.apply, '失敗後下一分鐘應重試');
  st = S.afterApply(d.state, d.apply, true, at(7, '09:01'));  // 成功
  assert.equal(S.decide(cfg, st, at(7, '09:05')).apply, null);  // 未滿 5 分鐘
  assert.ok(S.decide(cfg, st, at(7, '09:06')).apply);           // 滿 5 分鐘
});

test('reapplyMin=0：只在開始時套用一次', () => {
  const cfg = mk([S.newRule({ id: 'w', reapplyMin: 0 })]);
  let st = { ...S.DEFAULT_STATE };
  let d = S.decide(cfg, st, at(7, '09:00'));
  st = S.afterApply(d.state, d.apply, true, at(7, '09:00'));
  assert.equal(S.decide(cfg, st, at(7, '15:00')).apply, null);
});

test('結束後切換狀態，失敗可在 10 分鐘內重試，逾時放棄', () => {
  const cfg = mk([S.newRule({ id: 'w', status: 'busy', endStatus: 'offline' })]);
  let st = { ...S.DEFAULT_STATE };
  let d = S.decide(cfg, st, at(7, '17:59'));
  st = S.afterApply(d.state, d.apply, true, at(7, '17:59'));
  d = S.decide(cfg, st, at(7, '18:00'));
  assert.equal(d.apply.status, 'offline');
  assert.equal(d.apply.kind, 'end');
  st = S.afterApply(d.state, d.apply, false, at(7, '18:00'));   // 失敗
  d = S.decide(cfg, st, at(7, '18:05'));
  assert.equal(d.apply.status, 'offline');                       // 重試
  st = S.afterApply(d.state, d.apply, true, at(7, '18:05'));
  assert.equal(S.decide(cfg, st, at(7, '18:06')).apply, null);   // 已完成不重複
  // 逾時
  let st2 = { ...S.DEFAULT_STATE };
  d = S.decide(cfg, st2, at(7, '17:59'));
  st2 = S.afterApply(d.state, d.apply, true, at(7, '17:59'));
  d = S.decide(cfg, st2, at(7, '18:00'));
  st2 = S.afterApply(d.state, d.apply, false, at(7, '18:00'));
  assert.equal(S.decide(cfg, st2, at(7, '18:11')).apply, null);
});

test('規則直接接續：不套用前一條的結束狀態', () => {
  const a = S.newRule({ id: 'a', start: '09:00', end: '12:00', status: 'busy', endStatus: 'offline' });
  const b = S.newRule({ id: 'b', start: '12:00', end: '18:00', status: 'away' });
  const cfg = mk([a, b]);
  let st = { ...S.DEFAULT_STATE };
  let d = S.decide(cfg, st, at(7, '11:59'));
  st = S.afterApply(d.state, d.apply, true, at(7, '11:59'));
  d = S.decide(cfg, st, at(7, '12:00'));
  assert.equal(d.apply.status, 'away');
});

test('全域停用不動作；nextChange 與 describeNow', () => {
  const cfg = mk([S.newRule({ id: 'w', name: '上班', status: 'busy' })]);
  assert.equal(S.decide({ ...cfg, enabled: false }, null, at(7, '10:00')).apply, null);
  const nx = S.nextChange(cfg, at(7, '10:00'));
  assert.equal(nx.at.getHours(), 18);
  assert.equal(nx.rule, null);
  const nx2 = S.nextChange(cfg, at(11, '19:00')); // 週五晚 → 下週一 09:00
  assert.equal(nx2.at.getDay(), 1);
  assert.equal(nx2.rule.id, 'w');
  assert.match(S.describeNow(cfg, at(7, '10:00')), /上班.*忙碌/);
});

test('舊設定遷移', () => {
  const m = S.migrate({ autoEnabled: true, status: 'busy', startTime: '08:00', endTime: '17:00', weekdaysOnly: true, intervalMin: 10 });
  assert.equal(m.enabled, true);
  assert.equal(m.rules.length, 1);
  assert.equal(m.rules[0].reapplyMin, 10);
  assert.deepEqual(m.rules[0].days, [1, 2, 3, 4, 5]);
});
