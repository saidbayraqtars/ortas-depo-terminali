// ─── Güncelleme penceresi ────────────────────────────────────────────────────
// ARC Teknik'in güncelleme penceresinin (arcteknik-erp-sqlite/desktop) ARC Depo uyarlaması.
//   1. İndirme arka planda (autoDownload). Elle denetimde pencere hemen açılır ve indirmeyi gösterir.
//   2. İnince: "Yeni sürüm hazır" + yenilikler + "Şimdi güncelle" / "Sonra" (Sonra → çıkışta sessiz kurulur).
//   3. Şimdi güncelle → ArcDepoKurulum.exe'nin %TEMP% kopyası "Güncelleniyor…" penceresini açar, program
//      quitAndInstall ile kapanır, NSIS sessiz kurar; yeni sürüm açılınca işaret dosyasını yazar, pencere kapanır.
//   4. Yeni sürümde yönetim ekranı ilk açıldığında bir kez "güncellendi" + yenilikler.
//
// Electron'u require ETMEZ (bağımlılıklar `olustur`a verilir) → saf işlevler test/ altında denenir.

const fs = require('fs');
const path = require('path');

const ISARET = 'guncelleme-acildi.json'; // yeni sürüm açıldı (ArcDepoKurulum bekler)
const NOT_DOSYASI = 'guncelleme-notu.json'; // indirilen sürümün yenilikleri
const SON_SURUM = 'son-surum.json'; // en son açılan sürüm (güncellendi bildirimi için)

/** electron-updater releaseNotes (HTML/markdown metin ya da [{note}]) → kısa madde listesi. */
function notlar(releaseNotes, en = 8) {
    let n = releaseNotes;
    if (Array.isArray(n)) n = n.map((x) => (x && typeof x === 'object' ? x.note : x) || '').join('\n');
    n = String(n || '')
        .replace(/<\/(p|li|h\d|div)>/gi, '\n')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    return n.split(/\r?\n/)
        .map((s) => s.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/^#+\s*/, '').replace(/\*\*/g, '').trim())
        .filter((s) => s && !/^[-*•_=]+$/.test(s))
        .slice(0, en);
}

/** "1.25.0" > "1.24.3" mü? (3 parçalı; bağımlılıksız) */
function yeniMi(a, b) {
    const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
    const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < 3; i++) {
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
}

const jsonOku = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const jsonYaz = (f, v) => {
    try {
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2), 'utf8');
        fs.renameSync(`${f}.tmp`, f);
        return true;
    } catch { return false; }
};

/**
 * Açılışta: yeni sürüme geçildiyse { surum, notlar } döner (bir kez), yoksa null.
 * İlk kurulumda (son-surum.json yok) bildirim yok, yalnız kayıt.
 */
function acilisDenetimi(userData, surum) {
    const kayit = jsonOku(path.join(userData, SON_SURUM));
    jsonYaz(path.join(userData, SON_SURUM), { surum, at: new Date().toISOString() });
    if (!kayit?.surum || !yeniMi(surum, kayit.surum)) return null;
    const not = jsonOku(path.join(userData, NOT_DOSYASI));
    return { surum, onceki: kayit.surum, notlar: not?.surum === surum && Array.isArray(not.notlar) ? not.notlar : [] };
}

function klasorBoyu(d) {
    let t = 0;
    let ic;
    try { ic = fs.readdirSync(d, { withFileTypes: true }); } catch { return 0; }
    for (const e of ic) {
        const p = path.join(d, e.name);
        try { t += e.isDirectory() ? klasorBoyu(p) : fs.statSync(p).size; } catch { /* ignore */ }
    }
    return t;
}

/** ArcDepoKurulum.exe'ye verilecek argümanlar ("Güncelleniyor…" kipi). */
function yardimciArgumanlari({ surum, klasor, boyut, isaret }) {
    return ['--guncelleme', '--surum', String(surum || ''), '--klasor', klasor, '--boyut', String(boyut || 0), '--isaret', isaret];
}

function olustur({ app, BrowserWindow, ipcMain, nativeTheme, log, dir, spawn, quitAndInstall }) {
    const userData = () => app.getPath('userData');
    let pencere = null;
    let durum = {};
    let indirilen = null; // indirilen sürüm bilgisi
    let bekleyenBildirim = null; // "güncellendi" bilgisi; yönetim ekranı açılınca gösterilir
    let ikonlar = null;

    const ikonlariOku = () => {
        if (!ikonlar) {
            try { ikonlar = JSON.parse(fs.readFileSync(path.join(dir, '..', 'kurulum', 'ui', 'ikonlar.json'), 'utf8')); } catch { ikonlar = {}; }
        }
        return ikonlar;
    };

    function gonder() {
        if (pencere && !pencere.isDestroyed()) pencere.webContents.send('guncelleme:durum', durum);
    }

    function goster(yeni) {
        durum = { ...durum, ...yeni, mevcut: app.getVersion() };
        if (pencere && !pencere.isDestroyed()) {
            gonder();
            if (!pencere.isVisible()) pencere.show();
            pencere.focus();
            return;
        }
        const koyu = !!nativeTheme?.shouldUseDarkColors;
        pencere = new BrowserWindow({
            width: 520,
            height: 430,
            frame: false,
            resizable: false,
            maximizable: false,
            minimizable: true,
            fullscreenable: false,
            show: false,
            center: true,
            title: 'ARC Depo güncelleme',
            backgroundColor: koyu ? '#0a1b26' : '#f7f5f0',
            icon: path.join(dir, 'icon.png'),
            webPreferences: {
                preload: path.join(dir, 'guncelleme-preload.js'),
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
            },
        });
        pencere.setMenu(null);
        pencere.loadFile(path.join(dir, 'guncelleme.html'));
        pencere.once('ready-to-show', () => { if (pencere && !pencere.isDestroyed()) pencere.show(); });
        pencere.on('closed', () => { pencere = null; });
    }

    function kapat() {
        if (pencere && !pencere.isDestroyed()) pencere.close();
    }

    /** "Şimdi güncelle": yardımcı pencereyi aç, sonra sessiz kur. */
    function simdiGuncelle() {
        goster({ asama: 'kuruluyor' });
        try {
            const kaynak = path.join(process.resourcesPath || '', 'kurulum', 'ArcDepoKurulum.exe');
            if (app.isPackaged && fs.existsSync(kaynak)) {
                // Kurulum klasörü yenilenirken dosya kilitli kalmasın: %TEMP% kopyası çalışır.
                const kopya = path.join(app.getPath('temp'), 'ArcDepoKurulum-guncelleme.exe');
                fs.copyFileSync(kaynak, kopya);
                const klasor = path.dirname(process.execPath);
                const args = yardimciArgumanlari({
                    surum: indirilen?.version,
                    klasor,
                    boyut: klasorBoyu(klasor),
                    isaret: path.join(userData(), ISARET),
                });
                const c = spawn(kopya, args, { detached: true, stdio: 'ignore', windowsHide: false });
                c.unref();
            }
        } catch (err) {
            log.warn('Güncelleme penceresi (ArcDepoKurulum) açılamadı, kurulum yine sessiz sürer:', err);
        }
        // Pencere "Güncelleniyor" durumunu çizsin, sonra kapan.
        setTimeout(() => {
            try { quitAndInstall(); } catch (err) {
                log.error('quitAndInstall başarısız:', err);
                goster({ asama: 'hata', mesaj: 'Güncelleme başlatılamadı. Programı kapatıp yeniden açın; güncelleme çıkışta kurulur.' });
            }
        }, 700);
    }

    ipcMain.on('guncelleme:komut', (e, komut) => {
        if (!pencere || e.sender !== pencere.webContents) return;
        if (komut === 'hazir') {
            durum = { ...durum, ikonlar: ikonlariOku() };
            return gonder();
        }
        if (komut === 'simdi' && indirilen) return simdiGuncelle();
        if (komut === 'kucult') return pencere.minimize();
        if (komut === 'sonra' || komut === 'kapat' || komut === 'tamam') {
            if (durum.asama === 'kuruluyor') return;
            return kapat();
        }
    });

    return {
        /** Elle denetimde güncelleme bulundu: pencere indirmeyi gösterir. */
        indirmeBasladi(info) {
            if (indirilen) return goster({ asama: 'hazir' });
            goster({ asama: 'indiriliyor', surum: info?.version, yuzde: 0, aktarilan: 0, toplam: 0, hiz: 0 });
        },
        ilerleme(p) {
            if (!pencere || durum.asama !== 'indiriliyor') return;
            durum = { ...durum, yuzde: p?.percent || 0, aktarilan: p?.transferred || 0, toplam: p?.total || 0, hiz: p?.bytesPerSecond || 0 };
            gonder();
        },
        indirildi(info) {
            indirilen = info || {};
            const liste = notlar(info?.releaseNotes);
            jsonYaz(path.join(userData(), NOT_DOSYASI), { surum: info?.version, notlar: liste });
            goster({ asama: 'hazir', surum: info?.version, notlar: liste });
        },
        hata(err) {
            if (!pencere || durum.asama !== 'indiriliyor') return;
            log.warn('Güncelleme indirilemedi:', err?.message || err);
            goster({ asama: 'hata', mesaj: 'Güncelleme indirilemedi. İnternet bağlantınızı kontrol edip daha sonra yeniden deneyin.' });
        },
        /** Program açılınca bir kez: "yeni sürüm açıldı" işareti (ArcDepoKurulum bekler) ve sürüm kaydı. */
        acilis() {
            jsonYaz(path.join(userData(), ISARET), { surum: app.getVersion(), at: new Date().toISOString() });
            bekleyenBildirim = acilisDenetimi(userData(), app.getVersion());
        },
        /** Yönetim ekranı görününce: güncellemeden sonraki ilk seferde "güncellendi" penceresi. */
        bildir() {
            const g = bekleyenBildirim;
            bekleyenBildirim = null;
            if (g) setTimeout(() => goster({ asama: 'guncellendi', surum: g.surum, onceki: g.onceki, notlar: g.notlar }), 1200);
        },
        /** Yalnız geliştirme denemesi: sahte durumla pencereyi açar. */
        onizleme(d) {
            if (d.asama === 'hazir') indirilen = { version: d.surum };
            goster(d);
        },
    };
}

module.exports = { olustur, notlar, yeniMi, acilisDenetimi, yardimciArgumanlari, klasorBoyu, ISARET, NOT_DOSYASI, SON_SURUM };
