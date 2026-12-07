// Keep the source of truth in the capture pipeline, including a pending permission request.
export function bindMicToggle(button, isActive, start, stop) {
  let revision = 0, pressRevision = 0;
  function turnOff() {
    revision++;
    if (!isActive()) return false;
    stop(false);
    return true;
  }
  button.addEventListener('pointerdown', () => { pressRevision = revision; });
  button.addEventListener('click', event => {
    // A press begun for an old audience must not open the mic for a new one.
    if (button.disabled || document.hidden || (event.detail > 0 && pressRevision !== revision)) return;
    if (isActive()) stop(true);
    else start();
  });
  button.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    if (!event.repeat) button.click();
  });
  window.addEventListener('blur', turnOff);
  window.addEventListener('pagehide', turnOff);
  document.addEventListener('visibilitychange', () => { if (document.hidden) turnOff(); });
  return turnOff;
}
