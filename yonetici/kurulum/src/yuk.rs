// ─── Gömülü yük (NSIS kurulumu) ──────────────────────────────────────────────
// Dosya düzeni (yonetici/scripts/kurulum-paketle.js yazar):
//   [ArcDepoKurulum.exe][NSIS kurulumu][bilgi JSON][u64 yük boyu][u32 JSON boyu][SIHIR]
// İleride Authenticode imzası eklenince imza dosyanın SONUNA gelir; bu yüzden
// SIHIR son baytlarda değil, son 256 KB içinde geriye doğru aranır. İmza yükü ve
// bilgiyi de kapsar (Authenticode, sertifika tablosundan önceki her baytı özetler).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

pub const SIHIR: &[u8] = b"ARCDEPO-YUK-0001";

pub struct Yuk {
    pub baslangic: u64,
    pub boy: u64,
    pub bilgi: serde_json::Value,
}

pub fn oku() -> Option<Yuk> {
    let exe = std::env::current_exe().ok()?;
    let mut f = File::open(exe).ok()?;
    let toplam = f.metadata().ok()?.len();
    let kuyruk = toplam.min(256 * 1024);
    f.seek(SeekFrom::Start(toplam - kuyruk)).ok()?;
    let mut buf = vec![0u8; kuyruk as usize];
    f.read_exact(&mut buf).ok()?;
    let konum = buf.windows(SIHIR.len()).rposition(|w| w == SIHIR)?;
    if konum < 12 {
        return None;
    }
    let json_boy = u32::from_le_bytes(buf[konum - 4..konum].try_into().ok()?) as usize;
    let yuk_boy = u64::from_le_bytes(buf[konum - 12..konum - 4].try_into().ok()?);
    if konum < 12 + json_boy {
        return None;
    }
    let json = &buf[konum - 12 - json_boy..konum - 12];
    let bilgi: serde_json::Value = serde_json::from_slice(json).ok()?;
    let json_mutlak = toplam - kuyruk + (konum - 12 - json_boy) as u64;
    let baslangic = json_mutlak.checked_sub(yuk_boy)?;
    Some(Yuk { baslangic, boy: yuk_boy, bilgi })
}

/// Yükü hedef dosyaya çıkarır; `ilerleme(0..1)` çağrılır.
pub fn cikar(y: &Yuk, hedef: &Path, mut ilerleme: impl FnMut(f64)) -> std::io::Result<()> {
    let exe = std::env::current_exe()?;
    let mut f = File::open(exe)?;
    f.seek(SeekFrom::Start(y.baslangic))?;
    let mut kalan = y.boy;
    let mut out = File::create(hedef)?;
    let mut buf = vec![0u8; 1 << 20];
    while kalan > 0 {
        let n = (kalan.min(buf.len() as u64)) as usize;
        f.read_exact(&mut buf[..n])?;
        out.write_all(&buf[..n])?;
        kalan -= n as u64;
        ilerleme(1.0 - kalan as f64 / y.boy.max(1) as f64);
    }
    out.sync_all()?;
    Ok(())
}
