// web/audio.js — 零素材 WebAudio 音效层（B3）。
//
// 不引入音频资产：所有声音用 Oscillator/Biquad/短噪声合成，浏览器原生、无网络请求。
// 设计口径（docs/09 P19/#032/#165）：
//   - 关键反馈优先（胜/负/领奖/开战）> UI 点击/选中 > 行军/到达；
//   - 音头强、残响短，避免连击时糊成一片；
//   - 首次用户手势后才创建 AudioContext（浏览器自动播放策略），未解锁时只记录动作不报错；
//   - 静音状态持久化（localStorage），宿主用 M 切换。
//
// 用法：
//   const sfx = createSfx();
//   window.addEventListener("pointerdown", () => sfx.unlock(), { once: true });
//   sfx.play("click"); sfx.toggleMuted();

const STORAGE_KEY = "wt.audio";
const DEFAULT_VOLUME = 0.6;

const VOLUME = {
  click: 0.5,
  select: 0.55,
  march: 0.6,
  arrive: 0.65,
  engage: 0.7,
  win: 0.8,
  lose: 0.65,
  claim: 0.75,
};

function readFlag(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v;
  } catch {
    return fallback;
  }
}

function writeFlag(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 隐私模式/存储禁用：音效仍可用，只是不记住设置
  }
}

export function createSfx({ volume = DEFAULT_VOLUME, storageKey = STORAGE_KEY } = {}) {
  let ctx = null;
  let master = null;
  let muted = readFlag(`${storageKey}.muted`, "0") === "1";
  let played = 0;
  let unlocked = false;

  function unlock() {
    unlocked = true;
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return ctx;
    }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(ctx.destination);
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
    } catch {
      ctx = null;
      master = null;
    }
    return ctx;
  }

  function tone({ freq, to = freq, dur = 0.12, type = "sine", gain = 0.2, delay = 0 }) {
    if (!ctx || !master) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (to !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(amp).connect(master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function noise({ dur = 0.2, gain = 0.1, cutoff = 900, delay = 0 }) {
    if (!ctx || !master) return;
    const t0 = ctx.currentTime + delay;
    const frames = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(cutoff, t0);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.35), t0 + dur);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.01);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(amp).connect(master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  const RECIPES = {
    click: () => tone({ freq: 720, to: 780, dur: 0.05, type: "triangle", gain: 0.12 }),
    select: () => {
      tone({ freq: 520, to: 620, dur: 0.07, type: "triangle", gain: 0.16 });
      tone({ freq: 780, dur: 0.08, type: "triangle", gain: 0.12, delay: 0.055 });
    },
    march: () => {
      tone({ freq: 190, to: 120, dur: 0.28, type: "sine", gain: 0.18 });
      noise({ dur: 0.3, gain: 0.07, cutoff: 600 });
    },
    arrive: () => {
      tone({ freq: 660, to: 680, dur: 0.09, type: "triangle", gain: 0.18 });
      tone({ freq: 990, dur: 0.12, type: "triangle", gain: 0.14, delay: 0.08 });
    },
    engage: () => {
      tone({ freq: 110, to: 70, dur: 0.22, type: "sine", gain: 0.24 });
      noise({ dur: 0.18, gain: 0.1, cutoff: 500 });
    },
    win: () => {
      [523, 659, 784, 1047].forEach((freq, i) =>
        tone({ freq, dur: 0.2, type: "triangle", gain: 0.18, delay: i * 0.1 }),
      );
    },
    lose: () => {
      [392, 330, 262].forEach((freq, i) =>
        tone({ freq, dur: 0.24, type: "sine", gain: 0.18, delay: i * 0.12 }),
      );
    },
    claim: () => {
      [880, 1175, 1568].forEach((freq, i) =>
        tone({ freq, dur: 0.1, type: "square", gain: 0.07, delay: i * 0.06 }),
      );
    },
  };

  function play(name) {
    played += 1;
    if (muted) return false;
    // 没有用户手势前不创建 AudioContext：避免控制台自动播放警告，也避免 e2e 误报。
    if (!ctx && !unlocked) return false;
    const recipe = RECIPES[name];
    if (!recipe) return false;
    try {
      recipe();
      return true;
    } catch {
      return false;
    }
  }

  function setMuted(next) {
    muted = !!next;
    writeFlag(`${storageKey}.muted`, muted ? "1" : "0");
    if (master && ctx) master.gain.value = muted ? 0 : volume;
    return muted;
  }

  function toggleMuted() {
    return setMuted(!muted);
  }

  function stats() {
    return { played, muted, context: !!ctx, unlocked };
  }

  return {
    unlock,
    play,
    setMuted,
    toggleMuted,
    get muted() {
      return muted;
    },
    stats,
  };
}
