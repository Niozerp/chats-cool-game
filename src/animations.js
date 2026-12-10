// Render-layer animation helpers: blocky-character skeletal mixer, car wheels/suspension, and floating labels.
import * as THREE from 'three';

/**
 * Wrap a loaded blocky-character GLTF with a smooth AnimationMixer state machine.
 */
export function createCharacterAnimator(gltf) {
  const mixer = new THREE.AnimationMixer(gltf.scene);
  const clips = new Map();
  for (const clip of gltf.animations ?? []) {
    clips.set(clip.name, mixer.clipAction(clip));
  }
  let currentName = null;
  let currentAction = null;

  function play(name, { fade = 0.14, loop = THREE.LoopRepeat, speed = 1 } = {}) {
    const next = clips.get(name) ?? clips.get('idle');
    if (!next) return;
    if (currentName === name) {
      next.timeScale = speed;
      return;
    }
    next.reset();
    next.setLoop(loop, loop === THREE.LoopOnce ? 1 : Infinity);
    next.clampWhenFinished = loop === THREE.LoopOnce;
    next.timeScale = speed;
    next.play();
    if (currentAction && currentAction !== next) {
      currentAction.crossFadeTo(next, fade, false);
    }
    currentAction = next;
    currentName = name;
  }

  play('idle');
  return {
    mixer,
    play,
    update: (dt) => mixer.update(dt),
    has: (name) => clips.has(name),
  };
}

/**
 * Locate wheel meshes on a toy-car-kit / racing-kit GLB for spinning & steering.
 */
export function findCarWheels(root) {
  const front = [];
  const rear = [];
  root.traverse((o) => {
    const n = (o.name || '').toLowerCase();
    if (!n.includes('wheel')) return;
    if (n.includes('fl') || n.includes('fr') || n.includes('front')) front.push(o);
    else rear.push(o);
  });
  return { front, rear };
}

/**
 * Animate car wheels (spin + steer) and body tilt (pitch/roll/landing bounce).
 */
export function updateCarVisuals(carObj, wheels, car, input, dt) {
  if (!carObj) return;
  const steer = input.steer ?? 0;
  const isSphereCar = typeof car.vf === 'number';
  const speed = isSphereCar ? Math.hypot(car.vf, car.vl ?? 0) : Math.hypot(car.vx, car.vz);
  const fwd = isSphereCar ? car.vf : car.vx * Math.sin(car.heading) + car.vz * Math.cos(car.heading);
  const spin = (fwd / 0.35) * dt;
  for (const w of wheels.front) {
    w.rotation.x += spin;
    w.rotation.y = -steer * 0.42;
  }
  for (const w of wheels.rear) {
    w.rotation.x += spin;
  }
  // Subtle body roll on drift/steer and pitch on ramp/airborne
  const targetRoll = (car.drifting ? 0.14 : 0.05) * steer * Math.min(1, speed / 6);
  const targetPitch = -(car.pitch ?? 0);
  carObj.rotation.z += (targetRoll - carObj.rotation.z) * Math.min(1, dt * 10);
  carObj.rotation.x += (targetPitch - carObj.rotation.x) * Math.min(1, dt * 10);
}

/**
 * Crisp high-contrast floating badge sprite for world labels.
 */
export function makeLabelSprite(text, bgColor = '#ff4455', scale = 1.1) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 128);
  // Rounded pill
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(16, 20, 224, 88, 28);
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text), 128, 66);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale * 2, scale, 1);
  return sprite;
}
