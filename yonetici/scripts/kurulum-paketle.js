// Özel kurulum dosyasını paketler: electron-builder'ın NSIS kurulumunu kendi kurulum penceremizin
// (kurulum/target/release/ArcDepoKurulum.exe) sonuna ekler:
//   [ArcDepoKurulum.exe][NSIS kurulumu][bilgi JSON][u64 yük boyu][u32 JSON boyu][SIHIR]
// Çıktı: release/ARC-Depo-Kurulum-<sürüm>.exe — ilk kurulum için verilen tek dosya.
// NSIS kurulumu ayrıca release/ içinde kalır: electron-updater güncellemede onu (latest.yml) sessiz kurar.
//
// Kullanım: node scripts/kurulum-paketle.js
const fs = require('fs');
const path = require('path');

const SIHIR = Buffer.from('ARCDEPO-YUK-0001', 'ascii'); // kurulum/src/yuk.rs ile aynı
const kok = path.join(__dirname, '..');
const pkg = require('../package.json');

const exeAdi = pkg.build.executableName;
const stub = path.join(kok, 'kurulum', 'target', 'release', 'ArcDepoKurulum.exe');
const yukYolu = path.join(kok, 'release', pkg.build.artifactName.replace('${version}', pkg.version).replace('${ext}', 'exe'));
const cikti = path.join(kok, 'release', `ARC-Depo-Kurulum-${pkg.version}.exe`);
const acik = path.join(kok, 'release', 'win-unpacked');

for (const [ad, yol] of [['Kurulum penceresi', stub], ['NSIS kurulumu', yukYolu]]) {
  if (!fs.existsSync(yol)) {
    console.error(`${ad} yok: ${yol}`);
    process.exit(1);
  }
}

function klasorBoyu(d) {
  let t = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    t += e.isDirectory() ? klasorBoyu(p) : fs.statSync(p).size;
  }
  return t;
}

const yukBoy = fs.statSync(yukYolu).size;
const bilgi = Buffer.from(JSON.stringify({
  urun: pkg.build.nsis.uninstallDisplayName,
  // Program Files altındaki klasör: ürün adında Türkçe harf olduğu için electron-builder exe adını kullanır.
  dizin: exeAdi,
  exe: `${exeAdi}.exe`,
  surum: pkg.version,
  // Kurulu boy: ilerleme çubuğunun paydası. win-unpacked yoksa yük × 3 tahmini.
  kuruluBoy: fs.existsSync(acik) ? klasorBoyu(acik) : yukBoy * 3,
}), 'utf8');

const uzunluk = Buffer.alloc(12);
uzunluk.writeBigUInt64LE(BigInt(yukBoy), 0);
uzunluk.writeUInt32LE(bilgi.length, 8);

const gecici = `${cikti}.tmp`;
fs.copyFileSync(stub, gecici);
fs.appendFileSync(gecici, fs.readFileSync(yukYolu));
fs.appendFileSync(gecici, Buffer.concat([bilgi, uzunluk, SIHIR]));
fs.renameSync(gecici, cikti);

console.log(`Hazır: ${cikti} (${(fs.statSync(cikti).size / 1048576).toFixed(1)} MB)`);
