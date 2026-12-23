// ─── ARC Depo kurulum penceresi ──────────────────────────────────────────────
// ARC Teknik kurulum penceresinin (arcteknik-erp-sqlite/desktop/kurulum) ARC Depo uyarlaması.
// Windows'un gri NSIS sihirbazı yerine tek, çerçevesiz pencere: arayüz HTML (WebView2), iş Rust'ta.
// İçeride electron-builder'ın NSIS kurulumu taşınır ve SESSİZ (/S) çalıştırılır; makine geneli kurulum,
// kayıt defteri, kaldırıcı, installer.nsh (güvenlik duvarı izni) ve electron-updater aynen kalır.
//
// İki kip:
//   (varsayılan)   İlk kurulum / elle yeniden kurulum. Yük (NSIS kurulumu) bu dosyanın sonuna eklidir
//                  (bkz. yuk.rs, yonetici/scripts/kurulum-paketle.js).
//   --guncelleme   Program güncellemeyi kurarken "Güncelleniyor…" penceresi. Program bu dosyanın yüksüz
//                  kopyasını %TEMP%'e koyup çalıştırır; yeni sürüm açılınca pencere kendini kapatır.
//
// WebView2 yoksa (çok eski Windows 10): kurulum kipinde gömülü NSIS kurulumu klasik sihirbazla açılır.

#![windows_subsystem = "windows"]

mod guncelleme;
mod kurulum;
mod sistem;
mod yuk;

use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Window, WindowBuilder};
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

pub enum Olay {
    /// Arayüzden gelen komut (window.ipc.postMessage).
    Komut(String),
    /// Arayüzde çalıştırılacak betik.
    Betik(String),
    Cik,
}

/// Arka plan iş parçacıklarından arayüze erişim. Kopyalanabilir, iş parçacığı güvenli.
#[derive(Clone)]
pub struct Ui {
    proxy: EventLoopProxy<Olay>,
    pub hwnd: isize,
}

impl Ui {
    pub fn durum(&self, v: serde_json::Value) {
        let _ = self.proxy.send_event(Olay::Betik(format!("window.durum && window.durum({v})")));
    }
    pub fn cik(&self) {
        let _ = self.proxy.send_event(Olay::Cik);
    }
}

pub struct Pencere {
    pub baslik: &'static str,
    pub genislik: f64,
    pub yukseklik: f64,
    pub html: String,
}

/// Ortak HTML parçaları: ikon (Reicon) ve ortak stil yer tutucularını doldurur.
pub fn html_hazirla(sablon: &str) -> String {
    sablon
        .replace("/*IKONLAR*/{}", include_str!("../ui/ikonlar.json"))
        .replace("/*ORTAK_CSS*/", include_str!("../ui/ortak.css"))
}

/// Pencereyi açar ve olay döngüsünü çalıştırır (geri dönmez).
/// `komut`: arayüzden gelen her ileti için ana iş parçacığında çağrılır.
/// WebView2 kurulamazsa `webview_yok` çağrılır ve program kapanır.
pub fn calistir<F, G>(p: Pencere, mut komut: F, webview_yok: G) -> !
where
    F: FnMut(&str, &Ui, &Window) + 'static,
    G: FnOnce(),
{
    let event_loop = EventLoopBuilder::<Olay>::with_user_event().build();
    let window = WindowBuilder::new()
        .with_title(p.baslik)
        .with_inner_size(LogicalSize::new(p.genislik, p.yukseklik))
        .with_resizable(false)
        .with_decorations(false)
        .with_undecorated_shadow(true)
        .with_visible(false)
        .build(&event_loop)
        .expect("pencere");
    // Ortala
    if let Some(m) = window.current_monitor() {
        let ms = m.size();
        let ws = window.outer_size();
        let mp = m.position();
        window.set_outer_position(tao::dpi::PhysicalPosition::new(
            mp.x + (ms.width as i32 - ws.width as i32) / 2,
            mp.y + (ms.height as i32 - ws.height as i32) / 2,
        ));
    }
    let hwnd = window.hwnd();
    sistem::koseleri_yuvarla(hwnd);

    let ui = Ui { proxy: event_loop.create_proxy(), hwnd };
    let ipc_proxy = event_loop.create_proxy();

    // WebView2 veri klasörü %TEMP%'te: varsayılanı exe'nin yanına ("...exe.WebView2")
    // klasör açar; İndirilenler'de çöp bırakır, yazılamayan yerde hiç açılmaz.
    let veri = std::env::temp_dir().join("ArcDepoKurulum.WebView2");
    let mut ctx = WebContext::new(Some(veri.clone()));
    let webview = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_html(p.html)
        .with_background_color((247, 245, 240, 255))
        .with_devtools(cfg!(debug_assertions))
        .with_default_context_menus(false)
        .with_browser_accelerator_keys(false)
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(Olay::Komut(req.body().clone()));
        })
        .build(&window);
    let webview = match webview {
        Ok(w) => w,
        Err(_) => {
            drop(window);
            webview_yok();
            std::process::exit(0);
        }
    };
    window.set_visible(true);

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(Olay::Komut(s)) => match s.as_str() {
                "surukle" => {
                    let _ = window.drag_window();
                }
                "kucult" => window.set_minimized(true),
                _ => komut(&s, &ui, &window),
            },
            Event::UserEvent(Olay::Betik(js)) => {
                let _ = webview.evaluate_script(&js);
            }
            Event::UserEvent(Olay::Cik) => {
                let _ = std::fs::remove_dir_all(&veri);
                *control_flow = ControlFlow::Exit;
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => komut("kapat", &ui, &window),
            _ => {}
        }
    })
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    // Destek ve deneme: gömülü NSIS kurulumunu pencere açmadan dosyaya çıkarır.
    //   ArcDepoKurulum.exe --cikar C:\yol\kurulum.exe   (çıkış kodu 0 = tamam)
    if let Some(i) = args.iter().position(|a| a == "--cikar") {
        let ok = match (yuk::oku(), args.get(i + 1)) {
            (Some(y), Some(h)) => yuk::cikar(&y, std::path::Path::new(h), |_| {}).is_ok(),
            _ => false,
        };
        std::process::exit(if ok { 0 } else { 1 });
    }
    if args.iter().any(|a| a == "--guncelleme") {
        guncelleme::baslat(&args);
    } else {
        kurulum::baslat();
    }
}
