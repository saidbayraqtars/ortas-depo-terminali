# ARC Depo v3 — parite listesi (2.5.2 → 3.0.0)

Durum: Aşama 3 yoklaması yapıldı, 2026-12-17. Kaynak: `main` dalı kodu (rota ve işlem dökümü, menü, ayar anahtarları, şema) ve proje notları. v3'ün kabul testi budur: `[ ]` ya da `[v]` ya da `[a]` kalan madde Ortaş'a geçişten önce kapanmış olmalı.

İşaret:
- `[x]` v3 sunucusunda var ve testle denendi (sahte veriyle; test dosyası maddenin yanında). Gerçek Vega kopyası ve Ortaş veritabanı yedeğiyle prova Faz 7'de ayrıca yapılır.
- `[a]` Android: kod 2.5.2 ile bire bir aynı (`git diff main -- android` boş). Faz 4'te yeni arayüzle yeniden yazılınca bu madde terminalde denenir. Sunucu yarısı testliyse yanında yazılıdır.
- `[v]` Gerçek Vega bağlantısı ister (SQL sorguları, kart yazımı). Vega kopyası gelince denenir (Aşama 5 öncesi); sahte veriyle sınanamaz.
- `[-]` 2.5.2'de de yok (plan olarak kalmış ya da listeye yanlış girmiş). Said kararı (2026-12-17): "Özellik şimdi yoksa v3'te de olmasın"; v3 kapsamına alınmaz.
- `[ ]` doğrulanmadı.

Koruma testleri (her çalıştırmada): `test/rota-parite.test.js` 2.5.2'nin 111 rotasının hepsinin durduğunu, yönetici GET cevaplarının durum kodunu ve JSON alanlarını, terminal API'nin (ping, ana veri, kilitler) durum ve alanlarını sabit temele (`test/rota-envanteri.json`) karşı denetler. Yeni rota ve alan serbesttir, kaybolan ya da türü değişen kırar.

## A. Terminal (Android)

Menü döşemeleri (izne göre görünür):
- [a] **Rafa Kaldır:** belgeli (kabul edilen mal), ürün okutarak rafa kaldırma, belgesiz rafa kaldırma (+1 okutma), Toybelen'de (belgesiz depo 108) belgeye bağlı olmayan akış, yarım belge rozeti. Sunucu: `islem`, `bekleyen`, `belgesiz-depo`, `kabul-ozet`
- [a] **Raftan Al:** raf stokunu eksiltir. Sunucu: `islem`
- [a] **Raf Transferi:** raftan rafa taşıma. Sunucu: `islem`
- [a] **Raf Düzenle:** rafta duran malı rafa tanımlar; "okutulmayan ürünler yerinde kalsın" (`keepOthers`); okutulan adet rafta olana eklenir; Vega'ya yazılmaz, onay beklemez. Sunucu: `raf-duzenle`
- [a] **Sayım:** raf ya da tam sayım, serbest sayım (`LOCAL-`), canlı sayım (sayarken rafa hareket silinmez, Vega farkı sayım anında donar), rafsız (envanter) sayım, ikinci kez sayma uyarısı, yalnız sayım yapılan depo (110). Sunucu: `canli-sayim`, `rafsiz-sayim`, `sayim-deposu`
- [a] **Ürün Sorgu:** hangi rafta kaç adet, raf adresi silme. Sunucu: `islem`, `raf-duzenle`
- [a] **Raf Sorgu:** rafta neler var
- [a] **Depoya Gönder:** Vega 128 fişi; ürün → adet → raf; rafsız gönder; yarım gönderim. Sunucu: `transfer`, `rafsiz-gonderim`
- [a] **Gönderim Kabul:** Vega 129 fişi; kısmi kabul, eksik kaydı, ürün bazlı kabul; yarım kabul rozeti. Sunucu: `transfer`, `transfer-takip`
- [a] **Kuyruk:** bekleyen işlemler, hatalıyı yeniden dene / sil (`queue_manage`). Sunucu: `yetki`, `islem`

Ortak davranışlar:
- [a] Sepet mantığı: adet girilmez, aynı ürün tekrar okutulunca +1, aşım uyarıyla geçer
- [a] Yarım bırakma (`doc_draft`): Rafa Kaldır belge içi, Gönderim Kabul, Depoya Gönder
- [a] İsimle arama (ürün adı raf sanılmaz), klavye açık/kapalı okutma önlemleri (`ScanKeys`), yayın modu okuyucular (Zebra, Urovo, Honeywell, Newland, Sunmi, iData, Chainway), telefonda ML Kit kamera. Sunucu: `fuzzy` (arama sıralaması)
- [a] Çevrimdışı kuyruk; eşitleme (ana veri 64 kova, uzun yoklama); `ok:false` sunucu cevabı ana veriyi silmesin (yetki reddi dahil). Sunucu: `esitleme`, `anaveri`, `yetki`
- [a] Terminalde raf ekleme (`SHELF_ADD`), tanımsız raf etiketi. Sunucu: `islem`
- [a] Etiket bas izni; PIN'li giriş; kullanıcı izin/depo/raf kapsamına göre menü ve depo seçimi daralması. Sunucu: `yetki`, `raf-siniri`, `yonetim-parite` (etiket)
- [a] "SIPARIS SATIS" özel rafı (rafa kaldırılmış sayılır; stok, adres, KOD10 yazılmaz; raf sınırı uygulanmaz). Sunucu: `ozel-raf`
- [a] Uzaktan hata raporu; sürüm denetimi; yöneticiden APK güncelleme. Sunucu: `yonetim-parite` (istemci hata, `/apk`, `/kur`)
- [a] Toybelen köprü modu (`/api/ping`, köprü eşlemesi). Sunucu: `kopru`

Terminal işlem türleri (`ops`), sunucu işleme tarafı:
- [x] `PUTAWAY` (`islem`, `bekleyen`, `ozel-raf`, `putaway-geri`)
- [x] `PICK` (`islem`, `putaway-geri`)
- [x] `TRANSFER` (`islem`, `raf-siniri`)
- [x] `COUNT_SUBMIT` (`canli-sayim`, `rafsiz-sayim`, `islem`)
- [x] `TRANSFER_SEND` (`transfer`, `rafsiz-gonderim`)
- [x] `TRANSFER_RECEIVE` (`transfer`, `transfer-takip`, `fazla`)
- [x] `SHELF_ADD` (`islem`, `ozel-raf`)
- [x] `SHELF_ARRANGE` (`raf-duzenle`)
- [x] `HOME_REMOVE` (`islem`, `raf-duzenle`, `adres-kopya`)

## B. Yönetici (Electron + sunucu)

Sayfalar:
- [x] **Özet:** sayaçlar (bekleyen ürün, transfer dikkat, onay bekleyen sayım). `rota-parite` (alanlar), sayaç kaynakları `bekleyen`, `transfer-takip`
- [x] **Mal kabul:** Bekleyen ürünler (depoda duran / depoda yok, bekleme süresi), "Özet" artık Raporlar › Bekleyen mal ve yaşı (bekleyen, depoda duran / depoda yok, yaş, kişi başına rafa kaldırma), Belgeler (BEK- kaldırma belgeye dağıtılır), Rafa kaldırılan ürünler, fazla/eksik kabul onayı. `kabul-ozet`, `bekleyen`, `rafsiz-gonderim`, `fazla`
- [x] **Depo transferi:** gönderimler, kabuller, Takip (teslim alınmadı / eksik / rafa kaldırılmadı, kim + gün), geri alma, kapanan gönderimde sonradan eklenen satır. `transfer`, `transfer-takip`, `transfer-geri`
- [x] **Sayımlar:** açma, onay, Vega farkı, Excel (sayılan + depo depo Vega stoku), iptal edilen sayıma gönderimin reddi, ürüne göre sayım, "Elle bak". `canli-sayim`, `rafsiz-sayim`, `bekleme`, `islem`. (İptal edilen sayımın terminalden silinmesi terminal yarısı: `[a]`)
- [x] **Ürün ve stok:** arama, "Neden terminalde yok?" tanısı (silinmiş kart, pasif, kapsam, depo), ürün kapsamı (aktif / son N gün). `fuzzy`, `islem` (tanı), `anaveri`
- [-] **Muadil:** 2.5.2'de yok; Batuhan isteği yalnız plan olarak kalmış (`ortas-toybelen-belgesiz-ve-muadil` notu). v3'te de yapılmayacak (Said, 2026-12-17)
- [x] **Raflar:** raf/kat tanımı, Excel'den raf içe aktarma, B2B paketiyle gelen raf listesinin depo bazlı otomatik aktarımı (130 bin kalem). `islem`, `otoaktar`
- [-] **Silinen raf önerisi:** 2.5.2'de yok (kodda yalnız silinmiş adres kopyalarının temizliği var, o `adres-kopya` ile `[x]`). v3'te de yapılmayacak (Said, 2026-12-17)
- [x] **Bekleme depoları:** sanal bekleme depoları (106/109 → Merkez), önizle + aç, mahsup (çift sayımı önler). `bekleme`
- [x] **Hareketler:** rafa kaldırmayı geri alma, hareket türleri. `putaway-geri`, `rota-parite`
- [x] **Çalışan raporu.** `fazla` (rapor ve Excel)
- [x] **Vega'ya yazılanlar:** yazılan fişleri geri alma (128/129, sayım, transfer). `transfer-geri`, `bekleme` (sayım geri alma, çift onay)
- [x] **Kullanıcılar:** izin kutuları, rol şablonları (tam, depocu, şube, sevkiyat, sayım, sorgu), çalışabileceği depo, raf kapsamı (`TK*` gibi önekler). `yetki`, `raf-siniri`
- [x] **Cihazlar:** tanım, aç/kapat, silme, QR, "Cihaz yetkili değil". `yonetim-parite`
- [x] **Ayarlar:** kabul süzgeci (milat, gün), raf adresi alanı (KOD10 zimmeti), transfer çifti, bekleme, özel raflar, belgesiz depolar, ürün kapsamı, sayım öneki, etiket, yedek, yenileme aralığı, yönetici parolası. `ayar`, `yedek`, `yonetim-parite` (parola), `ozel-raf`, `belgesiz-depo`, `sayim-deposu`
- [v] **Ayarlar › Vega bağlantısı:** sunucu, veritabanı, firma, dönem, depo, kullanılan depolar, sayım depoları; "Bağlantıyı dene" ve firma/dönem/depo listeleri
- [x] **Etiket basma:** ürün ve raf etiketi (HTML + bwip-js barkod), önizleme, biçimler. `yonetim-parite`
- [ ] **Etiket yazıcıdan basma:** Windows yazıcı sürücüsü (Electron sessiz yazdırma); masaüstü kabuğu gerekir, elle denenecek
- [x] **Belge kilidi:** açık belgeler (Özet'te), kilit açma. `kilit`
- [x] Yedek: `C:/ortaşdepo-yedekler` en çok 5. `yedek`

Sunucu:
- [x] Yetki denetimi sunucuda (`depo.islemUygula`, ret kodu `YETKI`), yönetici yetkiye tabi değil. `yetki`, `raf-siniri`
- [x] Vega okuma günlüğü (durum, takılan okuma). `islem`
- [v] Vega yazımları kopyada denenmiş davranışla (sayım 93/94, transfer 128/129, geri alma SQL'leri)
- [x] APK dağıtımı (`/apk`, `/kur`). `yonetim-parite`
- [ ] Otomatik güncelleme (electron-updater, GitHub): v3 için ayrı yayın kanalı Faz 8'de kararlaştırılır
- [x] Sürüm ve eşitleme sözleşmesi: rota, durum ve alan korunumu `rota-parite`; ana veri ve eşitleme `anaveri`, `esitleme`. (`docs/API.md` v3 sürümü Faz 4'te yazılır)

## C. Vega'ya özgü kurallar (Ortaş'tan gelen birikim)

- [x] Raf adresi ürün kartının KOD10 alanında; program zimmetleri karta yazar, eski MENŞEİ bilgisi silinir (Ortaş kararı); Raf Düzenle ile konan raf, ürünün başka adresi olsa da KOD10'a yazılır. `islem`, `raf-duzenle` (karta fiilen yazım `[v]`)
- [x] KOD10 boşken yazma reddi; kullanıcı zimmeti terminal işlemlerinden. `islem`
- [x] Sanal bekleme depoları 106 ve 109 Merkez'e bağlanır, kapalı gelir; bekleme hedefi (MERKEZ) yalnız sayım olamaz. `bekleme`, `sayim-deposu`
- [x] Yalnız sayım yapılan depo (110 Zincir): mal kabul işi, KOD10, B2B kopyası üretmez. `sayim-deposu`
- [x] Transfer yalnız Merkez ↔ Toybelen; Vega 128 başlık / 129 kabul; kısmi kabul; belge kilidi. `transfer`, `kilit`
- [x] Mal kabul milat tarihi (2026-10-31) öncesi belgeler gelmez. `bekleyen`, `transfer`, `rafsiz-gonderim`
- [v] Silinmiş kart (`DELETED=1`) terminale gönderilmez, tanıda görünür (süzgeç Vega SQL'inde; silinen ürünün ana veriden düşmesi `anaveri` ile `[x]`)
- [x] Rafa kalkmış sayılma: rafsız gönderim bekleyenden düşer; alış belgeleri; SIPARIS SATIS. `rafsiz-gonderim`, `ozel-raf`
- [v] Belge no ve cari adı Vega başlığından okunur
- [-] Belge numarası değişince terminalde güncelleme ("belge eşitleme", 2026-10-26 planı): 2.5.2'de kodlanmamış. v3'te de yapılmayacak (Said, 2026-12-17)
- [x] Kullanıcı hatası: aynı işlem iki kez, fazla okutma, hatalı girdi, kapatıp açma. `bekleme`, `islem` (2026'nın 11.520 belgesiyle gerçek ölçek denemesi `[v]`, Faz 7)

## D. Açık / bilinmeyen

- Terminal ekran envanteri `Route.*` tanımlarından tamamlanacak (Faz 4 başında; bu liste menü döşemelerinden çıkarıldı).
- Yönetici REST rota dökümü (`index.js`, 111 rota: 41'i yönetici GET) `rota-parite` ile sabitlendi. Yazan rotaların (POST, PUT, DELETE) içerikleri ilgili modül testleriyle kapsanıyor; yalnız yazıcıya basma, `ice-aktar/*` ve `klasor` uçlarının doğrudan testi yok (Excel içe aktarma işlevi `islem` testinde).

## E. Aşama 3 sonucu (2026-12-17)

Yoklama yöntemi: her madde için `main` dalı kodu, 2.5.2 testleri (234) ve v3 koruma testleri birlikte tarandı. Sonuç, 65 madde: **37 `[x]`** (9 işlem türü, 20 yönetici, 8 Vega kuralı), **19 `[a]`** (Android), **4 `[v]`** (Vega kopyası ister), **3 `[-]`** (2.5.2'de yok), **2 `[ ]`** (etiketin yazıcıdan basılması, otomatik güncelleme).

- Düzeltme: Faz 0 taraması (ad ve desen) "muadil" ve "silinen raf önerisi"ni kodda var saymıştı; yanlıştı. İkisi de 2.5.2'de yok (plan), `[-]` oldu. "Belge eşitleme" de aynı grupta (`[-]`).
- Terminal (`[a]`): Android kodu değişmedi; sunucu karşılıkları testli. Terminal davranışı Faz 4'te yeni arayüzle, öykünücü ve cihazlarda yeniden denenecek.
- `[v]` kalemleri Vega kopyası gelince denenir: bağlantı ekranı, kart yazımı, belge başlığı, silinmiş kart süzgeci, yazım/geri alma SQL'leri.
- Karar (Said, 2026-12-17): 2.5.2'de olmayan özellik v3'e eklenmez; `[-]` üç madde (muadil, silinen raf önerisi, belge eşitleme) kapsam dışıdır. v3'e yalnız parite ve tasarım belgesinde onaylanmış yeni özellikler girer.
- v3'ün kabul koşulu: `[ ]` kalmaması, `[v]` ve `[a]` maddelerinin denenip `[x]`e çevrilmesi. `[-]` maddeler kabul koşuluna girmez.

## F. v3'te yeni eklenecekler (parite dışı)

Sipariş hazırlama (tasarım belgesi bölüm 6), terminal kolaylıkları B1–B14 (`v3-terminal-kolayliklari.md`), Ctrl+K paleti ve kısayol sayfası, Ayarlar › Terminal kolaylıkları, kurulum sihirbazı (kaynak seçimi), rapor kataloğu (14 rapor). Bunlar paritenin parçası değildir; parite yalnız mevcut davranışın korunmasını ölçer.
