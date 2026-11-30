// One physical press grants one speaking interval. Cancellation never restarts it.
export function bindPushToTalk(button, start, stop) {
  let held = null;
  function release(finish=false) {
    if (held === null) return false;
    held = null;
    stop(finish===true);
    return true;
  }
  function press(input) {
    if (held !== null || button.disabled) return;
    held = input;
    start();
  }
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary || held !== null || button.disabled) return;
    event.preventDefault();
    button.focus({preventScroll:true});
    button.setPointerCapture(event.pointerId);
    press(event.pointerId);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    button.addEventListener(type, event => { if (held === event.pointerId) release(type==='pointerup'); });
  }
  button.addEventListener('contextmenu', event => event.preventDefault());
  button.addEventListener('keydown', event => {
    if (!['Space','Enter'].includes(event.code)) return;
    event.preventDefault();
    if (!event.repeat) press(event.code);
  });
  button.addEventListener('keyup', event => {
    if (event.code === held) { event.preventDefault(); release(true); }
  });
  button.addEventListener('blur', release);
  window.addEventListener('blur', release);
  window.addEventListener('pagehide', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  return release;
}
