// Başsız fizik testi: titreme, zeminden düşme, süspansiyon hareketi, 5 dakikalık dayanıklılık.
// Çalıştır: npm run test:physics
import { Simulation } from '../src/core/simulation.ts';
import { Simplex2, smoothstep } from '../src/core/noise.ts';
import type { Heightmap } from '../src/world/heightmap.ts';

const SPAWN = { x: 0, z: 0, heading: 0 };
/** Aşama 1 test arazisi: yumuşak tepeler, düz başlangıç, önünde tümsek şeridi. */
function testHills(hm: Heightmap): void {
  const noise = new Simplex2(1337);
  for (let ix = 0; ix < hm.n; ix++)
    for (let iz = 0; iz < hm.n; iz++) {
      const x = hm.worldX(ix);
      const z = hm.worldZ(iz);
      let h = 14 * noise.fbm(x / 260, z / 260, 4) + 2.2 * noise.fbm(x / 45 + 7, z / 45 - 3, 3);
      h *= smoothstep(18, 60, Math.hypot(x, z));
      if (Math.abs(x) < 8 && z > 30 && z < 110) h += 0.35 * Math.sin((z - 30) * 0.45) * smoothstep(8, 5, Math.abs(x));
      hm.heights[ix * hm.n + iz] = h;
    }
}
import type { DriveInput } from '../src/vehicle/vehiclePhysics.ts';

const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
let failures = 0;
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? 'GEÇTİ ' : 'KALDI '} ${name}: ${detail}`);
  if (!ok) failures++;
}

async function fresh(flat = false): Promise<Simulation> {
  const sim = await Simulation.create(flat ? 'flat' : testHills);
  sim.vehicle.placeAt(SPAWN.x, SPAWN.z, SPAWN.heading);
  return sim;
}
function heading(sim: Simulation): number {
  const q = sim.vehicle.quat;
  // +Z ileri vektörünün yatay açısı
  const fx = 2 * (q.x * q.z + q.w * q.y);
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.atan2(fx, fz);
}
function run(sim: Simulation, seconds: number, each?: (t: number) => void): void {
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    each?.(i / 60);
    sim.step(input);
  }
}
function reset(): void {
  input.throttle = 0;
  input.brake = 0;
  input.steer = 0;
  input.handbrake = false;
}

// 1) Durağan titreme: görünen kare-kare konum ve dönüş değişimi
{
  const sim = await fresh();
  reset();
  run(sim, 4);
  let maxStep = 0;
  let maxRot = 0;
  const p0 = sim.vehicle.pos.clone();
  run(sim, 3, () => {
    maxStep = Math.max(maxStep, sim.vehicle.pos.distanceTo(sim.vehicle.prevPos));
    maxRot = Math.max(maxRot, sim.vehicle.quat.angleTo(sim.vehicle.prevQuat));
  });
  const drift = sim.vehicle.pos.distanceTo(p0);
  const ground = sim.heightmap.height(sim.vehicle.pos.x, sim.vehicle.pos.z);
  const susp = sim.vehicle.wheels.map((w) => w.suspension.toFixed(3)).join(' ');
  check('Durağan titreme', maxStep < 0.0005 && maxRot < 0.0005 && drift < 0.01, `adım başı maks kayma ${(maxStep * 1000).toFixed(3)} mm, maks dönüş ${(maxRot * 57.3).toFixed(4)}°, 3 sn toplam kayma ${(drift * 1000).toFixed(2)} mm`);
  console.log(`   gövde zeminden ${(sim.vehicle.pos.y - ground).toFixed(3)} m yukarıda, süspansiyon boyları ${susp}`);
}

// 2) Hızlanma ve azami hız (düz, sert zemin), 3) fren mesafesi
{
  const sim = await fresh(true);
  sim.vehicle.placeAt(0, -490, 0);
  reset();
  run(sim, 2);
  input.throttle = 1;
  let t100 = -1;
  const marks: string[] = [];
  let maxPitch = 0;
  run(sim, 28, (t) => {
    const v = sim.vehicle.speedKmh;
    if (t100 < 0 && v >= 100) t100 = t;
    if (Math.abs(t - Math.round(t)) < 1e-6 && Math.round(t) % 5 === 0) marks.push(`${Math.round(t)}s:${v.toFixed(0)}km/s g${sim.vehicle.drivetrain.gear}`);
    if (t < 1.5) maxPitch = Math.max(maxPitch, sim.vehicle.angularVelocity.x * 0 + pitch(sim));
    // düz gitmesi için yönü sabitle
    input.steer = Math.max(-1, Math.min(1, (heading(sim) - SPAWN.heading) * 3));
  });
  console.log('   hızlanma: ' + marks.join(', '));
  const top = sim.vehicle.speedKmh;
  check('Azami hız ~110 km/s', top > 95 && top < 125, `${top.toFixed(1)} km/s, 0-100: ${t100.toFixed(1)} s`);
  check('Gazda arka çöküyor', maxPitch > 0.004, `yunuslama ${(maxPitch * 57.3).toFixed(2)}°`);

  // 50 km/s'ten fren
  input.throttle = 0;
  run(sim, 0.1);
  let guard = 0;
  while (sim.vehicle.speedKmh > 50 && guard++ < 1200) run(sim, 1 / 60, () => (input.brake = 1));
  console.log(`   frenleme öncesi ${sim.vehicle.speedKmh.toFixed(1)} km/s`);
  input.brake = 0;
  const start = sim.vehicle.pos.clone();
  input.brake = 1;
  let minPitch = 0;
  let t = 0;
  while (sim.vehicle.speedKmh > 0.5 && t < 15) {
    run(sim, 1 / 60);
    t += 1 / 60;
    minPitch = Math.min(minPitch, pitch(sim));
  }
  const dist = sim.vehicle.pos.distanceTo(start);
  check('Fren mesafesi (50→0)', dist > 10 && dist < 30, `${dist.toFixed(1)} m, ${t.toFixed(1)} s`);
  check('Frende burun dalıyor', minPitch < -0.006, `yunuslama ${(minPitch * 57.3).toFixed(2)}°`);
  input.brake = 0;
}

// 4) Direksiyon yönü ve gövde yatışı
{
  const sim = await fresh();
  reset();
  run(sim, 2);
  input.throttle = 0.6;
  run(sim, 4);
  input.throttle = 0.35;
  const h0 = heading(sim);
  input.steer = 1;
  let maxRoll = 0;
  run(sim, 2, () => (maxRoll = Math.max(maxRoll, Math.abs(roll(sim)))));
  const dh = heading(sim) - h0;
  // Sağa dönüş: +Z'ye bakarken sağ -X; yukarıdan bakınca saat yönü, açı azalır
  check('D sağa döndürür', dh < -0.2, `yön değişimi ${(dh * 57.3).toFixed(1)}°`);
  check('Virajda gövde yatıyor', maxRoll > 0.01, `yatış ${(maxRoll * 57.3).toFixed(2)}°`);
}

// 5) Tümsekler: süspansiyon gözle görülür hareket
{
  const sim = await fresh();
  reset();
  run(sim, 2);
  let minS = 9;
  let maxS = 0;
  run(sim, 14, () => {
    input.throttle = sim.vehicle.speedKmh < 35 ? 0.7 : 0;
    input.steer = Math.max(-1, Math.min(1, -sim.vehicle.pos.x * 0.3 + (heading(sim) - SPAWN.heading) * 2));
    if (sim.vehicle.pos.z > 30 && sim.vehicle.pos.z < 110)
      for (const w of sim.vehicle.wheels) {
        minS = Math.min(minS, w.suspension);
        maxS = Math.max(maxS, w.suspension);
      }
  });
  check('Süspansiyon görünür hareket', maxS - minS > 0.12, `aralık ${minS.toFixed(3)}–${maxS.toFixed(3)} m (${((maxS - minS) * 100).toFixed(0)} cm)`);
}

// 6) 5 dakikalık rastgele sürüş — gerçek oyun dünyasında (çamur, buz, dere, kayalık tepe, duvarlar)
{
  const sim = await Simulation.create('world');
  reset();
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let below = 0;
  let nan = 0;
  let maxSpeed = 0;
  let resets = 0;
  let upsideTime = 0;
  let maxSuspForce = 0;
  let nextChange = 0;
  run(sim, 300, (t) => {
    const v = sim.vehicle;
    if (t >= nextChange) {
      nextChange = t + 1 + rnd() * 3;
      const r = rnd();
      input.throttle = r < 0.7 ? 0.4 + rnd() * 0.6 : 0;
      input.brake = r > 0.85 ? rnd() : 0;
      input.steer = (rnd() * 2 - 1) * (rnd() < 0.5 ? 1 : 0.4);
      input.handbrake = rnd() < 0.05;
    }
    // haritanın içinde kal
    const d = Math.hypot(v.pos.x, v.pos.z);
    if (d > 380) {
      const want = Math.atan2(-v.pos.x, -v.pos.z);
      let e = want - heading(sim);
      e = Math.atan2(Math.sin(e), Math.cos(e));
      input.steer = Math.max(-1, Math.min(1, -e * 2));
    }
    const ground = sim.heightmap.height(v.pos.x, v.pos.z);
    if (v.pos.y < ground - 0.3) below++;
    if (!Number.isFinite(v.pos.x + v.pos.y + v.pos.z + v.quat.w)) nan++;
    maxSpeed = Math.max(maxSpeed, v.velocity.length());
    for (const w of v.wheels) maxSuspForce = Math.max(maxSuspForce, w.suspensionForce);
    if (v.uprightness() < 0.3) upsideTime += 1 / 60;
    else upsideTime = 0;
    if (upsideTime > 3) {
      v.reset();
      resets++;
      upsideTime = 0;
    }
  });
  check('5 dk: NaN yok', nan === 0, `${nan} adım`);
  check('5 dk: zeminden düşme yok', below === 0, `${below} adım zemin altında`);
  check('5 dk: hız makul', maxSpeed < 45, `maks ${(maxSpeed * 3.6).toFixed(0)} km/s, takla sonrası R: ${resets}, maks süsp. kuvveti ${maxSuspForce.toFixed(0)} N`);
  console.log(`   son konum (${sim.vehicle.pos.x.toFixed(0)}, ${sim.vehicle.pos.z.toFixed(0)}), ${sim.steps} adım`);
}

function pitch(sim: Simulation): number {
  // +Z ileri vektörünün yükselmesi (burun yukarı pozitif)
  const q = sim.vehicle.quat;
  const fy = 2 * (q.y * q.z - q.w * q.x);
  return Math.asin(Math.max(-1, Math.min(1, fy)));
}
function roll(sim: Simulation): number {
  const q = sim.vehicle.quat;
  const ry = 2 * (q.x * q.y + q.w * q.z);
  return Math.asin(Math.max(-1, Math.min(1, ry)));
}

console.log(failures === 0 ? '\nTüm fizik testleri geçti.' : `\n${failures} test kaldı.`);
process.exit(failures === 0 ? 0 : 1);
