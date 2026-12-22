# Karlı Geçit: Offroad

Karlı ve çamurlu bir dağda 4x4 sürüşü. Tarayıcıda çalışan 3D oyun: Three.js, Rapier fizik motoru
(`DynamicRayCastVehicleController`), TypeScript ve Vite. Arazi, ağaçlar, araç, çamur, ses ve gökyüzü
tamamen kodla üretilir; dış dosya gerekmez. Araç özgün bir kutu gövdeli 4x4'tür.

## Kurulum

Node.js 22 veya üstü gerekir (testler `.ts` dosyalarını doğrudan çalıştırır).

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # tür denetimi + üretim paketi (dist/)
npm run preview    # üretim paketini yerelde aç
```

Ses, tarayıcı kuralı gereği ilk tıklamadan sonra başlar.

## Kontroller

| Tuş | İşlev |
|---|---|
| W / S veya ↑ / ↓ | Gaz / fren ve geri |
| A / D veya ← / → | Direksiyon |
| Boşluk | El freni |
| C | Kamera (dış takip / sürücü koltuğu) |
| Fare | Etrafa bak |
| V / F | Silecek / cam suyu |
| E | Yüzünü eldivenle sil |
| G | Yan camı aç / kapat |
| Q | 4H / 4L |
| X | Diferansiyel kilidi |
| L | Farlar |
| R | Aracı düzelt |
| Esc | Duraklat ve ayarlar |
| F3 | Performans paneli (FPS, CPU süresi, draw call, parçacık) |

**Gamepad (standart düzen):** RT/LT gaz ve fren (analog), sol çubuk direksiyon, sağ çubuk bakış,
A el freni, Y kamera, X silecek, B yüz silme, LB 4H/4L, RB diferansiyel kilidi, yön tuşları: ↑ far,
↓ yan cam, → cam suyu. Back aracı düzeltir, Start duraklatır. Destekleyen kollarda darbe ve çamur titreşimi var.

**Tablet (dokunmatik):** Dokunmatik ekranda kontroller kendiliğinden açılır (`?touch` adres
parametresiyle masaüstünde de denenebilir).
- **Sol joystick:** Parmağın değdiği yerde açılır. Sağa/sola direksiyon, ileri itince gaz, geri çekince fren ve geri vites.
- **Sağ alt:** GAZ, FREN ve EL FRENİ.
- **Ekranın boş yeri:** Parmağını sürükleyerek etrafa bakarsın.
- **Üst sıra:** Durdur, kamera, silecek, cam suyu, yüzü sil, yan cam, far, 4H/4L, kilit, düzelt ve tam ekran.
- **Titreşim:** Android'de sert darbelerde kısa titreşim olur.

## Modlar

- **Serbest sürüş:** Varsayılan mod; dağda istediğin yere git.
- **Parkur:** 3 saniyelik geri sayım, sırayla geçilen 8 kontrol noktası ve başlangıç/bitiş kapısı.
  En iyi derece tarayıcıda (`localStorage`) saklanır.

## Ayarlar (Esc menüsü)

Grafik kalitesi (Düşük / Orta / Yüksek), ses düzeyi, fare hassasiyeti, kamera sarsıntısı ve
"Yüz efektini azalt". Ayarlar `localStorage` içinde saklanır.

| Kalite | Çözünürlük (en fazla) | Kenar yumuşatma | Ortam gölgelemesi | Bloom | Gölge haritası | Parçacık |
|---|---|---|---|---|---|---|
| Düşük | ×1,0 | FXAA | kapalı | kapalı | 1024 | %45 |
| Orta | ×1,5 | FXAA | açık | açık | 2048 | %80 |
| Yüksek | ×2,0 | 4× MSAA | açık | açık | 4096 | %100 |

FPS 3 saniye boyunca 45'in altında kalırsa oyun sırayla ortam gölgelemesini kapatır, parçacık
sayısını azaltır ve gölge çözünürlüğünü düşürür. Kalite ayarı değişince bu düşürmeler sıfırlanır.

## Ayar dosyası: `src/config.ts`

Tüm ayar değerleri tek dosyada, Türkçe açıklamalarıyla:

| Bölüm | İçerik |
|---|---|
| `PHYSICS` | Fizik adımı (sabit zaman adımı), kare başına en fazla adım |
| `TERRAIN` | Harita boyutu (1024 m), hücre sayısı, yüzey haritası çözünürlüğü, tohum |
| `VEHICLE` | Kütle, gövde kutuları, tekerlek yarıçapı, süspansiyon sertliği/sönümü, direksiyon açıları |
| `DRIVETRAIN` | Tork eğrisi, vites oranları, 4H/4L, rölanti ve kırmızı bölge devri |
| `SURFACE` | Zemin başına tutunma, yuvarlanma direnci, batma, kazma ve sıçrama miktarı |
| `TRACKS` | Tekerlek izi haritalarının boyutu ve çözünürlüğü |
| `VEGETATION` | Ağaç aralığı, çizim parçası boyutu, ayrıntı düzeyi (LOD) ve çizim mesafeleri |
| `ATMOSPHERE` | Güneş açısı ve rengi, gökyüzü renkleri, sis, gölge alanı, pozlama |
| `WEATHER` | Hafif kar → tipi → dinme döngüsünün zamanlaması, rüzgâr |
| `CAMERA` | Takip kamerasının mesafesi, yüksekliği, FOV aralığı, yay katsayıları, fare hassasiyeti |
| `AUDIO` | Ana ses, iç mekân filtre frekansları, motor/zemin/rüzgâr seviyeleri, darbe eşikleri |
| `QUALITY` | Düşük/Orta/Yüksek kademelerinin değerleri (yukarıdaki tablo) |
| `POST` | Ortam gölgelemesi yarıçapı ve gücü, bloom, vignette, grain, hareket bulanıklığının başladığı hız |
| `PERF` | Otomatik kalite düşürme eşiği (45 FPS) ve süresi (3 sn) |

## Klasör yapısı

```
src/
  core/      başlatma, girdi (klavye/fare/gamepad), fizik simülasyonu, parkur modu
  world/     yükseklik haritası, yüzey haritası, arazi shader'ı, bitki örtüsü, gökyüzü, hava, kapılar
  vehicle/   araç fiziği ve aktarma organları, dış model, iç mekân (göstergeler, ayna, eller)
  camera/    takip kamerası, sürücü kamerası ve geçiş, fizik tabanlı sarsıntı
  effects/   tekerlek izleri, çamur parçacıkları, ön cam kiri ve silecekler, yüz katmanı,
             gövde kiri, görüntü işleme
  audio/     prosedürel Web Audio ses motoru
  ui/        HUD, menü, ayarlar, performans paneli
tests/       başsız fizik ve yüzey testleri
```

## Testler

```bash
npm run test:physics    # 5 dakikalık sürüşte NaN/zeminden düşme yok, süspansiyon, yatış, 0-100, fren
npm run test:surfaces   # buz/çamur/kaya farkı, 4L tırmanma, diferansiyel kilidi
```
