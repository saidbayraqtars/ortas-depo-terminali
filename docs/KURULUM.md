# Kurulum ve kullanım

Sistem iki parçadır:

- **Ortaş Depo Yönetici** (Windows): depodaki bir bilgisayara kurulur. Hem yönetim ekranı hem de el terminallerinin
  bağlandığı sunucudur. Vega'yı (SQL Server) okur; yalnız onaylanan sayımı Vega'ya yazar.
- **Ortaş Depo Terminali** (Android 7.1 ve üstü): el terminali ya da telefon. Yönetici programındaki sunucuya bağlanır,
  internetsizken de çalışır.

## 1. Yönetici programı

1. `OrtasDepoYonetici-Kurulum-<sürüm>.exe` ile kurun (yönetici izni ister: Windows Güvenlik Duvarı'na programın
   kuralını ekler).
2. Program açılınca **Ayarlar › Vega bağlantısı**: SQL sunucu adı, kullanıcı, parola → **Bağlantıyı dene** →
   firma, dönem (Otomatik önerilir; yıl değişince yeni dönemi kendisi seçer), **varsayılan depo** ve istenirse
   **kullanılan depolar** (boş = firmanın bütün depoları) → **Kaydet**.
3. **Ayarlar › Mal kabul**: hangi Vega belgeleri rafa kaldırılacak iş sayılsın (alış faturası 20, alış irsaliyesi 26,
   stok giriş fişi 32) ve başlangıç tarihi (bundan eski belgeler gelmez; kurulum günü önerilir).
4. Raflar: B2B'deki depo/raf listesi varsa **Raflar › Excel'den içe aktar** (aşağıda), yoksa **Toplu raf oluştur**
   (ör. A-C bölge, 1-10 koridor, 1-4 kat) → **Etiket yazdır** (PDF ya da etiket yazıcısı). Raf etiketi varsayılanı 58×40 mm; rulo 40 mm enindeyse Ayarlar'da "40×58 mm (yan basılır)" seçin.
   Yazdırırken ölçek **%100 / gerçek boyut**.
5. **Kullanıcılar › Yeni kullanıcı**: depo personeli, 4-8 haneli şifre, **yetkiler** ve **çalışabileceği depolar**. Şube personeline (Toybelen) yalnız kendi deposunu
   verin: başka depodan mal çıkaramaz, başka depoya gelen gönderimi kabul edemez. **Çalışabileceği raflar** (1.12.0+) alanına raf önekleri yazılırsa
   kullanıcı yalnız o rafları görür ve yalnız onlarda işlem yapar: Toybelen için `TK*` (TK-1-2, TK2-HY, TKB-3 gibi TK ile başlayan her raf; yıldızsız `TK`
   harfle süren TKB-3'ü kapsamaz). Boş bırakılırsa ("Tüm raflar") sınır yoktur. Hazır şablonlar (Depo görevlisi, Şube deposu, Sevkiyat, Sayım, Yalnız sorgu) kutuları doldurur.
   Terminal yetkiye göre menüyü daraltır; yetkisiz işlem sunucuda da reddedilir. Yanlış yazılan depo fişini **Vega'ya yazılanlar** sayfasından, yanlış rafa kaldırılan malı **Hareketler** sayfasında satırdaki **Geri al** ile geri alabilirsiniz.
6. **Cihazlar › Yeni cihaz** (TRM-01…): açılan pencerede iki QR var (aşağıda).
7. İstenirse **Ayarlar › Vega'daki raf adresi**: stok kartı alanı (Ortaş: KOD10), raflar hangi depoda, **Program bu alana yazsın**.
   Terminalde rafa kaldırılan, transfer edilen ya da sayımda bulunan ürünün rafı, ürünün başka adresi olsa da adresi olur ve ~3 sn sonra
   karta yazılır (3.6.0'a kadar sayım yalnız adressiz ürüne adres veriyordu; ilk açılışta eski sayımların rafları da tamamlanır). Yönetici
   ekranından miktar düzeltme, taşıma ve Excel miktar aktarımı da adres verir. Karta sığmayan ürünlerde önce malın durduğu raflar yazılır.
   Ürün bir raftan bütünüyle çıkınca (taşındı, alındı, 0 sayıldı) o rafın adresi kalkar, Excel'den ya da elle verilmiş olsa da; mal yeniden
   konunca geri yazılır. Listede adresi olup programda hiç stoğu görünmemiş raf silinmez (orada sayılmamış mal olabilir); rafa kaldırma ya da
   depo transferi geri alınırken de Excel ve yönetici adresi kalır. Alan boşsa ya da kartlarda yoksa Ayarlar'da ve günlükte açık uyarı çıkar. Kartta tek alan
   olduğundan yalnız seçili deponun adresleri yazılır. İlk yazma o alandaki eski bilgiyi bütün kartlardan siler (programda saklanır).
   Vega'yı okuma aralığı **Ayarlar › Sunucu › Vega yenileme** (varsayılan 60 sn); Özet'te son deneme, süre ve hata görünür,
   günlükte her okuma bir satırdır. İçerik değişmediyse terminallere haber gitmez.

Program kapatılınca saat yanında çalışmaya devam eder; terminaller bağlı kalır. Windows açılınca kendiliğinden başlar
(Ayarlar › Sunucu'dan kapatılabilir). Sunucu bilgisayarına modemden **sabit IP** verin; adres değişirse terminaller
bağlanamaz.

Veriler `%APPDATA%\ortas-depo-yonetici` klasöründedir (depo.db, config.json, gunluk/). Program verisi her gün kendiliğinden
`C:/ortaşdepo-yedekler` klasörüne yedeklenir; en çok 5 yedek kalır, fazlası en eskiden silinir (Ayarlar › Yedek ve dosyalar'dan
değişir; klasör yazılamazsa veri klasöründeki `yedek/` kullanılır). Vega yedeklenmez. Güncellemeler GitHub Releases'tan kendiliğinden iner.

## 2. Terminal

1. Cihazlar ekranındaki **1. QR**'ı terminalin kamerası ya da tarayıcısıyla okutun → APK iner, kurun
   ("bilinmeyen kaynak" izni). Ya da tarayıcıda `http://<sunucu-ip>:5480/kur`.
2. Uygulamada sağ üstteki ayar → **QR ile kur** alanına **2. QR**'ı okutun (terminalin okuyucusu ya da kamera).
   Sunucu adresi, cihaz anahtarı ve adı kendiliğinden dolar, eşitleme başlar.
3. Kullanıcı adı ve şifreyle giriş.

Okuyucu ayarı (klavye modu / yayın modu, marka marka): [TERMINAL.md](TERMINAL.md).

Yeni terminal sürümü yönetici programıyla birlikte gelir; terminal ana menüde "Yeni sürüm hazır" gösterir,
dokununca iner.

## 3. Depolar

Raflar, raf stoku, sayım ve hareketler depo bazlıdır (Vega'nın depoları). Kesin bir sınır yoktur:

- **Mal kabul belgesi kendi deposunu taşır.** Alış faturası Vega'da MERKEZ depoya girdiyse terminal hangi depoyu
  seçmiş olursa olsun mal MERKEZ'deki rafa kaldırılır; raf okutulurken MERKEZ rafları geçerlidir.
- Terminalde ana menünün üstündeki depo adına dokunarak **çalışılan depo** seçilir. Raf transferi, sayım, ürün/raf
  sorgu ve etiket bu depoda yapılır. Mal kabul listesi bütün depoların belgelerini gösterir (çalışılan depo önce).
- Yönetim ekranında sol üstteki seçiciyle tek depo ya da bütün depolar görüntülenir.
- Aynı raf kodu iki depoda olabilir (ör. A-01-01 hem MERKEZ hem FABRİKA'da).

### Sanal bekleme depoları (1.10.0+)

Ortaş'ta 106 ve 109 gerçek bir yer değil: fiyatlandırma bitmeden stoğa geçmesin diye açılmış muhasebe depoları, mal
fiziken MERKEZ'de durur. **Bekleme depoları** sayfasından bu depolar ve malın durduğu depo seçilir, **Önizle** ile ne
olacağı görülür, **Bekleme depolarını aç** ile açılır (önce program verisinin yedeği alınır; Vega'ya yazılmaz).

- Bekleme deposunun faturası terminalde MERKEZ belgesi olarak görünür (`MERKEZ · TRANSFER PCC 109`). Çalışan depo
  değiştirmeden barkod okutur, raf kaydı MERKEZ'e yazılır. 106 ve 109 terminalin depo listesinden kalkar.
- Muhasebe 37 kesince iş çıkmaz: iki ucu da grupta olan fiş (106→1, 109→1, 109→106, 1→109) yok sayılır, mal yer
  değiştirmemiştir. Toybelen'den gelen 108→1 gibi gerçek gönderimler normal belge olarak kalır.
- Vega stoku grup toplamıyla karşılaştırılır (1+106+109); sayım fişi depo 1'e yazılır, ürün o an 109'daysa Vega'da depo 1
  geçici olarak eksiye düşebilir, muhasebenin 37'si bunu kapatır.
- Açarken 106/109'daki raf kayıtları, raf tanımları ve adresler MERKEZ'e taşınır; Merkez 37'sinden rafa kalkmış miktar açık
  faturadan düşülür. Daha önce iki kez rafa kalkmış olabilecek ürünler sayfadaki **Çift şüphesi** sekmesinde listelenir,
  kendiliğinden düzeltilmez: mal kontrol edilip fazla hareket **Geri al** ile düşülür.
- Sayfada ayrıca fiyat bekleyen mal (kaç gündür, rafta mı) ve muhasebenin geçirdiği ama rafa kalkmamış mal görünür.

## 4. Excel'den raf içe aktarma

**Raflar › Excel'den içe aktar.** `.xlsx` ya da `.csv`, ilk satır başlık. Bir satır bir raf:

| Sütun | Zorunlu | Not |
|---|---|---|
| Depo | evet* | Vega depo adı ya da numarası. Büyük-küçük harf, Türkçe harf farkı önemsiz ("merkez" = MERKEZ). Eşleşmeyen adlar pencerede elle seçilir. *Sütun yoksa hepsi seçilen tek depoya. |
| Raf | evet | Raf kodu (A-01-02) |
| Bölge, Not | hayır | |
| Ürün | hayır | Vega stok kodu ya da barkod |
| Miktar | hayır | Ürün + miktar: rafa o miktar yazılır (ilk yerleşim). Ürün, miktarsız: ürünün **asıl rafı** olur, terminal rafa kaldırırken o rafı önerir. |

Sütun adları farklı olabilir (Ambar, Raf Kodu, Lokasyon, Stok Kodu, Adet…); program tahmin eder, pencereden
düzeltilir. Önizlemede atlanacak satırlar nedeniyle listelenir. Boş şablon: pencerede **Şablon indir**.

## 5. Günlük kullanım

| İş | Terminalde | Yönetici programında |
|---|---|---|
| Rafa kaldırma | Rafa Kaldır → belge seç ya da okut → raf okut → ürünleri peş peşe okut → Rafa kaldır | Mal kabul: belge belge ilerleme; mal başka yere konduysa **Elle kapat** |
| Raf transferi | Raf Transferi → kaynak raf → ürünleri peş peşe okut → hedef raf | Hareketler |
| Ürün / raf sorgu | Ana menüde ne okutulursa açılır | Ürün ve stok, Raflar |
| Rafta duran malı rafa tanımlama | Raf Düzenle → raf okut → ürünleri okut → Düzenlemeyi bitir → Kaydet | Hareketler (tür: Raf düzenleme); onay gerekmez |
| Sayım | Sayım → sayım seç → raf okut → ürünleri okut → Sayımı bitir → Gönder | Sayımlar → aç, kapat, **onayla** |

**Barkodu olmayan / okunmayan ürün:** her ürün okutma alanının altında **İsimle ara** var. Adın bir kısmı yazılır
(ör. "yag filtre"); Türkçe harf ve yazım hatası farkı tolere edilir, yakın adlar listelenir. Okutma alanına barkod
yerine ad yazılırsa da aynı liste açılır. Ürün kodu da okutulabilir ya da yazılabilir.

**İnternet/Wi-Fi yoksa:** işlemler terminalde kuyruğa alınır, bağlantı gelince kendiliğinden gönderilir
(Kuyruk ekranı). Giriş internetsiz de yapılır.

## 6. Raf Düzenle, Sayım ve Vega

- **Raf Düzenle** (ana menü): firma sıfırdan başlamıyor, rafta duran mal var; raf stoku henüz yok. Depocu rafı okutur,
  rafta duran ürünleri okutur (her okutma +1, miktar elle düzeltilir), sonraki rafa geçer, sonunda **Düzenlemeyi kaydet** der.
  **Okutulmayan ürünler yerinde kalsın** anahtarı açıkken okutulan adet rafta olanın üstüne eklenir (rafta 12 varken 2 okutulursa 14 olur; satırın altında "Rafta vardı 12" yazar, toplam miktar elle düzeltilebilir)
  ve rafta duran diğer ürünlere dokunulmaz (1.12.0+, varsayılan); kapalıyken satır 0'dan başlar, raf okutulana eşitlenir ve okutulmayan ürün raftan
  çıkar (ekran bunu önceden listeler). Ürünü rafta silmek için miktarını 0 yapın ya da hiç ürün okutmadan **Raf boş** deyin;
  okutulan ürünün adresi o raf olur. **Sayım oturumu açılmaz, yönetici onayı gerekmez, Vega'ya hiçbir şey yazılmaz**
  (raf adresi KOD10'a yazılması açıksa yazılır). Yetki: Kullanıcılar › **Raf düzenle** izni (Depo görevlisi şablonunda var;
  özel izin listesi verilmiş kullanıcılara yönetici programından ayrıca işaretlenir).
  Yarım kalan düzenleme menüden tekrar girilince kaldığı yerden sürer.
- Sayım bir depoda açılır; terminalde yalnız o depoyu seçen cihazlarda görünür.
- Parça parça yapılan sayımlar **Sayımlar › Birleştir** ekranında birlikte değerlendirilir: sayımlar seçilir, ürün başına tek fark çıkar, stok oradan düzeltilir. Düzeltilen ürün, sayımlar sonra tek tek onaylanınca Vega'ya ikinci kez yazılmaz.
- **Raf sayımı:** yalnız raf miktarları düzelir; Vega değişmez. İlk yerleşim (kurulumdan sonra bütün rafların bir kez
  sayılması) ve bölüm sayımları için.
- **Genel sayım:** onaylarken "Vega'ya sayım fişi yaz" seçilir. Ürün başına olması gereken = raflardaki toplam +
  rafa kaldırılmayı bekleyen. Fark, fiş kesildiği andaki Vega stokuna göre hesaplanır; artı fark **sayım giriş (93)**,
  eksi fark **sayım çıkış (94)** fişi olur, numara öneki ayardaki (varsayılan `T`). Hiç okutulmayan stoklu ürünler
  "Sayılmayan stoklu ürünleri ekle" ile dahil edilir.
- Yanlış onay **Onayı geri al** ile Vega'dan silinir.
- Terminalde başlatılan serbest sayım, gönderilince "Onay bekliyor" olarak gelir.
- **Raf sayımı başlat (kör)** yetkisi (3.6.0+) verilen kişi terminalde raf sayımını kendisi açar; sayım ekranı, sonuç ekranı ve isimle arama
  sistemdeki ve Vega'daki adedi göstermez. Bu yetki tek başına yeter, "Sayım gönder" gerekmez. "Tam yetkili" kullanıcılarda kendiliğinden açıktır.
  Ürün Sorgu ekranı herkese açıktır ve stoku gösterir.

## 7. Şubeler (VPN)

Her şube kendi Vega deposuyla çalışır. Önerilen kurulum: **her şubede o şubenin bir bilgisayarına Ortaş Depo
Yönetici kurulur** ve Ayarlar'da o şubenin Vega deposu seçilir. Şube terminalleri şubedeki bu bilgisayara bağlanır
(yerel ağ, VPN gerekmez). Yalnız bu bilgisayarın Vega SQL Server'a ulaşması gerekir (FortiClient VPN sürekli bağlı,
SQL portu — genelde 1433 — VPN kuralında açık).

- VPN koparsa terminaller ve şube programı çalışmaya devam eder; Vega verisi son okunan haliyle kalır, VPN gelince
  yenilenir. Yalnız sayımın Vega'ya yazılması VPN ister.
- Şubeye özel **sayım fiş öneki** verin (ör. Samsun `S`, Ankara `A`): Ayarlar › Vega'ya yazılan sayım fişi.
- Merkezden bir şubenin ekranına bakmak için: şube programında yönetici parolası belirlenir, merkezden tarayıcıda
  `http://<şube-pc-vpn-ip>:5480` açılır.

Şubelerde FortiGate cihazı varsa site-to-site VPN de mümkündür; o durumda da yukarıdaki kurulum değişmez.

### Toybelen köprüsü (1.8.0+)

Şubede ayrı bir yönetici programı (veritabanı, Vega) istenmiyorsa — Ortaş'ta Toybelen böyle çalışır — şubedeki **FortiClient VPN'li
bilgisayarda** aynı exe **Köprü modunda** çalıştırılır. Köprü Toybelen'in yerel ağında `:5480` dinler ve terminallerin isteklerini
(`/api`, `/apk`, `/kur`) Merkez bilgisayarına VPN üzerinden iletir. Tek gerçek sunucu Merkez'dir: Toybelen'e yönetici programı kurulmaz,
Vega Merkez'den okunur, raflar ve işlemler Merkez'de durur. Tek exe olduğu için otomatik güncelleme tek kanaldan (GitHub) gelmeye devam eder.

1. Merkez'de Ayarlar › Depolar arası transfer: iki depoyu seçin (Merkez ve Toybelen) ve transferi açın.
2. Toybelen'deki bilgisayara kurulum programını çalıştırın. İlk açılışta **"Toybelen köprüsü"** seçin (sonra tepsi simgesi › *Çalışma
   biçimini değiştir…* ile değişir).
3. Açılan durum ekranına **Merkez adresini** yazın (Merkez bilgisayarının yerel ağ adresi ve port, örn. `192.168.1.10:5480`) ve *Kaydet ve sına*
   deyin: "Merkez'e ulaşılıyor · 24 ms" görünmeli. Merkez'in Özet sayfasında "Toybelen köprüsü: bağlı" çıkar.
4. Merkez'de Cihazlar › Kurulum QR'ında **bağlantı adresi** olarak köprüyü seçin (Toybelen terminalleri için); Merkez'dekiler için Merkez adresi.
   Terminalde Ayarlar › QR ile kur.
5. İsteğe bağlı: Toybelen'in kendi etiket yazıcısı varsa köprü bilgisayarına kurun, durum ekranında **Etiket yazıcısı** › *Etiketleri bu
   bilgisayarın yazıcısından bas*'ı açın, yazıcıyı ve boyutları seçip *Kaydet ve deneme etiketi bas* deyin. Kapalıyken Toybelen
   terminallerinin etiketi Merkez'deki yazıcıdan çıkar. Merkez ve köprü programlarının ikisi de bu özelliği içeren sürümde olmalı.

Köprü bilgisayarı kapalıysa ya da VPN koparsa Toybelen terminalleri çevrimdışı çalışır, işlemleri kuyruğa yazar ve bağlantı gelince gönderir.
Bu yüzden köprü bilgisayarı mesai boyunca açık, FortiClient bağlı olmalı (program Windows açılınca kendiliğinden başlar, uykuya geçmez).

**Sahada kontrol listesi (köprü ilk kez denenecek):**

- [ ] FortiGate VPN kuralında Merkez bilgisayarına **TCP 5480** açık mı? (Şimdiki kural yalnız SQL için 1433 olabilir.) Köprü bilgisayarından
      tarayıcıyla `http://<merkez-ip>:5480/api/ping` açılınca `{"ok":true…}` gelmeli.
- [ ] FortiClient VPN bağlıyken **yerel ağ kesiliyor mu?** (Tüm trafiği tünele alan "split tunnel kapalı" ayarı.) Toybelen terminalleri köprü
      bilgisayarına ulaşabilmeli: terminalin tarayıcısında `http://<köprü-ip>:5480/kur` açılmalı.
- [ ] Köprü bilgisayarına **sabit IP** verildi mi (modem DHCP rezervasyonu)? IP değişirse terminallerin QR'ı yenilenmeli.
- [ ] Wi-Fi'de **cihazlar arası yalıtım** (client isolation) kapalı mı? Terminaller Wi-Fi'de köprü bilgisayarına (kablolu olabilir) ulaşabilmeli.
- [ ] Windows güvenlik duvarı 5480'i yerel ağa açıyor mu (kurulum programı kuralı ekler).
