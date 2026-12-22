// Prosedürel ses (Web Audio). Dış dosya yok.
// Motor: devir ve yüke bağlı katmanlı sentez; iç mekânda alçak geçiren filtreyle boğuklaşır.
// Zemin: kar gıcırtısı, çamur vıcırtısı, çakıl/kaya, buz, su; tekerlerin yüzey ağırlıklarıyla karışır.
// Rüzgâr hızla artar, yan cam açılınca belirginleşir. Tek seferlik sesler: süspansiyon darbesi,
// silecek, cama çarpan çamur, yüze şlap, cam suyu, gövde çarpması.
// Tarayıcı kuralı gereği bağlam ilk kullanıcı etkileşiminde başlar.
import { AUDIO } from '../config.ts';
import type { SplashKind } from '../effects/events.ts';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';

const A = AUDIO;
const NOISE_SECONDS = 2;

interface SurfaceVoice {
  filter: BiquadFilterNode;
  gain: GainNode;
  /** Pürüzlülük: kare başına rastgele genlik oynaması (0 sabit .. 1 çok kırık). */
  grit: number;
  level: number;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  /** İç mekân/dış mekân filtresi: motor, zemin ve dış seslerin geçtiği ortak yol. */
  private cabin!: BiquadFilterNode;
  private noise!: AudioBuffer;
  private brown!: AudioBuffer;

  // Motor
  private engOsc: OscillatorNode[] = [];
  private engOscGain: GainNode[] = [];
  private engShaper!: WaveShaperNode;
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private combFilter!: BiquadFilterNode;
  private combGain!: GainNode;
  private combMod!: OscillatorNode;
  private combModDepth!: GainNode;
  private intakeFilter!: BiquadFilterNode;
  private intakeGain!: GainNode;

  // Zemin
  private voices: SurfaceVoice[] = [];
  private roll!: GainNode;
  private squelchOsc!: OscillatorNode;
  private squelchGain!: GainNode;

  // Rüzgâr
  private windFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private whistleFilter!: BiquadFilterNode;
  private whistleGain!: GainNode;

  private volume = A.master;
  private rnd = 1234567;
  private lastVel = { x: 0, z: 0 };
  private crashCooldown = 0;
  private thumpCooldown = 0;
  private started = false;

  /** İlk tıklama/tuşta çağrılır; tekrar çağrılması zararsız. */
  start(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    this.started = true;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.noise = this.makeNoise(false);
    this.brown = this.makeNoise(true);

    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    this.cabin = ctx.createBiquadFilter();
    this.cabin.type = 'lowpass';
    this.cabin.Q.value = 0.5;
    this.cabin.frequency.value = A.exteriorCutoff;
    this.cabin.connect(this.master);

    this.buildEngine(ctx);
    this.buildSurface(ctx);
    this.buildWind(ctx);
    void ctx.resume();
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  /** Duraklatmada sesi kıs. */
  setPaused(paused: boolean): void {
    if (!this.ctx) return;
    if (paused) void this.ctx.suspend();
    else void this.ctx.resume();
  }

  private makeNoise(brown: boolean): AudioBuffer {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * NOISE_SECONDS;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else d[i] = w;
    }
    return buf;
  }

  private loop(buf: AudioBuffer): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.loopStart = 0;
    s.loopEnd = NOISE_SECONDS;
    // Döngü başlangıcını kaydır ki aynı tampon farklı yollarda eşzamanlı tekrar etmesin
    s.start(0, Math.random() * NOISE_SECONDS);
    return s;
  }

  private buildEngine(ctx: AudioContext): void {
    // Üç osilatör: ateşleme frekansı (testere), yarı frekans (kare, gövde gürültüsü), 2. harmonik
    const types: OscillatorType[] = ['sawtooth', 'square', 'sawtooth', 'triangle'];
    const mix = [0.5, 0.35, 0.18, 0.5];
    const sum = ctx.createGain();
    for (let i = 0; i < types.length; i++) {
      const o = ctx.createOscillator();
      o.type = types[i];
      o.frequency.value = 30;
      const g = ctx.createGain();
      g.gain.value = mix[i];
      o.connect(g).connect(sum);
      o.start();
      this.engOsc.push(o);
      this.engOscGain.push(g);
    }
    this.engOsc[2].detune.value = 9;
    this.engShaper = ctx.createWaveShaper();
    this.engShaper.curve = this.shaperCurve(2.2);
    this.engShaper.oversample = '2x';
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.Q.value = 2.2;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    sum.connect(this.engShaper).connect(this.engFilter).connect(this.engGain).connect(this.cabin);

    // Yanma gürültüsü: bant geçiren gürültü, ateşleme frekansında genlik modülasyonu (darbeli dizel karakteri)
    const n = this.loop(this.noise);
    this.combFilter = ctx.createBiquadFilter();
    this.combFilter.type = 'bandpass';
    this.combFilter.Q.value = 1.1;
    this.combGain = ctx.createGain();
    this.combGain.gain.value = 0;
    this.combMod = ctx.createOscillator();
    this.combMod.type = 'sine';
    this.combModDepth = ctx.createGain();
    this.combModDepth.gain.value = 0;
    this.combMod.connect(this.combModDepth).connect(this.combGain.gain);
    this.combMod.start();
    n.connect(this.combFilter).connect(this.combGain).connect(this.engGain);

    // Emme/egzoz uğultusu: kahverengi gürültü, yükle açılan filtre
    const b = this.loop(this.brown);
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = 'lowpass';
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    b.connect(this.intakeFilter).connect(this.intakeGain).connect(this.cabin);
  }

  private shaperCurve(k: number): Float32Array<ArrayBuffer> {
    const n = 1024;
    const c = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    return c;
  }

  private buildSurface(ctx: AudioContext): void {
    const src = this.loop(this.noise);
    const brownSrc = this.loop(this.brown);
    // Sıra SURFACE_NAMES ile aynı: sıkışmış kar, derin kar, çamur, buz, kaya, sığ su
    const defs: [BiquadFilterType, number, number, number, boolean][] = [
      ['bandpass', 2600, 1.2, 0.9, false], // kar gıcırtısı
      ['lowpass', 650, 0.9, 0.6, true], // derin kar: boğuk hışırtı
      ['lowpass', 420, 4.0, 0.8, true], // çamur
      ['highpass', 5200, 0.7, 0.1, false], // buz: ince tıslama
      ['bandpass', 1500, 2.2, 1.0, false], // çakıl/kaya: kırık çıtırtı
      ['bandpass', 850, 0.8, 0.7, false], // su
    ];
    for (const [type, f, q, grit, brown] of defs) {
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = f;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      (brown ? brownSrc : src).connect(filter).connect(gain).connect(this.cabin);
      this.voices.push({ filter, gain, grit, level: 0 });
    }
    // Lastik yuvarlanma uğultusu
    const rollF = ctx.createBiquadFilter();
    rollF.type = 'lowpass';
    rollF.frequency.value = 180;
    this.roll = ctx.createGain();
    this.roll.gain.value = 0;
    brownSrc.connect(rollF).connect(this.roll).connect(this.cabin);
    // Çamur emme sesi: rastgele frekanslı alçak sinüs ötmesi
    this.squelchOsc = ctx.createOscillator();
    this.squelchOsc.type = 'sine';
    this.squelchOsc.frequency.value = 110;
    this.squelchGain = ctx.createGain();
    this.squelchGain.gain.value = 0;
    this.squelchOsc.connect(this.squelchGain).connect(this.cabin);
    this.squelchOsc.start();
  }

  private buildWind(ctx: AudioContext): void {
    const n = this.loop(this.noise);
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    // Rüzgâr kabin filtresinden geçmez: kendi iç/dış seviyesini taşır
    n.connect(this.windFilter).connect(this.windGain).connect(this.master);
    this.whistleFilter = ctx.createBiquadFilter();
    this.whistleFilter.type = 'bandpass';
    this.whistleFilter.Q.value = 9;
    this.whistleGain = ctx.createGain();
    this.whistleGain.gain.value = 0;
    n.connect(this.whistleFilter).connect(this.whistleGain).connect(this.master);
  }

  private rand(): number {
    this.rnd = (this.rnd * 1664525 + 1013904223) >>> 0;
    return this.rnd / 4294967296;
  }

  /**
   * Her kare. inside: kokpit, windowOpen 0..1, windSpeed: hava rüzgârı (m/s).
   */
  update(dt: number, v: VehiclePhysics, inside: boolean, windowOpen: number, windSpeed: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const d = v.drivetrain;
    const rpm = d.rpm;
    const load = Math.min(1, Math.abs(d.load));
    const fire = (rpm / 60) * (A.engine.cylinders / 2);
    const tc = 0.03;
    this.engOsc[0].frequency.setTargetAtTime(fire, t, tc);
    this.engOsc[1].frequency.setTargetAtTime(fire * 0.5, t, tc);
    this.engOsc[2].frequency.setTargetAtTime(fire * 2, t, tc);
    this.engOsc[3].frequency.setTargetAtTime(fire * 0.25, t, tc);
    this.engFilter.frequency.setTargetAtTime(160 + fire * 3.2 + load * 1100, t, tc);
    const idle = rpm < 1000 ? 1 : 0;
    const eg = A.engine.gain * (0.55 + load * 0.45 + (rpm / 4200) * 0.35) * (idle ? A.engine.idleGain / 0.55 : 1);
    this.engGain.gain.setTargetAtTime(Math.min(0.6, eg), t, 0.05);
    this.combFilter.frequency.setTargetAtTime(fire * 5 + 300, t, tc);
    this.combMod.frequency.setTargetAtTime(fire, t, tc);
    this.combGain.gain.setTargetAtTime(0.08 + load * 0.3, t, 0.05);
    this.combModDepth.gain.setTargetAtTime(0.06 + load * 0.25, t, 0.05);
    this.intakeFilter.frequency.setTargetAtTime(200 + load * 900 + rpm * 0.15, t, 0.05);
    this.intakeGain.gain.setTargetAtTime((0.05 + load * 0.22) * A.engine.gain, t, 0.05);
    // Devir sınırlayıcı kesmesi
    if (d.limiterHit) this.engGain.gain.setTargetAtTime(eg * 0.4, t, 0.005);

    // İç/dış filtre
    const cutoff = inside ? A.interiorCutoff + (A.interiorCutoffWindowOpen - A.interiorCutoff) * windowOpen : A.exteriorCutoff;
    this.cabin.frequency.setTargetAtTime(cutoff, t, 0.08);

    // Zemin sesleri: temas eden tekerlerin yüzey ağırlıkları × hız/kayma
    const speed = Math.abs(v.forwardSpeed);
    const w = this.tmpW;
    w.fill(0);
    let slipSum = 0;
    let contacts = 0;
    for (const wh of v.wheels) {
      if (!wh.contact) continue;
      contacts++;
      const W = wh.surface.weights;
      for (let i = 0; i < 6; i++) w[i] += W[i];
      slipSum += Math.min(Math.abs(wh.longSlip), 8) + Math.min(Math.abs(wh.lateralSlip), 6) * 0.5;
    }
    const motion = Math.min(1, speed / 11) + Math.min(1, slipSum / 14);
    const sg = A.surface.gain * (inside ? 0.9 : 1.2);
    for (let i = 0; i < 6; i++) {
      const voice = this.voices[i];
      const target = contacts ? (w[i] / 4) * motion * sg : 0;
      voice.level += (target - voice.level) * Math.min(1, dt * 10);
      const flick = 1 - voice.grit * 0.85 + voice.grit * 1.3 * this.rand();
      voice.gain.gain.setTargetAtTime(voice.level * flick, t, 0.012);
    }
    // Kar gıcırtısının perdesi hızla biraz yükselir
    this.voices[0].filter.frequency.setTargetAtTime(2200 + speed * 45, t, 0.05);
    this.roll.gain.setTargetAtTime(contacts ? Math.min(0.5, speed / 25) * 0.35 : 0, t, 0.05);
    // Çamur vıcırtısı: çamurda ve patinajda rastgele emme ötmeleri
    const mudAmt = contacts ? (w[2] / 4) * Math.min(1, slipSum / 6 + speed / 15) : 0;
    if (mudAmt > 0.05 && this.rand() < dt * 9 * mudAmt) {
      this.squelchOsc.frequency.setValueAtTime(70 + this.rand() * 90, t);
      this.squelchOsc.frequency.exponentialRampToValueAtTime(160 + this.rand() * 160, t + 0.09);
      this.squelchGain.gain.cancelScheduledValues(t);
      this.squelchGain.gain.setValueAtTime(0, t);
      this.squelchGain.gain.linearRampToValueAtTime(0.22 * mudAmt, t + 0.02);
      this.squelchGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.14);
    }

    // Rüzgâr: hız² ile artar; içeride cam kapalıyken bastırılır
    const air = speed + windSpeed * 0.35;
    const windLevel = Math.min(1, (air / 30) ** 2) * A.wind.gain;
    const insideFactor = inside ? 0.18 + 0.82 * windowOpen * (A.wind.windowOpenBoost / 2.6) : 1;
    this.windFilter.frequency.setTargetAtTime(280 + air * 22, t, 0.1);
    this.windGain.gain.setTargetAtTime(windLevel * insideFactor * (0.85 + 0.3 * this.rand()), t, 0.08);
    this.whistleFilter.frequency.setTargetAtTime(900 + air * 40, t, 0.1);
    this.whistleGain.gain.setTargetAtTime(inside ? windLevel * windowOpen * 0.5 : windLevel * 0.08, t, 0.1);

    // Süspansiyon darbesi
    this.thumpCooldown -= dt;
    let imp = 0;
    for (const wh of v.wheels) imp = Math.max(imp, wh.impact);
    if (imp > A.thumpThreshold && this.thumpCooldown <= 0) {
      this.thump(Math.min(1, (imp - A.thumpThreshold) / 3 + 0.25), inside);
      this.thumpCooldown = 0.12;
    }
    // Gövde çarpması: ani yatay yavaşlama
    this.crashCooldown -= dt;
    if (dt > 0) {
      const ax = (v.velocity.x - this.lastVel.x) / dt;
      const az = (v.velocity.z - this.lastVel.z) / dt;
      const decel = Math.hypot(ax, az);
      if (decel > A.crashDecel && this.crashCooldown <= 0 && speed > 1) {
        this.crash(Math.min(1, (decel - A.crashDecel) / 40 + 0.3));
        this.crashCooldown = 0.4;
      }
    }
    this.lastVel.x = v.velocity.x;
    this.lastVel.z = v.velocity.z;
  }

  private readonly tmpW = new Float32Array(6);

  /** Gürültü patlaması: filtre + zarf. Kısa ömürlü düğümler olay başına oluşturulur. */
  private burst(type: BiquadFilterType, freq: number, q: number, gain: number, attack: number, decay: number, dest: AudioNode, freqEnd = freq, brown = false): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = brown ? this.brown : this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd !== freq) f.frequency.exponentialRampToValueAtTime(freqEnd, t + attack + decay);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * (NOISE_SECONDS - 0.6));
    s.stop(t + attack + decay + 0.05);
  }

  private tone(f0: number, f1: number, gain: number, decay: number, dest: AudioNode, type: OscillatorType = 'sine'): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + decay + 0.05);
  }

  private get live(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  thump(strength: number, inside: boolean): void {
    if (!this.live) return;
    this.tone(95, 38, 0.5 * strength, 0.22, this.cabin);
    this.burst('lowpass', 500, 0.7, 0.25 * strength, 0.004, 0.12, this.cabin, 200, true);
    // İçeride kabin tıkırtısı
    if (inside) this.burst('bandpass', 2400, 3, 0.05 * strength, 0.002, 0.05, this.master);
  }

  crash(strength: number): void {
    if (!this.live) return;
    this.tone(70, 30, 0.7 * strength, 0.45, this.master);
    this.burst('lowpass', 1800, 0.6, 0.55 * strength, 0.003, 0.35, this.master, 300);
    this.burst('bandpass', 3200, 4, 0.12 * strength, 0.002, 0.25, this.master);
  }

  /** Silecek kolu uca vardı: lastik gıcırtısı + kol tık sesi. */
  wiper(): void {
    if (!this.live) return;
    this.burst('bandpass', 1900, 7, 0.05, 0.12, 0.25, this.master, 1500);
    this.tone(220, 120, 0.06, 0.06, this.master, 'triangle');
  }

  washer(): void {
    if (!this.live) return;
    this.tone(160, 150, 0.08, 0.5, this.master, 'sawtooth');
    this.burst('highpass', 3500, 0.7, 0.09, 0.05, 0.9, this.master);
  }

  /** Cama çarpan çamur/su/kar. */
  glassSplat(kind: SplashKind, strength: number, inside: boolean): void {
    if (!this.live) return;
    const g = (inside ? 0.45 : 0.12) * (0.4 + strength);
    if (kind === 'mud') {
      this.burst('lowpass', 1300, 1.2, g, 0.002, 0.11, this.master, 350, true);
      this.tone(140, 70, g * 0.5, 0.08, this.master);
    } else if (kind === 'water') this.burst('bandpass', 2200, 1.0, g * 0.6, 0.002, 0.14, this.master, 900);
    else this.burst('bandpass', 3000, 1.4, g * 0.35, 0.002, 0.06, this.master);
  }

  /** Yüze çamur: boğuk "şlap" (kulak dibinde). */
  faceSplat(strength: number): void {
    if (!this.live) return;
    this.burst('lowpass', 900, 1.5, 0.7 * (0.5 + strength * 0.5), 0.002, 0.16, this.master, 220, true);
    this.tone(120, 55, 0.35, 0.12, this.master);
  }

  /** Teker çamura/suya sert girdi. */
  splash(kind: SplashKind, strength: number, inside: boolean): void {
    if (!this.live) return;
    const g = (inside ? 0.25 : 0.5) * strength;
    if (kind === 'water') this.burst('bandpass', 900, 0.6, g, 0.01, 0.6, this.cabin, 400);
    else if (kind === 'mud') this.burst('lowpass', 600, 1.0, g, 0.01, 0.4, this.cabin, 180, true);
    else this.burst('bandpass', 2500, 0.8, g * 0.6, 0.01, 0.3, this.cabin);
  }
}
