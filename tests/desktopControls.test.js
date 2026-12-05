import { describe, it, expect } from 'vitest';
import { createInputState } from '../src/input.js';
import { desktopBackend } from '../src/desktopControls.js';
import { fakeWindow } from './helpers.js';

// Fake lockable canvas element: pointer-lock engagement is read through the
// document-like target's pointerLockElement, exactly like a real browser.
function fakeCanvas() {
  const listeners = new Map();
  return {
    listeners,
    requestPointerLock() {},
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}

// Document-like target: window events plus the pointerLockElement the
// pointerlockchange handler reads to know whether we are locked.
function fakeDoc() {
  const win = fakeWindow();
  return {
    pointerLockElement: null,
    addEventListener: win.addEventListener,
    removeEventListener: win.removeEventListener,
    fire: win.fire,
  };
}

describe('desktopBackend lock engagement on canvas focus', () => {
  it('focus on the canvas when unlocked requests the pointer lock', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    let requested = false;
    canvas.requestPointerLock = () => { requested = true; };
    const backend = desktopBackend(state, canvas, doc);
    canvas.fire('focus', {});
    expect(requested).toBe(true);
    expect(state.fire).toBe(false);
    backend.dispose();
  });

  it('focus while already locked does not re-request', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    let requests = 0;
    canvas.requestPointerLock = () => { requests++; };
    const backend = desktopBackend(state, canvas, doc);
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange', {});
    canvas.fire('focus', {});
    expect(requests).toBe(0);
    backend.dispose();
  });
});

describe('desktopBackend fire + lock engagement', () => {
  it('click on the canvas when unlocked requests the pointer lock', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    let requested = false;
    canvas.requestPointerLock = () => { requested = true; };
    desktopBackend(state, canvas, doc);
    canvas.fire('pointerdown', {});
    expect(requested).toBe(true);
    expect(state.fire).toBe(false);
  });

  it('click while locked sets fire; mouseup releases it', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    const backend = desktopBackend(state, canvas, doc);
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange', {});
    canvas.fire('pointerdown', {});
    expect(state.fire).toBe(true);
    doc.fire('mouseup', {});
    expect(state.fire).toBe(false);
  });
  it('touch pointerdown on the canvas never requests the pointer lock', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    let requested = false;
    canvas.requestPointerLock = () => { requested = true; };
    desktopBackend(state, canvas, doc);
    canvas.fire('pointerdown', { pointerType: 'touch' });
    expect(requested).toBe(false);
    expect(state.fire).toBe(false);
  });
});

describe('desktopBackend release', () => {
  it('Esc-style pointer lock release clears fire and stops aim accumulation', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    desktopBackend(state, canvas, doc);
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange', {});
    canvas.fire('pointerdown', {}); // fire held
    doc.fire('mousemove', { movementX: 3, movementY: 3 });
    // Esc: the browser exits the lock, pointerLockElement goes null
    doc.pointerLockElement = null;
    doc.fire('pointerlockchange', {});
    expect(state.fire).toBe(false);
    const dx = state.aimDX;
    doc.fire('mousemove', { movementX: 7, movementY: 7 });
    expect(state.aimDX).toBe(dx);
    expect(state.aimDY).toBe(3);
  });
});

describe('desktopBackend aim', () => {
  it('mouse movement while locked writes an accumulated aim delta', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    desktopBackend(state, canvas, doc);
    doc.pointerLockElement = canvas;
    doc.fire('pointerlockchange', {});
    doc.fire('mousemove', { movementX: 4, movementY: -2 });
    doc.fire('mousemove', { movementX: 1, movementY: 3 });
    expect(state.aimDX).toBe(5);
    expect(state.aimDY).toBe(1);
  });

  it('mouse movement while unlocked writes nothing', () => {
    const state = createInputState();
    const doc = fakeDoc();
    const canvas = fakeCanvas();
    desktopBackend(state, canvas, doc);
    doc.fire('mousemove', { movementX: 10, movementY: 10 });
    expect(state.aimDX).toBe(0);
    expect(state.aimDY).toBe(0);
  });
});
