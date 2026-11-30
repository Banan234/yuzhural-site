export function deferAfterBootstrap(callback) {
  const scheduleIdle =
    window.requestIdleCallback ||
    ((idleCallback) => window.setTimeout(idleCallback, 1200));
  const schedule = () => scheduleIdle(callback, { timeout: 3000 });

  if (document.readyState === 'complete') {
    window.setTimeout(schedule, 0);
    return;
  }

  window.addEventListener('load', schedule, { once: true });
}
