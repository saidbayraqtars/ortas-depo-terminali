// Android 7.1 ve öncesi için terminal uygulamasının PNG simgesi (8+ adaptive simgeyi kullanır).
// Koyu yuvarlak kare üstünde ARC Depo işareti B (marka/taslak/simge-B.svg, ic_launcher_fg.xml ile aynı çizim).
// Çalıştırma: node scripts/electron-calistir.js scripts/android-simge.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const MARKA = '<path d="M50 14 L81 32 L81 68 L50 86 L19 68 L19 32 Z" fill="none" stroke="#8fd3dc" stroke-width="8" stroke-linejoin="round"/>' +
  '<path d="M19 32 L50 50 L81 32 M50 50 L50 86" fill="none" stroke="#8fd3dc" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/>' +
  '<circle cx="50" cy="14" r="8.5" fill="#e8613f"/>';

function svg(n) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n}" height="${n}" viewBox="0 0 100 100">
    <rect x="4" y="4" width="92" height="92" rx="20" fill="#0a1b26"/>
    <g transform="translate(17 17) scale(0.66)">${MARKA}</g></svg>`;
}

const BOYUT = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false });
  await win.loadURL('data:text/html;charset=utf-8,<body></body>');
  const res = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'res');
  for (const [dpi, n] of Object.entries(BOYUT)) {
    const url = await win.webContents.executeJavaScript(`new Promise((ok, no) => {
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = c.height = ${n};
        c.getContext('2d').drawImage(img, 0, 0, ${n}, ${n}); ok(c.toDataURL('image/png')); };
      img.onerror = () => no('svg');
      img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg(n)).toString('base64'))};
    })`);
    const dir = path.join(res, `mipmap-${dpi}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log('android simgeleri yazıldı');
  app.quit();
});
