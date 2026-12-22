// Başlatma ve oyun döngüsü.
import RAPIER from '@dimforge/rapier3d-compat';
import { ACESFilmicToneMapping, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer, type Vector3 } from 'three';
import { ATMOSPHERE, CAMERA, PHYSICS, SURFACE_NAMES, TERRAIN } from './config.ts';
import { Input } from './core/input.ts';
import { Simulation } from './core/simulation.ts';
import { clamp } from './core/noise.ts';
import { CameraRig } from './camera/cameraRig.ts';
import { VehicleView } from './vehicle/vehicleView.ts';
import type { DriveInput } from './vehicle/vehiclePhysics.ts';
import { WorldView } from './world/worldView.ts';
import { FoliageQuery } from './world/vegetation.ts';
import { getLayout } from './world/layout.ts';

async function start(): Promise<void> {
  const app = document.getElementById('app')!;
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  app.appendChild(renderer.domElement);

  renderer.toneMappingExposure = ATMOSPHERE.exposure;
  const sim = await Simulation.create();
  const scene = new Scene();
  const camera = new PerspectiveCamera(CAMERA.chase.fovMin, window.innerWidth / window.innerHeight, CAMERA.near, CAMERA.far);
  const world = new WorldView(sim, scene);

  const view = new VehicleView();
  scene.add(view.root);
  const rig = new CameraRig(sim.heightmap);
  const chase = rig.chase;
  const foliage = sim.vegetation ? new FoliageQuery(sim.vegetation.trees, TERRAIN.size) : null;
  // Kamera ağaç ve kayaların içine girmesin: hedeften kameraya ışın
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  chase.obstacleQuery = (from: Vector3, to: Vector3) => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return 1;
    ray.origin.x = from.x;
    ray.origin.y = from.y;
    ray.origin.z = from.z;
    ray.dir.x = dx / len;
    ray.dir.y = dy / len;
    ray.dir.z = dz / len;
    const hit = sim.world.castRay(ray, len + 0.4, true, undefined, undefined, undefined, sim.vehicle.body, (c) => c !== sim.terrainCollider);
    const solid = hit ? Math.max(0, (hit.timeOfImpact - 0.4) / len) : 1;
    // Çam dalları (çarpıştırıcısı yok) için ayrı sorgu
    const leaves = foliage ? foliage.segment(from.x, from.y, from.z, to.x, to.y, to.z, 0.3) : 1;
    return Math.min(solid, leaves);
  };
  rig.obstacleQuery = chase.obstacleQuery;
  const input = new Input(renderer.domElement);
  renderer.domElement.addEventListener('click', () => input.requestPointerLock());

  const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Test ve hata ayıklama için dışarıdan sürüş girdisi. */
  const autopilot = { enabled: false, input: { throttle: 0, brake: 0, steer: 0, handbrake: false } as DriveInput };

  const hud = document.createElement('div');
  hud.style.cssText = 'position:fixed;left:16px;bottom:14px;color:#eef4fa;font:600 15px system-ui;text-shadow:0 1px 3px #0008;pointer-events:none';
  document.body.appendChild(hud);

  const toastEl = document.createElement('div');
  toastEl.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);color:#fff;font:600 18px system-ui;text-shadow:0 1px 4px #000a;transition:opacity .4s;opacity:0;pointer-events:none';
  document.body.appendChild(toastEl);
  let toastTimer = 0;
  function toast(msg: string): void {
    toastEl.textContent = msg;
    toastEl.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => (toastEl.style.opacity = '0'), 1600);
  }

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  });

  let lightsOn = false;
  let last = performance.now();
  let acc = 0;
  function frame(now: number): void {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    input.poll();

    if (autopilot.enabled) Object.assign(drive, autopilot.input);
    else {
      const left = input.isDown('KeyA') || input.isDown('ArrowLeft');
      const right = input.isDown('KeyD') || input.isDown('ArrowRight');
      drive.throttle = Math.max(input.isDown('KeyW') || input.isDown('ArrowUp') ? 1 : 0, input.padThrottle);
      drive.brake = Math.max(input.isDown('KeyS') || input.isDown('ArrowDown') ? 1 : 0, input.padBrake);
      drive.steer = clamp((right ? 1 : 0) - (left ? 1 : 0) + input.padSteer, -1, 1);
      drive.handbrake = input.isDown('Space') || input.padHandbrake;
    }
    if (input.pressed('KeyR')) sim.vehicle.reset();
    if (input.pressed('KeyQ')) toast(sim.vehicle.toggleRange());
    if (input.pressed('KeyX')) toast(sim.vehicle.toggleDiffLock());
    if (input.pressed('KeyC')) rig.toggle();
    if (input.pressed('KeyL')) {
      lightsOn = !lightsOn;
      view.model.setHeadlights(lightsOn);
      toast(lightsOn ? 'Farlar açık' : 'Farlar kapalı');
    }

    acc += dt;
    let steps = 0;
    while (acc >= PHYSICS.step && steps < PHYSICS.maxStepsPerFrame) {
      sim.step(drive);
      acc -= PHYSICS.step;
      steps++;
    }
    if (steps === PHYSICS.maxStepsPerFrame) acc = 0;
    const alpha = acc / PHYSICS.step;

    const v = sim.vehicle;
    view.update(v, alpha);
    rig.look(input.mouseDX, input.mouseDY, 1);
    input.consumeMouse();
    rig.update(dt, view.root.position, view.root.quaternion, v);
    camera.position.copy(rig.pose.position);
    camera.quaternion.copy(rig.pose.quaternion);
    // Geçişte kamera açık sürücü camından girer; cam o sırada gizlenir
    view.model.driverWindow.visible = !rig.inTransition;
    if (Math.abs(camera.fov - rig.pose.fov) > 0.01) {
      camera.fov = rig.pose.fov;
      camera.updateProjectionMatrix();
    }
    world.update(renderer, scene, dt, camera.position, v, view.root.position, renderer.getPixelRatio() * window.innerHeight / 900);

    const d = v.drivetrain;
    const under = SURFACE_NAMES[sim.surfaces.dominant(v.pos.x, v.pos.z)];
    hud.textContent = `${v.speedKmh.toFixed(0)} km/s · ${d.gear < 0 ? 'G' : d.gear}. vites · ${d.rpm.toFixed(0)} d/dk · ${d.lowRange ? '4L' : '4H'}${d.diffLock ? ' · KİLİT' : ''} · ${under}`;
    if (rig.blend > 0) view.interior.renderMirror(renderer, scene);
    renderer.render(scene, camera);
    input.clearPressed();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__game = { sim, autopilot, renderer, scene, camera, world, chase, rig, view, layout: getLayout() };
}

start().catch((e) => {
  console.error(e);
  document.body.innerHTML = `<pre style="color:#fff;padding:20px">Başlatma hatası: ${String(e)}</pre>`;
});
