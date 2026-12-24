// Ortaş Depo Yönetici — Electron kabuğu.
// Sunucu (terminallerin bağlandığı) aynı süreçte, ayardaki portta (5480) ağa açık çalışır.
// Pencere kapanınca program saat yanında (tepsi) çalışmaya devam eder; terminaller sunucusuz kalmasın.
const { app, BrowserWindow, Tray, Menu, dialog, shell, ipcMain, Notification, powerSaveBlocker, nativeTheme } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const AD = 'Ortaş Depo Yönetici';
app.setAppUserModelId('tr.arcteknik.depo.yonetici');
if (!process.argv.some((a) => a.startsWith('--user-data-dir'))) {
  app.setPath('userData', path.join(app.getPath('appData'), 'ortas-depo-yonetici'));
}

let win = null;
let tray = null;
let port = null;
let cikiyor = false;
let sunucu = null;
// Çalışma biçimi (ilk açılışta sorulur, kullanıcı klasöründeki mod.json'da durur): "merkez" tek gerçek sunucudur (Vega, veritabanı,
// yönetim ekranı); "kopru" Toybelen gibi uzak şubede Merkez'e VPN ile ulaşan bilgisayarda terminal isteklerini Merkez'e ileten
// vekildir (server/kopru.js). İkisi de aynı exe: otomatik güncelleme tek kanaldan gelir.
let mod = 'merkez';
const gizliBasla = process.argv.includes('--gizli');
const ORNEK_PORT = Number(process.env.ORTAS_PORT) || undefined;

function modYolu() {
  return path.join(app.getPath('userData'), 'mod.json');
}

function modOku() {
  if (process.env.ORTAS_MOD === 'merkez' || process.env.ORTAS_MOD === 'kopru') return process.env.ORTAS_MOD;
  try {
    const m = JSON.parse(fs.readFileSync(modYolu(), 'utf8')).mod;
    return m === 'kopru' || m === 'merkez' ? m : null;
  } catch {
    return null;
  }
}

function modSor() {
  const response = dialog.showMessageBoxSync({
    type: 'question',
    title: AD,
    message: 'Bu bilgisayar nasıl çalışsın?',
    detail:
      "Merkez: Vega'ya bağlanan, terminallerin ve yönetim ekranının asıl sunucusu. Tek bir bilgisayarda olmalı.\n\n" +
      "Toybelen köprüsü: uzak şubede Merkez'e VPN ile ulaşan bilgisayar. Şubedeki terminaller buna bağlanır, istekleri Merkez'e iletir. Veritabanı ve Vega kurulmaz.\n\n" +
      'Bu seçim sonra tepsi menüsünden değiştirilebilir.',
    buttons: ['Merkez', 'Toybelen köprüsü', 'Vazgeç'],
    defaultId: 0,
    cancelId: 2,
  });
  if (response === 2) return null;
  const secilen = response === 1 ? 'kopru' : 'merkez';
  fs.mkdirSync(app.getPath('userData'), { recursive: true });
  fs.writeFileSync(modYolu(), JSON.stringify({ mod: secilen }), 'utf8');
  return secilen;
}

function adresMetni() {
  const ip = sunucu ? sunucu.adresler()[0]?.ip : null;
  return ip ? `http://${ip}:${port}` : `port ${port}`;
}

const gunluk = () => require('../server/log');

function pencereAc() {
  if (win && !win.isDestroyed()) {
    // Arayüz süreci çökmüşse pencere bomboş görünür (beyaz ekran): eskisi atılır, yenisi açılır.
    if (win.webContents.isCrashed()) {
      win.destroy();
      win = null;
    } else {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
  }
  win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 1000,
    minHeight: 620,
    show: false,
    title: AD,
    icon: path.join(__dirname, 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#eef0ec',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  const adres = `http://127.0.0.1:${port}`;
  win.setTitle(mod === 'kopru' ? `${AD} · Toybelen köprüsü` : AD);
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(adres)) {
      e.preventDefault();
      shell.openExternal(url);
    }
  });
  win.once('ready-to-show', () => {
    win.maximize();
    win.show();
    guncellemePenceresi()?.bildir();
  });
  // Arayüz süreci çökerse (bellek, ekran kartı) ya da sayfa yüklenemezse pencere boş kalmasın: günlüğe yazılır, yeniden yüklenir.
  let yenidenDeneme = 0;
  const pencere = win;
  const yenidenYukle = (neden) => {
    if (pencere.isDestroyed() || yenidenDeneme >= 5) return;
    yenidenDeneme++;
    setTimeout(() => !pencere.isDestroyed() && pencere.loadURL(adres), 1500);
    try { gunluk().uyari(`Yönetim ekranı yeniden yükleniyor (${neden})`); } catch { /* günlük hazır değil */ }
  };
  win.webContents.on('render-process-gone', (e, ayrinti) => {
    try { gunluk().hata('Yönetim ekranı süreci kapandı', new Error(`${ayrinti.reason} (çıkış kodu ${ayrinti.exitCode})`)); } catch { /* günlük hazır değil */ }
    yenidenYukle(ayrinti.reason);
  });
  win.webContents.on('did-fail-load', (e, kod, aciklama, url, anaCerceve) => {
    if (anaCerceve && kod !== -3) yenidenYukle(`${aciklama} ${kod}`);
  });
  win.webContents.on('did-finish-load', () => setTimeout(() => (yenidenDeneme = 0), 30000));
  win.on('unresponsive', () => {
    try { gunluk().uyari('Yönetim ekranı yanıt vermiyor'); } catch { /* günlük hazır değil */ }
  });
  // Bekçi: sayfa yüklenmiş görünüp bomboş kalabiliyor (Chromium'un ağ hizmeti yükleme sırasında çökerse hiçbir hata olayı
  // gelmiyor; pencere beyaz kalıyordu). Arayüz her durumda bir şey çizer; 8 sn'de bir bakılır, iki kez üst üste boşsa ya da
  // yanıt yoksa sayfa yeniden yüklenir.
  let bosSayisi = 0;
  const bekci = setInterval(async () => {
    if (pencere.isDestroyed()) return void clearInterval(bekci);
    if (!pencere.isVisible() || pencere.webContents.isLoading()) return;
    let dolu = false;
    try {
      dolu = await Promise.race([
        pencere.webContents.executeJavaScript("Boolean(document.getElementById('root') && document.getElementById('root').childElementCount)"),
        new Promise((r) => setTimeout(() => r(false), 4000)),
      ]);
    } catch { /* süreç yok */ }
    if (pencere.isDestroyed()) return;
    bosSayisi = dolu ? 0 : bosSayisi + 1;
    if (bosSayisi >= 2) {
      bosSayisi = 0;
      try { gunluk().hata('Yönetim ekranı boş kaldı, yeniden yükleniyor', new Error(`adres ${pencere.webContents.getURL() || '(yok)'}`)); } catch { /* günlük hazır değil */ }
      pencere.loadURL(adres);
    }
  }, 8000);
  win.on('closed', () => clearInterval(bekci));
  win.on('close', () => {
    // Pencere gizlenmez, kapatılır: gizli pencerede arayüz çalışmaya (veri çekmeye) devam ediyor, çökünce de yeniden açıldığında
    // bomboş görünüyordu. Sunucu ana süreçte çalışır; pencere kapanınca terminaller etkilenmez. Yeniden açmak yeni pencere kurar.
    if (cikiyor) return;
    if (!fs.existsSync(path.join(app.getPath('userData'), '.tepsi-bildirildi'))) {
      fs.writeFileSync(path.join(app.getPath('userData'), '.tepsi-bildirildi'), '1');
      if (Notification.isSupported()) {
        new Notification({ title: AD, body: 'Program saat yanında çalışmaya devam ediyor. Terminaller bağlı kalır. Kapatmak için simgeye sağ tıklayın › Çıkış.', icon: path.join(__dirname, 'icon.png') }).show();
      }
    }
  });
  win.on('closed', () => {
    win = null;
  });
  win.loadURL(adres);
}

function tepsiKur() {
  tray = new Tray(path.join(__dirname, 'tray.png'));
  const menu = () =>
    Menu.buildFromTemplate([
      { label: 'Aç', click: pencereAc },
      { label: `Terminal adresi: ${adresMetni()}${mod === 'kopru' ? ' (köprü)' : ''}`, enabled: false },
      { type: 'separator' },
      {
        label: 'Çalışma biçimini değiştir…',
        click: async () => {
          const { response } = await dialog.showMessageBox({
            type: 'warning',
            title: AD,
            message: 'Çalışma biçimi değiştirilsin mi?',
            detail: `Şu an: ${mod === 'kopru' ? 'Toybelen köprüsü' : 'Merkez'}. Program kapanıp yeniden açılırken sorulur. Veriler silinmez.`,
            buttons: ['Değiştir', 'Vazgeç'],
            defaultId: 1,
            cancelId: 1,
          });
          if (response === 0) {
            try { fs.unlinkSync(modYolu()); } catch { /* yoktu */ }
            cikiyor = true;
            app.relaunch();
            app.quit();
          }
        },
      },
      {
        label: mod === 'kopru' ? "Çıkış (Toybelen terminalleri Merkez'e ulaşamaz)" : 'Çıkış (terminaller bağlanamaz)',
        click: async () => {
          const { response } = await dialog.showMessageBox({
            type: 'warning',
            title: AD,
            message: 'Program kapatılsın mı?',
            detail: 'Kapanınca el terminalleri sunucuya bağlanamaz; işlemler terminalde birikir ve program açılınca gönderilir.',
            buttons: ['Kapat', 'Vazgeç'],
            defaultId: 1,
            cancelId: 1,
          });
          if (response === 0) {
            cikiyor = true;
            app.quit();
          }
        },
      },
    ]);
  tray.setToolTip(`${AD} — ${mod === 'kopru' ? 'Toybelen köprüsü çalışıyor' : 'sunucu çalışıyor'}`);
  tray.setContextMenu(menu());
  tray.on('click', pencereAc);
  setInterval(() => tray && tray.setContextMenu(menu()), 60 * 1000);
}

/** HTML'i gizli pencerede açar; iş bitince pencere ve geçici dosya silinir. */
async function gizliSayfa(html, is) {
  const gecici = path.join(os.tmpdir(), `ortas-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.html`);
  fs.writeFileSync(gecici, html, 'utf8');
  const w = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  try {
    await w.loadFile(gecici);
    // Yazı tipi ve SVG'ler otursun.
    await w.webContents.executeJavaScript('document.fonts.ready.then(() => true)').catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    return await is(w);
  } finally {
    w.destroy();
    fs.unlink(gecici, () => {});
  }
}

/** Etiketleri PDF olarak Belgeler\Ortaş Depo'ya yazar ve varsayılan görüntüleyicide açar. */
async function pdfAc(html, ayar = {}) {
  return gizliSayfa(html, async (w) => {
    const pdf = await w.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true, margins: { marginType: 'none' } });
    const klasor = path.join(app.getPath('documents'), 'Ortaş Depo');
    fs.mkdirSync(klasor, { recursive: true });
    const dosya = path.join(klasor, `${String(ayar.ad || 'etiket').replace(/[^\w.-]+/g, '-')}-${new Date().toISOString().slice(0, 19).replace(/[:T-]/g, '')}.pdf`);
    fs.writeFileSync(dosya, pdf);
    const hata = await shell.openPath(dosya);
    if (hata) throw new Error(hata);
    return dosya;
  });
}

/**
 * Etiketi yazıcıya sessiz gönderir (Windows sürücüsü). Kâğıt boyutu etiket boyutu (mm → mikron).
 * Yazıcı adı boşsa Windows varsayılanı.
 */
async function sessizYazdir(html, sayfaMm, { yazici = '' } = {}) {
  return gizliSayfa(html, (w) =>
    new Promise((ok, no) => {
      w.webContents.print(
        {
          silent: true,
          printBackground: true,
          deviceName: yazici || undefined,
          margins: { marginType: 'none' },
          pageSize: { width: Math.round(sayfaMm.w * 1000), height: Math.round(sayfaMm.h * 1000) },
        },
        (basari, neden) => (basari ? ok(true) : no(new Error(`Yazdırılamadı: ${neden || 'yazıcı yanıt vermedi'}`))),
      );
    }),
  );
}

async function yazicilar() {
  // Pencere kapalıyken (tepside) de liste alınabilsin.
  const acik = win && !win.isDestroyed() ? win : null;
  const w = acik || new BrowserWindow({ show: false });
  let liste;
  try {
    liste = await w.webContents.getPrintersAsync();
  } finally {
    if (!acik) w.destroy();
  }
  return liste.map((p) => ({ ad: p.name, varsayilan: Boolean(p.isDefault) })).sort((a, b) => Number(b.varsayilan) - Number(a.varsayilan) || a.ad.localeCompare(b.ad, 'tr'));
}

function ipcKur() {
  ipcMain.handle('pdf', (e, html, ayar = {}) => pdfAc(html, ayar));
  ipcMain.handle('acilista-baslat', (e, deger) => {
    if (typeof deger === 'boolean') app.setLoginItemSettings({ openAtLogin: deger, args: ['--gizli'] });
    return app.getLoginItemSettings({ args: ['--gizli'] }).openAtLogin;
  });
  ipcMain.handle('guncelleme-denetle', async () => {
    if (!app.isPackaged) return 'Geliştirme sürümünde güncelleme denetlenmez';
    const { autoUpdater } = require('electron-updater');
    const r = await autoUpdater.checkForUpdates();
    const yeni = r && r.updateInfo && r.updateInfo.version;
    if (!yeni || !require('./guncelleme-penceresi').yeniMi(yeni, app.getVersion())) return `Güncel (${app.getVersion()})`;
    guncellemePenceresi()?.indirmeBasladi(r.updateInfo);
    return `Yeni sürüm ${yeni}`;
  });
}

// Güncelleme penceresi (electron/guncelleme-penceresi.js). Geliştirme sürümünde güncelleme yok, pencere de yok.
let gp = null;
function guncellemePenceresi() {
  if (!app.isPackaged) return null;
  if (!gp) {
    gp = require('./guncelleme-penceresi').olustur({
      app,
      BrowserWindow,
      ipcMain,
      nativeTheme,
      log: { warn: (...a) => console.warn(...a), error: (...a) => console.error(...a) },
      dir: __dirname,
      spawn: require('child_process').spawn,
      // isSilent: NSIS sihirbazı görünmez; isForceRunAfter: kurulumdan sonra program açılır.
      quitAndInstall: () => {
        cikiyor = true;
        require('electron-updater').autoUpdater.quitAndInstall(true, true);
      },
    });
  }
  return gp;
}

// GitHub Releases'tan otomatik güncelleme (ayrı, herkese açık sürüm deposu; token gerekmez). İndirilen sürüm çıkışta kurulur.
function guncellemeKur() {
  if (!app.isPackaged) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const pencere = guncellemePenceresi();
  pencere.acilis();
  autoUpdater.on('download-progress', (p) => pencere.ilerleme(p));
  autoUpdater.on('update-downloaded', (bilgi) => {
    console.log(`[güncelleme] ${bilgi.version} indi`);
    pencere.indirildi(bilgi);
  });
  autoUpdater.on('error', (e) => {
    console.warn('[güncelleme]', e && e.message);
    pencere.hata(e);
  });
  const denetle = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(denetle, 30 * 1000);
  setInterval(denetle, 6 * 60 * 60 * 1000);
}

/** Köprü biçimi: veritabanı ve Vega yok; yalnız terminal isteklerini Merkez'e ileten vekil ve küçük bir durum ekranı. */
async function kopruBaslat() {
  sunucu = require('../server/kopru.js');
  const veri = app.getPath('userData');
  try {
    port = await sunucu.baslat({ veriKlasoru: veri, port: ORNEK_PORT || 5480 });
  } catch (e) {
    const mesaj = e.code === 'EADDRINUSE'
      ? `Port kullanımda (${e.port || ''}). Program zaten açık olabilir (saat yanındaki simgeye bakın) ya da başka bir program bu portu kullanıyor.`
      : e.message;
    dialog.showErrorBox(AD, `Köprü başlatılamadı:\n${mesaj}`);
    cikiyor = true;
    app.quit();
    return;
  }
  // Şube terminallerinin etiketi bu bilgisayarın yazıcısından basılabilsin (durum ekranı › Etiket yazıcısı).
  sunucu.masaustuBagla({ yazdir: sessizYazdir, yazicilar });
  const ilk = path.join(veri, '.ilk-acilis');
  if (app.isPackaged && !fs.existsSync(ilk)) {
    app.setLoginItemSettings({ openAtLogin: true, args: ['--gizli'] });
    fs.writeFileSync(ilk, new Date().toISOString());
  }
  powerSaveBlocker.start('prevent-app-suspension');
  ipcKur();
  tepsiKur();
  guncellemeKur();
  // Merkez adresi henüz girilmediyse (ilk kurulum) durum ekranı hemen açılır; girilmişse gizli başlatma saygı görür.
  if (!gizliBasla || !fs.existsSync(path.join(veri, 'kopru.json'))) pencereAc();
}

async function baslat() {
  mod = modOku() || modSor();
  if (!mod) {
    cikiyor = true;
    app.quit();
    return;
  }
  if (mod === 'kopru') return kopruBaslat();
  sunucu = require('../server/index.js');
  const veri = app.getPath('userData');
  try {
    port = await sunucu.baslat({
      veriKlasoru: veri,
      port: ORNEK_PORT,
      apkKlasoru: app.isPackaged ? path.join(process.resourcesPath, 'apk') : path.join(__dirname, '..', 'apk'),
      arayuz: path.join(__dirname, '..', 'client', 'dist'),
    });
  } catch (e) {
    const mesaj = e.code === 'EADDRINUSE'
      ? `Port kullanımda (${e.port || ''}). Program zaten açık olabilir (saat yanındaki simgeye bakın) ya da başka bir program bu portu kullanıyor.`
      : e.message;
    dialog.showErrorBox(AD, `Sunucu başlatılamadı:\n${mesaj}`);
    cikiyor = true;
    app.quit();
    return;
  }
  sunucu.masaustuBagla({
    klasorAc: async (dizin) => {
      const hata = await shell.openPath(dizin);
      if (hata) throw new Error(hata);
    },
    pdf: pdfAc,
    yazdir: sessizYazdir,
    yazicilar,
  });
  // İlk açılışta Windows açılınca başlamayı açar (sunucu hep çalışmalı); kullanıcı Ayarlar'dan kapatabilir.
  const ilk = path.join(veri, '.ilk-acilis');
  if (app.isPackaged && !fs.existsSync(ilk)) {
    app.setLoginItemSettings({ openAtLogin: true, args: ['--gizli'] });
    fs.writeFileSync(ilk, new Date().toISOString());
  }
  // Terminaller sunucuya ve sunucu Vega'ya sürekli bağlı kalmalı: Windows uykuya geçip zamanlayıcıları durdurmasın (ekran kapanabilir).
  powerSaveBlocker.start('prevent-app-suspension');
  ipcKur();
  tepsiKur();
  guncellemeKur();
  if (!gizliBasla) pencereAc();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', pencereAc);
  // Chromium'un yardımcı süreçleri (ağ hizmeti, ekran kartı) çökerse günlüğe düşsün; pencere bekçisi sayfayı toparlar.
  app.on('child-process-gone', (e, d) => {
    try { require('../server/log').uyari(`Yardımcı süreç kapandı: ${d.type}${d.name ? ` ${d.name}` : ''} · ${d.reason} (çıkış kodu ${d.exitCode})`); } catch { /* günlük hazır değil */ }
  });
  process.on('uncaughtException', (e) => require('../server/log').hata('Yakalanmamış hata', e));
  process.on('unhandledRejection', (e) => require('../server/log').hata('Yakalanmamış söz hatası', e));
  app.whenReady().then(baslat);
  // Pencere kapanınca çıkılmaz; tepsiden "Çıkış" ile kapanır.
  app.on('window-all-closed', () => {});
  app.on('before-quit', () => {
    cikiyor = true;
  });
  app.on('will-quit', (e) => {
    if (sunucu && !app.__durdu) {
      e.preventDefault();
      app.__durdu = true;
      sunucu.durdur().finally(() => app.quit());
    }
  });
}
