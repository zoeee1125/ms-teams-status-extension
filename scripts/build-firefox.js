// 產生 Firefox 版：重建 dist/firefox/，複製執行所需檔案，並以 manifest.firefox.json 作為 manifest.json
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILES = [
  'background.js', 'runner.js', 'schedule.js', 'content.js',
  'popup.html', 'popup.js', 'options.html', 'options.js',
];

// outDir 會先整個刪除再重建
function build(outDir = path.join(ROOT, 'dist', 'firefox')) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of FILES) fs.copyFileSync(path.join(ROOT, f), path.join(outDir, f));
  fs.copyFileSync(path.join(ROOT, 'manifest.firefox.json'), path.join(outDir, 'manifest.json'));
  return outDir;
}

module.exports = { build };
if (require.main === module) console.log(`已產生 ${build()}`);
