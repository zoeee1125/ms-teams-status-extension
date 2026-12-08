const $ = (id) => document.getElementById(id);

for (const [k, v] of Object.entries(TSC.STATUS_LABEL)) $('status').add(new Option(v, k));

async function getCfg() {
  return { ...TSC.DEFAULT_CFG, ...TSC.migrate(await chrome.storage.local.get(null)) };
}

async function render() {
  const cfg = await getCfg();
  const { quickStatus, lastResult } = await chrome.storage.local.get(['quickStatus', 'lastResult']);
  $('status').value = quickStatus || 'available';
  $('enabled').checked = cfg.enabled;
  $('sched').textContent = TSC.describeNow(cfg, new Date()) + (cfg.rules.length ? '' : '\n（尚未建立規則）');
  $('log').textContent = lastResult ? `上次：${lastResult}` : '';
}

$('enabled').addEventListener('change', async () => {
  const cfg = await getCfg();
  // 同時寫入遷移後的 rules，避免舊欄位重複遷移
  await chrome.storage.local.set({ rules: cfg.rules, skipDates: cfg.skipDates, enabled: $('enabled').checked });
  await chrome.runtime.sendMessage({ type: 'TICK_NOW' });
  render();
});

$('apply').addEventListener('click', async () => {
  const status = $('status').value;
  await chrome.storage.local.set({ quickStatus: status });
  $('log').textContent = '執行中…';
  const res = await chrome.runtime.sendMessage({ type: 'APPLY_NOW', status });
  $('log').textContent = res?.ok ? '已套用 ✔（若排程規則生效中，下次重複時間到會再被排程覆蓋）' : res?.inCall ? res.error : `失敗：${res?.error || '未知錯誤'}`;
});

$('edit').addEventListener('click', () => chrome.runtime.openOptionsPage());

render();
