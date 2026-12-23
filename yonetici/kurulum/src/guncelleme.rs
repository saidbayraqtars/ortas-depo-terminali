// ─── Güncelleme kipi: "Güncelleniyor…" penceresi ─────────────────────────────
// Uygulama (main.js) "Şimdi güncelle"de bu programın yüksüz kopyasını %TEMP%'e
// koyar, şu argümanlarla başlatır ve hemen ardından quitAndInstall(true, true)
// ile kapanır (NSIS sessiz kurar):
//   --guncelleme --surum 1.25.0 --klasor "<kurulum klasörü>" --boyut <bayt>
//   --isaret "<userData>\guncelleme-acildi.json"
// Yeni sürüm açılınca işaret dosyasını yazar → pencere kapanır. İşaret gelmezse
// 5 dakika sonra "uzun sürdü" mesajı ve Kapat düğmesi çıkar.

use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime};

use serde_json::json;

use crate::{calistir, html_hazirla, sistem, Pencere};

fn arg(args: &[String], ad: &str) -> Option<String> {
    args.iter().position(|a| a == ad).and_then(|i| args.get(i + 1)).cloned()
}

pub fn baslat(args: &[String]) {
    let surum = arg(args, "--surum").unwrap_or_default();
    let klasor = arg(args, "--klasor").map(PathBuf::from);
    let isaret = arg(args, "--isaret").map(PathBuf::from);
    let boyut: u64 = arg(args, "--boyut").and_then(|s| s.parse().ok()).unwrap_or(400 << 20).max(1);
    let basla = SystemTime::now();

    let html = html_hazirla(include_str!("../ui/guncelleme.html"));
    let mut basladi = false;
    calistir(
        Pencere { baslik: "ARC Depo güncelleniyor", genislik: 480.0, yukseklik: 320.0, html },
        move |komut, ui, _window| match komut {
            "hazir" if !basladi => {
                basladi = true;
                ui.durum(json!({ "asama": "kuruluyor", "surum": surum, "yuzde": 0 }));
                if std::env::var_os("ARC_KURULUM_ONIZLEME").is_some() {
                    crate::kurulum::onizleme(ui);
                    return;
                }
                let ui = ui.clone();
                let klasor = klasor.clone();
                let isaret = isaret.clone();
                std::thread::spawn(move || {
                    let t0 = Instant::now();
                    let mut kucuk = false;
                    let mut goster = 0.0f64;
                    loop {
                        std::thread::sleep(Duration::from_millis(500));
                        // Yeni sürüm açıldı mı?
                        if let Some(i) = &isaret {
                            let yeni = std::fs::metadata(i).and_then(|m| m.modified()).map(|m| m >= basla).unwrap_or(false);
                            if yeni {
                                ui.durum(json!({ "asama": "bitti", "yuzde": 100 }));
                                std::thread::sleep(Duration::from_millis(900));
                                ui.cik();
                                return;
                            }
                        }
                        if t0.elapsed() > Duration::from_secs(300) {
                            ui.durum(json!({ "asama": "uzun" }));
                            return;
                        }
                        // İlerleme: önce eski dosyalar silinir (küçülür), sonra yeniler açılır.
                        let oran = match &klasor {
                            Some(k) => {
                                let b = sistem::klasor_boyu(k) as f64;
                                if !kucuk && b < boyut as f64 * 0.3 {
                                    kucuk = true;
                                }
                                if kucuk { 0.15 + 0.8 * (b / boyut as f64).min(1.0) } else { (t0.elapsed().as_secs_f64() / 25.0).min(1.0) * 0.15 }
                            }
                            None => (t0.elapsed().as_secs_f64() / 60.0).min(0.95),
                        };
                        goster = goster.max(oran * 100.0).min(97.0);
                        let metin = if !kucuk { "Kurulum hazırlanıyor" } else if goster >= 94.0 { "Program açılıyor" } else { "Dosyalar yenileniyor" };
                        ui.durum(json!({ "asama": "kuruluyor", "yuzde": goster.round(), "metin": metin }));
                    }
                });
            }
            "kapat" => ui.cik(),
            _ => {}
        },
        || {},
    );
}
