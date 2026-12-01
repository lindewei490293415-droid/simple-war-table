// Product shell around the upstream battle3d page.
// Same-origin iframe: read __b3d / __b3dErrors for the HUD and for e2e checks.
const frame = document.getElementById('stage');
const statusEl = document.getElementById('status');
const unitsEl = document.getElementById('units');
const framesEl = document.getElementById('frames');
const errorsEl = document.getElementById('errors');
const reloadEl = document.getElementById('reload');

let latest = { ready: false, state: null, errors: [] };

function snapshot() {
  const base = { ready: false, state: null, errors: [], error: null };
  try {
    const win = frame.contentWindow;
    if (!win) return base;
    const errors = Array.isArray(win.__b3dErrors) ? win.__b3dErrors.slice() : [];
    const b3d = win.__b3d;
    if (!b3d) return { ...base, errors, ready: !!win.__b3dReady };
    return {
      ready: !!win.__b3dReady,
      state: b3d.state || null,
      errors,
      error: null,
    };
  } catch (err) {
    return { ...base, errors: [String(err)], error: String(err) };
  }
}

function tick() {
  latest = snapshot();
  const state = latest.state || {};
  const hasErrors = latest.errors.length > 0;
  statusEl.textContent = latest.ready ? 'READY' : hasErrors ? 'ERROR' : 'LOADING';
  statusEl.className = 'chip' + (latest.ready ? ' ok' : '') + (hasErrors ? ' bad' : '');
  unitsEl.textContent = 'units ' + (state.units ?? '—');
  framesEl.textContent = 'frames ' + (state.frames ?? '—');
  errorsEl.textContent = 'errors ' + latest.errors.length;
  errorsEl.className = 'chip' + (hasErrors ? ' bad' : '');
}

function reload() {
  const url = new URL(frame.src);
  url.searchParams.set('battle', '0');
  url.searchParams.set('t', String(Date.now()));
  latest = { ready: false, state: null, errors: [] };
  frame.src = url.toString();
  tick();
}

frame.addEventListener('load', () => {
  latest = { ready: false, state: null, errors: [] };
  tick();
});
reloadEl.addEventListener('click', reload);

window.__wt = {
  snapshot,
  check() {
    try {
      const win = frame.contentWindow;
      if (!win || !win.__b3d || typeof win.__b3d.checkRendered !== 'function') return null;
      return win.__b3d.checkRendered();
    } catch (err) {
      return { error: String(err) };
    }
  },
  reload,
  get latest() {
    return latest;
  },
};

tick();
setInterval(tick, 500);
