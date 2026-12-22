import { Simulation } from '../src/core/simulation.ts';
import { getLayout } from '../src/world/layout.ts';
import { WORLD_INFO } from '../src/world/worldGen.ts';
const t0 = performance.now();
const sim = await Simulation.create();
console.log('create ms', (performance.now() - t0).toFixed(0));
const L = getLayout();
console.log('track length', L.track.length.toFixed(0), 'pts', L.track.x.length, 'mud zones', L.mud.length, 'fordS', L.fordS.toFixed(0), 'spawn', L.spawn);
console.log('lake level', WORLD_INFO.lakeLevel.toFixed(1));
let mn = 1e9, mx = -1e9; for (const h of sim.heightmap.heights) { mn = Math.min(mn, h); mx = Math.max(mx, h); }
console.log('height range', mn.toFixed(1), mx.toFixed(1));
// grade profile along track
let maxGrade = 0, at = 0;
for (let i = 0; i < L.track.x.length; i++) { const j = (i + 3) % L.track.x.length; const g = Math.abs(sim.heightmap.height(L.track.x[j], L.track.z[j]) - sim.heightmap.height(L.track.x[i], L.track.z[i])) / 6; if (g > maxGrade) { maxGrade = g; at = L.track.s[i]; } }
console.log('max track grade', (maxGrade * 100).toFixed(0) + '% at s=', at.toFixed(0));
const names = ['packed','deep','mud','ice','rock','water']; const cnt = new Array(6).fill(0);
for (let i = 0; i < L.track.x.length; i++) cnt[sim.surfaces.dominant(L.track.x[i], L.track.z[i])]++;
console.log('track surface mix', names.map((n, i) => n + ':' + (100 * cnt[i] / L.track.x.length).toFixed(0) + '%').join(' '));
console.log('first mud zone s', L.mud[0].s, 'dist from spawn m', (L.mud[0].s - L.spawn.s));
console.log('vegetation', sim.vegetation!.trees.length, 'trees', sim.vegetation!.rocks.length, 'rocks', sim.vegetation!.bushes.length, 'bushes');
