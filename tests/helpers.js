// Shared test fakes for event-target-driven input backends.
export function fakeWindow() {
  const listeners = new Map();
  return {
    addEventListener: (n, f) => listeners.set(n, f),
    removeEventListener: (n, f) => listeners.has(n) && listeners.get(n) === f && listeners.delete(n),
    fire(n, e) { listeners.get(n)?.(e); },
  };
}
