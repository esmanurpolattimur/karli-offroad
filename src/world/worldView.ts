// Dünyanın görsel kurulumu: arazi + iz parçası, bitki örtüsü, su, uzak dağlar, gökyüzü, hava, tekerlek izleri.
import { Mesh, PlaneGeometry, Vector3, type Scene, type WebGLRenderer } from 'three';
import { TRACKS } from '../config.ts';
import type { Simulation } from '../core/simulation.ts';
import { TireTracks } from '../effects/tireTracks.ts';
import type { VehiclePhysics } from '../vehicle/vehiclePhysics.ts';
import { getLayout } from './layout.ts';
import { buildBackdrop, buildCreekWater, type WaterUniforms } from './scenery.ts';
import { Atmosphere } from './sky.ts';
import { createTerrainMaterial, type TerrainUniforms } from './terrainMaterial.ts';
import { buildTerrainMesh } from './terrainMesh.ts';
import { Vegetation } from './vegetation.ts';
import { Weather } from './weather.ts';
import { WORLD_INFO } from './worldGen.ts';

export class WorldView {
  readonly terrain: Mesh;
  readonly patch: Mesh;
  readonly uniforms: TerrainUniforms;
  readonly tracks = new TireTracks();
  readonly vegetation: Vegetation | null;
  readonly atmosphere = new Atmosphere();
  readonly weather: Weather;
  private readonly water: WaterUniforms;
  private time = 0;

  constructor(sim: Simulation, scene: Scene) {
    const main = createTerrainMaterial(sim.surfaces, sim.heightmap, false, undefined, sim.extras?.trackDF);
    this.uniforms = main.uniforms;
    this.terrain = buildTerrainMesh(sim.heightmap, main.material);
    scene.add(this.terrain);

    const patchMat = createTerrainMaterial(sim.surfaces, sim.heightmap, true, this.uniforms).material;
    const pg = new PlaneGeometry(TRACKS.patchSize, TRACKS.patchSize, TRACKS.patchRes, TRACKS.patchRes);
    pg.rotateX(-Math.PI / 2);
    this.patch = new Mesh(pg, patchMat);
    this.patch.frustumCulled = false;
    this.patch.receiveShadow = true;
    scene.add(this.patch);
    this.uniforms.uPatch.value.z = TRACKS.patchSize / 2;
    this.uniforms.uTrackLocal.value = this.tracks.localTexture;
    this.uniforms.uTrackGlobal.value = this.tracks.global.texture;
    this.uniforms.uTrackLocalInfo.value.z = TRACKS.localSize;

    this.vegetation = sim.vegetation ? new Vegetation(sim.vegetation) : null;
    if (this.vegetation) scene.add(this.vegetation.group);

    const L = getLayout();
    const water = buildCreekWater(L.creek, WORLD_INFO.creekBed, WORLD_INFO.creekDepth);
    this.water = water.uniforms;
    scene.add(water.mesh);
    scene.add(buildBackdrop(sim.heightmap, 3));

    const a = this.atmosphere;
    scene.add(a.sky, a.sun, a.sun.target, a.hemi);
    scene.fog = a.fog;
    this.uniforms.uSunDir.value.copy(a.sunDir);

    this.weather = new Weather(this.uniforms.uHeight.value, this.uniforms.uHeightInfo.value);
    scene.add(this.weather.flakes, this.weather.drift);
  }

  update(renderer: WebGLRenderer, scene: Scene, dt: number, cameraPos: Vector3, vehicle: VehiclePhysics, focus: Vector3, pixelScale: number): void {
    this.time += dt;
    this.weather.update(dt, cameraPos, pixelScale);
    this.vegetation?.update(cameraPos);
    const overcast = this.weather.intensity;
    const env = this.atmosphere.update(renderer, dt, focus, overcast);
    if (env) scene.environment = env;
    this.tracks.update(renderer, vehicle, dt, overcast);

    const u = this.uniforms;
    u.uTime.value = this.time;
    u.uSnowfall.value = overcast;
    u.uTrackLocal.value = this.tracks.localTexture;
    u.uTrackLocalInfo.value.set(this.tracks.localCenter.x, this.tracks.localCenter.y, TRACKS.localSize);
    // İz parçası aracın etrafında, örgü aralığına oturtulmuş
    const g = TRACKS.patchSize / TRACKS.patchRes;
    const px = Math.round(focus.x / g) * g;
    const pz = Math.round(focus.z / g) * g;
    u.uPatch.value.set(px, pz, TRACKS.patchSize / 2);
    this.water.uTime.value = this.time;
  }
}
