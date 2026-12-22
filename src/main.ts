// Başlatma ve oyun döngüsü.
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferAttribute,
  Color,
  type Mesh,
  DirectionalLight,
  Fog,
  HemisphereLight,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  WebGLRenderer,
} from 'three';
import { CAMERA, PHYSICS, SURFACE_NAMES } from './config.ts';
import { Input } from './core/input.ts';
import { Simulation } from './core/simulation.ts';
import { clamp } from './core/noise.ts';
import { ChaseCamera } from './camera/chaseCamera.ts';
import { VehicleView } from './vehicle/vehicleView.ts';
import type { DriveInput } from './vehicle/vehiclePhysics.ts';
import { buildTerrainMesh } from './world/terrainMesh.ts';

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

  const sim = await Simulation.create();
  const scene = new Scene();
  scene.background = new Color(0xaebfcf);
  scene.fog = new Fog(0xaebfcf, 80, 700);

  const camera = new PerspectiveCamera(CAMERA.chase.fovMin, window.innerWidth / window.innerHeight, CAMERA.near, CAMERA.far);
  scene.add(new HemisphereLight(0xcfe0ff, 0x6c6258, 0.9));
  scene.add(new AmbientLight(0x8899bb, 0.25));
  const sun = new DirectionalLight(0xfff0dc, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -40;
  sc.right = sc.top = 40;
  sc.near = 1;
  sc.far = 300;
  sun.shadow.bias = -0.0004;
  scene.add(sun, sun.target);

  const terrainMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  const terrainMesh = buildTerrainMesh(sim.heightmap, terrainMat);
  paintSurfaceColors(terrainMesh, sim);
  scene.add(terrainMesh);

  const view = new VehicleView();
  scene.add(view.root);
  const chase = new ChaseCamera(sim.heightmap);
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
    chase.look(input.mouseDX, input.mouseDY, 1);
    input.consumeMouse();
    chase.update(dt, view.root.position, view.root.quaternion, v.velocity, v.speedKmh);
    camera.position.copy(chase.pose.position);
    camera.quaternion.copy(chase.pose.quaternion);
    if (Math.abs(camera.fov - chase.pose.fov) > 0.01) {
      camera.fov = chase.pose.fov;
      camera.updateProjectionMatrix();
    }
    sun.position.set(view.root.position.x - 60, view.root.position.y + 70, view.root.position.z - 40);
    sun.target.position.copy(view.root.position);

    const d = v.drivetrain;
    const under = SURFACE_NAMES[sim.surfaces.dominant(v.pos.x, v.pos.z)];
    hud.textContent = `${v.speedKmh.toFixed(0)} km/s · ${d.gear < 0 ? 'G' : d.gear}. vites · ${d.rpm.toFixed(0)} d/dk · ${d.lowRange ? '4L' : '4H'}${d.diffLock ? ' · KİLİT' : ''} · ${under}`;
    renderer.render(scene, camera);
    input.clearPressed();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__game = { sim, autopilot, renderer, scene, camera };
}

/** Geçici arazi boyası: yüzey ağırlıklarından köşe rengi (Aşama 3'te shader ile değişir). */
function paintSurfaceColors(mesh: Mesh, sim: Simulation): void {
  const pos = mesh.geometry.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const w = new Float32Array(6);
  const palette = [
    [0.86, 0.89, 0.93],
    [0.97, 0.98, 1.0],
    [0.3, 0.22, 0.15],
    [0.62, 0.78, 0.9],
    [0.42, 0.41, 0.4],
    [0.2, 0.24, 0.26],
  ];
  for (let i = 0; i < pos.count; i++) {
    sim.surfaces.sample(pos.getX(i), pos.getZ(i), w);
    let r = 0;
    let g = 0;
    let b = 0;
    for (let k = 0; k < 6; k++) {
      r += palette[k][0] * w[k];
      g += palette[k][1] * w[k];
      b += palette[k][2] * w[k];
    }
    col[i * 3] = r;
    col[i * 3 + 1] = g;
    col[i * 3 + 2] = b;
  }
  mesh.geometry.setAttribute('color', new BufferAttribute(col, 3));
}

start().catch((e) => {
  console.error(e);
  document.body.innerHTML = `<pre style="color:#fff;padding:20px">Başlatma hatası: ${String(e)}</pre>`;
});
