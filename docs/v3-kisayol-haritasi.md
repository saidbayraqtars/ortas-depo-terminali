# ARC Depo v3 — kısayol haritası

Durum: TASLAK, 2026-12-17. İlke: her kısayol ekranda düğmenin yanında yazılı (gizli kısayol yok). Yönetici klavyeyle, terminal okuyucu ve dokunmatikle kullanılır; terminalde donanım tuşu varsayımı yok.

## Yönetici (Windows)

Genel:
| Tuş | İş |
|-----|----|
| `Ctrl K` | Komut ve arama paleti (belge no, ürün, raf, kullanıcı, sayfa, eylem) |
| `?` | Kısayol listesi |
| `1` – `9`, `0` | Sol menüde sayfaya git. Numara görünür menü sırasını izler ve satırın yanında yazılıdır. Siparişler satırı yalnız veri kaynağı sipariş hazırlamayı destekliyorsa görünür; yoksa sonraki satırlar birer numara yukarı kayar. Siparişler yokken: Özet 1, Mal kabul 2, Transferler 3, Sayımlar 4, Ürünler 5, Raflar 6, Raporlar 7, Kullanıcılar ve cihazlar 8, Ayarlar 9. Siparişler varken: Özet 1, Mal kabul 2, Siparişler 3, Transferler 4, Sayımlar 5, Ürünler 6, Raflar 7, Raporlar 8, Kullanıcılar ve cihazlar 9, Ayarlar 0. |
| `Esc` | Kapat, geri |
| `R` | Yenile |

Listelerde (arama kutusu odakta değilken):
| Tuş | İş |
|-----|----|
| `↑` `↓` | Satır seç. Liste + ayrıntı ekranlarında (Sayımlar, Kullanıcılar) soldaki listede gezilir ve ayrıntı hemen açılır |
| `Enter` | Aç |
| `/` | Aramaya git |
| `←` `→` | Sekme değiştir |
| `X` | Excel'e aktar |
| `P` | Yazdır |

Siparişler: `V` Vega'ya işle, `P` hazırlama fişi, `E` eksikle kapat, `B` beklet.
Transferler: `G` geri al. Sayımlar: `N` yeni sayım, `Ctrl Enter` onayla ve Vega'ya yaz.
Raflar: `N` raf ekle, `I` Excel'den aktar, `E` etiket bas. Ürünler: `E` etiket bas, `R` şimdi eşitle.
Kayıt ekranları (Kullanıcılar, Ayarlar): `S` kaydet, `N` yeni. Ayarlar sol listedeki kategorilere ayrılır (`#/ayarlar/<kategori>`); Bekleme depoları bunlardan biridir.
Geri alma pencerelerinde: `Enter` onay, `Esc` vazgeç. Geri alınamaz işlemlerde onay düğmesi kırmızıdır ve neyin geri alınamayacağını yazar.

Not: harf kısayolları yalnız bir metin kutusuna yazılmıyorken çalışır.

## Terminal (Android)

Kısayol yerine tek dokunuşluk düğme ve okutma:
| Eylem | Nasıl |
|-------|-------|
| Ürün ya da raf bul | Ana ekranda okuyucuyla okut (akıllı okutma) |
| Aynı rafı yeniden seç | Son raf düğmesine dokun |
| SIPARIS SATIS rafı | Hızlı raf düğmesine dokun |
| Son okutmayı geri al | 5 saniyelik alt çubuktaki "Geri al" |
| Yarım kalan işe dön | Ana ekranda yarım belge şeridine dokun |
| Okutmak için tetik | Cihazın okuyucu tuşu (cihaz ayarına göre, uygulama değiştirmez) |
