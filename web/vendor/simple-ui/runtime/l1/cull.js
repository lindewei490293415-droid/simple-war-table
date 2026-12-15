/* runtime\l1\cull.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/runtime/l1/cull.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// L1 投影与屏幕密度裁剪（纯函数，不依赖 three/DOM）。
//
// 契约只提供 priority 序数（docs/18 §3.2）：真正的可见性由渲染器按
// 「优先级 → 距离 → 屏幕占格」决定。vp 是 4x4 列主序矩阵（与
// THREE.Matrix4.elements 同布局）。

export function projectPoint(vp, x, y, z, width, height, out) {
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
  const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
  const cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14];
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  if (!(cw > 1e-6)) {
    out.visible = false;
    out.sx = 0;
    out.sy = 0;
    out.depth = 0;
    return out;
  }
  const nx = cx / cw;
  const ny = cy / cw;
  out.sx = (nx * 0.5 + 0.5) * width;
  out.sy = (1 - (ny * 0.5 + 0.5)) * height;
  out.depth = cz / cw;
  out.visible = nx >= -1 && nx <= 1 && ny >= -1 && ny <= 1;
  return out;
}

// items: [{ key, priority, distance, sx, sy, halfW, halfH, visible }]
// 排序：priority 降序 → 距离升序 → key 升序（完全确定，同输入同输出）。
// cellPx <= 0 时只做视口过滤与 maxLabels 截断；否则按屏幕矩形占格去重
// （被更高优先级/更近的标签占住的格子不再放标签）。
export function selectDense(items, { width, height, cellPx = 0, marginPx = 0, maxLabels = Infinity } = {}) {
  const order = items
    .filter((it) => it.visible)
    .sort(
      (a, b) =>
        (b.priority || 0) - (a.priority || 0) ||
        a.distance - b.distance ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  const chosen = [];
  const inView = (it) => {
    const x0 = it.sx - it.halfW - marginPx;
    const x1 = it.sx + it.halfW + marginPx;
    const y0 = it.sy - it.halfH - marginPx;
    const y1 = it.sy + it.halfH + marginPx;
    return !(x1 < 0 || y1 < 0 || x0 > width || y0 > height);
  };
  if (!(cellPx > 0)) {
    for (const it of order) {
      if (chosen.length >= maxLabels) break;
      if (inView(it)) chosen.push(it);
    }
    return chosen;
  }
  const used = new Set();
  for (const it of order) {
    if (chosen.length >= maxLabels) break;
    if (!inView(it)) continue;
    const x0 = it.sx - it.halfW - marginPx;
    const x1 = it.sx + it.halfW + marginPx;
    const y0 = it.sy - it.halfH - marginPx;
    const y1 = it.sy + it.halfH + marginPx;
    if (x1 < 0 || y1 < 0 || x0 > width || y0 > height) continue;
    const c0 = Math.floor(x0 / cellPx) + 512;
    const c1 = Math.floor(x1 / cellPx) + 512;
    const r0 = Math.floor(y0 / cellPx) + 512;
    const r1 = Math.floor(y1 / cellPx) + 512;
    let collide = false;
    for (let r = r0; r <= r1 && !collide; r++) {
      for (let c = c0; c <= c1; c++) {
        if (used.has(r * 65536 + c)) {
          collide = true;
          break;
        }
      }
    }
    if (collide) continue;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) used.add(r * 65536 + c);
    }
    chosen.push(it);
  }
  return chosen;
}
