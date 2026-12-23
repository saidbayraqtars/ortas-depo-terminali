// ─── Windows yardımcıları ────────────────────────────────────────────────────

use std::os::windows::ffi::OsStrExt;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, HANDLE, WAIT_OBJECT_0};
use windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
use windows_sys::Win32::UI::Shell::{
    ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
pub const ERROR_CANCELLED: u32 = 1223;

fn genis(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
}

/// Windows 11'de çerçevesiz pencereye yuvarlak köşe (Windows 10'da etkisiz).
pub fn koseleri_yuvarla(hwnd: isize) {
    const DWMWA_WINDOW_CORNER_PREFERENCE: u32 = 33;
    const DWMWCP_ROUND: u32 = 2;
    let tercih = DWMWCP_ROUND;
    unsafe {
        DwmSetWindowAttribute(
            hwnd as _,
            DWMWA_WINDOW_CORNER_PREFERENCE as _,
            &tercih as *const u32 as *const _,
            4,
        );
    }
}

pub struct Mevcut {
    pub surum: String,
    pub klasor: Option<PathBuf>,
}

/// Kurulu sürüm: electron-builder'ın kaldırma kaydı (DisplayName = ürün adı).
pub fn mevcut_kurulum(urun: &str) -> Option<Mevcut> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    use winreg::RegKey;
    // 64 ve 32 bit kayıt görünümü: NSIS (32 bit) kaydı hangisine yazdıysa bulunur.
    for (kok, gorunum) in [
        (HKEY_LOCAL_MACHINE, KEY_WOW64_64KEY),
        (HKEY_LOCAL_MACHINE, KEY_WOW64_32KEY),
        (HKEY_CURRENT_USER, 0),
    ] {
        let Ok(un) = RegKey::predef(kok)
            .open_subkey_with_flags("SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall", KEY_READ | gorunum)
        else {
            continue;
        };
        for ad in un.enum_keys().flatten() {
            let Ok(k) = un.open_subkey_with_flags(&ad, KEY_READ | gorunum) else { continue };
            let gorunen: String = k.get_value("DisplayName").unwrap_or_default();
            if gorunen != urun {
                continue;
            }
            let surum: String = k.get_value("DisplayVersion").unwrap_or_default();
            let mut klasor = k
                .get_value::<String, _>("InstallLocation")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .map(PathBuf::from);
            if klasor.is_none() {
                // "C:\Program Files\X\Uninstall X.exe" /allusers → klasör
                let un_str: String = k.get_value("UninstallString").unwrap_or_default();
                let yol = un_str.trim().trim_start_matches('"');
                if let Some(son) = yol.find(".exe") {
                    klasor = Path::new(&yol[..son + 4]).parent().map(|p| p.to_path_buf());
                }
            }
            return Some(Mevcut { surum, klasor });
        }
    }
    None
}

/// Program açık mı? (kurulum açık programın dosyalarını değiştiremez)
pub fn uygulama_acik(exe_adi: &str) -> bool {
    let cikti = Command::new("tasklist")
        .args(["/FI", &format!("IMAGENAME eq {exe_adi}"), "/NH", "/FO", "CSV"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match cikti {
        Ok(o) => String::from_utf8_lossy(&o.stdout).to_lowercase().contains(&exe_adi.to_lowercase()),
        Err(_) => false,
    }
}

/// Klasörün (ya da var olan ilk üst klasörün) bulunduğu diskteki boş alan.
pub fn bos_alan(yol: &Path) -> Option<u64> {
    let mut p = yol.to_path_buf();
    while !p.exists() {
        p = p.parent()?.to_path_buf();
    }
    let w = genis(&p.to_string_lossy());
    let mut bos: u64 = 0;
    let ok = unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut bos, std::ptr::null_mut(), std::ptr::null_mut()) };
    if ok != 0 { Some(bos) } else { None }
}

/// Yönetici izniyle (UAC) başlatır. Dönen tanıtıcı `bekle` ile izlenir.
/// Kullanıcı UAC'ye "Hayır" derse Err(ERROR_CANCELLED).
pub fn yonetici_calistir(dosya: &Path, param: &str, hwnd: isize) -> Result<isize, u32> {
    let fiil = genis("runas");
    let d = genis(&dosya.to_string_lossy());
    let p = genis(param);
    unsafe {
        let mut bilgi: SHELLEXECUTEINFOW = std::mem::zeroed();
        bilgi.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        bilgi.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
        bilgi.hwnd = hwnd as _;
        bilgi.lpVerb = fiil.as_ptr();
        bilgi.lpFile = d.as_ptr();
        bilgi.lpParameters = p.as_ptr();
        bilgi.nShow = SW_SHOWNORMAL;
        if ShellExecuteExW(&mut bilgi) == 0 {
            return Err(GetLastError());
        }
        if bilgi.hProcess.is_null() {
            return Err(0);
        }
        Ok(bilgi.hProcess as isize)
    }
}

/// `ms` kadar bekler; süreç bittiyse çıkış kodunu döner ve tanıtıcıyı kapatır.
pub fn bekle(h: isize, ms: u32) -> Option<u32> {
    unsafe {
        if WaitForSingleObject(h as HANDLE, ms) == WAIT_OBJECT_0 {
            let mut kod: u32 = 0;
            GetExitCodeProcess(h as HANDLE, &mut kod);
            CloseHandle(h as HANDLE);
            Some(kod)
        } else {
            None
        }
    }
}

/// Klasördeki dosyaların toplam boyu (ilerleme ölçümü için).
pub fn klasor_boyu(yol: &Path) -> u64 {
    let mut toplam = 0u64;
    let mut yigin = vec![yol.to_path_buf()];
    while let Some(d) = yigin.pop() {
        let Ok(ic) = std::fs::read_dir(&d) else { continue };
        for e in ic.flatten() {
            match e.file_type() {
                Ok(t) if t.is_dir() => yigin.push(e.path()),
                Ok(_) => toplam += e.metadata().map(|m| m.len()).unwrap_or(0),
                Err(_) => {}
            }
        }
    }
    toplam
}

/// Normal kullanıcı yetkisiyle başlatır (kurulumdan sonra programı açmak için).
pub fn ac(exe: &Path, args: &[&str]) -> bool {
    Command::new(exe)
        .args(args)
        .current_dir(exe.parent().unwrap_or(Path::new(".")))
        .spawn()
        .is_ok()
}
