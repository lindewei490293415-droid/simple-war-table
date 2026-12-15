// D2 调试工具（docs/09 P23/P24）：阶段耗时记录、?debug=1 覆盖层、F1~F6 快捷键。
//
// createStageRecorder 是纯逻辑（Node 单测可直接动态 import data: URL 或文件），
// 覆盖层/DOM 只在浏览器里调用；table.js / lineup.js 共用同一份记录口径。
// 阶段耗时口径（#073/#248）：
//   - wait  = 等世界/等服务器：march（行军在途）+ battle（等战报）+ claim（领奖往返）
//   - action = elapsedMs - waitMs（加载/操作/渲染/轮询确认延迟）
//   - waits 里按 kind 累计毫秒；进行中的等待计入 pendingMs。

export function createStageRecorder(options = {}) {
  const clock = typeof options.now === "function"
    ? options.now
    : () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const startedAt = clock();
  const stages = {};
  const sequence = [];
  const waits = { march: 0, battle: 0, claim: 0 };
  const opened = {};
  let seq = 0;

  function mark(name, extra) {
    const at = Number((clock() - startedAt).toFixed(1));
    if (!(name in stages)) stages[name] = at;
    const entry = { seq: ++seq, name, at };
    if (extra) {
      for (const k of Object.keys(extra)) entry[k] = extra[k];
    }
    sequence.push(entry);
    if (typeof window !== "undefined" && typeof window.__wtOnStage === "function") {
      try {
        window.__wtOnStage(name, entry);
      } catch {
        // 调试钩子失败不影响主流程
      }
    }
    return at;
  }

  function beginWait(kind) {
    if (!(kind in opened)) opened[kind] = clock();
  }

  function endWait(kind) {
    if (!(kind in opened)) return 0;
    const ms = Math.max(0, clock() - opened[kind]);
    delete opened[kind];
    waits[kind] = (waits[kind] || 0) + ms;
    return ms;
  }

  function snapshot() {
    const elapsedMs = Math.max(0, clock() - startedAt);
    let pendingMs = 0;
    const pending = Object.keys(opened);
    for (const k of pending) pendingMs += Math.max(0, clock() - opened[k]);
    let waitMs = pendingMs;
    const waitsOut = {};
    for (const k of Object.keys(waits)) {
      waitMs += waits[k];
      waitsOut[k + "Ms"] = Math.round(waits[k]);
    }
    if (pendingMs > 0) waitsOut.pendingMs = Math.round(pendingMs);
    const actionMs = Math.max(0, elapsedMs - waitMs);
    const waitRatio = elapsedMs > 0 ? Number((waitMs / elapsedMs).toFixed(3)) : 0;
    const stagesOut = {};
    for (const k of Object.keys(stages)) stagesOut[k] = stages[k];
    return {
      originMs: Number(startedAt.toFixed(1)),
      elapsedMs: Math.round(elapsedMs),
      waits: waitsOut,
      pending: pending.slice(),
      waitMs: Math.round(waitMs),
      actionMs: Math.round(actionMs),
      waitRatio,
      stages: stagesOut,
      sequence: sequence.slice(),
    };
  }

  return {
    mark,
    beginWait,
    endWait,
    snapshot,
    get stages() {
      return { ...stages };
    },
  };
}

export function createDebugOverlay() {
  const el = document.createElement("pre");
  el.className = "wt-debug";
  el.setAttribute("data-ui", "wt.debug");
  el.setAttribute("aria-label", "debug overlay");
  document.body.appendChild(el);
  return {
    el,
    visible: true,
    setText(lines) {
      el.textContent = lines.join("\n");
    },
    toggle() {
      this.visible = !this.visible;
      el.hidden = !this.visible;
      return this.visible;
    },
  };
}

/** F1~F6 快捷键：只拦截已注册的 code，忽略输入控件焦点。 */
export function bindDebugHotkeys(handlers) {
  const onKey = (e) => {
    const fn = handlers[e.code];
    if (!fn) return;
    const target = e.target;
    const tag = String((target && target.tagName) || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || (target && target.isContentEditable)) return;
    e.preventDefault();
    fn(e);
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}

/**
 * 调试回放控制（battle3d iframe 同源）：
 *   slow   = 速度 0.5×（若已暂停则恢复播放）
 *   step   = 暂停并单帧前进（#step.onclick）
 *   normal = 恢复速度 1×
 */
export function applyReplayDebug(iframe, mode) {
  if (!iframe) return { error: "no_replay_iframe" };
  try {
    const w = iframe.contentWindow;
    if (!w || !w.document) return { error: "replay_not_ready" };
    const doc = w.document;
    const b3d = w.__b3d;
    const stateOf = () => ({
      idx: b3d && b3d.state ? b3d.state.idx : null,
      frames: b3d && b3d.state ? b3d.state.frames : null,
      playing: !!(b3d && b3d.runtime && b3d.runtime.playing),
    });
    const speed = doc.getElementById("speed");
    const setSpeed = (v) => {
      if (!speed) return;
      speed.value = String(v);
      speed.dispatchEvent(new w.Event("input", { bubbles: true }));
    };
    const play = doc.getElementById("play");
    const playing = () => !!(w.__b3d && w.__b3d.runtime && w.__b3d.runtime.playing);
    if (mode === "slow") {
      setSpeed(0.5);
      if (!playing() && play) play.click();
      return { mode: "slow", speed: 0.5, ...stateOf() };
    }
    if (mode === "step") {
      if (playing() && play) play.click();
      const step = doc.getElementById("step");
      if (step) step.click();
      return { mode: "step", ...stateOf() };
    }
    if (mode === "normal") {
      setSpeed(1);
      return { mode: "normal", speed: 1, ...stateOf() };
    }
    return { error: "unknown_mode:" + mode };
  } catch (err) {
    return { error: String(err) };
  }
}

export function replayDebugState(iframe) {
  if (!iframe) return null;
  try {
    const w = iframe.contentWindow;
    if (!w || !w.document) return null;
    const b3d = w.__b3d;
    const speed = w.document.getElementById("speed");
    return {
      ready: !!w.__b3dReady,
      idx: b3d && b3d.state ? b3d.state.idx : null,
      frames: b3d && b3d.state ? b3d.state.frames : null,
      playing: !!(b3d && b3d.runtime && b3d.runtime.playing),
      speed: speed ? Number(speed.value) : null,
    };
  } catch {
    return null;
  }
}
