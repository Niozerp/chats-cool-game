// Shared test fakes for event-target-driven input backends.
export function fakeWindow() {
  const listeners = new Map();
  return {
    // Multiple backends listen on the same window events (move stick + aim
    // stick), so every registered listener is kept and fired in order.
    addEventListener: (n, f) => {
      if (!listeners.has(n)) listeners.set(n, []);
      listeners.get(n).push(f);
    },
    removeEventListener: (n, f) => {
      const arr = listeners.get(n);
      if (arr) listeners.set(n, arr.filter((g) => g !== f));
    },
    fire(n, e) {
      (listeners.get(n) || []).forEach((f) => f(e));
    },
  };
}
