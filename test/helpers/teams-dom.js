// 測試用的假 Teams 頁面（jsdom）。結構依 content.js 註解中的實測 zh-TW 標籤推測，不是真實 DOM 樣本。
const { JSDOM } = require('jsdom');
const { create } = require('../../content.js');

const ZH = { available: '有空', busy: '忙碌', dnd: '請勿打擾', brb: '馬上回來', away: '顯示為離開', offline: '顯示為離線' };
const AVATAR_ZH = { available: '有空', busy: '忙碌', dnd: '請勿打擾', brb: '馬上回來', away: '離開', offline: '離線' };

// opts:
//   current     目前狀態
//   activity    通話 / 會議等活動狀態文字，蓋過頭像上的狀態（測試中途可改 state.activity 再呼叫 render）
//   realMenu    點頭像會開個人選單（false = 點了沒反應）
//   subMenu     點狀態按鈕會開狀態子選單（false = 沒反應）
//   menuOpen    個人選單一開始就開著
//   extra       額外的 HTML（干擾元素），要計為「誤點」的元素請加 data-bad
//   itemRole    狀態子選單項目的 role
//   meItems     個人選單中狀態按鈕以外的項目 HTML
function makeTeams(opts = {}) {
  const {
    current = 'available', realMenu = true, subMenu = true, menuOpen = false,
    extra = '', itemRole = 'menuitem', meItems = '<div role="menuitem">設定狀態訊息</div><div role="menuitem">登出</div>',
    statusBtn = true, activity = null,
  } = opts;
  const items = Object.entries(ZH)
    .map(([k, v]) => `<div role="${itemRole}" data-status="${k}">${v}</div>`).join('');
  const html = `<!DOCTYPE html><body>
    ${extra}
    <header><button data-tid="me-control-avatar"></button></header>
    <div id="me-menu" role="menu"${menuOpen ? '' : ' hidden'}>
      ${statusBtn ? '<div role="menuitem" id="status-btn" aria-haspopup="true"></div>' : ''}
      ${meItems}
    </div>
    <div id="status-menu" role="menu" hidden>${items}<div role="menuitem">重設狀態</div></div>
  </body>`;
  const dom = new JSDOM(html, { pretendToBeVisual: true });
  const win = dom.window;
  // 舊版 jsdom 沒有 PointerEvent 時補上，否則 realClick 在點擊前就丟錯
  if (!win.PointerEvent) win.PointerEvent = win.MouseEvent;
  const doc = win.document;
  const $ = (s) => doc.querySelector(s);
  const state = { current, activity };
  const clicks = [];

  const render = () => {
    const shown = state.activity || AVATAR_ZH[state.current];
    $('[data-tid="me-control-avatar"]').setAttribute('aria-label', `您的設定檔，狀態 ${shown} `);
    const b = $('#status-btn');
    if (b) { b.setAttribute('aria-label', `${shown}，變更狀態`); b.textContent = shown; }
  };
  render();
  const closeAll = () => { $('#me-menu').hidden = true; $('#status-menu').hidden = true; };

  doc.addEventListener('click', (e) => {
    const el = e.target;
    if (el === doc.body) { clicks.push(el); closeAll(); return; }
    clicks.push(el);
    if (el.matches('[data-tid="me-control-avatar"]')) {
      if (realMenu) $('#me-menu').hidden = !$('#me-menu').hidden;
    } else if (el.id === 'status-btn') {
      if (subMenu) $('#status-menu').hidden = !$('#status-menu').hidden;
    } else if (el.dataset.status && !el.closest('[hidden]')) {
      state.current = el.dataset.status;
      render();
      closeAll();
    }
  }, true);

  const clock = { t: 1_000_000 };
  const visible = (el) => el.isConnected && !el.closest('[hidden]');
  const env = {
    win,
    visible,
    now: () => clock.t,
    sleep: async (ms) => { clock.t += ms; await new Promise((r) => setImmediate(r)); },
    setTimeout: (cb, ms) => setTimeout(() => { clock.t += ms; cb(); }, 0),
    clearTimeout: (id) => clearTimeout(id),
  };
  const api = create(env);

  return {
    dom, win, doc, state, clicks, clock, env, api, render,
    // 點到的狀態子選單項目（依序）
    statusClicks: () => clicks.filter((el) => el.dataset && el.dataset.status).map((el) => el.dataset.status),
    // 點到的干擾元素
    badClicks: () => clicks.filter((el) => el.hasAttribute && el.hasAttribute('data-bad')),
  };
}

// 執行 setStatus，回傳 { ok, error }
async function run(t, target, opts) {
  try {
    await t.api.setStatus(target, opts);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
}

module.exports = { makeTeams, run, ZH };
