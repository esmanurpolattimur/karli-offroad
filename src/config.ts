// Oyunun tüm ayar sayıları burada durur. Birimler: metre, kilogram, saniye, radyan (aksi yazmadıkça).

export const PHYSICS = {
  /** Sabit fizik adımı (60 Hz). */
  step: 1 / 60,
  /** Bir karede en fazla kaç fizik adımı atılsın (yavaş karede spiral önleme). */
  maxStepsPerFrame: 5,
  gravity: -9.81,
};

export const TERRAIN = {
  /** Haritanın kenar uzunluğu (m). */
  size: 1024,
  /** Kenar başına hücre sayısı. Örnek sayısı = cells + 1. */
  cells: 512,
  /** Yüzey haritası çözünürlüğü (kenar başına hücre, 1 m). */
  surfaceRes: 1024,
  seed: 1337,
};

export const VEHICLE = {
  mass: 1900,
  /** Ağırlık merkezinin geometrik merkeze göre kayması (y: aşağı). */
  centerOfMassOffsetY: -0.35,
  /** Kütle eylemsizliği (kg m²): yuvarlanma, sapma, yunuslama. */
  inertia: { x: 3465, y: 3630, z: 975 },
  /** Gövde çarpışma kutuları (yarım boyutlar, merkez). Gövde yerel ekseni: +Z ileri, +Y yukarı. */
  hull: [
    { half: [0.93, 0.35, 2.2], center: [0, -0.35, 0] },
    { half: [0.88, 0.36, 1.5], center: [0, 0.36, -0.68] },
  ] as { half: [number, number, number]; center: [number, number, number] }[],
  wheelRadius: 0.42,
  wheelWidth: 0.3,
  /** Tekerlek bağlantı noktaları (gövde yerel). Sıra: ön sol, ön sağ, arka sol, arka sağ. */
  wheelTrackHalf: 0.82,
  wheelBaseFront: 1.42,
  wheelBaseRear: -1.38,
  wheelConnectionY: -0.43,
  suspensionRest: 0.45,
  suspensionTravel: 0.25,
  /** Kütleyle çarpılan yay sertliği (Rapier/Bullet ölçeği). ~1,6 Hz doğal frekans. */
  suspensionStiffness: 26,
  suspensionCompression: 2.3,
  suspensionRelaxation: 3.0,
  maxSuspensionForce: 120000,
  /** Yan kaymadaki yanal sürtünme sertliği. */
  sideFrictionStiffness: 1.0,
  /** Direksiyon: düşük hızda 35°, 80 km/s'te 10°. */
  steerMaxLow: (35 * Math.PI) / 180,
  steerMaxHigh: (10 * Math.PI) / 180,
  steerHighSpeedKmh: 80,
  /** Girdi yumuşatma hızları (birim/sn). */
  throttleRise: 2.2,
  throttleFall: 4.0,
  brakeRise: 4.0,
  brakeFall: 6.0,
  steerRate: 2.4,
  steerReturnRate: 3.5,
  /** Fren: tekerlek başına azami frenleme kuvveti (N). */
  brakeForce: 9000,
  handbrakeForce: 12000,
  /** Aerodinamik sürükleme katsayısı (0,5·ρ·Cd·A). */
  dragCoefficient: 1.15,
  /** Tekerlek + aktarma eylemsizliği (kg m²), patinaj hızlanmasında kullanılır. */
  wheelInertia: 2.4,
  /** Patinajdaki tekerin tutunmaya geri dönme hızı (1/sn). */
  spinRecovery: 7,
  /** Patinaj sırasında tutunmanın düşme oranı (kinetik sürtünme). */
  spinGripLoss: 0.3,
  /** Hız yükseldikçe sürtünmeye eklenen sönüm, kaplumbağa yuvarlanmasını önler. */
  angularDamping: 0.25,
  linearDamping: 0.02,
  /** R ile düzeltmede araç zeminden bu kadar yukarı bırakılır. */
  resetLift: 1.4,
  /** 4L'ye geçiş için azami hız (km/s). */
  rangeShiftMaxKmh: 12,
};

export const DRIVETRAIN = {
  idleRpm: 800,
  redlineRpm: 4200,
  limiterRpm: 4400,
  /** Tork eğrisi (turbo dizel karakter): [devir, Nm]. */
  torqueCurve: [
    [800, 230],
    [1300, 360],
    [1800, 430],
    [2600, 440],
    [3400, 390],
    [4000, 330],
    [4400, 270],
  ] as [number, number][],
  /** Motor frenleme torku (gaz kapalıyken). */
  engineBrakeTorque: 80,
  gears: [4.3, 2.65, 1.85, 1.42, 1.18],
  reverseGear: 4.0,
  finalDrive: 5.17,
  /** Transfer kutusu oranları. */
  ratio4H: 1.0,
  ratio4L: 2.72,
  efficiency: 0.86,
  upshiftRpm: 3700,
  downshiftRpm: 1500,
  /** Vites geçişinde tork kesintisi süresi. */
  shiftTime: 0.28,
  /** Tork konvertörü kayma devri: kalkışta motor bu devre kadar serbest döner. */
  stallRpm: 1900,
};

/** Yüzey tipleri. Sıra ağırlık haritası kanallarıyla aynıdır. */
export const SURFACE_NAMES = ['Sıkışmış kar', 'Derin kar', 'Çamur', 'Buz', 'Kaya', 'Sığ su'] as const;
export const SURFACE = {
  // grip: tutunma, rolling: yuvarlanma direnci katsayısı (×Fz), sink: taban batma (m),
  // dig: patinajla kazma çarpanı, splash: sıçrama miktarı (0..1)
  packedSnow: { grip: 0.55, rolling: 0.03, sink: 0.02, dig: 0.15, splash: 0.25 },
  deepSnow: { grip: 0.4, rolling: 0.075, sink: 0.2, dig: 0.45, splash: 1.0 },
  mud: { grip: 0.35, rolling: 0.1, sink: 0.15, dig: 1.0, splash: 1.0 },
  ice: { grip: 0.12, rolling: 0.01, sink: 0, dig: 0, splash: 0 },
  rock: { grip: 0.85, rolling: 0.02, sink: 0, dig: 0, splash: 0.15 },
  water: { grip: 0.45, rolling: 0.055, sink: 0.1, dig: 0.3, splash: 0.9 },
  /** Patinajda kazma hızı (m/s, kayma 3 m/s'de). */
  digRate: 0.06,
  /** Teker kaymadan dönerken kendini çıkarma hızı (m/s). */
  digRecover: 0.07,
  /** Taban batmanın üzerine çıkabilecek en fazla ek gömülme (m). */
  maxDig: 0.15,
  /** Ek gömülmenin yuvarlanma direncine katkısı (× gömülme / yarıçap). */
  bulldoze: 0.65,
  /** Yüzey değerlerinin tekerde yumuşak geçiş zaman sabiti (sn). */
  blendTime: 0.08,
};

export const TRACKS = {
  /** Araç çevresindeki ince iz haritası (m) ve çözünürlüğü */
  localSize: 64,
  localRes: 1024,
  /** Araç merkezden bu kadar uzaklaşınca harita kaydırılır */
  shiftDistance: 10,
  /** Tüm harita için kalıcı iz haritası */
  mapSize: 1024,
  globalRes: 2048,
  /** Aracın çevresindeki ince örgülü arazi parçası (çökmenin göründüğü alan) */
  patchSize: 56,
  patchRes: 224,
};

export const VEGETATION = {
  /** Yerleştirme ızgarası (m); her hücrede en fazla bir nesne */
  treeSpacing: 6.5,
  /** Çizim parçası boyutu (m), görünmeyen parçalar atlanır */
  chunkSize: 128,
  /** Bu ölçeğin altındaki kayalara çarpışma eklenmez */
  rockColliderMinScale: 0.9,
  /** Bu uzaklıktan sonra az üçgenli sürüm çizilir (m) */
  treeLodDistance: 150,
  rockLodDistance: 70,
  /** Bitki örtüsü çizim mesafesi (m); sisle zaten kaybolur */
  drawDistance: 650,
};

export const ATMOSPHERE = {
  /** Alçak kış güneşi: yükseklik ve yön (radyan) */
  sunElevation: (19 * Math.PI) / 180,
  sunAzimuth: (-145 * Math.PI) / 180,
  sunColor: 0xffd9b0,
  sunIntensity: 3.2,
  hemiSky: 0x9fbbe6,
  hemiGround: 0x5a5a62,
  hemiIntensity: 0.75,
  zenith: 0x3b6cb3,
  horizon: 0xc2d3e6,
  stormColor: 0x9aa4ae,
  fogDensity: 0.0024,
  fogDensityStorm: 0.016,
  shadowSize: 90,
  shadowMapSize: 2048,
  exposure: 0.92,
};

export const WEATHER = {
  /** Kar tanesi sayısı (Yüksek kalite), Orta/Düşük orantılı azalır */
  flakes: 14000,
  /** Kar kutusunun boyutu (m) */
  box: [70, 34, 70] as [number, number, number],
  /** Hava döngüsü (sn): hafif kar → tipi → dinme */
  calmUntil: 70,
  stormPeakAt: 300,
  stormHoldUntil: 390,
  calmAgainAt: 520,
  minIntensity: 0.12,
  windCalm: 2.5,
  windStorm: 17,
};

export const CAMERA = {
  transitionTime: 0.4,
  chase: {
    distance: 6.2,
    distanceAtSpeed: 7.8,
    height: 2.3,
    lookHeight: 1.1,
    fovMin: 60,
    fovMax: 72,
    /** Yay-sönüm katsayıları. */
    stiffness: 38,
    damping: 11,
    minGroundClearance: 0.6,
    mouseSensitivity: 0.0028,
    mouseReturnDelay: 1.6,
    mouseReturnRate: 2.5,
  },
  near: 0.05,
  far: 2400,
};

export const AUDIO = {
  master: 0.8,
  /** İç mekân alçak geçiren kesim frekansları (Hz): cam kapalı / açık; dışarıda filtre açık. */
  interiorCutoff: 950,
  interiorCutoffWindowOpen: 3200,
  exteriorCutoff: 14000,
  engine: { gain: 0.32, idleGain: 0.55, cylinders: 4 },
  surface: { gain: 0.5 },
  wind: { gain: 0.5, windowOpenBoost: 2.6 },
  /** Süspansiyon darbe eşiği (m/s sıkışma hızı artışı). */
  thumpThreshold: 0.9,
  /** Gövde çarpması: yatay yavaşlama eşiği (m/s²). */
  crashDecel: 22,
};

/** Grafik kalite kademeleri. */
export const QUALITY = {
  // msaa 0 ise son geçişte FXAA kullanılır (tümleşik GPU'larda MSAA en pahalı adım)
  low: { pixelRatio: 1.0, shadowMap: 1024, particles: 0.45, msaa: 0, ao: false, bloom: false, label: 'Düşük' },
  medium: { pixelRatio: 1.5, shadowMap: 2048, particles: 0.8, msaa: 0, ao: true, bloom: true, label: 'Orta' },
  high: { pixelRatio: 2.0, shadowMap: 4096, particles: 1.0, msaa: 4, ao: true, bloom: true, label: 'Yüksek' },
} as const;
export type QualityLevel = keyof typeof QUALITY;

/** Görüntü işleme. */
export const POST = {
  aoRadius: 0.7,
  /** AO üssü: 1 doğal, >1 daha koyu. */
  aoIntensity: 1.3,
  bloomStrength: 0.1,
  bloomRadius: 0.35,
  /** Doğrusal HDR eşik (pozlama öncesi): yalnızca far, güneş parlaması gibi çok parlak yerler. */
  bloomThreshold: 4.5,
  vignette: 0.22,
  grain: 0.022,
  /** Hareket bulanıklığı bu hızdan sonra başlar, şu hızda tamdır (km/s). */
  motionBlurFrom: 70,
  motionBlurFull: 115,
  motionBlur: 1,
};

/** Otomatik kalite düşürme: FPS bu sürede bu değerin altında kalırsa sırayla AO, parçacık, gölge düşer. */
export const PERF = {
  minFps: 45,
  window: 3,
};
