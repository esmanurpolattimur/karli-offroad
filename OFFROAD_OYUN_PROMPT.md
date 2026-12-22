# Karlı 3D Offroad Sürüş Oyunu: Yapım Talimatı

> **Kullanım:** Bu dosyayı boş bir proje klasörüne koy ve Claude Code'a şunu yaz:
> `OFFROAD_OYUN_PROMPT.md dosyasını baştan sona oku. Aşama 1'den başla, her aşamanın kabul kriterlerini test edip geçmeden sonrakine ilerleme.`
> Sohbet ekranında kullanacaksan dosyanın tamamını yapıştır ve en sondaki "Tek dosya modu" notunu da uygula.

---

## 1. Görev

Tarayıcıda oynanan, gerçekçi hissettiren bir 3D offroad araç sürme oyunu yap. Oyun karlı, çamurlu bir dağ ortamında geçsin. 3. şahıs ve 1. şahıs sürüş modu olsun. Çamur ve kar, ön cama ve oyuncunun yüzüne gerçekten sıçrıyormuş gibi hissettirsin.

Sen kıdemli bir oyun geliştiricisi ve grafik programcısısın. Demo değil, açılır açılmaz oynanabilen bitmiş bir oyun teslim et.

**Öncelik sırası (çakışma olursa üstteki kazanır):**

1. Sürüş hissi: ağırlık, süspansiyon, patinaj
2. Çamur ve kar sıçraması: cam, yüz, gövde
3. Görsel atmosfer: ışık, sis, kar
4. Ses
5. Arayüz ve ek özellikler

## 2. Teknoloji

- Vite + TypeScript + Three.js (güncel kararlı sürüm, `WebGLRenderer`)
- Fizik: `@dimforge/rapier3d-compat`, araç için `DynamicRayCastVehicleController`
- Post-processing: `postprocessing` paketi veya Three.js `EffectComposer` (ikisini karıştırma)
- Ses: Web Audio API, prosedürel sentez
- Harici model veya doku zorunlu olmasın. Araç, ağaç, kaya ve dokuları kodla üret. Dosya eklenirse yalnızca CC0 lisanslı olsun ve kaynağı README'ye yazılsın.
- Gerçek marka, logo veya birebir gerçek araç tasarımı kullanma. Özgün, köşeli bir 4x4 tasarla.

```
src/
  main.ts            başlatma ve oyun döngüsü
  core/              input, zamanlayıcı, kalite ayarları
  world/             arazi, yüzey haritası, bitki örtüsü, hava, gökyüzü
  vehicle/           fizik, model, iç mekân, aktarma organları
  camera/            1. şahıs, 3. şahıs, sarsıntı
  effects/           parçacık, cam çamuru, yüz çamuru, tekerlek izi
  audio/             motor, zemin, rüzgâr, sıçrama
  ui/                HUD, menü, ayarlar
```

Tüm ayar sayıları tek bir `config.ts` içinde dursun.

## 3. Sürüş fiziği

Fizik sabit 60 Hz adımla çalışsın, render konumu iki adım arasında interpolate edilsin.

**Başlangıç değerleri (test ederek ayarla):**

| Parametre | Değer |
|---|---|
| Kütle | 1900 kg |
| Ağırlık merkezi | Geometrik merkezin 0,35 m altında |
| Tekerlek yarıçapı | 0,42 m |
| Süspansiyon dinlenme boyu / hareket | 0,45 m / ±0,25 m |
| Maks. direksiyon açısı | Düşük hızda 35°, 80 km/s'te 10° |
| Azami hız | Asfaltsız sert zeminde yaklaşık 110 km/s |

**Davranış:**

- Gaz, fren ve direksiyon anında değil yumuşak geçişle uygulansın.
- Frende burun dalsın, gazda arka çöksün, virajda gövde yatsın.
- Motor devri, tork eğrisi ve otomatik vites olsun. Vites geçişinde kısa tork kesintisi hissedilsin.
- 4H, 4L ve diferansiyel kilidi olsun. 4L daha yavaş ama daha güçlü tırmansın.
- Tekerlek dönüşü araç hızından bağımsız hesaplansın ki patinaj gerçekten görünsün.
- Araç takla atabilsin. `R` tuşu aracı bulunduğu yere düz olarak bıraksın.

**Yüzey tipleri:** Her tekerlek kendi altındaki yüzeyi ayrı okusun.

| Yüzey | Tutunma | Yuvarlanma direnci | Batma | Sıçrama |
|---|---|---|---|---|
| Sıkışmış kar | 0,55 | Düşük | 2 cm | Az, beyaz toz |
| Derin kar | 0,40 | Yüksek | 20 cm | Bol kar bulutu |
| Çamur | 0,35 | Çok yüksek | 15 cm | Yoğun kahverengi topak |
| Buz | 0,12 | Çok düşük | 0 | Yok |
| Kaya / çakıl | 0,85 | Düşük | 0 | Küçük taş |
| Sığ su | 0,45 | Orta | 10 cm | Su perdesi |

Çamurda sürekli tam gaz vermek tekeri daha çok batırsın. Oyuncu gazı kontrollü verince kurtulsun.

## 4. Dünya

- Yaklaşık 1 x 1 km heightmap arazi: karlı dağlar, orman, donmuş göl, dere geçişi, kayalık tırmanış.
- Görsel arazi ile fizik heightfield aynı yükseklik verisini kullansın.
- Haritayı dolaşan belirgin bir offroad parkuru olsun. Parkurda karın eriyip çamura döndüğü bölümler sık bulunsun.
- Başlangıç noktasından sonraki ilk 15 saniyede bir çamur birikintisi olsun ki oyunun ana özelliği hemen görülsün.
- Kar shader'ı: eğime göre kaya/kar karışımı, ince parıltı, mavimsi gölgeler.
- Çamur shader'ı: ıslak görünüm, düşük roughness, su birikintilerinde gökyüzü yansıması.
- Karla kaplı çamlar, kayalar ve çalılar `InstancedMesh` ile çizilsin. Büyük ağaç ve kayaların çarpışması olsun.
- Tekerlek izleri kalıcı olsun: araç çevresinde kaydırılan bir render target'a yaz, arazi shader'ında hem çökme hem renk değişimi için kullan.
- Işık: alçak kış güneşi, soğuk ortam ışığı, cascaded veya aracı takip eden gölge haritası.
- Hava: rüzgârla savrulan kar, mesafe sisi, zamanla hafif yağıştan tipiye geçiş.

## 5. Kameralar

`C` tuşu modlar arasında 0,4 saniyelik yumuşak geçiş yapsın.

**3. şahıs:** Aracı yay-sönüm sistemiyle takip etsin. Hızlandıkça hafif uzaklaşsın, FOV 60'tan 72'ye çıksın. Arazinin veya ağacın içine girmesin. Fareyle etrafa bakılabilsin.

**1. şahıs:** Kamera sürücünün göz hizasında olsun.

- Ayrıntılı iç mekân: dönen direksiyon, çalışan hız ve devir göstergesi, torpido, A direkleri, dikiz aynası, direksiyonu tutan eldivenli eller.
- Kafa hareketi araç ivmesine göre gecikmeli gelsin: frende öne, virajda yana, tümsekte aşağı.
- Fareyle bakış sınırlı olsun: yatay ±110°, dikey ±45°.
- Near plane 0,05 m civarında olsun ki iç mekân kesilmesin.

Sarsıntı rastgele titreme olmasın, süspansiyon hızından ve çarpma şiddetinden üretilsin.

## 6. Çamur ve kar sıçraması (oyunun imzası)

Bu bölüm basit bir ekran üstü PNG ile geçiştirilmemeli. Dört katman birlikte çalışsın.

### 6.1 Tekerlekten çıkan parçacıklar
- Miktar ve hız, patinaj miktarı x yüzey tipi x tekerlek hızı ile belirlensin.
- Yön tekerlek dönüşünün teğetinden gelsin, yerçekimi ve araç hızı eklensin.
- Üç tür: büyük çamur topakları, ince damlacık, sis/kar tozu.
- GPU instancing ve object pool kullan. Oyun sırasında yeni nesne oluşturma.

### 6.2 Ön cam (1. şahıs)
- Cam gerçek bir mesh olsun. Üzerindeki kiri bir render target maskesi tutsun: R = çamur kalınlığı, G = ıslaklık, B = kar.
- Sıçrama anında cama rastgele biçimli lekeler, uzamış damlalar ve çevresinde küçük noktalar eklensin. Aynı leke dokusu tekrar tekrar görünmesin.
- Shader: kalın çamur opak ve kabartmalı, ince çamur yarı saydam, su damlaları arkasını kırarak göstersin.
- Islak çamur yerçekimiyle yavaşça aşağı, yüksek hızda rüzgârla yukarı aksın. Zamanla kuruyup rengi açılsın.
- `V` silecekleri çalıştırsın. Silecek yalnızca süpürdüğü yayı temizlesin, kenarlarda çamur biriksin, ilk geçişte bulaşık iz bıraksın.
- `F` cam suyu püskürtsün ve kuru çamuru ıslatsın.

### 6.3 Yüze sıçrama
- `G` yan camı açıp kapatsın. Cam açıkken veya çok sert çamur girişinde çamur yüze gelsin.
- Yüz katmanı cam katmanından ayrı, ekrana çok yakın ve odak dışı görünsün: bulanık kenarlı büyük lekeler, ışığı kıran damlalar.
- İsabet anında aynı karede: kısa kamera irkilmesi, 0,15 saniyelik göz kırpma kararması, boğuk "şlap" sesi, 0,5 saniyelik hafif bulanıklık.
- `E` ile sürücü eldiveniyle yüzünü silsin. El ekrandan geçerken geçtiği yer temizlensin, hafif bulaşık iz kalsın.
- Görüş hiçbir zaman %60'tan fazla kapanmasın ve ekranın ortası daha çabuk açılsın.

### 6.4 Araç gövdesi ve kamera merceği (3. şahıs)
- Gövde kirlenmesi birikimli olsun: önce çamurluk ve alt kısım, sonra kapılar. Derin sudan geçince kısmen temizlensin.
- Kar kaput ve tavanda biriksin.
- 3. şahısta kamera merceğine ara sıra birkaç küçük damla düşsün, ekranı kaplamasın.

### Zamanlama
Sert çamur girişi sırası: tekerlek çarpar (0 ms), parçacıklar yükselir (0-80 ms), cama çarpar (yaklaşık 120 ms), ses ve sarsıntı cam teması ile aynı karede gelir. Bu senkron, gerçekçilik hissinin büyük kısmını oluşturur.

## 7. Ses

- Motor: devir ve yüke bağlı katmanlı sentez. İç mekânda low-pass filtreyle boğuklaşsın.
- Zemin: kar gıcırtısı, çamur vıcırtısı, çakıl, buz; yüzeye göre geçiş yapsın.
- Rüzgâr hızla artsın, yan cam açılınca belirginleşsin.
- Süspansiyon darbesi, silecek, cama çarpan çamur ve gövde çarpması ayrı ses olsun.
- Ses, tarayıcı kuralı gereği ilk tıklamadan sonra başlasın.

## 8. Görüntü işleme

ACES veya AgX tone mapping, hafif bloom, ortam gölgelemesi, çok hafif vignette ve film grain, yalnızca yüksek hızda motion blur. Efektler sahneyi bulandırmamalı. Kar patlamış düz beyaz görünmemeli, yüzey ayrıntısı okunmalı.

## 9. Kontroller ve arayüz

| Tuş | İşlev |
|---|---|
| W / S veya ↑ / ↓ | Gaz / fren ve geri |
| A / D veya ← / → | Direksiyon |
| Space | El freni |
| C | Kamera değiştir |
| V / F | Silecek / cam suyu |
| E | Yüzünü sil |
| G | Yan camı aç / kapat |
| Q | 4H / 4L |
| X | Diferansiyel kilidi |
| L | Farlar |
| R | Aracı düzelt |
| Esc | Duraklat ve ayarlar |

- Gamepad desteği olsun: analog gaz, fren ve direksiyon; varsa titreşim.
- HUD sade olsun: hız, vites, çekiş modu, küçük eğim göstergesi. 1. şahısta hız araç göstergesinden okunsun, HUD azalsın.
- Arayüz dili Türkçe olsun. Kontroller ilk açılışta kısa gösterilip kaybolsun.
- Ayarlar: grafik kalitesi (Düşük / Orta / Yüksek), ses, fare hassasiyeti, kamera sarsıntısı ve yüz efektini azaltma.

## 10. Oyun modları

- **Serbest sürüş:** Varsayılan mod.
- **Parkur:** Kontrol noktaları, süre ve en iyi derece. En iyi derece `localStorage` içinde saklansın.

## 11. Performans

- Hedef: orta seviye dizüstünde 1080p, Orta kalitede 60 FPS.
- `devicePixelRatio` en fazla 1,5 (Yüksek kalitede 2).
- Döngü içinde `new Vector3()` gibi bellek ayırma yapma.
- FPS 3 saniye boyunca 45'in altında kalırsa sırayla ortam gölgelemesi, parçacık sayısı ve gölge çözünürlüğü düşsün.
- `F3` ile FPS, draw call ve parçacık sayısını gösteren panel açılsın.

## 12. Aşamalar ve kabul kriterleri

Her aşamanın sonunda projeyi çalıştır, tarayıcıda ekran görüntüsü alıp kendin incele, konsol hatasını sıfırla, sonra ilerle.

1. **Sürüş çekirdeği:** Basit arazi ve kutu araç.
   *Kabul:* Araç titremiyor, zeminden düşmüyor, süspansiyon gözle görülüyor, 5 dakikalık sürüşte fizik bozulmuyor.
2. **Yüzeyler:** Yüzey haritası, patinaj, batma, çekiş modları.
   *Kabul:* Buz, çamur ve kaya gözü kapalı ayırt edilecek kadar farklı hissettiriyor.
3. **Dünya:** Arazi, shader'lar, bitki örtüsü, hava, tekerlek izleri.
   *Kabul:* Rastgele bir ekran görüntüsü karlı dağ atmosferini tek başına veriyor.
4. **Araç modeli ve kameralar:** Dış gövde, iç mekân, iki kamera.
   *Kabul:* Kameralar arası geçişte kesilme veya iç içe geçme yok.
5. **Çamur sistemi:** 6. bölümün tamamı.
   *Kabul:* Çamura 50 km/s ile girince cam kirleniyor, silecek sadece kendi yayını temizliyor, cam açıkken yüze çamur geliyor.
6. **Ses, arayüz, modlar.**
   *Kabul:* Oyun açıklama gerektirmeden oynanabiliyor.
7. **Cila ve optimizasyon.**
   *Kabul:* FPS hedefi ölçülerek doğrulandı, `npm run build` hatasız.

## 13. Yapma

- Placeholder, `TODO` veya "burası sonra eklenecek" bırakma.
- Çamuru tek bir sabit ekran görseliyle taklit etme.
- Aracı havada süzülen veya buzda kayan kutu gibi hissettirme.
- Çalıştırıp görmediğin bir özelliği "tamamlandı" diye raporlama.
- Bir özellik performansı bozuyorsa sessizce silme; sadeleştir ve bildir.

## 14. Teslim

- `npm install && npm run dev` ile çalışan proje
- Kurulum, kontroller ve `config.ts` ayarlarını anlatan kısa README
- Son mesajda: neler çalışıyor, ölçülen FPS, bilinen eksikler

---

## Ek A: Tek dosya modu (sohbet ekranı için)

Proje klasörü yerine tek bir `index.html` üret. Three.js ve Rapier'i sürümü sabitlenmiş CDN adreslerinden import map ile yükle. Öncelik 3, 5, 6.1, 6.2 ve 6.3 bölümlerinde olsun; parkur modunu ve gamepad desteğini atla.

## Ek B: Sonraki iyileştirme prompt'ları

- **Sürüş hafif geliyorsa:** "Araç oyuncak gibi hissettiriyor. Yalnızca süspansiyon sertliği, sönüm, ağırlık merkezi ve direksiyon geçiş hızını ayarla. Önce ve sonra değerlerini tablo olarak göster."
- **Çamur yapay duruyorsa:** "Cam çamurunu ekran görüntüsü alarak incele. Leke biçimi çeşitliliğini, kalınlık normal map'ini ve akma hareketini iyileştir. Başka sisteme dokunma."
- **Görüntü düz duruyorsa:** "Işık açısı, sis rengi, gölge tonu ve kar parıltısını iyileştir. Aynı kameradan önce ve sonra görüntüsü al."
- **Kasıyorsa:** "F3 verileriyle en pahalı üç işlemi ölç, sadece onları optimize et ve kazancı FPS olarak yaz."
