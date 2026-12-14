/* runtime\intents.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/runtime/intents.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// runtime/intents · 零依赖 command bus：屏幕 intent → 宿主命令的公共控制流。
//
// 为什么需要这层：屏幕按契约只派发 intent（AGENTS 规则 9），"命令怎么执行"归宿主；
// 但 pending 标记、幂等键、重试、刷新续取是每个宿主都要的控制流——没有 bus 时
// 各写各的（table.js 与 lineup.js 各一套，语义还有差异，比如只有 lineup 会续取）。
// 本层只管控制流；一次调用怎么发（路径/字段/错误语义）仍在宿主的 attempt 里。
//
// 概念：
//   command    一个 intent 的执行描述（guard / attempt / 重试与持久化策略）
//   attempt    一次尝试：返回 { done, result? } / { retry, note? } / { fatal }；
//              抛异常等同 fatal（意外错误）
//   requestId  幂等键：idempotent 命令自动生成并注入 payload.request_id，
//              重试与刷新续取共用同一个键（服务端按 request_id 幂等）
//   persist    可选持久化：开始时写入，done/fatal 清除，超时保留——刷新后 resume() 续取
//
// 用法（宿主侧）：
//   const bus = createIntentBus({ commands, onBusy, onError });
//   onIntent = (name, payload) => bus.dispatch(name, payload);
//   bus.resume();   // 页面加载时恢复未完成的持久化命令（不阻塞启动）
//
// dispatch 返回值：{ ok, result? } / { ok:false, error, timeout? } / { ok:false, skipped:"busy"|"guard" }。
// busy 串行只按命令名去重：同一条命令进行中再派发会被忽略（屏幕按钮同时被禁用）。

function defaultStorage() {
  // 浏览器用 localStorage；Node/测试环境退化为内存
  if (typeof localStorage !== "undefined") {
    return {
      getItem: (k) => localStorage.getItem(k),
      setItem: (k, v) => localStorage.setItem(k, v),
      removeItem: (k) => localStorage.removeItem(k),
    };
  }
  const mem = new Map();
  return {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
}

function makeRequestId(now, prefix = "") {
  return `${prefix}${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createIntentBus({
  commands = {},
  storage = defaultStorage(),
  now = Date.now,
  delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  onBusy = () => {},
  onError = () => {},
} = {}) {
  const busy = new Map(); // name -> { startedAt }

  function isBusy(name) {
    return busy.has(name);
  }

  function anyBusy() {
    return busy.size > 0;
  }

  // dispatch 与 resume 共用的执行循环；调用方负责先占 busy 并触发 onBusy(true)
  async function run(name, cmd, payload, { requestId, resumed }) {
    const persistKey = cmd.persist?.key;
    const startedAt = now();
    const deadline = cmd.deadlineMs > 0 ? startedAt + cmd.deadlineMs : null;
    let attemptNo = 0;
    try {
      for (;;) {
        attemptNo++;
        let outcome;
        try {
          outcome = await cmd.attempt({
            payload: requestId != null ? { ...payload, request_id: requestId } : { ...payload },
            requestId,
            resumed,
            attempt: attemptNo,
            elapsedMs: now() - startedAt,
          });
        } catch (err) {
          outcome = { fatal: err };
        }
        if (outcome?.done) {
          if (persistKey) storage.removeItem(persistKey);
          return { ok: true, result: outcome.result };
        }
        if (outcome?.fatal) {
          if (persistKey) storage.removeItem(persistKey);
          const error = outcome.fatal instanceof Error ? outcome.fatal : new Error(String(outcome.fatal));
          onError(name, error);
          return { ok: false, error };
        }
        if (deadline !== null && now() >= deadline) {
          // 超时不清持久化：同一 requestId 刷新后还能续取
          const error = new Error(`命令超时：${name}（超过 ${Math.round(cmd.deadlineMs / 1000)}s）`);
          error.timeout = true;
          onError(name, error);
          return { ok: false, error, timeout: true };
        }
        if (outcome?.note !== undefined) {
          cmd.onProgress?.({ note: outcome.note, attempt: attemptNo, elapsedMs: now() - startedAt });
        }
        await delay(outcome?.intervalMs ?? cmd.intervalMs ?? 1000);
      }
    } finally {
      busy.delete(name);
      onBusy(name, false);
    }
  }

  async function dispatch(name, payload = {}) {
    const cmd = commands[name];
    if (!cmd?.attempt) {
      const error = new Error(`intent bus：命令未注册或缺 attempt：${name}`);
      onError(name, error);
      return { ok: false, error };
    }
    if (busy.has(name)) return { ok: false, skipped: "busy" };
    if (cmd.guard && !cmd.guard(payload)) return { ok: false, skipped: "guard" };

    const requestId = cmd.idempotent ? makeRequestId(now, cmd.idempotent?.prefix) : null;
    busy.set(name, { startedAt: now() });
    onBusy(name, true);
    if (cmd.persist?.key && requestId != null) {
      storage.setItem(cmd.persist.key, JSON.stringify({ requestId, payload, at: now() }));
    }
    return run(name, cmd, payload, { requestId, resumed: false });
  }

  // 页面加载时恢复未完成的持久化命令；不 await，不阻塞首帧渲染
  function resume() {
    let resumed = 0;
    for (const [name, cmd] of Object.entries(commands)) {
      const key = cmd.persist?.key;
      if (!key || !cmd.attempt) continue;
      const raw = storage.getItem(key);
      if (!raw) continue;
      let value = null;
      try {
        value = JSON.parse(raw);
      } catch {
        value = null;
      }
      if (!value?.requestId || typeof value.payload !== "object" || value.payload === null) {
        storage.removeItem(key);
        continue;
      }
      if (cmd.persist.ttlMs && now() - Number(value.at || 0) > cmd.persist.ttlMs) {
        storage.removeItem(key);
        continue;
      }
      resumed++;
      cmd.onResume?.({ payload: value.payload, requestId: value.requestId });
      busy.set(name, { startedAt: now() });
      onBusy(name, true);
      run(name, cmd, value.payload, { requestId: value.requestId, resumed: true });
    }
    return resumed;
  }

  return { dispatch, resume, isBusy, anyBusy };
}
