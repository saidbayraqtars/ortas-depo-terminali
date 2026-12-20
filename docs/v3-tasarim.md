# ARC Depo v3 — tasarım belgesi

Durum: TASLAK, 2026-12-17. Said süreç planını onayladı; bu belge ayrıntıyı yazıyor. Kod yok.
Ürün adı: **ARC Depo**, logo: **B (koli)** (Said onayladı, 2026-12-17; dosyalar `marka/taslak/`).
Bugünkü ürün: Ortaş Depo Terminali 2.5.2 (`main` dalı). Bu belge `v3` dalı içindir.

## 1. Amaç ve kapsam

ARC Depo, el terminali (Android) ve yönetici programından (Windows, Electron) oluşan bir depo yönetimi ürünüdür: mal kabul, rafa kaldırma, raf transferi, depolar arası transfer, sayım ve sipariş hazırlama. Müşterinin bilgisayarında çalışır, bulutta barındırılmaz.

Veri kaynağı kurulumda seçilir:
- **Vega:** yerel ağdaki SQL Server'a yönetici programı doğrudan bağlanır (bugünkü gibi).
- **ArcTeknik:** firma bilgisi ya da API anahtarıyla bağlanır. v3.0'ın kapsamında değil, ama çekirdek ona göre yazılır.

v3.0 teslimi (Ortaş için tek geçiş):
1. 2.5.2'nin bütün işlevleri (parite, bkz. `v3-parite-listesi.md`).
2. Sipariş hazırlama modülü (Vega).
3. Yeni arayüz (yönetici ve terminal) ve rapor kataloğu.

Kapsam dışı: bulut barındırma, ArcTeknik bağdaştırıcısının kendisi, Vega'nın kendi ekranlarını değiştirmek, nakliye/rota planlama.

## 2. Başarı ölçütleri

- **Parite:** parite listesindeki her madde yeni yapıda çalışır; her biri için otomatik test ya da kayıtlı elle prova vardır.
- **Sipariş hazırlama:** Ortaş'ın gerçek sipariş verisinin kopyasında uçtan uca denenir: siparişi gör, topla, eksikle kapat, Vega'ya yaz, çıktıyı bas.
- **Arayüz:** gizli düğme yok (köşe menüsü, hamburger, üç nokta yok); her ana eylemin kısayolu ekranda yazılı; ana iş en çok iki adımda; bir ekranda yalnız karar için gereken sayı.
- **Performans:** 130 bin ürünlü Ortaş verisinde açılış ve eşitleme 2.5.2'den kötü olmaz.
- **Geçiş:** veri kaybı yok, geri dönüş yedeği alınmış.

## 3. Hat yönetimi

- Eski hat: `D:\projeler\vms ortaş istedi`, dal `main`. Dokunulmaz. Acil güncelleme burada çıkar (2.5.3, ...).
- Yeni hat: aynı depodan git worktree, `D:\projeler\ortas-depo-v3`, dal `v3`. Yolda `ş` yoktur (NSIS ve Gradle yol sorunları kalkar).
- Eski hatta çıkan her düzeltme v3'e elle taşınır ve parite listesine işlenir.
- Sürüm: yönetici ve APK `3.0.0`. APK `applicationId` (`tr.arcteknik.depo`) ve imza anahtarı aynı kalır, `versionCode` 37'den büyüktür; terminallerde güncelleme olarak biner.
- Yönetici kendini GitHub sürümlerinden günceller. v3 yayınları hazır olana kadar **ön sürüm (prerelease)** olarak işaretlenir ve 2.5.x kurulumlarının otomatik v3'e geçmediği provada doğrulanır. Latest işareti yalnız geçiş gününde verilir.

## 4. Mimari

### 4.1 Bileşenler
- **Yönetici:** Electron + Express (`:5480`) + SQLite (`node:sqlite`) + React arayüz. Terminallerin bağlandığı sunucudur; raf stoğunu, hareketleri, kullanıcıları, sayımları, siparişleri kendi veritabanında tutar.
- **Terminal:** Android, Kotlin + Compose, düz SQLite, WorkManager, çevrimdışı kuyruk.
- **Bağdaştırıcılar:** `kaynak/vega` (bugünkü `vega.js` mantığı), `kaynak/arcteknik` (sonra).
- **Köprü:** ikinci konumdaki (Toybelen) yönetici programı, aynı exe, köprü modunda.

### 4.2 Bağdaştırıcı sözleşmesi
Çekirdek Vega tablolarını bilmez. Kaynağa şu işleri söyler, nasıl yapılacağını bağdaştırıcı bilir:

Okuma:
- `dene(ayar)`, `firmalar()`, `donemler(firma)`, `depolar()`
- `urunler(kapsam)` ve `urunBul(barkod|ad)`; kart durumu (aktif, pasif, silinmiş) ve neden "terminalde yok" tanısı
- `kabulBelgeleri(süzgeç)` ve satırları (alış faturası, alış irsaliyesi)
- `stok(depo, ürünler)` anlık bakiye
- `transferBelgeleri(süzgeç)` (gönderim ve kabul fişleri)
- `siparisler(süzgeç)` ve satırları, kalan miktarla

Yazma:
- `transferYaz(kalemler, tür)` / `transferGeriAl`
- `sayimYaz(kalemler)` / `sayimGeriAl`
- `cikisYaz(siparis, tür)`: stok çıkış fişi ya da satış faturası
- `kartAlanYaz(alan, satırlar)`: ürün kartında raf adresi alanı

Her bağdaştırıcı `yetenekler` bildirir (ör. `rafAlaniYaz`, `transferFisi`, `siparis`, `fatura`). Çekirdek ve arayüz yalnız açık yeteneğin ekranını gösterir. Vega bağdaştırıcısı hepsini açar, ArcTeknik'inkiler ilk sürümde eksik olabilir.

### 4.3 Veri modeli
Mevcut tablolar korunur ve göçle yükselir (`shelf`, `location`, `movement`, `op`, `count_*`, `transfer*`, `belge_kilit`, `bekleme_mahsup`, `app_user`, `device`, `vega_cache`, `vega_alan`, `product_home`). Ortaş'ın canlı veritabanı v3 açılışında otomatik göçle yeni şemaya taşınır; eski dosyadan sıfır başlangıç yoktur.

Yeni tablolar (sipariş hazırlama):
- `siparis`: kaynak belge kimliği, no, cari adı, tarih, durum (bekliyor, hazırlanıyor, hazır, Vega'ya işlendi, iptal), hazırlayan, kilit.
- `siparis_satir`: ürün, istenen, kalan (kaynaktan), toplanan, eksik kararı (eksikle kapat / beklet).
- `siparis_toplama`: okutma kayıtları (raf, ürün, adet, kullanıcı, cihaz, zaman); toplanan mal raf stoğundan düşer.
- `siparis_cikti`: yazılan fiş/fatura kimliği, çıktı kaydı, geri alma.

### 4.4 Eşitleme
Sahada sınanmış ve ANR derslerini içerdiği için korunur: ana veri 64 kovada yalnız değişen iner, uzun yoklama (`changes?since=&wait=`), çevrimdışı kuyruk, `ops` ile işlem gönderimi. Sözleşme `docs/API.md` v3 olarak sürümlenir; sipariş uçları eklenir, eski uçlar yalnız geçişte tek seferde kalkar (yönetici ve APK birlikte güncellenir).

### 4.5 Yetki
Üçlü sınır korunur: izin, depo, raf kapsamı. Yeni izinler: `order_pick` (sipariş hazırla), `order_post` (Vega'ya işle), `order_manage` (ata, iptal, kilit aç). Hazır şablonlara "Sipariş hazırlayan" eklenir.

### 4.6 Kurulum
İlk açılış sihirbazı: kaynak seçimi (Vega / ArcTeknik), bağlantı denemesi, firma-dönem-depo, terminal bağlama kodu. Vega adımı bugünkü Ayarlar › Vega'nın sadeleşmiş hali. ArcTeknik seçeneği v3.0'da görünmez.

## 5. Arayüz

### 5.1 İlkeler (Said, 2026-12-17)
- Basit ve güzel. Köşeye ya da menüye gizlenmiş düğme yok; her işlem gözün önünde.
- Kısayollar: yönetici ekranında klavye, terminalde okuyucu tetiği ve donanım tuşları. Kısayol ekranda düğmenin üstünde yazılı.
- Ekranda az rakam: yalnız karar için gereken sayı. Toplam, yaş, süre, dağılım gibi ayrıntı raporlara gider.
- Çok sayıda rapor seçeneği, ortak süzgeç ve dışa aktarma.

### 5.2 Yönetici
- Sol sabit menü, dört grup: **Bugün** (mal kabul, siparişler, transferler, sayımlar), **Stok** (ürünler, raflar, bekleme depoları), **Raporlar**, **Yönetim** (kullanıcılar, cihazlar, ayarlar).
- Her sayfada üstte sabit eylem şeridi: ana eylemler görünür düğme, yanında kısayol harfi. Menü içinde saklanan eylem yoktur.
- Ctrl+K arama paleti (belge no, ürün, raf, kullanıcı, sayfa).
- Liste klavyesi: ok tuşları, Enter açar, Esc kapatır.
- Sipariş sayfası: solda açık siparişler, sağda seçilenin satırları ve durumu, altta tek büyük eylem ("Hazırlamaya başla" / "Vega'ya işle").

### 5.3 Terminal
- Ana ekran: büyük döşemeler, en sık iş en üstte. Sipariş hazırlama ayrı döşeme.
- Her ekranda tek ana eylem; okuyucu tetiği okutur, ikinci eylem ekranda büyük düğme.
- "Sepet" mantığı korunur: adet girilmez, aynı ürünü tekrar okutmak +1; aşım uyarıyla geçer.
- Yarım bırakma, çevrimdışı kuyruk, isimle arama korunur.
- Okuma katmanı aynen taşınır (klavye modu, yayın modu, ekran klavyesinden önce tuş yakalama, ML Kit kamera); yeni cihaz ayarı eklenmez. Ortaş'ta Sunmi dahil her marka cihaz bugün çalışıyor. Sahada görülen peş peşe okutma kaybı cihaz ayarındandı (iData K1, "Scan result sending mode" Focus iken kayboluyordu, Broadcast'e alınınca bitti); bu bilgi kurulum belgesinde (`docs/TERMINAL.md`, Okuyucu ayarı) kalır.

### 5.3b Terminal kullanıcısı için kolaylıklar
Depocunun işini kolaylaştıran özellikler ayrı belgede: `docs/v3-terminal-kolayliklari.md` (2.5.2'den taşınanlar ve yeni öneriler; örnek: SIPARIS SATIS hızlı düğmesi, son raflar, son okutmayı geri al, sorgu sonucundan doğrudan eylem, rafta bulamadım). Yönetici bunları Ayarlar › Terminal kolaylıkları'ndan açıp kapatır. Kısayollar: `docs/v3-kisayol-haritasi.md`.

### 5.4 Görsel dil
ARC ailesi: petrol, deniz, mercan, gece (ARC Teknik "yay ve kıvılcım" işaretiyle aynı aile). İkonlar Reicon'dan. Logo: **B (koli)** seçildi, ürün adı **ARC Depo** (Said, 2026-12-17); dosyalar `marka/taslak/`. Ekran görselleri `docs/v3-ekranlar/` altında (yönetici 14, terminal 20 ekran, örnek veriyle); Said bütün ekranları (34) ve terminal kolaylıklarını onayladı (2026-12-17). Onaysız ekran kodlanmaz.

### 5.5 Rapor kataloğu (taslak, Said ile netleşecek)
1. Rafa kaldırma günlüğü (kim, ne, hangi raf, ne zaman)
2. Bekleyen mal yaşı (rafa kalkmamış mal)
3. Transfer takibi (yolda, teslim alınmadı, eksik)
4. Sayım farkı (raf ve ürün bazında, Vega farkı)
5. Raf doluluğu ve boş raflar
6. Hareketsiz ürün ve raf (N gün)
7. Çalışan performansı (işlem sayısı, ortalama süre)
8. Hata ve ret günlüğü (yetki, kilit, Vega yazım hataları)
9. Siparişler: bekleyen, hazırlanan, hazır (yaşıyla)
10. Siparişler: eksikle kapananlar (en çok eksik çıkan ürünler)
11. Siparişler: hazırlama süresi (kişi ve gün)
12. Vega'ya yazılanlar ve geri alınanlar
13. Raf adresi eksik ürünler ve Vega ile farklar
14. Gün sonu özeti
Ortak motor: tarih, depo, kişi, raf süzgeci; Excel ve yazdırma; kayıtlı süzgeç.

## 6. Sipariş hazırlama (Vega)

### 6.1 Akış
1. Açık siparişler Vega'dan okunur (süzgeç ayarlı).
2. Hazırlayıcı siparişi alır (kilitlenir); terminalde toplama listesi raf sırasına göre gelir.
3. Her satır okutularak toplanır; toplanan mal ilgili rafın stoğundan düşer (`PICK` benzeri hareket, tür `SIPARIS`).
4. Eksik satır için karar: **Eksikle kapat** (kalan sipariş kapanır) ya da **Beklet** (sipariş açık kalır).
5. Hazırlama bitince çıktı: hazırlama fişi.
6. `order_post` izni olan kullanıcı "Vega'ya işle" der: çıkış fişi ya da satış faturası yazılır.
7. İsteğe bağlı: müşterinin kendi fatura XSLT'siyle görsel çıktı.

### 6.2 Vega okuma kuralları (2026-10-23 kopya bulgularından, kodda yeniden doğrulanacak)
- Açık sipariş: `TBLALSIPBASLIK` `BELGETIPI=60`, `IPTAL=0`, `CONVERTED=0`.
- Kalan miktar: `MIKTAR − SUM(TBLALSIPARISLINKS.GIDEN)`. `TBLALSIPLIST.KALAN` güvenilmez.
- Süzgeç ayarlıdır: belge öneki (varsayılan `BYS-`), gün (30), depo.
- Vega kalan sipariş takibi yapmaz; kalanı biz hesaplarız.

### 6.3 Vega yazım kuralları
- Tür: PEŞİNSATIŞ ve PERSONEL carileri için stok çıkış fişi (33); diğerlerinde carinin son kullandığı tür; yeni carilerde fatura (21).
- Fatura serisi (ORT/ORA) carinin `EFATURAKULLANICISI` bilgisinden; hazırlayan değiştirebilir.
- Çıkış fişi cari harekete `BORC=TUTAR` yazar (0 TL değil).
- `TBLALSIPARISLINKS.BELGENO` hedef belgenin IND'ini taşır (21 fatura, 33 çıkış fişi).
- Fatura numarası kayıtta atanır; GİB gönderimi ertesi sabah Vega'nın kendi modülüyle olur.
- Numara tuzakları: sonu noktalı 17 karakterli ORT numaraları vardır; H serisi fiş numaraları tekrarlar, anahtar IND'dir.
- Kopya veritabanında indeks ve tetikleyici yoktur; ilk canlı yazım davranışı kopyada denenir, canlıda aynı sonuç doğrulanmadan fatura yazımı açılmaz.

### 6.4 Güvenlik ve geri alma
- Vega'ya yazma otomatik değildir; `order_post` izni ve onay gerekir.
- Fatura yazımı son aşamadır ve şartlıdır: Vega'nın e-fatura konsolu/göndericisi kopyada kabul ederse açılır, aksi halde yalnız çıkış fişi yazılır.
- Yazılan fiş "Vega'ya yazılanlar" sayfasından geri alınır (mevcut geri alma modeli genişler); geri alma toplanan malı raf stoğuna iade eder.
- Aynı siparişin iki kişi tarafından hazırlanmasını belge kilidi önler (mevcut `belge_kilit`).

### 6.5 Ortaş'tan gerekenler
`C:\eArsiv` listesi ve XSLT dosyaları (XSLT mi FastReport mı), A4 yazıcı modeli, Toybelen köprü bilgisayarındaki yazıcı, belge numarası öneki, `BKY-` önekinin anlamı, döviz carileri. Hangileri cevaplandı bilinmiyor; Faz 5'ten önce netleşmeli.

### 6.6 ArcTeknik tarafı (sonra)
Sipariş ArcTeknik dış API'sinden okunur, hazırlama sonucu ArcTeknik'te belge ya da stok fişi olarak yazılır. ArcTeknik dış API'sine depo uçları (raf stoğu, transfer, sayım, sipariş hazırlama) gerekir; bugünkü API'de yoktur.

## 7. Parite
Bugünkü işlevlerin tam listesi `docs/v3-parite-listesi.md`'de. Liste koddan ve notlardan çıkarıldı; her madde Faz 0'da kodla doğrulanır. Parite, v3'ün kabul testidir.

## 8. Geçiş planı
1. Geçişten önce prova: Ortaş yönetici veritabanının ve Vega kopyasının güncel yedeği ile v3 ayrı portta çalıştırılır; 1-2 gerçek terminalle denenir (Vega'ya yazmadan, kopyada).
2. Geçiş günü: Ortaş'ta terminallerin bekleyen kuyrukları boşaltılır, yarım belgeler tamamlanır ya da bilinçli bırakılır.
3. Yönetici veritabanı yedeği alınır (`C:/ortaşdepo-yedekler` ve ayrı kopya).
4. v3 yöneticisi kurulur, veritabanı göçle yükselir, sağlık denetimi (raf sayısı, stok toplamı, açık sayım ve transfer sayıları öncekiyle eşit).
5. APK v3 terminallere yöneticiden dağıtılır.
6. Geri dönüş: veritabanı yedeği + 2.5.2 kurulumu. Android eski sürüm APK'yı üstüne kurmaz; terminalde kaldırıp 2.5.0 APK'sı kurulur (cihaz verisi kaybolur, kuyruk önceden boşaltıldığı için kayıp beklenmez).

## 9. Test stratejisi
- Sunucu: mevcut `yonetici/test` takımı (28 test dosyası) eksiksiz taşınır ve yeni modüllere eklenir; taşınan hiçbir test silinmez ya da gevşetilmez.
- Vega: VEGADBortas kopyasında okuma ve yazma denemeleri; yazımlar geri alınabilir.
- Android: öykünücü (Android 8 ve 15) + gerçek cihaz pilotu.
- Parite kabul: liste madde madde işaretlenir.
- Yük: 130 bin ürün ve 11 bin belgelik 2026 verisiyle tekrar oynatma.
- Geçiş provası: gerçek yedekle.

## 10. Riskler
- Parite listesi atlanan bir kuralı gizleyebilir (Ortaş'a özgü kurallar yıllık birikimle gelmiş): her madde kodla doğrulanır, provada İsmail'in günlük akışı denenir.
- Geri dönüş zordur (Android sürüm düşürmez): prova ve kuyruk boşaltma ciddiye alınır.
- Vega'ya fiş/fatura yazımı canlıda hata riski taşır: kopya, izin, geri alma, ilk haftalarda elle onay.
- Okuyucu davranışı cihaz ayarına bağlıdır (Focus, Broadcast, klavye): okuma katmanı değiştirilmez, yeni cihazda kurulum belgesindeki ayar uygulanır.
- Süre: kaba tahmin 9-12 hafta; tasarım onayından sonra netleşir.

## 11. Aşamalar ve onay kapıları
0. Hazırlık: v3 hattı (yapıldı), parite listesi. Güncel yedekler Said müsait olunca verilecek: Vega kopyası Aşama 5 öncesi, yönetici veritabanı yedeği Aşama 7 öncesi (aralarındaki işler sahte veriyle yürür).
1. Tasarım: ekran envanteri, kısayol haritası, rapor kataloğu, görseller → **Said onayı (verildi, 2026-12-17)**.
2. Çekirdek ve bağdaştırıcı arayüzü (başladı 2026-12-17: yazılı uygulama planı istenmedi, doğrudan kodlanıyor; kod `yonetici/server/kaynak/`).
3. Vega bağdaştırıcısı ve parite.
4. Yeni yönetici ve terminal arayüzleri.
5. Sipariş hazırlama (Vega).
6. Raporlar.
7. Doğrulama ve prova.
8. Geçiş → **Said onayı (geçiş günü)**.
9. Sonra: ArcTeknik bağdaştırıcısı.

## 12. Karar günlüğü
- 2026-12-17 (Aşama 4, dilim 3, Android terminal, ilk parça): Renk paleti ARC Depo'ya geçti (`ui/Theme.kt`: gece çubuk 0A1B26, petrol 0E5B6E ana düğme, mercan E8613F sayaç ve kritik, zemin F7F5F0). Ortak bileşenler (`ui/Components.kt`): üst çubukta logo işareti (`ArcMark`, marka B) yalnız ana ekranda, bağlantı göstergesi düz simge + yazı (320 dp altı genişlikte yalnız simge), `PrimaryButton` petrol ya da mercan, `SecondaryButton`, `QtyStepper` yuvarlak − (çerçeveli) ve + (dolu), bildirim şeritleri çerçevesiz ve simgeli, tarama kutusu etkinken petrol çerçeve. Ana ekran (`HomeScreen.kt`): "Barkod ya da raf okutun" kutusu hem ürünü hem rafı açar, Ürün Sorgu ve Raf Sorgu kutucukları kalktı (okutmayla açılır), Kuyruk altta "Bekleyen işlem yok / N işlem bekliyor" şeridinde, yarım belge şeridi (B13) "Devam" ile ilk yarım işi açar. Giriş (`LoginScreen.kt`): son kullanıcı kartı ve "Başka kullanıcı", PIN noktaları (4-8 hane), 3x4 tuş takımı, açılışta ekran klavyesi gizli (`stateHidden`). Uygulama simgesi ve açılış rengi marka B ile değişti (`yonetici/scripts/android-simge.js` PNG'leri üretir), uygulama adı "ARC Depo". Yapılmadı: Sipariş Hazırla kutucuğu (Aşama 5), iş ekranlarının tasarıma uyarlanması (Rafa Kaldır belge içi, Raftan Al, Raf Transferi, Raf Düzenle, Sayım, sorgu sonuçları, Depoya Gönder, Gönderim Kabul, Kuyruk, uyarılar), terminal kolaylıkları B1-B12 ve B14. Emülatörde (720x1280, 320 dpi, demo kipi) giriş, ana ekran ve Rafa Kaldır listesi denendi.
- 2026-12-17 (Aşama 4, dilim 2, yönetici ekranları): Tasarım görsellerindeki desenler ekranlara uygulandı, 2.5.2'nin hiçbir özelliği çıkarılmadı. (1) Süzgeç ve sayfa içi sekmeler: `Secim` artık ayrı hap düğmeleri (yalnız süzgeç), sayfa sekmeleri `Sekmeler` bileşeni (← → ile geçilir). (2) Ortak "liste + ayrıntı" düzeni (`.bolme`, `.liste-oge`, `.panel`, `SayfaBaslik` panel kipi): **Sayımlar** (solda Onay bekleyen/Sayılıyor/Biten, sağda seçilen sayım; seçim adreste `#/sayim/<no>`, ↑↓ ile hemen açılır; sayı kartları kalktı, süzgeç "Yalnız fark olanlar/Elle bakılacaklar/Hepsi", `Ctrl Enter` onayla) ve **Kullanıcılar** (solda kişiler, sağda yetki formu; modal kalktı, roller hap düğmesi, "Kaydet S"). (3) **Mal kabul** üç sekme (Bekleyen ürünler, Belgeler, Rafa kaldırılanlar); sayı kartları kalktı, bekleme süresi renkli rozet; eski "Özet" sekmesi Raporlar › "Bekleyen mal ve yaşı" raporuna taşındı (aynı bileşen, satıra tıklayınca Mal kabul'ü süzgeçle açar). (4) **Transferler**: sayı kartları yerine süzgeç düğmeleri (Teslim alınmadı / Eksik geldi / Rafa kaldırılmadı), sayfa sekmeleri `Sekmeler`; belge bazlı liste+ayrıntı düzeni uygulanmadı çünkü 2.5.2 takibi ürün bazlı (veri modeli farklı). (5) **Ürünler**: büyük arama kutusu, düğmeler Neden terminalde yok? T / Etiket bas E / Excel X, tablo 5 sütun. **Raflar**: depo düğmeleri, düğme sırası Excel X, aktar I, etiket E, toplu T, ekle N; tablo sadeleşti (miktar ve son hareket ipucu olarak). (6) **Ayarlar**: sol kategori listesi (Veri kaynağı ve bağlantı, Mal kabul, Raflar ve adresler, Transfer, Bekleme depoları, Etiket, Yedek, Genel), her kategori adresi var (`#/ayarlar/<kategori>`); "Gelişmiş ayarlar" kutusu kalktı, içindekiler ilgili kategoriye dağıtıldı; Bekleme depoları sayfası Ayarlar'ın içine alındı. Henüz yok: Ayarlar › Terminal kolaylıkları ve Sipariş hazırlama kategorileri (terminal ve Faz 5 işi), Kurulum sihirbazı ekranı, Ürünler'de sağ bölmede "neden terminalde yok" denetimi (şimdilik pencere).
- 2026-12-17 (Aşama 4, dilim 1, yönetici kabuğu): Yeni görsel dil (gece/petrol/deniz/mercan, logo B) tek CSS değişkeni kümesiyle bütün eski sayfalara geçti; menü 4 grup + numaralı satırlar (1-9, 0), her sayfada sağ üstte "Ara ya da komut yaz Ctrl K". Kısayollar `client/src/kisayol.jsx`: Ctrl K palet (sayfa, eylem, ürün, kullanıcı, "rafa git"), `?` liste, rakamla sayfa, ↑↓ Enter satır, ← → sekme, `/` arama, R yenile, Esc geri; harf kısayolu düğmeden gelir (`<Btn kisayol="X">`, düğmede rozet görünür; pencere açıkken ya da metin kutusundayken çalışmaz). Menüde Siparişler yalnız veri kaynağı `siparis` yeteneğini bildirince görünür (`/durum.kaynak`, yeni alan); numaralar görünür sıraya göre. Bekleme depoları menüden çıktı (Ayarlar'ın altında, palette bulunur); Çalışan raporu, Hareketler ve Vega'ya yazılanlar Raporlar kataloğuna girdi; Kullanıcılar+Cihazlar tek satır iki sekme; Özet'teki Vega kartı Ayarlar'ın üstüne "Bağlantı durumu" olarak, kilitli belgeler Özet'te "Dikkat gerektirenler"den açılan pencereye taşındı. Kalan Aşama 4: ekran ekran tasarım uyarlaması (Mal kabul tablosu, Transferler, Sayımlar, Ürünler, Raflar), Ayarlar kategori düzeni, Kurulum sihirbazı, terminal (Android) 20 ekran ve terminal kolaylıkları.
- 2026-12-17 (Aşama 3): Parite yoklandı (`v3-parite-listesi.md`, 65 madde: 37 testli, 19 Android, 4 Vega kopyası ister, 3 "2.5.2'de yok", 2 elle). Sabit koruma: `test/rota-envanteri.json` + `rota-parite.test.js` 2.5.2'nin 111 rotasını, GET durum kodlarını ve JSON alanlarını (yönetici + terminal) kilitler; testsiz kalan yönetici davranışları (etiket, parola, cihaz, APK, hata raporu) `yonetim-parite.test.js` ile kapandı. "Muadil" ve "silinen raf önerisi" 2.5.2'de yokmuş (Faz 0 taraması yanlış eşleşmişti); belge eşitleme de yok. Said: "Özellik şimdi yoksa v3'te de olmasın" (2026-12-17), üçü de v3 kapsamı dışı. Kural: v3'e yalnız 2.5.2 paritesi ve bu belgede onaylanmış yeni özellikler girer.
- 2026-12-17 (Aşama 2, ikinci dilim): `config.vega` bölümü olduğu gibi kalır; sözleşme gereği her bağdaştırıcı kendi bölümünü config'ten seçer (Vega → `cfg.vega`, ArcTeknik → ileride `cfg.arcteknik`). Ortak seçim yalnız `cfg.kaynak.tur`. Ayar ucu (`GET/PUT /ayarlar`) kaynak türünü ve yeteneklerini (`kaynakBilgi`) verir; tür değişimi yalnız programda raf/stok/işlem/sayım/transfer/sipariş kaydı yokken olur (ürün ve belge kimlikleri kaynağa özgü), bu sürümde olmayan tür 400 alır. Veritabanı sürümü 17: `siparis`, `siparis_satir`, `siparis_toplama`, `siparis_cikti` tabloları. Yeni izinler `order_pick`, `order_post`, `order_manage` ve "Sipariş hazırlayan" şablonu; eski şablonlar ve kullanıcılar yeni izin almaz.
- 2026-12-17 Said: bütün ekranlar ve terminal kolaylıkları onaylandı; Aşama 2 için yazılı plan gerekmez, doğrudan kodlamaya geçilir; Vega kopyası ve yönetici veritabanı yedeği şimdi verilmez, Said müsait olunca ikisini birlikte verir, testler o zaman yapılır.
- 2026-12-17 Said (sonra): logo B (koli), ad ARC Depo; okuma için yeni ayar gerekmez, mevcut cihazların hepsinde çalışıyor.
- 2026-12-17 Said: ayrı ürün, ArcTeknik'in içine taşınmaz; Vega yerel ağda doğrudan, ArcTeknik firma bilgisi/API ile; depo sunucusu müşteri bilgisayarında; B (Ortaş eksiksiz geçer, tek seferde); eski hat kenarda; sipariş hazırlama + yeni arayüz birlikte gönderilir; önce Vega sonra ArcTeknik; logo değişecek.
