// 在 Teams 網頁內模擬點擊：頭像 -> 狀態下拉 -> 選擇目標狀態
(() => {
  if (window.__tscLoaded) return;
  window.__tscLoaded = true;

  // 各語系的狀態文字（Teams 介面語言不同時可在此補充）
  const LABELS = {
    available: ['available', '可用', '有空', '空闲', 'disponible', '対応可能'],
    busy: ['busy', '忙碌', '忙碌中', '忙', 'occupé', '取り込み中'],
    dnd: ['do not disturb', '請勿打擾', '请勿打扰', 'ne pas déranger', '応答不可'],
    brb: ['be right back', '馬上回來', '马上回来', 'bientôt de retour', '一時退席中'],
    away: ['appear away', 'show as away', 'away', '顯示為離開', '显示为离开', '離開', '离开', '退席中'],
    offline: ['appear offline', 'show as offline', 'offline', '顯示為離線', '顯示為脫機', '显示为脱机', '离线', '離線', 'オフライン'],
  };
  // 檢查順序：較長/較特定的先比對，避免 "away" 吃掉 "appear away" 等
  const ALL_KEYS = ['dnd', 'brb', 'offline', 'away', 'busy', 'available'];

  const AVATAR_SELECTORS = [
    'button[data-tid="me-control-avatar"]',
    '#idna-me-control-avatar-trigger',
    'button[id*="me-control-avatar"]',
    '[data-tid="me-control-avatar-trigger"]',
    '[data-tid="me-control"] button',
    // 實測（zh-TW）：aria-label = "您的設定檔，狀態 有空"
    'button[aria-label*="設定檔"]',
    'button[aria-label*="個人檔案"]',
    'button[aria-label*="个人资料"]',
    'button[aria-label*="设置文件"]',
    'button[aria-label*="Your profile"]',
    'button[aria-label*="Profile" i]',
  ];

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const textOf = (el) => norm(`${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`);

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };

  async function waitFor(fn, timeout = 4000, step = 100) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  function realClick(el) {
    const opts = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
  }

  // 判斷文字屬於哪個狀態（回傳 key 或 null）
  function classify(text) {
    for (const key of ALL_KEYS) {
      if (LABELS[key].some((w) => text.includes(w))) return key;
    }
    return null;
  }

  const MENU_ITEM_SEL =
    '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="button"], button';

  function findAvatarButton() {
    for (const sel of AVATAR_SELECTORS) {
      for (const el of document.querySelectorAll(sel)) {
        if (visible(el)) return el;
      }
    }
    return null;
  }

  // 目前開啟的彈出層（menu / dialog / popover）
  function openPopovers() {
    return [...document.querySelectorAll('[role="menu"], [role="dialog"], [role="listbox"], [data-tid*="popover"], [class*="popover"]')].filter(visible);
  }

  function candidatesIn(roots) {
    const out = [];
    for (const root of roots) {
      for (const el of root.querySelectorAll(MENU_ITEM_SEL)) {
        if (visible(el)) out.push(el);
      }
    }
    return [...new Set(out)];
  }

  // 個人選單中的「目前狀態」項目。實測 zh-TW: role=menuitem, aria-label="有空，變更狀態"
  function findStatusBtn() {
    const items = candidatesIn(openPopovers());
    const hasChange = (el) => /變更狀態|变更状态|change status|set status/i.test(textOf(el));
    return (
      items.find((el) => classify(textOf(el)) && hasChange(el)) ||
      items.find((el) => classify(textOf(el)) && (el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-expanded'))) ||
      items.find((el) => classify(textOf(el)))
    );
  }

  const describe = (els) => els.slice(0, 12).map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('role') || ''}]"${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20)}"`).join(' | ');

  async function setStatus(target) {
    if (!LABELS[target]) throw new Error(`未知狀態：${target}`);

    // 1. 開啟個人選單（若已開啟就不要再點，否則會被切換關閉）
    let statusBtn = findStatusBtn();
    if (!statusBtn) {
      let avatar = findAvatarButton();
      if (!avatar) avatar = await waitFor(findAvatarButton, 8000);
      if (!avatar) throw new Error('找不到右上角頭像按鈕（Teams 尚未載入或 DOM 已改版）');
      realClick(avatar);
      statusBtn = await waitFor(findStatusBtn, 4000);
    }
    if (!statusBtn) {
      const seen = describe(candidatesIn(openPopovers()));
      document.body.click();
      throw new Error(`個人選單中找不到狀態按鈕。看到：${seen || '(無彈出層)'}`);
    }

    // 2. 展開狀態清單
    realClick(statusBtn);

    // 3. 點選目標狀態
    const targetItem = await waitFor(() => {
      const items = candidatesIn(openPopovers()).filter((el) => el !== statusBtn);
      return items.find((el) => classify(textOf(el)) === target);
    }, 4000);
    if (!targetItem) {
      const seen = describe(candidatesIn(openPopovers()));
      document.body.click();
      throw new Error(`狀態清單中找不到「${target}」。看到：${seen}`);
    }
    realClick(targetItem);
    await sleep(500);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type !== 'SET_STATUS') return;
    setStatus(msg.status)
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: String(e.message || e) }));
    return true; // async response
  });
})();
