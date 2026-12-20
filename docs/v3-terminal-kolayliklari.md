# ARC Depo v3 — terminal kullanıcısı için kolaylıklar

Durum: TASLAK, 2026-12-17. Ölçüt: depocu elinde terminal, bir elinde mal; ekrana az bakar, az dokunur, hata yapınca kolay geri döner. Her madde ya 2.5.2'de var olandır (parite, aynen korunur) ya da v3'te yeni önerilendir. Yeni maddeler Ortaş çalışanlarıyla denenmeden "kesin" sayılmaz.

Referans örnek: "SIPARIS SATIS" hızlı düğmesi (2.3.1). Sahadaki gerçek bir iş için, tek dokunuşla, ayrı menü açmadan. Aşağıdaki maddeler aynı kalıpla seçildi.

## A. 2.5.2'de var, v3'e aynen taşınır

| # | Kolaylık | Nerede |
|---|----------|--------|
| A1 | SIPARIS SATIS hızlı düğmesi: dokunmak etiketi okutmakla aynı, "Rafa kaldır"dan sonra seçim kalkar | Rafa Kaldır |
| A2 | Ana ekranda akıllı okutma: ürün okutunca ürün sorgusu, raf okutunca raf sorgusu | Ana ekran |
| A3 | Yarım bırakma: okutulanlar cihazda saklanır, ana ekranda "N yarım belge" | Rafa Kaldır, Gönderim Kabul, Depoya Gönder |
| A4 | Satırda − ve + ile adet; adede dokununca "adet yaz" | Gönderim Kabul (v3: bütün sepet ekranları) |
| A5 | Aynı ürünü tekrar okutmak +1; adet girilmez | bütün sepetler |
| A6 | Ürün yerine raf okutulursa pencere açılmaz, "Raf okuttunuz, şimdi ürün okutun" der | liste ekranları |
| A7 | İsimle ara: klavye kendiliğinden açılmaz, Geri tek basışta kapatır | arama penceresi |
| A8 | Ürünün bilinen rafı önerilir ("Ürünün rafları") | Rafa Kaldır |
| A9 | Bip ve titreşim: başarıda kısa bip, hatada uzun ses ve çift titreşim | okutma |
| A10 | Son giriş yapan kullanıcı hatırlanır | Giriş |
| A11 | Kısmi kaydet | Gönderim Kabul |
| A12 | Rafsız gönder (raf stoğu yoksa uyarıyla) | Depoya Gönder |
| A13 | Boş raf işaretleme, "Raf Düzenle bitince aynı ekranda kal" | Sayım, Raf Düzenle |
| A14 | Kuyrukta hatalıyı yeniden dene ya da sil | Kuyruk |
| A15 | Okuyucu katmanı: klavye modu, yayın modu, IME öncesi tuş yakalama, kamera | her yer |

## B. v3'te yeni (öneri)

| # | Kolaylık | Neden |
|---|----------|-------|
| B1 | **Son kullanılan raflar** düğme olarak (en çok 2): "Rafa kaldır"dan sonra seçim kalkıyor, aynı rafa dönünce yeniden okutmak yerine tek dokunuş. SIPARIS SATIS gibi yönetici tanımlı **hızlı raflar** da aynı satırda. Güvenlik: ilk raf her zaman okutulur, düğme yalnız tekrar içindir; yöneticiden kapatılabilir. | peş peşe aynı rafa kaldırma |
| B2 | **Son okutmayı geri al**: her okutmada alt çubukta 5 saniyelik "+1 · Geri al"; satırı bulup − basmaya gerek yok. | yanlış okutma |
| B3 | **Ekran çerçevesi** okutmada kısa süre yeşil ya da kırmızı yanar, son okutulan ürün büyük görünür. Ses ve titreşim zaten var; ekrana bakmadan da anlaşılır. | gürültülü depo |
| B4 | **Sorgu sonucundan doğrudan eylem**: Ürün Sorgu sonucunda Raftan al, Taşı, Etiket bas, Rafı düzenle; Raf Sorgu'da Bu rafı say, Etiket bas. Yeniden okutmak gerekmez. İzni olmayan düğme görünmez. | bulduktan sonra aynı işi tekrar okutma |
| B5 | **Boşluk, tire ve nokta yok sayan ürün kodu eşleşmesi** ("13 38 372" ile "1338372"). 2026-11-02'den beri açık öneri. | kutu etiketi |
| B6 | **Rafta fazla alma uyarısı** satırda, nedeniyle birlikte ("Rafta 3 var, 5 istiyorsunuz"); yine de alırsa raf eksiye düşer, engellenmez (eksi stok kararı ile uyumlu). | Raftan Al |
| B7 | **Başka raflarda** önerisi: bir raf boş çıkınca ürünün öbür raflarındaki stok adetle listelenir, "Git" ile o rafa geçilir; başka depodaki raf gri gösterilir. | sipariş toplama ve Raftan Al |
| B8 | **Rafta bulamadım**: sipariş toplamada tek dokunuşla "Eksik say" ya da "Atla, sonra dön"; sistem rafta var diyorsa o raf sayıma işaretlenir (yöneticiye görünür). | stok uyuşmazlığı |
| B9 | **Sipariş toplama sırası raf sırasına göre**; ekranda yalnız şimdiki ürün büyük ("Şimdi bu rafa gidin"), sonrakiler küçük. | yürüme mesafesi |
| B10 | **Sayımda ilerleme** ("Raf 14 / 60") ve **Sonraki raf** düğmesi; tek ince çubuk, başka sayı yok. | uzun sayımlar |
| B11 | **Anlaşılır hata dili**: her uyarı ne olduğunu ve ne yapılacağını söyler ("Bu raf kapsamınızda değil. Doğru rafı okutun."); teknik kod yok. | kullanıcı kodu yorumlamak zorunda kalmaz |
| B12 | **Kuyrukta "Yöneticiye bildir"**: hatalı işlemi tek dokunuşla uzaktan hata raporuna bağlar. | arızada telefon etmeye gerek kalmaz |
| B13 | **Ana ekranda yarım belge şeridi** ("2 yarım belge, Devam"): ilgili kutuya girmeden dönülür. | yarım işi unutma |
| B14 | **Büyük, alt çubukta düğmeler**: ana eylem hep ekranın altında, baş parmağın altında; üstte yalnız bilgi. | tek elle kullanım |

## C. Bilinçli olarak eklenmeyenler

- Okuyucu ya da cihaz ayarı: Ortaş'ta Sunmi dahil her marka çalışıyor, v3'te yeni ayar yok (Said, 2026-12-17).
- Donanım tuşu eşlemesi.
- Ekranda toplam, yüzde, süre gibi rakamlar (raporlara gider).

## D. Yöneticiden açılıp kapanır

Ayarlar › Terminal kolaylıkları: hızlı raf düğmeleri listesi, son raflar (B1), boşluk/tire yok say (B5), ekran çerçevesi (B3), sipariş toplamada eksik ve fazla okutma davranışı. Hepsi varsayılan olarak açık gelir, Ortaş isterse kapatır.

## E. Ortaş'la sınanacaklar

B1 (tekrar rafa dokunuşla seçmek yanlış rafa yazma riskini artırır mı), B7 (Toybelen rafları Merkez çalışanına gösterilmemeli, raf kapsamına uyar), B8 (sayıma işaretleme Vega'ya bir şey yazmaz, yalnız yönetici listesi).
