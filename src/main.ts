// Başlatma ve oyun döngüsü.
import RAPIER from '@dimforge/rapier3d-compat';
import { ACESFilmicToneMapping, Color, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, Vector2, Vector3, WebGLRenderer } from 'three';
import { ATMOSPHERE, CAMERA, PHYSICS, QUALITY, SURFACE_NAMES, TERRAIN } from './config.ts';
import { Input } from './core/input.ts';
import { TouchControls } from './ui/touch.ts';
import { Simulation } from './core/simulation.ts';
import { clamp } from './core/noise.ts';
import { CameraRig } from './camera/cameraRig.ts';
import { VehicleView } from './vehicle/vehicleView.ts';
import type { DriveInput } from './vehicle/vehiclePhysics.ts';
import { WorldView } from './world/worldView.ts';
import { FoliageQuery } from './world/vegetation.ts';
import { getLayout } from './world/layout.ts';
import { EffectEvents } from './effects/events.ts';
import { KIND_MUD, KIND_STONE, WheelParticles } from './effects/wheelParticles.ts';
import { WindshieldDirt } from './effects/windshieldDirt.ts';
import { FaceLayer } from './effects/faceLayer.ts';
import { BodyDirt } from './effects/bodyDirt.ts';
import { AudioEngine } from './audio/audioEngine.ts';
import { Hud, Menu, type MenuAction } from './ui/ui.ts';
import { formatTime, loadSettings, type Settings } from './ui/settings.ts';
import { Parkur, CHECKPOINT_COUNT } from './core/parkur.ts';
import { CheckpointGates } from './world/checkpointGates.ts';
import { PostProcessing } from './effects/postProcessing.ts';
import { PerfMonitor } from './ui/perf.ts';

async function start(): Promise<void> {
  const app = document.getElementById('app')!;
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const settings = loadSettings();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, QUALITY[settings.quality].pixelRatio));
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

  // --- Çamur sistemi ---
  const bufferSize = new Vector2();
  renderer.getDrawingBufferSize(bufferSize);
  const events = new EffectEvents();
  const particles = new WheelParticles(scene, sim.heightmap, events);
  const glass = new WindshieldDirt(events);
  const face = new FaceLayer(bufferSize.x, bufferSize.y);
  const bodyDirt = new BodyDirt(view.model.materials);
  view.model.windshield.material = glass.material;
  view.model.body.add(glass.wiperGroup);
  // Ön cam ayrı katmanda: içeriden bakarken sahneden sonra, arkasındaki görüntüyü kırarak çizilir
  view.model.windshield.layers.set(1);
  for (const l of [world.atmosphere.sun, world.atmosphere.hemi, ...view.model.headlights]) l.layers.enable(1);
  camera.layers.enable(1);
  const post = new PostProcessing(renderer, scene, camera);
  post.onSceneTexture = (t) => glass.setSceneTexture(t);
  renderer.info.autoReset = false;
  particles.sink = {
    // Düşük kalitede daha az parçacık: cama ulaşan isabetler biraz büyür ki kirlenme hissi korunsun
    glass: (u, v, kind, size, speed) => glass.glass(u, v, kind, size / Math.sqrt(Math.max(0.3, particles.budget)), speed),
    face: (u, v, kind, size) => face.hit(u, v, kind === KIND_MUD || kind === KIND_STONE, size),
  };
  const dustLight = new Color();
  let windowOpen = 0;
  let windowTarget = 0;
  let pendingFace = -1;
  const audio = new AudioEngine();
  events.add({
    faceHit: (_k, strength) => {
      // Aynı karede: irkilme, göz kırpma/bulanıklık, boğuk şlap
      face.flinch(strength);
      rig.shake.kick(0.6 + strength);
      audio.faceSplat(strength);
      input.rumble(0.3, 0.6, 120);
    },
    glassHit: (k, strength) => {
      if (rig.inside) rig.shake.kick(0.15 * strength);
      audio.glassSplat(k, strength, rig.inside);
    },
    wiperStroke: () => audio.wiper(),
    washer: () => audio.washer(),
    wheelSplash: (kind, strength) => {
      audio.splash(kind, strength, rig.inside);
      // Çok sert girişte cam kapalıyken bile yüze çamur gelir (yaklaşık 120 ms sonra)
      if (kind === 'mud' && strength > 0.9 && windowOpen < 0.5 && rig.inside) pendingFace = 0.12;
      if (rig.blend === 0 && strength > 0.4) face.lensDrop(1 + Math.floor(strength * 2));
    },
  });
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
  const touch = new TouchControls(input, renderer.domElement);

  const drive: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Test ve hata ayıklama için dışarıdan sürüş girdisi. */
  const autopilot = { enabled: false, input: { throttle: 0, brake: 0, steer: 0, handbrake: false } as DriveInput };

  const hud = new Hud();
  const toast = (msg: string) => hud.toast(msg);
  let particleScale = 1;
  let shadowReduced = false;
  const perf = new PerfMonitor({
    renderer,
    particleCount: () => particles.count,
    // Sırayla: ortam gölgelemesi → parçacık sayısı → gölge çözünürlüğü (zaten kapalı olan adım atlanır)
    degrade: () => {
      if (post.aoEnabled) {
        post.aoEnabled = false;
        return 'Performans: ortam gölgelemesi kapatıldı';
      }
      if (particleScale > 0.6) {
        particleScale = 0.55;
        particles.budget = QUALITY[settings.quality].particles * particleScale;
        return 'Performans: parçacık sayısı azaltıldı';
      }
      if (!shadowReduced) {
        shadowReduced = true;
        world.atmosphere.setShadowResolution(Math.max(512, QUALITY[settings.quality].shadowMap / 2));
        return 'Performans: gölge çözünürlüğü düşürüldü';
      }
      return null;
    },
    notify: (m) => hud.toast(m),
  });
  hud.setVisible(false);

  // --- Parkur modu ---
  const layout = getLayout();
  const parkur = new Parkur(layout.track, layout.spawn.s + 12, (x, z) => {
    const d = sim.surfaces.dominant(x, z);
    return d === 2 || d === 5;
  });
  const gates = new CheckpointGates(scene, sim.heightmap, parkur.gates, parkur.start);

  // --- Ayarlar ---
  function applySettings(st: Settings): void {
    const q = QUALITY[st.quality];
    const pr = Math.min(window.devicePixelRatio, q.pixelRatio);
    if (Math.abs(renderer.getPixelRatio() - pr) > 1e-3) {
      renderer.setPixelRatio(pr);
      onResize();
    }
    // Kalite değişince otomatik düşürmeler sıfırlanır
    post.setQuality(q.msaa, q.ao, q.bloom);
    particleScale = 1;
    shadowReduced = false;
    perf.resetLevel();
    world.atmosphere.setShadowResolution(q.shadowMap);
    particles.budget = q.particles;
    audio.setVolume(st.volume);
    rig.shake.amount = st.cameraShake;
    face.reduced = st.reducedFace;
  }

  // --- Menü ve duraklatma ---
  let paused = true;
  let pausedAt = -1e9;
  let pausedFrameDrawn = false;
  let lockedOnce = false;
  function play(a: MenuAction): void {
    audio.start();
    if (a === 'free') {
      parkur.stop();
    } else if (a === 'parkur') {
      sim.vehicle.placeAt(parkur.spawn.x, parkur.spawn.z, parkur.spawn.heading);
      chase.snap();
      parkur.begin();
    }
    menu.hide();
    menu.showHintOnce();
    hud.setVisible(true);
    touch.setVisible(true);
    paused = false;
    audio.setPaused(false);
    input.requestPointerLock();
    last = performance.now();
  }
  function pause(): void {
    if (paused) return;
    paused = true;
    pausedAt = performance.now();
    pausedFrameDrawn = true;
    audio.setPaused(true);
    menu.setBest(parkur.best, parkur.state !== 'off');
    menu.show();
    touch.setVisible(false);
    if (document.pointerLockElement) document.exitPointerLock();
  }
  const menu = new Menu(settings, { onAction: play, onSettings: applySettings });
  menu.setBest(parkur.best, false);
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement) lockedOnce = true;
    // Esc ile fare kilidi bırakılınca oyun duraklar
    else if (lockedOnce && !paused) pause();
  });
  // Tarayıcı kuralı: ses ilk etkileşimde başlar
  window.addEventListener('pointerdown', () => audio.start(), { once: true });
  window.addEventListener('keydown', () => audio.start(), { once: true });

  function onResize(): void {
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.getDrawingBufferSize(bufferSize);
    post.setSize(renderer);
    face.resize(bufferSize.x, bufferSize.y);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', onResize);
  applySettings(settings);
  const tiltF = new Vector3();
  const tiltR = new Vector3();
  const hudData = { speedKmh: 0, gear: 1, lowRange: false, diffLock: false, surface: '', pitch: 0, roll: 0, inside: false };

  let lightsOn = false;
  let lastCount = -1;
  let last = performance.now();
  let acc = 0;
  function frame(now: number): void {
    const tStart = performance.now();
    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    input.poll();
    if (input.pressed('Escape') || input.padButtonPressed(9)) {
      // Fare kilidi Esc ile bırakıldıysa aynı Esc menüyü hemen kapatmasın
      if (paused && now - pausedAt < 400) {
        // yok say
      } else if (paused) {
        if (menu.started) play('resume');
      } else pause();
    }
    if (input.pressed('F3')) perf.toggle();
    if (paused) {
      // Menü arkasında sahne görünsün: duraklatılmışken yalnızca ilk karede çiz
      if (!pausedFrameDrawn) {
        pausedFrameDrawn = true;
        view.update(sim.vehicle, 1);
        rig.update(0.016, view.root.position, view.root.quaternion, sim.vehicle);
        camera.position.copy(rig.pose.position);
        camera.quaternion.copy(rig.pose.quaternion);
        world.update(renderer, scene, 0, camera.position, sim.vehicle, view.root.position, renderer.getPixelRatio() * window.innerHeight / 900);
        post.render(0, rig.inside, 0);
      }
      input.clearPressed();
      input.consumeMouse();
      requestAnimationFrame(frame);
      return;
    }

    if (autopilot.enabled) Object.assign(drive, autopilot.input);
    else {
      const left = input.isDown('KeyA') || input.isDown('ArrowLeft');
      const right = input.isDown('KeyD') || input.isDown('ArrowRight');
      drive.throttle = Math.max(input.isDown('KeyW') || input.isDown('ArrowUp') ? 1 : 0, input.padThrottle, input.touchThrottle);
      drive.brake = Math.max(input.isDown('KeyS') || input.isDown('ArrowDown') ? 1 : 0, input.padBrake, input.touchBrake);
      drive.steer = clamp((right ? 1 : 0) - (left ? 1 : 0) + input.padSteer + input.touchSteer, -1, 1);
      drive.handbrake = input.isDown('Space') || input.padHandbrake || input.touchHandbrake;
    }
    // Parkur geri sayımı: araç bekletilir
    if (parkur.holding) {
      drive.throttle = 0;
      drive.brake = 0;
      drive.handbrake = true;
    }
    // Gamepad düğmeleri: 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 8 Back, 12–15 yön tuşları
    if (input.pressed('KeyR') || input.padButtonPressed(8)) sim.vehicle.reset();
    if (input.pressed('KeyQ') || input.padButtonPressed(4)) toast(sim.vehicle.toggleRange());
    if (input.pressed('KeyX') || input.padButtonPressed(5)) toast(sim.vehicle.toggleDiffLock());
    if (input.pressed('KeyC') || input.padButtonPressed(3)) {
      if (rig.toggle() === 'chase') face.clearFace();
    }
    if (input.pressed('KeyV') || input.padButtonPressed(2)) toast(glass.toggleWipers() ? 'Silecekler açık' : 'Silecekler kapalı');
    if (input.pressed('KeyF') || input.padButtonPressed(15)) glass.washer();
    if (input.pressed('KeyE') || input.padButtonPressed(1)) face.startWipe();
    if (input.pressed('KeyG') || input.padButtonPressed(13)) {
      windowTarget = windowTarget > 0.5 ? 0 : 1;
      toast(windowTarget > 0.5 ? 'Yan cam açılıyor' : 'Yan cam kapanıyor');
    }
    if (input.pressed('KeyL') || input.padButtonPressed(12)) {
      lightsOn = !lightsOn;
      view.model.setHeadlights(lightsOn);
      toast(lightsOn ? 'Farlar açık' : 'Farlar kapalı');
    }

    acc += dt;
    const tPhys0 = performance.now();
    let steps = 0;
    while (acc >= PHYSICS.step && steps < PHYSICS.maxStepsPerFrame) {
      sim.step(drive);
      acc -= PHYSICS.step;
      steps++;
    }
    if (steps === PHYSICS.maxStepsPerFrame) acc = 0;
    const alpha = acc / PHYSICS.step;
    const tPhys = performance.now() - tPhys0;

    const v = sim.vehicle;
    view.update(v, alpha);
    rig.look(input.mouseDX + input.padLookX * 14, input.mouseDY + input.padLookY * 10, settings.mouseSensitivity);
    input.consumeMouse();
    rig.update(dt, view.root.position, view.root.quaternion, v);
    camera.position.copy(rig.pose.position);
    camera.quaternion.copy(rig.pose.quaternion);
    // Yan cam: ~1 sn'de iner/çıkar. Geçişte kamera açık camdan girer; cam o sırada gizlenir
    windowOpen += Math.sign(windowTarget - windowOpen) * Math.min(Math.abs(windowTarget - windowOpen), dt / 1.1);
    view.model.setDriverWindow(windowOpen);
    if (rig.inTransition) view.model.driverWindow.visible = false;
    particles.windowOpen = windowOpen > 0.5;
    if (Math.abs(camera.fov - rig.pose.fov) > 0.01) {
      camera.fov = rig.pose.fov;
      camera.updateProjectionMatrix();
    }
    world.update(renderer, scene, dt, camera.position, v, view.root.position, renderer.getPixelRatio() * window.innerHeight / 900);

    const d = v.drivetrain;
    tiltF.set(0, 0, 1).applyQuaternion(v.quat);
    tiltR.set(1, 0, 0).applyQuaternion(v.quat);
    hudData.speedKmh = v.speedKmh;
    hudData.gear = d.gear;
    hudData.lowRange = d.lowRange;
    hudData.diffLock = d.diffLock;
    hudData.surface = SURFACE_NAMES[sim.surfaces.dominant(v.pos.x, v.pos.z)];
    hudData.pitch = Math.asin(clamp(tiltF.y, -1, 1));
    hudData.roll = Math.asin(clamp(tiltR.y, -1, 1));
    hudData.inside = rig.inside;
    hud.update(dt, hudData);

    // Parkur
    const ev = parkur.update(dt, v.pos.x, v.pos.z);
    if (parkur.state === 'countdown') {
      const n = Math.ceil(parkur.countdown);
      if (n !== lastCount) {
        hud.big(String(n), 0.9);
        lastCount = n;
      }
    } else lastCount = -1;
    if (ev === 'go') hud.big('BAŞLA!', 1);
    else if (ev === 'checkpoint') hud.toast(`Kontrol noktası ${parkur.next}/${CHECKPOINT_COUNT} · ${formatTime(parkur.time)}`);
    else if (ev === 'finish') {
      hud.big(parkur.newRecord ? `Yeni rekor! ${formatTime(parkur.lastTime)}` : formatTime(parkur.lastTime), 4);
      menu.setBest(parkur.best, true);
    }
    gates.update(parkur.state !== 'off', parkur.next, now / 1000);
    if (parkur.state === 'off') hud.setRace(null);
    else {
      const bestTxt = parkur.best !== null ? `En iyi ${formatTime(parkur.best)}` : 'En iyi —';
      const cp = parkur.state === 'finished' ? 'Bitti · Esc ile yeniden başlat' : parkur.next < CHECKPOINT_COUNT ? `Kontrol noktası ${parkur.next + 1}/${CHECKPOINT_COUNT}` : 'Bitişe sür';
      hud.setRace(`${formatTime(parkur.state === 'finished' ? parkur.lastTime : parkur.time)}<small>${cp} · ${bestTxt}</small>`);
    }

    // Ses ve titreşim
    audio.update(dt, v, rig.inside, windowOpen, world.weather.windSpeed);
    let imp = 0;
    for (const w of v.wheels) imp = Math.max(imp, w.impact);
    if (imp > 1.2) input.rumble(Math.min(1, imp / 5), 0.2, 90);
    // Çamur: parçacıklar, cam maskesi, gövde kiri, yüz katmanı
    const weather = world.weather;
    particles.update(dt, v, view.root.position, view.root.quaternion, weather.wind);
    dustLight.setRGB(0.95, 0.97, 1.0).multiplyScalar(0.8 - weather.intensity * 0.25);
    particles.setLighting(dustLight, renderer.getPixelRatio() * window.innerHeight / 900);
    glass.update(renderer, dt, v.speedKmh, weather.intensity);
    bodyDirt.update(dt, v, weather.intensity);
    if (pendingFace >= 0) {
      pendingFace -= dt;
      if (pendingFace < 0) {
        face.hit(0.5, 0.5, true, 0.05);
        events.faceHit('mud', 1);
      }
    }
    if (rig.blend === 0 && Math.random() < weather.intensity * dt * 0.12) face.lensDrop(1);
    face.update(renderer, dt);

    const tRender0 = performance.now();
    if (rig.blend > 0) view.interior.renderMirror(renderer, scene);
    renderer.getDrawingBufferSize(bufferSize);
    glass.setView(rig.inside, bufferSize.x, bufferSize.y);
    renderer.info.reset();
    post.render(dt, rig.inside, v.speedKmh);
    face.render(renderer);
    const tEnd = performance.now();
    perf.cpu(tEnd - tStart, tPhys, tEnd - tRender0);
    perf.update(dt);
    input.clearPressed();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__game = { sim, autopilot, renderer, scene, camera, world, chase, rig, view, particles, glass, face, bodyDirt, events, audio, hud, menu, parkur, play, pause, post, perf, layout };
    // Test betikleri için: ?auto ile menüyü atla
    if (new URLSearchParams(location.search).has('auto')) play('free');
  }
}

start().catch((e) => {
  console.error(e);
  document.body.innerHTML = `<pre style="color:#fff;padding:20px">Başlatma hatası: ${String(e)}</pre>`;
});
