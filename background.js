// Chrome 的 service worker 在這裡載入依賴；Firefox 沒有 importScripts，由 manifest 的 background.scripts 依序載入
if (typeof importScripts === 'function') importScripts('schedule.js', 'runner.js');

// 流程邏輯在 runner.js；這裡只負責註冊 chrome 事件
const runner = TSCRunner.createRunner(chrome);

chrome.alarms.onAlarm.addListener(runner.onAlarm);
chrome.runtime.onMessage.addListener(runner.onMessage);
chrome.runtime.onInstalled.addListener(runner.onInstalled);
chrome.runtime.onStartup.addListener(runner.ensureAlarm);
runner.ensureAlarm();
