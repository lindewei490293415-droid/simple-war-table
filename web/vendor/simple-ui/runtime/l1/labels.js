/* runtime\l1\labels.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/runtime/l1/labels.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// L1 标签状态（纯逻辑，不依赖 three/DOM）。
//
// 渲染器消费的 view-model 是「每名义帧一次」的快照（10fps）；渲染器在 rAF 里
// 按帧间插值，而不是每 rAF 重新投影（docs/18 §3.2）。这里维护：
//   - id 稳定的标签记录（快照新增/移除/更新；source 变化或帧号回退则整体重置）；
//   - 位置插值锚点（新快照到来时从「当前显示位置」起插，避免跳变）；
//   - damage 标签的 ttl：快照只在事件发生帧包含它，渲染器按 ttlFrames 保留并淡出；
//   - markers 的 at 插值；
//   - 伤害数字格式化（Intl，规则 17）与逐字形排版（字形来源由渲染器注入）。

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function createDamageFormatter(locale) {
  let nf;
  try {
    nf = new Intl.NumberFormat(locale, { signDisplay: "always", maximumFractionDigits: 0 });
  } catch {
    nf = new Intl.NumberFormat(undefined, { signDisplay: "always", maximumFractionDigits: 0 });
  }
  return (value) => nf.format(value);
}

// text → 字形 quad 列表。glyphOf(ch) 返回 { advance, cellW, u0, v0, u1, v1 }。
// padX 是图集单元左右留白（quad 左缘比笔位左移 padX，墨迹对齐笔位）。
export function layoutText(text, glyphOf, padX = 0) {
  const quads = [];
  let cursor = 0;
  for (const ch of String(text)) {
    const g = glyphOf(ch);
    if (!g) continue;
    quads.push({ u0: g.u0, v0: g.v0, u1: g.u1, v1: g.v1, x: cursor - padX, w: g.cellW, advance: g.advance });
    cursor += g.advance;
  }
  return { quads, width: cursor };
}

export function createLabelTracker({ interpolationMs = 100 } = {}) {
  const labels = [];
  const byId = new Map();
  const markers = [];
  const markerById = new Map();
  const frameMs = interpolationMs > 0 ? interpolationMs : 1;
  let source = null;
  let frameId = -1;

  function reset() {
    labels.length = 0;
    byId.clear();
    markers.length = 0;
    markerById.clear();
  }

  function sampleRec(rec, nowMs) {
    const a = clamp01((nowMs - rec.t0) / frameMs);
    rec.x = rec.x0 + (rec.x1 - rec.x0) * a;
    rec.y = rec.y0 + (rec.y1 - rec.y0) * a;
    return rec;
  }

  function setViewModel(vm, nowMs = 0) {
    if (!vm || typeof vm !== "object") return;
    if (vm.source !== source || (frameId >= 0 && vm.frameId < frameId)) {
      reset();
      source = vm.source;
    }
    frameId = vm.frameId;

    const list = Array.isArray(vm.labels) ? vm.labels : [];
    const seen = new Set();
    for (let i = 0; i < list.length; i++) {
      const label = list[i];
      let rec = byId.get(label.id);
      if (!rec) {
        rec = {
          id: label.id,
          label,
          x0: label.x,
          y0: label.y,
          x1: label.x,
          y1: label.y,
          t0: nowMs,
          x: label.x,
          y: label.y,
          firstFrameId: vm.frameId,
          ageFrames: 0,
        };
        byId.set(label.id, rec);
        labels.push(rec);
      } else {
        sampleRec(rec, nowMs);
        rec.x0 = rec.x;
        rec.y0 = rec.y;
        rec.x1 = label.x;
        rec.y1 = label.y;
        rec.t0 = nowMs;
        rec.label = label;
      }
      rec.ageFrames = vm.frameId - rec.firstFrameId;
      seen.add(label.id);
    }

    // 移除消失的标签；damage 是事件事实，按 ttlFrames 保留到过期（快照只在事件帧带它）。
    let w = 0;
    for (let i = 0; i < labels.length; i++) {
      const rec = labels[i];
      let keep = seen.has(rec.id);
      if (!keep && rec.label.kind === "damage") {
        rec.ageFrames = vm.frameId - rec.firstFrameId;
        keep = rec.ageFrames < (rec.label.ttlFrames || 1);
      }
      if (keep) labels[w++] = rec;
      else byId.delete(rec.id);
    }
    labels.length = w;

    const mlist = Array.isArray(vm.markers) ? vm.markers : [];
    const mseen = new Set();
    for (let i = 0; i < mlist.length; i++) {
      const m = mlist[i];
      const at = m.at || [0, 0];
      let rec = markerById.get(m.id);
      if (!rec) {
        rec = { id: m.id, marker: m, x0: at[0], y0: at[1], x1: at[0], y1: at[1], t0: nowMs, x: at[0], y: at[1] };
        markerById.set(m.id, rec);
        markers.push(rec);
      } else {
        sampleRec(rec, nowMs);
        rec.x0 = rec.x;
        rec.y0 = rec.y;
        rec.x1 = at[0];
        rec.y1 = at[1];
        rec.t0 = nowMs;
        rec.marker = m;
      }
      mseen.add(m.id);
    }
    if (mseen.size !== markers.length) {
      let w = 0;
      for (let i = 0; i < markers.length; i++) {
        const rec = markers[i];
        if (mseen.has(rec.id)) markers[w++] = rec;
        else markerById.delete(rec.id);
      }
      markers.length = w;
    }
  }

  function sample(nowMs) {
    for (let i = 0; i < labels.length; i++) sampleRec(labels[i], nowMs);
    for (let i = 0; i < markers.length; i++) sampleRec(markers[i], nowMs);
    return labels;
  }

  return {
    setViewModel,
    sample,
    get labels() {
      return labels;
    },
    get markers() {
      return markers;
    },
    get source() {
      return source;
    },
    get frameId() {
      return frameId;
    },
  };
}
