// Fizik dünyası kurulumu ve sabit adım. Tarayıcı ve Node testleri aynı kodu kullanır.
import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS, TERRAIN } from '../config.ts';
import { Heightmap } from '../world/heightmap.ts';
import { generateSurfaces, generateTerrain, SPAWN, type SurfaceExtras } from '../world/worldGen.ts';
import { CH, SurfaceMap } from '../world/surfaceMap.ts';
import { addVegetationColliders, placeVegetation, type VegetationPlacement } from '../world/vegetation.ts';
import { VehiclePhysics, type DriveInput } from '../vehicle/vehiclePhysics.ts';

export type TerrainOption = 'world' | 'flat' | ((hm: Heightmap) => void);

export class Simulation {
  readonly world: RAPIER.World;
  readonly heightmap: Heightmap;
  readonly vehicle: VehiclePhysics;
  readonly terrainCollider: RAPIER.Collider;
  readonly surfaces: SurfaceMap;
  extras: SurfaceExtras | null = null;
  vegetation: VegetationPlacement | null = null;
  time = 0;
  steps = 0;

  private constructor(terrain: TerrainOption) {
    this.heightmap = new Heightmap(TERRAIN.size, TERRAIN.cells);
    if (terrain === 'world') generateTerrain(this.heightmap, TERRAIN.seed);
    else if (typeof terrain === 'function') terrain(this.heightmap);
    this.world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
    this.world.timestep = PHYSICS.step;
    const hm = this.heightmap;
    this.terrainCollider = this.world.createCollider(
      RAPIER.ColliderDesc.heightfield(hm.cells, hm.cells, hm.heights, { x: hm.size, y: 1, z: hm.size })
        .setFriction(0.8)
        .setRestitution(0),
    );
    this.surfaces = new SurfaceMap(TERRAIN.size, TERRAIN.surfaceRes);
    if (terrain === 'world') {
      this.extras = generateSurfaces(hm, this.surfaces, TERRAIN.seed);
      this.addBoundaryWalls();
      this.vegetation = placeVegetation(hm, this.extras.trackDF, this.extras.creekDF, TERRAIN.seed + 9);
      addVegetationColliders(this.world, this.vegetation);
    }
    else this.surfaces.fillChannel(CH.rock);
    this.vehicle = new VehiclePhysics(this.world, hm, SPAWN);
    const sm = this.surfaces;
    this.vehicle.surfaceQuery = (x, z, out) => sm.props(x, z, out);
  }

  /** terrain: oyun dünyası, testler için düz zemin veya özel üretici. */
  static async create(terrain: TerrainOption = 'world'): Promise<Simulation> {
    await RAPIER.init();
    return new Simulation(terrain);
  }

  /** Harita kenarında görünmez duvarlar. */
  private addBoundaryWalls(): void {
    const h = this.heightmap.half - 4;
    for (const [x, z, hx, hz] of [
      [h + 5, 0, 5, h + 10],
      [-h - 5, 0, 5, h + 10],
      [0, h + 5, h + 10, 5],
      [0, -h - 5, h + 10, 5],
    ])
      this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, 400, hz).setTranslation(x, 0, z));
  }

  step(input: DriveInput): void {
    this.vehicle.preStep(input);
    this.vehicle.updateController();
    this.world.step();
    this.vehicle.postStep();
    this.time += PHYSICS.step;
    this.steps++;
  }
}
