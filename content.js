// 在 Teams 網頁內模擬點擊：頭像 -> 狀態下拉 -> 選擇目標狀態
// 寫法同 schedule.js：node 以 module.exports 匯出工廠函式供測試；瀏覽器中直接註冊監聽
(function (root) {
  // 各語系的狀態文字（Teams 介面語言不同時可在此補充）
  const LABELS = {
    available: ['available', '可用', '有空', '空闲', 'disponible', '対応可能'],
    busy: ['busy', '忙碌', '忙碌中', '忙', 'occupé', '取り込み中'],
    dnd: ['do not disturb', '請勿打擾', '请勿打扰', 'ne pas déranger', '応答不可'],
    brb: ['be right back', '馬上回來', '马上回来', 'bientôt de retour', '一時退席中'],
    away: ['appear away', 'show as away', 'away', '顯示為離開', '显示为离开', '離開', '离开', '退席中'],
    offline: ['appear offline', 'show as offline', 'offline', '顯示為離線', '顯示為脫機', '显示为脱机', '离线', '離線', 'オフライン'],
  };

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

  // 頭像 aria-label 顯示通話 / 會議 / 簡報中時不點任何東西。實測 zh-TW 通話中："您的設定檔，狀態 通話中 "；其他字串為推測
  const IN_CALL_RE = /通話中|通话中|會議中|会议中|簡報中|演示中|in a call|in a meeting|in a conference call|presenting/i;

  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const textOf = (el) => norm(`${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`);

  // 狀態子選單項目只接受這些 role（一般 button 不算，避免點到「離開」等對話框按鈕）
  const STATUS_ITEM_SEL = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]';
  // 錯誤訊息列出「看到什麼」時連一般按鈕一起列
  const MENU_ITEM_SEL = `${STATUS_ITEM_SEL}, [role="button"], button`;

  // 個人選單中的「變更狀態」項目。實測 zh-TW: role=menuitem, aria-label="有空，變更狀態"
  // 不要求認得目前狀態文字（會議中顯示活動狀態也要找得到）；排除「狀態訊息」項目
  const isStatusBtn = (el) => {
    if (el.getAttribute('role') !== 'menuitem') return false;
    const t = textOf(el);
    return /變更狀態|变更状态|change status|set status/i.test(t) && !/message|訊息|消息/i.test(t);
  };

  // 完整比對：名稱取 aria-label，沒有才取 textContent；在第一個「，」或「,」截斷後必須等於某個標籤
  const nameOf = (el) => norm((el.getAttribute('aria-label') || el.textContent || '').split(/[，,]/)[0]);
  const isTarget = (el, target) => LABELS[target].includes(nameOf(el));

  const describe = (els) => els.slice(0, 12).map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('role') || ''}]"${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20)}"`).join(' | ');

  // env 可注入：win（window）、visible、sleep、now、setTimeout、clearTimeout。
  // jsdom 的 getBoundingClientRect 全是 0，測試時一定要注入 visible。
  function create(env = {}) {
    const win = env.win || root;
    const document = win.document;
    const sleep = env.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = env.now || (() => Date.now());
    const setTimer = env.setTimeout || ((cb, ms) => setTimeout(cb, ms));
    const clearTimer = env.clearTimeout || ((id) => clearTimeout(id));
    const visible = env.visible || ((el) => {
      const r = el.getBoundingClientRect();
      const st = win.getComputedStyle(el);
      return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
    });

    // 以 MutationObserver 監看 DOM 變動，不依賴短間隔計時器（背景分頁的計時器會被降速）；
    // 逾時時再查一次。只在等待期間監看。
    function waitFor(fn, timeout = 4000) {
      const first = fn();
      if (first) return Promise.resolve(first);
      return new Promise((resolve) => {
        let done = false;
        let timer = null;
        const finish = (v) => {
          if (done) return;
          done = true;
          obs.disconnect();
          clearTimer(timer);
          resolve(v || null);
        };
        // 判斷函式丟錯時直接結束（回傳 null），不可永遠不解析而讓 busy 卡住
        const check = () => {
          try { return fn(); } catch (e) { console.warn('[tsc] 等待畫面時發生錯誤', e); finish(null); return null; }
        };
        const obs = new win.MutationObserver(() => { const v = check(); if (v) finish(v); });
        obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        timer = setTimer(() => finish(check()), timeout);
      });
    }

    function realClick(el) {
      const opts = { bubbles: true, cancelable: true, view: win };
      el.dispatchEvent(new win.PointerEvent('pointerdown', opts));
      el.dispatchEvent(new win.MouseEvent('mousedown', opts));
      el.dispatchEvent(new win.PointerEvent('pointerup', opts));
      el.dispatchEvent(new win.MouseEvent('mouseup', opts));
      el.click();
    }

    function findAvatarButton() {
      for (const sel of AVATAR_SELECTORS) {
        for (const el of document.querySelectorAll(sel)) {
          if (visible(el)) return el;
        }
      }
      return null;
    }

    // 目前開啟的彈出層（menu / dialog / popover）
    const POPOVER_SEL = '[role="menu"], [role="dialog"], [role="listbox"], [data-tid*="popover"], [class*="popover"]';
    function openPopovers() {
      return [...document.querySelectorAll(POPOVER_SEL)].filter(visible);
    }

    // 目標項目必須位在狀態子選單內：最近的 role=menu / listbox 祖先（沒有就用最近的彈出層祖先），
    // 且該容器含至少 3 種不同狀態的可見項目
    function inStatusMenu(el) {
      const box = el.parentElement && (el.parentElement.closest('[role="menu"], [role="listbox"]') || el.parentElement.closest(POPOVER_SEL));
      if (!box) return false;
      const keys = new Set();
      for (const it of box.querySelectorAll(STATUS_ITEM_SEL)) {
        if (!visible(it)) continue;
        for (const k of Object.keys(LABELS)) if (isTarget(it, k)) keys.add(k);
      }
      return keys.size >= 3;
    }

    function candidatesIn(roots, sel = MENU_ITEM_SEL) {
      const out = [];
      for (const r of roots) {
        for (const el of r.querySelectorAll(sel)) {
          if (visible(el)) out.push(el);
        }
      }
      return [...new Set(out)];
    }

    function findStatusBtn() {
      return candidatesIn(openPopovers(), '[role="menuitem"]').find(isStatusBtn) || null;
    }

    // 檢查所有符合頭像選擇器的元素（不論是否可見）：寧可多略過，不可在通話中點擊
    function inCall() {
      return [...document.querySelectorAll(AVATAR_SELECTORS.join(','))]
        .some((el) => IN_CALL_RE.test(el.getAttribute('aria-label') || ''));
    }

    // deadline：background 給的期限（毫秒時間戳），每次點擊前檢查，過期就放棄
    async function setStatus(target, { deadline = Infinity } = {}) {
      if (!LABELS[target]) throw new Error(`未知狀態：${target}`);
      const expired = () => now() > deadline;
      // 每次點擊前都檢查，流程進行中才進入通話也會停下
      const click = (el) => {
        if (inCall()) {
          collapse(); // 只會點頭像收起本次自己開的選單，不會改狀態
          throw Object.assign(new Error('通話或會議中，未變更狀態'), { inCall: true });
        }
        if (expired()) throw new Error('已超過期限，放棄點擊');
        realClick(el);
      };
      // 失敗時的收合：只有本次流程自己點開頭像、且未過期時，才再點一次頭像收起；
      // 其他情況（使用者自己開的選單、已過期）什麼都不點
      let openedAvatar = null;
      const collapse = () => { if (openedAvatar && !expired()) realClick(openedAvatar); };

      // 1. 開啟個人選單（若已開啟就不要再點，否則會被切換關閉）
      let statusBtn = findStatusBtn();
      if (!statusBtn) {
        let avatar = findAvatarButton();
        if (!avatar) avatar = await waitFor(findAvatarButton, 8000);
        if (!avatar) throw new Error('找不到右上角頭像按鈕（Teams 尚未載入或 DOM 已改版）');
        click(avatar);
        openedAvatar = avatar;
        statusBtn = await waitFor(findStatusBtn, 4000);
      }
      if (!statusBtn) {
        const seen = describe(candidatesIn(openPopovers()));
        collapse();
        throw new Error(`個人選單中找不到狀態按鈕。看到：${seen || '(無彈出層)'}`);
      }

      // 2. 展開狀態清單。先記下目前可見的項目，之後只看點擊後才新出現的元素
      //    （子選單若原本就開著，這次點擊會把它收起、沒有新元素 → 回報失敗，下次重試）
      const before = new Set(candidatesIn([document], STATUS_ITEM_SEL));
      click(statusBtn);

      // 3. 點選目標狀態（選單整個重繪時狀態按鈕也會是新元素，一併排除）
      const targetItem = await waitFor(() => candidatesIn(openPopovers(), STATUS_ITEM_SEL)
        .find((el) => !before.has(el) && !isStatusBtn(el) && isTarget(el, target) && inStatusMenu(el)), 4000);
      if (!targetItem) {
        const seen = describe(candidatesIn(openPopovers()));
        collapse();
        throw new Error(`狀態清單中找不到「${target}」。看到：${seen}`);
      }
      click(targetItem);
      await sleep(500);
      return true;
    }

    // 執行中又收到要求 → 回 busy，background 不計入失敗次數。
    // 旗標掛在 window 上，重新注入後的新監聽器也看得到舊流程仍在執行；
    // 不同擴充功能的隔離環境各自獨立，偵測不到另一份擴充功能的流程。
    function onMessage(msg, _sender, sendResponse) {
      if (msg?.type !== 'SET_STATUS') return;
      if (win.__tscRunning) {
        sendResponse({ ok: false, busy: true, error: '上一個要求仍在執行' });
        return;
      }
      win.__tscRunning = true;
      setStatus(msg.status, { deadline: msg.deadline })
        .then(() => ({ ok: true }), (e) => ({ ok: false, error: String(e.message || e), ...(e.inCall && { inCall: true }) }))
        .then((res) => { win.__tscRunning = false; sendResponse(res); });
      return true; // async response
    }

    return { waitFor, findStatusBtn, setStatus, onMessage };
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { create, LABELS };
    return;
  }

  // 每次注入都註冊監聽並寫入自己的 token；較早注入的監聽器發現 token 不是自己的就不處理，
  // 且不回傳 true（否則會占住回應通道）。是否與舊注入共用隔離環境尚未實測，此寫法兩種情況都適用。
  // 沒有 chrome（非擴充功能環境）時跳過註冊
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    const token = {};
    root.__tscToken = token;
    const { onMessage } = create({ win: root });
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (root.__tscToken !== token) return;
      return onMessage(msg, sender, sendResponse);
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
