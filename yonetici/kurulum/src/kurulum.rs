// ─── İlk kurulum kipi ────────────────────────────────────────────────────────

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde_json::json;

use crate::sistem::{self, Mevcut};
use crate::yuk::{self, Yuk};
use crate::{calistir, html_hazirla, Pencere, Ui};

/// NSIS kurulumunun argümanları. /S sessiz; --no-desktop-shortcut electron-builder şablonunun kendi
/// bayrağıdır (installer.nsh: isNoDesktopShortcut).
///
/// Klasör TIRNAKLI verilir: `"/D=C:\Program Files\X"`. electron-builder şablonu /D'yi
/// `StdUtils.GetParameter` ile okur; tırnaksız değer ilk boşlukta kesilir (ARC Teknik'te yaşandı).
pub(crate) fn nsis_param(masaustu: bool, klasor: Option<&Path>) -> String {
    let mut param = String::from("/S");
    if !masaustu {
        param.push_str(" --no-desktop-shortcut");
    }
    if let Some(k) = klasor {
        // Sondaki "\" kapanış tırnağını kaçırır (\"), kırp.
        let yol = k.to_string_lossy();
        let yol = yol.trim_end_matches('\\');
        param.push_str(&format!(" \"/D={yol}\""));
    }
    param
}

#[cfg(test)]
mod testler {
    use super::*;

    #[test]
    fn klasor_tirnakli_ve_bosluklu() {
        let p = nsis_param(true, Some(Path::new(r"C:\Program Files\OrtasDepoYonetici")));
        assert_eq!(p, r#"/S "/D=C:\Program Files\OrtasDepoYonetici""#);
    }

    #[test]
    fn klasorsuz_ve_sonda_ters_bolu() {
        assert_eq!(nsis_param(false, None), "/S --no-desktop-shortcut");
        assert_eq!(nsis_param(true, Some(Path::new(r"D:\Depo\"))), r#"/S "/D=D:\Depo""#);
    }
}

struct Durum {
    klasor: PathBuf,
    klasor_degisti: bool,
    masaustu: bool,
    mesgul: bool,
    son_klasor: Option<PathBuf>,
}

struct Bilgi {
    urun: String,
    /// Program Files altındaki klasör adı (Türkçe harfsiz; electron-builder böyle açar).
    dizin: String,
    surum: String,
    exe: String,
    kurulu_boy: u64,
}

fn bilgi_oku(y: &Yuk) -> Bilgi {
    let b = &y.bilgi;
    let s = |k: &str, v: &str| b.get(k).and_then(|x| x.as_str()).unwrap_or(v).to_string();
    Bilgi {
        urun: s("urun", "Ortaş Depo Yönetici"),
        dizin: s("dizin", "OrtasDepoYonetici"),
        surum: s("surum", ""),
        exe: s("exe", "OrtasDepoYonetici.exe"),
        kurulu_boy: b.get("kuruluBoy").and_then(|x| x.as_u64()).unwrap_or(400 << 20).max(1),
    }
}

fn mb(b: u64) -> u64 {
    b.div_ceil(1 << 20)
}

/// Yalnız ekran görüntüsü için: ARC_KURULUM_ONIZLEME='{"asama":"kuruluyor",...}' arayüze
/// ikinci durum olarak verilir. Kurulum ÇALIŞTIRMAZ; yalnız görünümü değiştirir.
pub fn onizleme(ui: &Ui) {
    if let Some(v) = std::env::var("ARC_KURULUM_ONIZLEME").ok().and_then(|s| serde_json::from_str(&s).ok()) {
        ui.durum(v);
    }
}

pub fn baslat() {
    let Some(y) = yuk::oku() else {
        rfd::MessageDialog::new()
            .set_title("ARC Depo kurulumu")
            .set_description("Bu dosyada kurulum paketi yok. Kurulum dosyasını yeniden indirin.")
            .set_level(rfd::MessageLevel::Error)
            .show();
        return;
    };
    let y = Arc::new(y);
    let bilgi = Arc::new(bilgi_oku(&y));
    let mevcut: Option<Arc<Mevcut>> = sistem::mevcut_kurulum(&bilgi.urun).map(Arc::new);

    let varsayilan = std::env::var_os("ProgramW6432")
        .or_else(|| std::env::var_os("ProgramFiles"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("C:\\Program Files"))
        .join(&bilgi.dizin);
    let klasor = mevcut.as_ref().and_then(|m| m.klasor.clone()).unwrap_or(varsayilan);
    let durum = Arc::new(Mutex::new(Durum {
        klasor,
        klasor_degisti: false,
        masaustu: true,
        mesgul: false,
        son_klasor: None,
    }));

    let html = html_hazirla(include_str!("../ui/kurulum.html"));
    let y2 = y.clone();
    calistir(
        Pencere { baslik: "ARC Depo kurulumu", genislik: 680.0, yukseklik: 440.0, html },
        move |komut, ui, window| {
            let mut d = durum.lock().unwrap();
            match komut {
                "hazir" => {
                    ui.durum(json!({
                    "asama": "giris",
                    "urun": bilgi.urun,
                    "surum": bilgi.surum,
                    "mevcutSurum": mevcut.as_ref().map(|m| m.surum.clone()),
                    "klasor": d.klasor.to_string_lossy(),
                    "klasorDegisir": mevcut.is_none(),
                    "masaustu": d.masaustu,
                    "gerekenMb": mb(bilgi.kurulu_boy),
                }));
                    onizleme(ui);
                }
                "klasor-sec" if !d.mesgul && mevcut.is_none() => {
                    let mut dlg = rfd::FileDialog::new().set_title("Kurulum klasörünü seçin").set_parent(window);
                    if let Some(ust) = d.klasor.parent() {
                        dlg = dlg.set_directory(ust);
                    }
                    if let Some(p) = dlg.pick_folder() {
                        // Üst klasör seçildiyse ürün klasörünü altına aç (C:\Programlar → C:\Programlar\OrtasDepoYonetici).
                        let son = p.file_name().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                        d.klasor = if son.eq_ignore_ascii_case(&bilgi.dizin) { p } else { p.join(&bilgi.dizin) };
                        d.klasor_degisti = true;
                        ui.durum(json!({ "klasor": d.klasor.to_string_lossy() }));
                    }
                }
                "masaustu:1" => d.masaustu = true,
                "masaustu:0" => d.masaustu = false,
                "kur" if !d.mesgul => {
                    d.mesgul = true;
                    let is = Is {
                        ui: ui.clone(),
                        yuk: y2.clone(),
                        bilgi: bilgi.clone(),
                        mevcut: mevcut.clone(),
                        klasor: d.klasor.clone(),
                        klasor_ver: mevcut.is_none() || d.klasor_degisti,
                        masaustu: d.masaustu,
                        durum: durum.clone(),
                    };
                    std::thread::spawn(move || is.calistir());
                }
                "ac" => {
                    let k = d.son_klasor.clone().unwrap_or(d.klasor.clone());
                    sistem::ac(&k.join(&bilgi.exe), &[]);
                    ui.cik();
                }
                "kapat" if !d.mesgul => ui.cik(),
                _ => {}
            }
        },
        move || klasik_sihirbaz(&y),
    );
}

/// WebView2 yoksa: gömülü NSIS kurulumunu klasik sihirbazla aç.
fn klasik_sihirbaz(y: &Yuk) {
    let dizin = std::env::temp_dir().join(format!("ArcDepoKurulum-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dizin);
    let hedef = dizin.join("ArcDepo-Kurulum.exe");
    if yuk::cikar(y, &hedef, |_| {}).is_err() {
        return;
    }
    if let Ok(h) = sistem::yonetici_calistir(&hedef, "", 0) {
        while sistem::bekle(h, 1000).is_none() {}
    }
    let _ = std::fs::remove_dir_all(&dizin);
}

struct Is {
    ui: Ui,
    yuk: Arc<Yuk>,
    bilgi: Arc<Bilgi>,
    mevcut: Option<Arc<Mevcut>>,
    klasor: PathBuf,
    klasor_ver: bool,
    masaustu: bool,
    durum: Arc<Mutex<Durum>>,
}

impl Is {
    fn hata(&self, mesaj: &str) {
        self.durum.lock().unwrap().mesgul = false;
        self.ui.durum(json!({ "asama": "hata", "mesaj": mesaj }));
    }

    fn ilerle(&self, yuzde: f64, metin: &str) {
        self.ui.durum(json!({ "asama": "kuruluyor", "yuzde": (yuzde * 10.0).round() / 10.0, "metin": metin }));
    }

    fn calistir(self) {
        self.ilerle(0.0, "Hazırlanıyor");
        if sistem::uygulama_acik(&self.bilgi.exe) {
            return self.hata("Ortaş Depo Yönetici açık. Saat yanındaki simgesine sağ tıklayıp \"Çıkış\"ı seçin, sonra \"Yeniden dene\"ye basın.");
        }
        let gereken = self.bilgi.kurulu_boy + (64 << 20);
        if let Some(bos) = sistem::bos_alan(&self.klasor) {
            if bos < gereken {
                return self.hata(&format!("Diskte yeterli yer yok. En az {} MB boş alan gerekli.", mb(gereken)));
            }
        }
        let gecici = std::env::temp_dir().join(format!("ArcDepoKurulum-{}", std::process::id()));
        if let Some(bos) = sistem::bos_alan(&gecici) {
            if bos < self.yuk.boy + (16 << 20) {
                return self.hata(&format!("Geçici klasörde yeterli yer yok. C: sürücüsünde en az {} MB boş alan gerekli.", mb(self.yuk.boy)));
            }
        }
        let _ = std::fs::create_dir_all(&gecici);
        let hedef = gecici.join("ArcDepo-Kurulum.exe");
        let mut son = Instant::now();
        if let Err(e) = yuk::cikar(&self.yuk, &hedef, |o| {
            if son.elapsed().as_millis() > 120 {
                son = Instant::now();
                self.ilerle(o * 5.0, "Kurulum dosyası hazırlanıyor");
            }
        }) {
            let _ = std::fs::remove_dir_all(&gecici);
            return self.hata(&format!("Kurulum dosyası açılamadı: {e}"));
        }

        let param = nsis_param(self.masaustu, self.klasor_ver.then_some(self.klasor.as_path()));
        self.ilerle(5.0, "Yönetici izni bekleniyor");
        let h = match sistem::yonetici_calistir(&hedef, &param, self.ui.hwnd) {
            Ok(h) => h,
            Err(sistem::ERROR_CANCELLED) => {
                let _ = std::fs::remove_dir_all(&gecici);
                return self.hata("Kurulum için yönetici izni gerekiyor. \"Yeniden dene\"ye basıp açılan pencerede \"Evet\"i seçin.");
            }
            Err(k) => {
                let _ = std::fs::remove_dir_all(&gecici);
                return self.hata(&format!("Kurulum başlatılamadı (Windows hata kodu {k})."));
            }
        };

        // İlerleme: kurulum klasörünün büyümesi / beklenen boy. Güncellemede NSIS önce
        // eski sürümü kaldırır (klasör küçülür), sonra yenisini açar.
        let baslangic = Instant::now();
        let guncelleme = self.mevcut.is_some();
        let mut kucuk_goruldu = !guncelleme;
        let mut gosterilen = 5.0f64;
        let kod = loop {
            if let Some(k) = sistem::bekle(h, 400) {
                break k;
            }
            let boy = sistem::klasor_boyu(&self.klasor);
            if !kucuk_goruldu && (boy as f64) < self.bilgi.kurulu_boy as f64 * 0.3 {
                kucuk_goruldu = true;
            }
            let (oran, metin) = if !kucuk_goruldu {
                ((baslangic.elapsed().as_secs_f64() / 20.0).min(1.0) * 0.2, "Eski sürüm kaldırılıyor")
            } else {
                let o = (boy as f64 / self.bilgi.kurulu_boy as f64).min(1.0);
                (o, if o >= 0.99 { "Son ayarlar yapılıyor" } else { "Dosyalar kopyalanıyor" })
            };
            gosterilen = gosterilen.max(5.0 + oran * 93.0).min(98.0);
            self.ilerle(gosterilen, metin);
        };
        let _ = std::fs::remove_dir_all(&gecici);

        if kod != 0 {
            return self.hata(&format!(
                "Kurulum tamamlanamadı (kod {kod}). \"Yeniden dene\"ye basın; sürerse destek ekibine yazın."
            ));
        }
        // Mevcut kurulumun üstüne kurulduysa son klasör kayıttan okunur.
        let son_klasor = sistem::mevcut_kurulum(&self.bilgi.urun)
            .and_then(|m| m.klasor)
            .unwrap_or(self.klasor.clone());
        {
            let mut d = self.durum.lock().unwrap();
            d.mesgul = false;
            d.son_klasor = Some(son_klasor);
        }
        self.ui.durum(json!({ "asama": "bitti", "guncelleme": guncelleme }));
    }
}
