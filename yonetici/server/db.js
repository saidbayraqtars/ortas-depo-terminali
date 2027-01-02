// Programın kendi veritabanı (SQLite, node:sqlite). Vega'da olmayan her şey burada:
// raflar, raf stoku, rafa kaldırma ilerlemesi, sayımlar, cihazlar, terminal kullanıcıları, işlem günlüğü.
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

let db = null;
let dosya = null;

let secenek = {};

/** `varsayilanDepo`: çok depoya geçerken (sürüm 2) eski kayıtların bağlanacağı Vega deposu. */
function open(file, ayar = {}) {
  secenek = ayar;
  dosya = file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  hazirlar.clear();
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  migrate();
  izKur();
  acilisNo++;
  return db;
}

// ---- Değişen ürün izi ---------------------------------------------------------------------------
// Terminale giden ana veri (depo.js "Ana veri, artımlı") her değişiklikte baştan kurulmasın diye: raf stoku (location), raf
// adresi (product_home) ve raf (shelf) tablolarında değişen ürünler geçici bir tabloya düşer. Tetikleyiciler bu bağlantıya
// özeldir (TEMP), veritabanı dosyasına yazılmaz; hangi koddan yazılırsa yazılsın satır değişikliği kaçmaz.

function izKur() {
  // INSERT OR IGNORE kullanılmaz: tetikleyen sorgunun çakışma kuralı (OR REPLACE, upsert) tetikleyicininkini ezer.
  const ekle = (t, pid) => `INSERT INTO degisen SELECT '${t}', ${pid} WHERE NOT EXISTS (SELECT 1 FROM degisen WHERE t='${t}' AND pid=${pid});`;
  // Tablonun değişiklik sayacı (tabloSayaci): "son bakışımdan beri bu tablo değişti mi" sorusu için.
  const say = (t) => `UPDATE degisen_sayac SET n = n + 1 WHERE t='${t}';`;
  const tetik = (ad, tablo, t, pid) => `
    CREATE TEMP TRIGGER IF NOT EXISTS ${ad}_i AFTER INSERT ON main.${tablo} BEGIN ${ekle(t, pid('NEW'))} ${say(t)} END;
    CREATE TEMP TRIGGER IF NOT EXISTS ${ad}_u AFTER UPDATE ON main.${tablo} BEGIN ${ekle(t, pid('NEW'))} ${ekle(t, pid('OLD'))} ${say(t)} END;
    CREATE TEMP TRIGGER IF NOT EXISTS ${ad}_d AFTER DELETE ON main.${tablo} BEGIN ${ekle(t, pid('OLD'))} ${say(t)} END;`;
  db.exec(`
    CREATE TEMP TABLE IF NOT EXISTS degisen(t TEXT NOT NULL, pid TEXT NOT NULL, PRIMARY KEY(t, pid)) WITHOUT ROWID;
    CREATE TEMP TABLE IF NOT EXISTS degisen_sayac(t TEXT PRIMARY KEY, n INTEGER NOT NULL) WITHOUT ROWID;
    INSERT OR IGNORE INTO degisen_sayac VALUES('l', 0), ('h', 0), ('s', 0);
    ${tetik('dg_l', 'location', 'l', (x) => `${x}.product_id`)}
    ${tetik('dg_h', 'product_home', 'h', (x) => `${x}.product_id`)}
    ${tetik('dg_s', 'shelf', 's', () => "''")}
  `);
}

/** Tablonun (l: raf stoku, h: raf adresi, s: raf) bu açılıştan beri kaç satırı değişti. */
function tabloSayaci(t) {
  return get('SELECT n FROM temp.degisen_sayac WHERE t=?', t).n;
}

/** Son çağrıdan beri değişen satırların ürünleri: [{ t: 'l' | 'h' | 's', pid }]. Okununca iz boşalır. */
function degisenAl() {
  const r = all('SELECT t, pid FROM temp.degisen');
  if (r.length) run('DELETE FROM temp.degisen');
  return r;
}

function migrate() {
  db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)');
  const v = Number(get("SELECT value FROM meta WHERE key='surum'")?.value || 0);
  if (v < 1) {
    db.exec(`
      CREATE TABLE shelf(
        code TEXT PRIMARY KEY,
        zone TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'ADMIN',
        created_at INTEGER NOT NULL
      );
      CREATE TABLE location(
        product_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        qty REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(product_id, shelf)
      );
      CREATE INDEX ix_location_shelf ON location(shelf);
      CREATE TABLE receipt_state(
        receipt_id TEXT PRIMARY KEY,
        closed INTEGER NOT NULL DEFAULT 0,
        closed_at INTEGER,
        note TEXT
      );
      CREATE TABLE receipt_shelved(
        line_id TEXT PRIMARY KEY,
        receipt_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        shelved REAL NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX ix_receipt_shelved ON receipt_shelved(receipt_id);
      CREATE TABLE device(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        last_seen INTEGER,
        last_ip TEXT,
        last_name TEXT,
        last_user TEXT,
        app_version TEXT
      );
      CREATE TABLE app_user(
        username TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        salt TEXT NOT NULL,
        pin_hash TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE count_session(
        id TEXT PRIMARY KEY,
        no TEXT NOT NULL,
        title TEXT NOT NULL,
        blind INTEGER NOT NULL DEFAULT 1,
        kind TEXT NOT NULL DEFAULT 'RAF',
        status TEXT NOT NULL DEFAULT 'OPEN',
        source TEXT NOT NULL DEFAULT 'ADMIN',
        note TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        closed_at INTEGER,
        vega_docs TEXT,
        vega_written_at INTEGER
      );
      CREATE TABLE count_line(
        session_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        product_id TEXT NOT NULL,
        terminal_system REAL NOT NULL DEFAULT 0,
        server_before REAL NOT NULL DEFAULT 0,
        counted REAL NOT NULL,
        user TEXT,
        device TEXT,
        submitted_at INTEGER NOT NULL,
        PRIMARY KEY(session_id, shelf, product_id)
      );
      CREATE TABLE op(
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        device TEXT,
        user TEXT,
        created_at INTEGER NOT NULL,
        received_at INTEGER NOT NULL,
        ok INTEGER NOT NULL,
        error TEXT
      );
      CREATE INDEX ix_op_created ON op(created_at);
      CREATE TABLE movement(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        delta REAL NOT NULL,
        after REAL NOT NULL,
        kind TEXT NOT NULL,
        ref TEXT,
        user TEXT,
        device TEXT,
        op_id TEXT
      );
      CREATE INDEX ix_movement_product ON movement(product_id, ts);
      CREATE INDEX ix_movement_shelf ON movement(shelf, ts);
      CREATE INDEX ix_movement_ts ON movement(ts);
      CREATE TABLE vega_cache(key TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at INTEGER NOT NULL);
    `);
    set('surum', '1');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 2) {
    // 2: çok depo. Raf, raf stoku, hareket ve sayım depoya bağlı; eski kayıtlar önceki tek depoya yazılır.
    const d = Number(secenek.varsayilanDepo) || 0;
    db.exec(`
      CREATE TABLE shelf2(
        depo INTEGER NOT NULL,
        code TEXT NOT NULL,
        zone TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'ADMIN',
        created_at INTEGER NOT NULL,
        PRIMARY KEY(depo, code)
      );
      INSERT INTO shelf2 SELECT ${d}, code, zone, note, source, created_at FROM shelf;
      DROP TABLE shelf;
      ALTER TABLE shelf2 RENAME TO shelf;
      CREATE TABLE location2(
        depo INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        qty REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(depo, product_id, shelf)
      );
      INSERT INTO location2 SELECT ${d}, product_id, shelf, qty, updated_at FROM location;
      DROP TABLE location;
      ALTER TABLE location2 RENAME TO location;
      CREATE INDEX ix_location_shelf ON location(depo, shelf);
      CREATE INDEX ix_location_product ON location(product_id);
      ALTER TABLE movement ADD COLUMN depo INTEGER NOT NULL DEFAULT ${d};
      ALTER TABLE count_session ADD COLUMN depo INTEGER NOT NULL DEFAULT ${d};
      -- Ürünün asıl rafı (Excel'den, B2B'deki raf bilgisi): rafa kaldırırken öneri; miktar tutmaz.
      CREATE TABLE product_home(
        depo INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(depo, product_id)
      );
    `);
    set('surum', '2');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 3) {
    // 3: ürün bir depoda birden çok rafa zimmetlenebilir; kaynak (IMPORT, VEGA, ADMIN) tutulur.
    db.exec(`
      CREATE TABLE product_home2(
        depo INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'ADMIN',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(depo, product_id, shelf)
      );
      INSERT INTO product_home2 SELECT depo, product_id, shelf, 'IMPORT', updated_at FROM product_home;
      DROP TABLE product_home;
      ALTER TABLE product_home2 RENAME TO product_home;
      CREATE INDEX ix_home_shelf ON product_home(depo, shelf);
    `);
    set('surum', '3');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 4) {
    // 4: program raf adresini Vega kartına yazınca alanın yazılmadan önceki değeri (eski) ve son yazılan değer.
    db.exec(`
      CREATE TABLE vega_alan(
        alan TEXT NOT NULL,
        product_id TEXT NOT NULL,
        eski TEXT NOT NULL,
        yazilan TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(alan, product_id)
      );
    `);
    set('surum', '4');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 5) {
    // 5: raf sayımının kapsamı, virgülle ayrılmış raf önekleri ("K1,K2"); boş = bütün raflar (bkz. kapsam.js).
    // count_shelf: sayımda gönderilen raflar; boş raf da sayılmış olur (count_line'da satırı yoktur).
    db.exec(`
      ALTER TABLE count_session ADD COLUMN scope TEXT NOT NULL DEFAULT '';
      CREATE TABLE count_shelf(
        session_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        user TEXT,
        device TEXT,
        submitted_at INTEGER NOT NULL,
        PRIMARY KEY(session_id, shelf)
      );
    `);
    if (get("SELECT 1 FROM sqlite_master WHERE type='table' AND name='count_line'")) {
      db.exec('INSERT OR IGNORE INTO count_shelf SELECT session_id, shelf, MAX(user), MAX(device), MAX(submitted_at) FROM count_line GROUP BY session_id, shelf');
    }
    set('surum', '5');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 6) {
    // 6: depolar arası transfer. transfer: terminalden gelen gönderim (SEND, Vega 128) ve kabul (RECEIVE, Vega 129);
    // durum: BEKLIYOR (Vega'ya yazılacak) / YAZILDI / HATA. transfer_line: satırlar. transfer_fark: kabulde gelmeyen
    // (eksik) miktar, çözülene kadar kayıtlı kalır. transfer_kapali: kabulü bitirilen gönderim (terminallerde açık görünmez).
    db.exec(`
      CREATE TABLE transfer(
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        from_depo INTEGER NOT NULL,
        to_depo INTEGER NOT NULL,
        sevk_ind INTEGER,
        sevk_no TEXT,
        durum TEXT NOT NULL DEFAULT 'BEKLIYOR',
        hata TEXT,
        deneme INTEGER NOT NULL DEFAULT 0,
        vega_ind INTEGER,
        belge_no TEXT,
        user TEXT,
        device TEXT,
        created_at INTEGER NOT NULL,
        yazildi_at INTEGER
      );
      CREATE INDEX ix_transfer_durum ON transfer(durum);
      CREATE TABLE transfer_line(
        transfer_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        qty REAL NOT NULL,
        shelf TEXT NOT NULL DEFAULT '',
        PRIMARY KEY(transfer_id, product_id, shelf)
      );
      CREATE TABLE transfer_fark(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transfer_id TEXT NOT NULL,
        sevk_ind INTEGER NOT NULL,
        sevk_no TEXT,
        from_depo INTEGER NOT NULL,
        to_depo INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        sent REAL NOT NULL,
        received REAL NOT NULL,
        eksik REAL NOT NULL,
        user TEXT,
        device TEXT,
        created_at INTEGER NOT NULL,
        durum TEXT NOT NULL DEFAULT 'ACIK',
        cozum TEXT,
        cozum_at INTEGER,
        cozum_user TEXT
      );
      CREATE INDEX ix_transfer_fark_durum ON transfer_fark(durum, from_depo, to_depo, product_id);
      CREATE TABLE transfer_kapali(
        sevk_ind INTEGER PRIMARY KEY,
        transfer_id TEXT NOT NULL,
        at INTEGER NOT NULL
      );
    `);
    set('surum', '6');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 7) {
    // 7: transfer_line.otomatik: gönderimde sunucunun raf seçtiği satır (terminal rafsız yollamıştı, rafta stok vardı);
    // transfer.kismi: kabulü bitmeden kaydedilen kısmi kabul (gönderim açık kalır, eksik kaydı açılmaz).
    // belge_kilit: mal kabul / rafa kaldırma / gelen transfer belgesini ekranında tutan terminal (arayüz koruması; işlemi
    // reddetmez). durum ACILDI: yönetici kilidi açtı, tutan terminal bir sonraki nabızda öğrenir; satır silinmez ki öğrenebilsin.
    db.exec(`
      ALTER TABLE transfer_line ADD COLUMN otomatik INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE transfer ADD COLUMN kismi INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE belge_kilit(
        belge_id TEXT PRIMARY KEY,
        tur TEXT NOT NULL,
        belge_no TEXT,
        user TEXT,
        device TEXT,
        token TEXT NOT NULL,
        durum TEXT NOT NULL DEFAULT 'ACIK',
        alindi_at INTEGER NOT NULL,
        nabiz_at INTEGER NOT NULL
      );
    `);
    set('surum', '7');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 8) {
    // 8: kullanıcı yetkisi (bkz. yetki.js). Göçte herkes tam yetkili kalır ('*' = hepsi): izin listesi ve çalışabileceği depolar.
    // op.code: reddedilen işlemin nedeni (YETKI); terminal buna göre ana verisini silmez.
    // transfer.firma_donem: Vega fişinin yazıldığı firma/dönem öneki (geri almada aynı tabloya gidilsin);
    // geri_*: yönetici fişi Vega'dan geri aldı (durum GERI), kim, ne zaman, neden.
    db.exec(`
      ALTER TABLE app_user ADD COLUMN role TEXT NOT NULL DEFAULT 'tam';
      ALTER TABLE app_user ADD COLUMN perms TEXT NOT NULL DEFAULT '*';
      ALTER TABLE app_user ADD COLUMN depots TEXT NOT NULL DEFAULT '*';
      ALTER TABLE op ADD COLUMN code TEXT;
      ALTER TABLE transfer ADD COLUMN firma_donem TEXT;
      ALTER TABLE transfer ADD COLUMN geri_at INTEGER;
      ALTER TABLE transfer ADD COLUMN geri_user TEXT;
      ALTER TABLE transfer ADD COLUMN geri_not TEXT;
    `);
    set('surum', '8');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 9) {
    // 9: yönetici terminalden yapılan rafa kaldırmayı geri aldı (hareket satırı bir kez geri alınır): kim, ne zaman, neden.
    db.exec(`
      ALTER TABLE movement ADD COLUMN geri_at INTEGER;
      ALTER TABLE movement ADD COLUMN geri_user TEXT;
      ALTER TABLE movement ADD COLUMN geri_not TEXT;
    `);
    set('surum', '9');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 10) {
    // 10: sanal bekleme deposu (bekleme.js). Grup içi 37 belgesinden rafa kaldırılan miktar açık fatura satırına yazılır;
    // hangi satıra ne kadar yazıldığı burada durur ki rafa kaldırma geri alınınca fatura satırı da geri dönsün.
    db.exec(`
      CREATE TABLE bekleme_mahsup(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kaynak_line TEXT NOT NULL,
        hedef_line TEXT NOT NULL,
        product_id TEXT NOT NULL,
        qty REAL NOT NULL,
        at INTEGER NOT NULL
      );
      CREATE INDEX ix_bekleme_mahsup ON bekleme_mahsup(kaynak_line);
    `);
    set('surum', '10');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 11) {
    // 11: kullanıcının raf sınırı (bkz. yetki.js): '*' = tüm raflar, yoksa kapsam.js önekleri ("TK*"). Göçte herkesin bütün rafları açık kalır.
    db.exec(`ALTER TABLE app_user ADD COLUMN shelves TEXT NOT NULL DEFAULT '*';`);
    set('surum', '11');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 12) {
    // 12: kabulü bitirilen gönderimin kapanıştaki satır miktarları. Vega'da belgeye sonradan eklenen satır ya da artan miktar
    // (kapanıştan fazlası) terminallerde yeniden açık görünür; yoksa kapatılan belgenin sonradan eklenen malı kaybolurdu.
    db.exec(`
      CREATE TABLE transfer_kapali_satir(
        sevk_ind INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        sent REAL NOT NULL,
        PRIMARY KEY(sevk_ind, product_id)
      );
    `);
    set('surum', '12');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 13) {
    // 13: kabulde belgeden fazla gelen mal (okutulan > gönderilen). Yönetici onaylayana kadar bekler; onaylanınca alan depoya
    // rafa kaldırılacak belge olarak eklenir (transfer kind='FAZLA'), reddedilirse yalnız kayıt kalır. Vega'ya hiçbir şey yazılmaz.
    db.exec(`
      CREATE TABLE transfer_fazla(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transfer_id TEXT NOT NULL,
        sevk_ind INTEGER NOT NULL,
        sevk_no TEXT,
        from_depo INTEGER NOT NULL,
        to_depo INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        sent REAL NOT NULL,
        qty REAL NOT NULL,
        user TEXT,
        device TEXT,
        created_at INTEGER NOT NULL,
        durum TEXT NOT NULL DEFAULT 'BEKLIYOR',
        karar_at INTEGER,
        karar_user TEXT,
        karar_not TEXT,
        onay_transfer_id TEXT
      );
      CREATE INDEX ix_transfer_fazla_durum ON transfer_fazla(durum);
    `);
    set('surum', '13');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 14) {
    // 14: yöneticinin reddettiği (eksik/fazla çıkan) kabulün terminale döndüğü gönderimdeki not ("kaç olmalıydı?").
    // Gönderimin kabulü yeniden yapılınca silinir.
    db.exec(`
      CREATE TABLE transfer_not(
        sevk_ind INTEGER PRIMARY KEY,
        note TEXT NOT NULL,
        user TEXT,
        at INTEGER NOT NULL
      );
    `);
    set('surum', '14');
  }
  if (Number(get("SELECT value FROM meta WHERE key='surum'")?.value) < 15) {
    // 15: canlı sayım (satış ve rafa kaldırma sürerken sayım).
    // movement.fiili_ts: hareketin terminalde yapıldığı an, sunucu saatiyle (terminal saat farkı düzeltilmiş). ts sunucuya
    //   işlendiği an; çevrimdışı kalan terminalin işi geç gelir. Sayım "sayıldıktan sonra rafa ne oldu" sorusunu buna göre sorar.
    // count_line.ref_ts: ürünün o rafta son okutulduğu an (okutulmayan ürün için rafın açıldığı an); hareket_sonra o andan
    //   sonra rafa yapılan net hareket (sayılana eklendi), hareket_arada raf açılışı ile o an arasındaki (bilgi).
    // count_urun: ürün başına sayım sırasındaki Vega farkının dondurulmuş hali (onayda bu yazılır; onay anındaki Vega'ya bakılmaz).
    // vega_filigran: her Vega okumasında depo envanterinin en büyük IND'i; "şu saatte Vega'da şu kayda kadar vardı".
    const tabloVar = (t) => Boolean(get("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", t));
    if (tabloVar('movement')) {
      db.exec(`
        ALTER TABLE movement ADD COLUMN fiili_ts INTEGER;
        UPDATE movement SET fiili_ts = ts;
        CREATE INDEX ix_movement_fiili ON movement(depo, product_id, fiili_ts);
      `);
    }
    if (tabloVar('count_line')) {
      db.exec(`
        ALTER TABLE count_line ADD COLUMN ref_ts INTEGER;
        ALTER TABLE count_line ADD COLUMN hareket_sonra REAL NOT NULL DEFAULT 0;
        ALTER TABLE count_line ADD COLUMN hareket_arada REAL NOT NULL DEFAULT 0;
      `);
    }
    db.exec(`
      CREATE TABLE count_urun(
        session_id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        ilk_ts INTEGER NOT NULL,
        son_ts INTEGER NOT NULL,
        gonderim_at INTEGER NOT NULL,
        zamanli INTEGER NOT NULL DEFAULT 1,
        durum TEXT NOT NULL DEFAULT 'BEKLIYOR',
        fark REAL,
        q REAL,
        duzeltme REAL,
        belirsiz REAL,
        detay TEXT,
        dondu_at INTEGER,
        PRIMARY KEY(session_id, product_id)
      );
      CREATE TABLE vega_filigran(
        at INTEGER PRIMARY KEY,
        ind INTEGER NOT NULL
      );
    `);
    set('surum', '15');
  }
  if (v < 16) {
    // Ana veri artımlı kurulurken bir ürünün raf adresleri ürün kimliğiyle okunur (depo.js aynaUrun).
    db.exec('CREATE INDEX IF NOT EXISTS ix_home_product ON product_home(product_id);');
    set('surum', '16');
  }
  if (v < 17) {
    // v3 sipariş hazırlama (docs/v3-tasarim.md 4.3 ve 6): kaynaktan (Vega) okunan açık siparişin yerel kopyası, toplama
    // kayıtları ve kaynağa yazılan fiş/fatura. Sipariş kaynakta değişebilir; yerel kayıt hazırlama durumunu ve toplananı taşır.
    // durum: bekliyor, hazirlaniyor, hazir, islendi (kaynağa yazıldı), iptal.
    db.exec(`
      CREATE TABLE siparis(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kaynak TEXT NOT NULL DEFAULT 'vega',
        kaynak_ref TEXT NOT NULL,
        firma_donem TEXT,
        no TEXT NOT NULL DEFAULT '',
        cari TEXT NOT NULL DEFAULT '',
        cari_kod TEXT,
        tarih INTEGER,
        depo INTEGER NOT NULL,
        durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK(durum IN ('bekliyor','hazirlaniyor','hazir','islendi','iptal')),
        hazirlayan TEXT,
        kilit_at INTEGER,
        kilit_cihaz TEXT,
        aciklama TEXT NOT NULL DEFAULT '',
        olusma_at INTEGER NOT NULL,
        guncelleme_at INTEGER NOT NULL,
        hazir_at INTEGER,
        islendi_at INTEGER,
        iptal_at INTEGER,
        UNIQUE(kaynak, kaynak_ref)
      );
      CREATE INDEX ix_siparis_durum ON siparis(durum, depo);
      CREATE TABLE siparis_satir(
        siparis_id INTEGER NOT NULL REFERENCES siparis(id) ON DELETE CASCADE,
        sira INTEGER NOT NULL,
        kaynak_satir TEXT,
        product_id TEXT NOT NULL,
        istenen REAL NOT NULL,
        kalan REAL NOT NULL,
        toplanan REAL NOT NULL DEFAULT 0,
        eksik_karar TEXT NOT NULL DEFAULT '' CHECK(eksik_karar IN ('','kapat','beklet')),
        PRIMARY KEY(siparis_id, sira)
      );
      CREATE INDEX ix_siparis_satir_urun ON siparis_satir(product_id);
      CREATE TABLE siparis_toplama(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        siparis_id INTEGER NOT NULL REFERENCES siparis(id) ON DELETE CASCADE,
        sira INTEGER NOT NULL,
        product_id TEXT NOT NULL,
        shelf TEXT NOT NULL,
        adet REAL NOT NULL,
        ts INTEGER NOT NULL,
        fiili_ts INTEGER,
        user TEXT,
        device TEXT,
        op_id TEXT,
        movement_id INTEGER,
        geri_at INTEGER,
        geri_user TEXT
      );
      CREATE INDEX ix_siparis_toplama_siparis ON siparis_toplama(siparis_id, sira);
      CREATE TABLE siparis_cikti(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        siparis_id INTEGER NOT NULL REFERENCES siparis(id) ON DELETE CASCADE,
        tur TEXT NOT NULL CHECK(tur IN ('hazirlama','cikis','fatura')),
        hedef_ref TEXT,
        hedef_no TEXT,
        firma_donem TEXT,
        user TEXT,
        at INTEGER NOT NULL,
        ayrinti TEXT,
        geri_at INTEGER,
        geri_user TEXT,
        geri_not TEXT
      );
      CREATE INDEX ix_siparis_cikti_siparis ON siparis_cikti(siparis_id);
    `);
    set('surum', '17');
  }
  if (v < 18) {
    // Aşama 5, ilk dilim (2026-12-18): satıra kaynaktaki ad, kod ve birim (ürün terminal ana verisinde olmayabilir: pasif,
    // kapsam dışı); siparişe "kaynakta kapandı" işareti (Vega'da başkası sevk etti ya da iptal etti, ama burada toplanmış mal var).
    // raf_uyari: sipariş toplamada "Rafta bulamadım" (B8) ve benzeri; raf sayıma işaretlenir, Vega'ya bir şey yazılmaz.
    db.exec(`
      ALTER TABLE siparis_satir ADD COLUMN ad TEXT NOT NULL DEFAULT '';
      ALTER TABLE siparis_satir ADD COLUMN kod TEXT NOT NULL DEFAULT '';
      ALTER TABLE siparis_satir ADD COLUMN birim TEXT NOT NULL DEFAULT '';
      ALTER TABLE siparis ADD COLUMN kaynak_kapandi_at INTEGER;
      ALTER TABLE siparis ADD COLUMN kaynak_ind INTEGER;
      CREATE TABLE IF NOT EXISTS raf_uyari(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        depo INTEGER NOT NULL,
        shelf TEXT NOT NULL,
        product_id TEXT NOT NULL,
        neden TEXT NOT NULL,
        ref TEXT,
        user TEXT,
        device TEXT,
        op_id TEXT,
        at INTEGER NOT NULL,
        cozum_at INTEGER,
        cozum_user TEXT
      );
      CREATE INDEX IF NOT EXISTS ix_raf_uyari_acik ON raf_uyari(cozum_at, depo, shelf);
    `);
    set('surum', '18');
  }
  if (v < 19) {
    // 2026-12-18 gözden geçirme: toplanıp Vega'da henüz sevk edilmemiş mal ("sevk bekleyen") raftan düşmüş ama Vega stokunda duruyor.
    // Sayım bunu fark sanıp Vega'dan çıkarırsa fatura kesilince mal ikinci kez düşer (bekleme deposu çift sayımının benzeri).
    // Vega'da sevk edilen kısım toplanandan düşülür (`toplanan` = toplanmış ve henüz sevk edilmemiş); `sevk_edilen` toplamdan
    // sevk edilen, `sevk_at` son sevkin görüldüğü an (sayım sırasında sevk edilen ürün "Elle bak" olur).
    db.exec(`
      ALTER TABLE siparis_satir ADD COLUMN sevk_edilen REAL NOT NULL DEFAULT 0;
      ALTER TABLE siparis_satir ADD COLUMN sevk_at INTEGER;
    `);
    set('surum', '19');
  }
  // "Tek rafa düşürülecek" listesi (tekraf.js). Şema sürüm sayacına bağlı DEĞİL: v3 hattı 17+ sürümlerini başka tablolara
  // ayırdı; burada sayaç artırılsaydı v3'e geçişte onun tabloları yaratılmazdı. IF NOT EXISTS her açılışta güvenlidir.
  db.exec(`CREATE TABLE IF NOT EXISTS tek_raf(
    product_id TEXT PRIMARY KEY,
    depo INTEGER NOT NULL,
    added_at INTEGER NOT NULL,
    added_by TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    skip_at INTEGER,
    skip_by TEXT NOT NULL DEFAULT '',
    skip_device TEXT NOT NULL DEFAULT '',
    skip_reason TEXT NOT NULL DEFAULT ''
  )`);
  // Siparişi terminale yönetici gönderir (ayar siparis.secimli, 2027-01-02 Ortaş): dolu = bu an terminale gönderildi. Şema sürümüne
  // bağlı değil (tek_raf ile aynı gerekçe).
  if (!db.prepare('PRAGMA table_info(siparis)').all().some((c) => c.name === 'terminale_at')) {
    db.exec('ALTER TABLE siparis ADD COLUMN terminale_at INTEGER');
  }
  // 1: sipariş notundaki kelimeyle (ayar siparis.notKelime) kendiliğinden gönderildi. Bir kez işlenir: yönetici geri çekerse sonraki
  // okumada yeniden gitmez.
  if (!db.prepare('PRAGMA table_info(siparis)').all().some((c) => c.name === 'terminale_not')) {
    db.exec('ALTER TABLE siparis ADD COLUMN terminale_not INTEGER NOT NULL DEFAULT 0');
  }
  // Ürün bazlı sayım (2026-12-20): sayım yalnız bu ürünleri kapsar; satır yoksa sayım bütün ürünleri kapsar. Şema sürümüne bağlı
  // değil (tek_raf ile aynı gerekçe).
  db.exec(`CREATE TABLE IF NOT EXISTS count_product(
    session_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    PRIMARY KEY(session_id, product_id)
  )`);
  // Ürünün bu sayımda sayılacağı raflar (virgüllü): terminal ürünleri raf adresi sırasıyla dizer (İsmail, 2026-12-31). Sıfır sayılmış
  // raf stokta görünmez, terminal onu başka yerden bilemez. Boşsa terminal kendi raf stokuna bakar.
  if (!db.prepare('PRAGMA table_info(count_product)').all().some((c) => c.name === 'shelves')) {
    db.exec("ALTER TABLE count_product ADD COLUMN shelves TEXT NOT NULL DEFAULT ''");
  }
  // Personel bazlı sayım (2026-12-24): sayım yalnız bu kullanıcıların terminalinde görünür; satır yoksa herkese açıktır. `bitti_at`:
  // kullanıcının terminalden "bitirdim" dediği an; hepsi bitirince sayım kendiliğinden kapanır (onay bekler).
  db.exec(`CREATE TABLE IF NOT EXISTS count_user(
    session_id TEXT NOT NULL,
    username TEXT NOT NULL,
    bitti_at INTEGER,
    PRIMARY KEY(session_id, username)
  )`);
  // Yeniden sayım (2026-12-21): biten bir sayımdan seçilen ürünler yeni bir sayım olarak terminale verilir; `kaynak` o sayımın kimliği
  // (boş = elle açılmış sayım). Şema sürümüne bağlı değil (tek_raf ile aynı gerekçe).
  const sayimSutunlar = new Set(db.prepare('PRAGMA table_info(count_session)').all().map((c) => c.name));
  if (!sayimSutunlar.has('kaynak')) db.exec("ALTER TABLE count_session ADD COLUMN kaynak TEXT NOT NULL DEFAULT ''");
  // Birleştir ekranından açılan yeniden sayımın (2026-12-25, İsmail) birden çok kaynağı vardır: hepsi burada, `count_session.kaynak` ilkidir.
  // Tek kaynaklı yeniden sayımda satır yoktur. Okuyan: depo.sayimKaynaklari.
  db.exec(`CREATE TABLE IF NOT EXISTS count_kaynak(
    session_id TEXT NOT NULL,
    kaynak TEXT NOT NULL,
    PRIMARY KEY(session_id, kaynak)
  )`);
  // Satır kararı (2026-12-21, İsmail): sayım ekranında ürün başına verilen karar. KABUL: sayım doğru kabul edildi ("sayıldı" notu);
  // DUZELTME: Vega stoku sayılana çekildi (fiş `belge`de, geri alınabilsin diye). `sayilan` karar anındaki sayılan toplam: ürün sonradan
  // yeniden sayılıp toplam değişirse karar geçersiz olur. "Sayıma gönder" kararı burada tutulmaz (count_session.kaynak'tan bulunur).
  db.exec(`CREATE TABLE IF NOT EXISTS count_karar(
    session_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    karar TEXT NOT NULL,
    sayilan REAL NOT NULL DEFAULT 0,
    fark REAL NOT NULL DEFAULT 0,
    belge TEXT,
    note TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL,
    kullanici TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(session_id, product_id)
  )`);
  // Birleşik düzeltme (2026-12-25, İsmail: "parça parça sayıyoruz, sonuçları birleştirip değerlendirsek"): birden çok sayımın ürünleri tek
  // fişle düzeltilir. Fiş kimseye ait olmadığından burada durur; katılan sayımların count_karar satırı `birlesim` ile buraya bağlanır.
  // `eski`: yerine geçilen kararlar (geri alınınca döner). `geri_at` dolu = fiş Vega'dan silindi.
  db.exec(`CREATE TABLE IF NOT EXISTS sayim_birlesim(
    id TEXT PRIMARY KEY,
    no TEXT NOT NULL,
    depo INTEGER NOT NULL,
    sayimlar TEXT NOT NULL,
    urunler TEXT NOT NULL,
    belge TEXT,
    eski TEXT NOT NULL DEFAULT '[]',
    at INTEGER NOT NULL,
    kullanici TEXT NOT NULL DEFAULT '',
    geri_at INTEGER
  )`);
  // Sayım dönemi (2027-01-02, Ortaş): bkz. sayimdonem.js. `bit` boş = açık dönem. Sayım hangi yoldan açılırsa açılsın (yönetici, terminal,
  // geç gelen) döneme tarihiyle girer; bu yüzden ekleyen yerlerde değil tetikleyicidedir.
  db.exec(`CREATE TABLE IF NOT EXISTS sayim_donem(
    id TEXT PRIMARY KEY,
    ad TEXT NOT NULL,
    depo INTEGER NOT NULL,
    bas INTEGER NOT NULL,
    bit INTEGER,
    at INTEGER NOT NULL,
    kullanici TEXT NOT NULL DEFAULT ''
  )`);
  if (!sayimSutunlar.has('donem')) db.exec("ALTER TABLE count_session ADD COLUMN donem TEXT NOT NULL DEFAULT ''");
  db.exec(`CREATE TRIGGER IF NOT EXISTS count_session_donem AFTER INSERT ON count_session WHEN NEW.donem='' BEGIN
    UPDATE count_session SET donem=COALESCE((SELECT id FROM sayim_donem WHERE depo=NEW.depo AND bas<=NEW.created_at AND (bit IS NULL OR bit>NEW.created_at) ORDER BY bas DESC LIMIT 1), '')
    WHERE id=NEW.id;
  END`);
  // Silinen sayımlardan kalan iz (sayimsil.js): Vega'da duran fişleri ve terminalde bekleyen gönderimi için sayım numarası.
  db.exec(`CREATE TABLE IF NOT EXISTS silinen_fis(
    firma_donem TEXT NOT NULL,
    tip INTEGER NOT NULL,
    ind INTEGER NOT NULL,
    belge_no TEXT NOT NULL DEFAULT '',
    kaynak TEXT NOT NULL DEFAULT '',
    at INTEGER NOT NULL,
    PRIMARY KEY(firma_donem, tip, ind)
  )`);
  db.exec('CREATE TABLE IF NOT EXISTS silinen_sayim(id TEXT PRIMARY KEY, no TEXT NOT NULL, at INTEGER NOT NULL)');
  const kararSutunlar = new Set(db.prepare('PRAGMA table_info(count_karar)').all().map((c) => c.name));
  if (!kararSutunlar.has('birlesim')) db.exec("ALTER TABLE count_karar ADD COLUMN birlesim TEXT NOT NULL DEFAULT ''");
  // "Tekilleştirilemiyor" sütunları tablonun ilk halinde yoktu (geliştirme sırasında açılmış veritabanları için eklenir).
  const tekRafSutunlar = new Set(db.prepare('PRAGMA table_info(tek_raf)').all().map((c) => c.name));
  for (const [ad, tanim] of [['skip_at', 'INTEGER'], ['skip_by', "TEXT NOT NULL DEFAULT ''"], ['skip_device', "TEXT NOT NULL DEFAULT ''"], ['skip_reason', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!tekRafSutunlar.has(ad)) db.exec(`ALTER TABLE tek_raf ADD COLUMN ${ad} ${tanim}`);
  }
}

// Hazırlanmış sorgular saklanır: aynı sorgu (terminal isteği başına onlarca kez) her seferinde yeniden derlenmez.
// Metnine değer gömülmüş (IN listeli) sorgular birikirse önbellek boşaltılır.
const hazirlar = new Map();
function hazir(sql) {
  let s = hazirlar.get(sql);
  if (!s) {
    if (hazirlar.size >= 500) hazirlar.clear();
    s = db.prepare(sql);
    hazirlar.set(sql, s);
  }
  return s;
}

function get(sql, ...args) {
  return hazir(sql).get(...args);
}

function all(sql, ...args) {
  return hazir(sql).all(...args);
}

function run(sql, ...args) {
  return hazir(sql).run(...args);
}

function set(key, value) {
  run('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
}

function meta(key, def = null) {
  const r = get('SELECT value FROM meta WHERE key=?', key);
  return r ? r.value : def;
}

/** fn içindeki her şey tek işlemde; hata olursa geri alınır. İç içe çağrılabilir. */
let derinlik = 0;
function tx(fn) {
  if (derinlik > 0) return fn();
  derinlik++;
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  } finally {
    derinlik--;
  }
}

/** Çalışan veritabanının tutarlı kopyası. */
function backup(hedef) {
  fs.mkdirSync(path.dirname(hedef), { recursive: true });
  if (fs.existsSync(hedef)) fs.unlinkSync(hedef);
  db.exec(`VACUUM INTO '${hedef.replace(/'/g, "''")}'`);
}

function close() {
  hazirlar.clear();
  if (db) db.close();
  db = null;
}

// Veritabanı her açıldığında artar (yedekten dönüş): bellekteki türetilmiş veriler (ana veri aynaları) bununla geçersizleşir.
let acilisNo = 0;

/**
 * Programda kaynağa bağlı kayıt var mı (raf, raftaki stok, hareket, işlem, sayım, transfer, sipariş). Veri kaynağı değişimi
 * buna bakar: bu kayıtlar ürün ve belge kimliklerini taşır, kaynak değişince yanlış ürüne bağlanırdı.
 */
const KAYNAGA_BAGLI = ['shelf', 'location', 'movement', 'op', 'count_session', 'transfer', 'siparis'];
function kayitVar() {
  return KAYNAGA_BAGLI.some((t) => Boolean(get(`SELECT 1 AS x FROM ${t} LIMIT 1`)));
}

module.exports = { open, get, all, run, tx, set, meta, backup, close, kayitVar, file: () => dosya, degisenAl, tabloSayaci, acilis: () => acilisNo, txIcinde: () => derinlik > 0 };
