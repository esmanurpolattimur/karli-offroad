// Aşama 2 kabul testi: yüzeyler, patinaj, batma, çekiş modları ölçülerek karşılaştırılır.
// Çalıştır: npm run test:surfaces
import { Simulation } from '../src/core/simulation.ts';
import { SURFACE_NAMES } from '../src/config.ts';
import { CH, uniformSurface, mixProps, CHANNELS } from '../src/world/surfaceMap.ts';
import type { DriveInput, SurfaceProps } from '../src/vehicle/vehiclePhysics.ts';

const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'GEÇTİ ' : 'KALDI '} ${name}: ${detail}`);
  if (!ok) failures++;
}
function clear(): void {
  input.throttle = input.brake = input.steer = 0;
  input.handbrake = false;
}
function heading(sim: Simulation): number {
  const q = sim.vehicle.quat;
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y));
}
function steps(sim: Simulation, sec: number, each?: () => void): void {
  for (let i = 0; i < Math.round(sec * 60); i++) {
    each?.();
    sim.step(input);
  }
}
const maxSlip = (sim: Simulation) => Math.max(...sim.vehicle.wheels.map((w) => Math.abs(w.longSlip)));
const keepStraight = (sim: Simulation) => () => (input.steer = Math.max(-1, Math.min(1, heading(sim) * 3)));

async function onSurface(ch: number): Promise<Simulation> {
  const sim = await Simulation.create('flat');
  sim.vehicle.surfaceQuery = uniformSurface(ch);
  sim.vehicle.placeAt(0, -480, 0);
  clear();
  steps(sim, 1.5);
  return sim;
}

interface Row {
  name: string;
  t30: number;
  v10: number;
  slip: number;
  brake: number;
  lockSlip: number;
  yaw: number;
  sideSlip: number;
  sink: number;
}
const rows: Row[] = [];
const order = [CH.rock, CH.packed, CH.deep, CH.mud, CH.water, CH.ice];
for (const ch of order) {
  const row: Row = { name: SURFACE_NAMES[ch], t30: 99, v10: 0, slip: 0, brake: 0, lockSlip: 0, yaw: 0, sideSlip: 0, sink: 0 };
  // Hızlanma
  {
    const sim = await onSurface(ch);
    input.throttle = 1;
    let t = 0;
    let slipSum = 0;
    let sinkSum = 0;
    let n = 0;
    steps(sim, 10, () => {
      keepStraight(sim)();
      t += 1 / 60;
      if (row.t30 === 99 && sim.vehicle.speedKmh >= 30) row.t30 = t;
      slipSum += maxSlip(sim);
      sinkSum += sim.vehicle.wheels.reduce((a, w) => a + w.sinkDepth, 0) / 4;
      n++;
    });
    row.v10 = sim.vehicle.speedKmh;
    row.slip = slipSum / n;
    row.sink = sinkSum / n;
  }
  // Fren 30 -> 0
  {
    const sim = await onSurface(ch);
    // Yüzeyden bağımsız başlangıç: kayada 30'a çık, sonra yüzeye geç
    sim.vehicle.surfaceQuery = uniformSurface(CH.rock);
    input.throttle = 1;
    for (let i = 0; i < 60 * 20 && sim.vehicle.speedKmh < 30; i++) {
      keepStraight(sim)();
      sim.step(input);
    }
    sim.vehicle.surfaceQuery = uniformSurface(ch);
    steps(sim, 0.3, keepStraight(sim));
    clear();
    const p0 = sim.vehicle.pos.clone();
    input.brake = 1;
    let lock = 0;
    let n = 0;
    for (let i = 0; i < 60 * 20 && sim.vehicle.forwardSpeed > 0.3; i++) {
      keepStraight(sim)();
      sim.step(input);
      lock += maxSlip(sim);
      n++;
    }
    row.brake = sim.vehicle.pos.distanceTo(p0);
    row.lockSlip = lock / Math.max(1, n);
  }
  // Viraj: 30 km/s'te tam direksiyon
  {
    const sim = await onSurface(ch);
    sim.vehicle.surfaceQuery = uniformSurface(CH.rock);
    input.throttle = 1;
    steps(sim, 20, () => {
      keepStraight(sim)();
      input.throttle = sim.vehicle.speedKmh >= 30 ? 0.35 : 1;
    });
    sim.vehicle.surfaceQuery = uniformSurface(ch);
    const h0 = heading(sim);
    let side = 0;
    let n = 0;
    input.steer = 0.45;
    steps(sim, 2, () => {
      input.steer = 0.45;
      input.throttle = 0.3;
      const v = sim.vehicle;
      side += v.wheels.reduce((a, w) => a + Math.abs(w.lateralSlip), 0) / 2;
      n++;
    });
    let dh = heading(sim) - h0;
    dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    row.yaw = Math.abs(dh) / 2;
    row.sideSlip = side / n / 2;
  }
  rows.push(row);
}

console.log('\nYüzey          0→30 sn  10sn hız  ort. patinaj  fren 30→0  frende kayma  viraj dönüş    yan kayma   batma');
for (const r of rows)
  console.log(
    `${r.name.padEnd(14)} ${r.t30.toFixed(1).padStart(6)}  ${r.v10.toFixed(0).padStart(5)} km/s  ${r.slip.toFixed(2).padStart(6)} m/s   ${r.brake.toFixed(1).padStart(6)} m  ${r.lockSlip.toFixed(2).padStart(7)} m/s   ${((r.yaw * 180) / Math.PI).toFixed(1).padStart(6)}°/s   ${r.sideSlip.toFixed(2).padStart(6)} m/s   ${(r.sink * 100).toFixed(0).padStart(3)} cm`,
  );
console.log('');
const by = (n: string) => rows.find((r) => r.name === n)!;
const rock = by('Kaya');
const ice = by('Buz');
const mud = by('Çamur');
check('Buzda fren mesafesi kayanın 4 katından fazla', ice.brake > rock.brake * 4, `${ice.brake.toFixed(1)} m / ${rock.brake.toFixed(1)} m`);
check('Buzda viraj kayıyor', ice.sideSlip > rock.sideSlip * 2 && ice.yaw < rock.yaw * 0.5, `yan kayma ${ice.sideSlip.toFixed(2)} vs ${rock.sideSlip.toFixed(2)} m/s, dönüş ${((ice.yaw * 180) / Math.PI).toFixed(1)}° vs ${((rock.yaw * 180) / Math.PI).toFixed(1)}°/s`);
check('Buzda hızlanma çok yavaş, tekerler patinajda', ice.t30 > rock.t30 * 2.5 && ice.slip > 1, `0→30 ${ice.t30.toFixed(1)} sn vs ${rock.t30.toFixed(1)} sn, patinaj ${ice.slip.toFixed(2)} m/s`);
check('Çamurda direnç: 10 sn hızı kayanın yarısından az', mud.v10 < rock.v10 * 0.5, `${mud.v10.toFixed(0)} vs ${rock.v10.toFixed(0)} km/s`);
check('Çamurda tekerler batıyor', mud.sink > 0.12, `${(mud.sink * 100).toFixed(0)} cm`);
check('Çamurda fren kısa (direnç), buzdan çok farklı', mud.brake < ice.brake * 0.4, `${mud.brake.toFixed(1)} m vs buz ${ice.brake.toFixed(1)} m`);
const packed = by('Sıkışmış kar');
check('Sert zeminde fren sırası kaya < sıkışmış kar < buz', rock.brake < packed.brake && packed.brake < ice.brake, `${rock.brake.toFixed(1)} < ${packed.brake.toFixed(1)} < ${ice.brake.toFixed(1)} m`);
check('Düz çamurda tam gazla yavaş da olsa ilerliyor', mud.v10 > 8 && mud.v10 < rock.v10 * 0.5, `${mud.v10.toFixed(0)} km/s`);

// --- Çamur çukuru: tam gaz vs kontrollü gaz ---
function mudPit(hm: import('../src/world/heightmap.ts').Heightmap): void {
  // z -470..-420 arası 0,9 m derinlikte çukur, girişi ve çıkışı rampa
  for (let ix = 0; ix < hm.n; ix++)
    for (let iz = 0; iz < hm.n; iz++) {
      const z = hm.worldZ(iz);
      let h = 0;
      // Çıkış rampası %18 eğimli (0,9 m / 5 m)
      if (z > -470 && z < -420) h = -0.9 * Math.min(1, (z + 470) / 4, (-420 - z) / 5);
      hm.heights[ix * hm.n + iz] = h;
    }
}
const mudW = new Float32Array(CHANNELS);
const rockW = new Float32Array(CHANNELS);
mudW[CH.mud] = 1;
rockW[CH.rock] = 1;
const pitSurface = (_x: number, z: number, out: SurfaceProps) => mixProps(z > -472 && z < -418 ? mudW : rockW, out);
async function pitRun(controlled: boolean): Promise<{ dist: number; dig: number; out: boolean; t: number }> {
  const sim = await Simulation.create(mudPit);
  sim.vehicle.surfaceQuery = pitSurface;
  sim.vehicle.placeAt(0, -430, 0);
  clear();
  steps(sim, 1.5);
  let maxDig = 0;
  let t = 0;
  let outT = -1;
  steps(sim, 25, () => {
    t += 1 / 60;
    keepStraight(sim)();
    if (controlled) {
      // Oyuncu gibi: patinaj artınca gazı kıs, tutunca aç
      const s = maxSlip(sim);
      input.throttle = s > 0.9 ? Math.max(0.15, input.throttle - 0.04) : Math.min(0.75, input.throttle + 0.015);
    } else input.throttle = 1;
    maxDig = Math.max(maxDig, ...sim.vehicle.wheels.map((w) => w.dig));
    if (outT < 0 && sim.vehicle.pos.z > -416) outT = t;
  });
  return { dist: sim.vehicle.pos.z + 430, dig: maxDig, out: outT > 0, t: outT };
}
const full = await pitRun(false);
const ctrl = await pitRun(true);
console.log(`   çamur çukuru tam gaz: ${full.dist.toFixed(1)} m, maks kazma ${(full.dig * 100).toFixed(0)} cm, çıktı: ${full.out ? full.t.toFixed(1) + ' sn' : 'hayır'}`);
console.log(`   çamur çukuru kontrollü: ${ctrl.dist.toFixed(1)} m, maks kazma ${(ctrl.dig * 100).toFixed(0)} cm, çıktı: ${ctrl.out ? ctrl.t.toFixed(1) + ' sn' : 'hayır'}`);
check('Tam gaz çamurda tekeri daha çok gömüyor', full.dig > ctrl.dig * 1.5, `${(full.dig * 100).toFixed(0)} cm vs ${(ctrl.dig * 100).toFixed(0)} cm`);
check('Kontrollü gaz çamurdan kurtarıyor, tam gaz kurtaramıyor/geç kurtarıyor', ctrl.out && (!full.out || full.t > ctrl.t * 1.3), `kontrollü ${ctrl.out ? ctrl.t.toFixed(1) + ' sn' : 'çıkamadı'}, tam gaz ${full.out ? full.t.toFixed(1) + ' sn' : 'çıkamadı'}`);

// --- 4L ve diferansiyel kilidi: %40 eğimli derin kar rampası ---
function ramp(hm: import('../src/world/heightmap.ts').Heightmap): void {
  for (let ix = 0; ix < hm.n; ix++)
    for (let iz = 0; iz < hm.n; iz++) {
      const z = hm.worldZ(iz);
      hm.heights[ix * hm.n + iz] = z > -460 ? Math.min(60, (z + 460) * 0.35) : 0;
    }
}
async function climb(low: boolean, lock: boolean, ch: number): Promise<number> {
  const sim = await Simulation.create(ramp);
  sim.vehicle.surfaceQuery = uniformSurface(ch);
  sim.vehicle.placeAt(0, -470, 0);
  sim.vehicle.drivetrain.lowRange = low;
  sim.vehicle.drivetrain.diffLock = lock;
  clear();
  steps(sim, 1);
  input.throttle = 1;
  steps(sim, 25, keepStraight(sim));
  return sim.vehicle.pos.y;
}
const h4 = await climb(false, false, CH.packed);
const l4 = await climb(true, false, CH.packed);
console.log(`   %35 sıkışmış kar rampası 25 sn: 4H ${h4.toFixed(1)} m, 4L ${l4.toFixed(1)} m yükseklik`);
check('4L dik rampada daha iyi tırmanıyor', l4 > h4 + 1, `4L ${l4.toFixed(1)} m vs 4H ${h4.toFixed(1)} m`);

// Ayrık tutunma: sol tekerler buzda, sağ tekerler kayada
async function splitMu(lock: boolean): Promise<number> {
  const sim = await Simulation.create('flat');
  const iceW = new Float32Array(CHANNELS);
  iceW[CH.ice] = 1;
  sim.vehicle.surfaceQuery = (x, _z, out) => mixProps(x > 0 ? iceW : rockW, out);
  sim.vehicle.placeAt(0, -480, 0);
  sim.vehicle.drivetrain.diffLock = lock;
  clear();
  steps(sim, 1);
  input.throttle = 1;
  steps(sim, 4, keepStraight(sim));
  return sim.vehicle.speedKmh;
}
const open = await splitMu(false);
const locked = await splitMu(true);
check('Ayrık zeminde diferansiyel kilidi çekişi artırıyor', locked > open * 1.3, `4 sn sonra açık ${open.toFixed(1)} km/s, kilitli ${locked.toFixed(1)} km/s`);

console.log(failures === 0 ? '\nTüm yüzey testleri geçti.' : `\n${failures} test kaldı.`);
process.exit(failures === 0 ? 0 : 1);
