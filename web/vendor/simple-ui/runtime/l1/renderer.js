/* runtime\l1\renderer.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/runtime/l1/renderer.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// L1 渲染器（Three.js 0.160，instanced）：消费 view-model，不碰协议。
//
// 形状（docs/18 §3 / docs/02 §9.1）：
//   - 名牌：圆角底板（SDF shader，1 draw call）+ 逐字形图集文本（1 draw call）
//   - 血条：底板/血量/护盾三段（单 shader，1 draw call，比例来自 hp/maxHp/shield）
//   - 伤害数字：同一字形图集，按 ttlFrames 上浮淡出（与名牌文本共享 draw call）
//   - 地面标记：选中环 + projectile/aoe/summon 形状（1 draw call）
// 更新：view-model 每名义帧一次（10fps）；渲染器在 rAF 里按 100ms 插值，
// 并按 priority → 距离 → 屏幕密度裁剪（selectDense）。
//
// 用法：
//   const l1 = createL1Renderer({ t, palette });
//   scene.add(l1.object);
//   l1.setViewModel(vm);                       // 每个名义帧
//   l1.update(performance.now(), camera, w, h); // 每个 rAF，在 renderer.render 之前
//   l1.dispose();

import * as THREE from "three";
import { validateWorldModel } from "../world-model.js";
import { resolvePalette, FACTION_KEYS } from "./palette.js";
import { projectPoint, selectDense } from "./cull.js";
import { createLabelTracker, createDamageFormatter, layoutText } from "./labels.js";

const SHAPES = { circle: 0, sector: 1, line: 2, cross: 3 };

class GlyphAtlas {
  constructor({ size = 2048, font, fontSize = 32, padX = 2, padY = 2 }) {
    this.size = size;
    this.font = font;
    this.padX = padX;
    this.padY = padY;
    this.lineH = Math.ceil(fontSize * 1.38);
    this.glyphs = new Map();
    this.generation = 0;
    this.dirty = false;
    this.canvas = document.createElement("canvas");
    this.canvas.width = size;
    this.canvas.height = size;
    this.ctx = this.canvas.getContext("2d");
    this.ctx.font = font;
    this.ctx.textBaseline = "top";
    this.ctx.fillStyle = "#ffffff";
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.NoColorSpace;
    this.reset();
  }

  reset() {
    this.ctx.clearRect(0, 0, this.size, this.size);
    this.glyphs.clear();
    this.generation++;
    this.x = 0;
    this.y = 0;
    this.dirty = true;
  }

  glyph(ch) {
    let g = this.glyphs.get(ch);
    if (g) return g;
    const ctx = this.ctx;
    ctx.font = this.font;
    const advance = Math.max(1, Math.ceil(ctx.measureText(ch).width));
    const cellW = advance + this.padX * 2;
    if (this.x + cellW > this.size) {
      this.x = 0;
      this.y += this.lineH;
    }
    if (this.y + this.lineH > this.size) this.reset();
    const gx = this.x;
    const gy = this.y;
    ctx.fillText(ch, gx + this.padX, gy + this.padY);
    const S = this.size;
    g = {
      advance,
      cellW,
      u0: gx / S,
      v0: 1 - (gy + this.lineH) / S,
      u1: (gx + cellW) / S,
      v1: 1 - gy / S,
    };
    this.glyphs.set(ch, g);
    this.x += cellW;
    this.dirty = true;
    return g;
  }

  flush() {
    if (!this.dirty) return;
    this.texture.needsUpdate = true;
    this.dirty = false;
  }
}

const BILLBOARD_VS = /* glsl */ `
attribute vec4 aUv;
attribute vec4 aColor;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vUv = mix(aUv.xy, aUv.zw, uv);
  vColor = aColor;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const TEXT_FS = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  float a = texture2D(uAtlas, vUv).a;
  if (a < 0.02) discard;
  gl_FragColor = vec4(vColor.rgb, a * vColor.a);
}`;

const PILL_VS = /* glsl */ `
attribute vec3 aColor;
varying vec2 vLocal;
varying vec2 vSize;
varying vec3 vColor;
void main() {
  vSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
  vLocal = position.xy * vSize;
  vColor = aColor;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const ROUND_RECT = /* glsl */ `
float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}`;

const PILL_FS = /* glsl */ `
uniform vec3 uPanel;
uniform float uPanelAlpha;
varying vec2 vLocal;
varying vec2 vSize;
varying vec3 vColor;
${ROUND_RECT}
void main() {
  vec2 halfSize = vSize * 0.5;
  float r = min(halfSize.x, halfSize.y);
  float d = sdRoundRect(vLocal, halfSize, r);
  float aa = max(fwidth(d), 0.0001);
  float mask = 1.0 - smoothstep(-aa, aa, d);
  if (mask <= 0.001) discard;
  float bw = max(halfSize.y * 0.16, aa * 1.5);
  float edge = smoothstep(-bw - aa, -bw + aa, d);
  vec3 col = mix(uPanel, vColor, edge);
  float alpha = mix(uPanelAlpha, 1.0, edge);
  gl_FragColor = vec4(col, alpha * mask);
}`;

const HP_VS = /* glsl */ `
attribute vec3 aColor;
attribute float aFill;
attribute float aShield;
varying vec2 vLocal;
varying vec2 vSize;
varying vec3 vColor;
varying float vFill;
varying float vShield;
void main() {
  vSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
  vLocal = position.xy * vSize;
  vColor = aColor;
  vFill = aFill;
  vShield = aShield;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const HP_FS = /* glsl */ `
uniform vec3 uBg;
uniform float uBgAlpha;
uniform vec3 uShield;
varying vec2 vLocal;
varying vec2 vSize;
varying vec3 vColor;
varying float vFill;
varying float vShield;
${ROUND_RECT}
void main() {
  vec2 halfSize = vSize * 0.5;
  float d = sdRoundRect(vLocal, halfSize, halfSize.y * 0.45);
  float aa = max(fwidth(d), 0.0001);
  float mask = 1.0 - smoothstep(-aa, aa, d);
  if (mask <= 0.001) discard;
  float x01 = clamp((vLocal.x + halfSize.x) / max(vSize.x, 0.0001), 0.0, 1.0);
  float inset = max(halfSize.y * 0.2, aa);
  float inner = 1.0 - smoothstep(-aa, aa, abs(vLocal.y) - (halfSize.y - inset));
  vec3 col = uBg;
  float a = uBgAlpha;
  if (x01 <= vFill) {
    col = mix(uBg, vColor, inner);
    a = mix(uBgAlpha, 1.0, inner);
  } else if (x01 <= vFill + vShield) {
    col = mix(uBg, uShield, inner);
    a = mix(uBgAlpha, 1.0, inner);
  }
  gl_FragColor = vec4(col, mask * a);
}`;

const GROUND_VS = /* glsl */ `
attribute float aShape;
attribute float aParam;
attribute vec4 aColor;
varying vec2 vP;
varying float vShape;
varying float vParam;
varying vec4 vColor;
void main() {
  vP = position.xy * 2.0;
  vShape = aShape;
  vParam = aParam;
  vColor = aColor;
  vec4 world = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const GROUND_FS = /* glsl */ `
varying vec2 vP;
varying float vShape;
varying float vParam;
varying vec4 vColor;
float band(float d, float w) {
  return 1.0 - smoothstep(w * 0.35, w, abs(d));
}
void main() {
  float a = 0.0;
  float r = length(vP);
  if (vShape < 0.5) {
    a = band(r - 0.42, 0.07);
  } else if (vShape < 1.5) {
    float ang = atan(vP.y, vP.x);
    float halfA = max(vParam, 0.05);
    float inside = step(r, 0.46) * step(abs(ang), halfA);
    float ring = band(r - 0.42, 0.07) * step(abs(ang), halfA + 0.02);
    float edge = band(abs(ang) - halfA, 0.07) * step(r, 0.44) * step(0.06, r);
    a = max(max(ring, edge), inside * 0.16);
  } else if (vShape < 2.5) {
    a = band(vP.y, 0.45);
  } else {
    float plusShape = max(
      step(abs(vP.x), 0.11) * step(abs(vP.y), 0.48),
      step(abs(vP.y), 0.11) * step(abs(vP.x), 0.48)
    );
    a = plusShape;
  }
  if (a <= 0.001) discard;
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

function makeInstanced(geometry, material, max, attrs, renderOrder) {
  const mesh = new THREE.InstancedMesh(geometry, material, max);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.count = 0;
  const buffers = {};
  for (const [name, size] of Object.entries(attrs)) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(max * size), size);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
    buffers[name] = attr;
  }
  return { mesh, buffers };
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function createL1Renderer(options = {}) {
  const {
    t = (key) => key,
    palette: paletteInput = null,
    style = typeof getComputedStyle === "function" && typeof document !== "undefined"
      ? getComputedStyle(document.documentElement)
      : null,
    font = '600 32px "Microsoft YaHei", "Segoe UI", system-ui, sans-serif',
    fontSize = 32,
    atlasSize = 2048,
    capacity = {},
    elevation = {},
    textHeight = 1.35,
    hpWidth = 3.2,
    hpHeight = 0.4,
    damageHeight = 1.45,
    damageRise = 1.8,
    selectionSize = 3.6,
    markerSize = 5,
    interpolationMs = 100,
    locale,
    maxVisible = 2048,
    densityCellPx = 48,
    toWorld = null,
    originX = 0,
    originY = 0,
    scale = 1,
    validate = false,
  } = options;

  const palette = resolvePalette(paletteInput, style);
  const elev = { name: 3.6, hp: 2.75, damage: 4.1, selection: 0.12, marker: 0.08, ...elevation };
  const cap = { labels: 4096, glyphs: 32768, markers: 1024, ...capacity };
  const padX = textHeight * 0.55;
  const padY = textHeight * 0.22;
  const formatDamage = createDamageFormatter(locale);
  const tracker = createLabelTracker({ interpolationMs });
  const atlas = new GlyphAtlas({ size: atlasSize, font, fontSize });
  const layoutCache = new Map();

  const panelColor = palette.panel;
  const shieldColor = palette.info;

  const textMat = new THREE.ShaderMaterial({
    vertexShader: BILLBOARD_VS,
    fragmentShader: TEXT_FS,
    uniforms: { uAtlas: { value: atlas.texture } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    extensions: { derivatives: true },
  });
  const pillMat = new THREE.ShaderMaterial({
    vertexShader: PILL_VS,
    fragmentShader: PILL_FS,
    uniforms: {
      uPanel: { value: new THREE.Vector3(panelColor[0], panelColor[1], panelColor[2]) },
      uPanelAlpha: { value: 0.84 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    extensions: { derivatives: true },
  });
  const hpMat = new THREE.ShaderMaterial({
    vertexShader: HP_VS,
    fragmentShader: HP_FS,
    uniforms: {
      uBg: { value: new THREE.Vector3(palette.deep[0], palette.deep[1], palette.deep[2]) },
      uBgAlpha: { value: 0.86 },
      uShield: { value: new THREE.Vector3(shieldColor[0], shieldColor[1], shieldColor[2]) },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    extensions: { derivatives: true },
  });
  const groundMat = new THREE.ShaderMaterial({
    vertexShader: GROUND_VS,
    fragmentShader: GROUND_FS,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
    extensions: { derivatives: true },
  });

  const pill = makeInstanced(new THREE.PlaneGeometry(1, 1), pillMat, cap.labels, { aColor: 3 }, 10);
  const hp = makeInstanced(new THREE.PlaneGeometry(1, 1), hpMat, cap.labels, { aColor: 3, aFill: 1, aShield: 1 }, 11);
  const text = makeInstanced(new THREE.PlaneGeometry(1, 1), textMat, cap.glyphs, { aUv: 4, aColor: 4 }, 12);
  const ground = makeInstanced(new THREE.PlaneGeometry(1, 1), groundMat, cap.markers, { aShape: 1, aParam: 1, aColor: 4 }, 5);

  const object = new THREE.Group();
  object.name = "l1-renderer";
  object.add(ground.mesh, pill.mesh, hp.mesh, text.mesh);

  const toWorldFn = toWorld || ((x, y, out) => out.set((x - originX) * scale, 0, (y - originY) * scale));

  const _vp = new THREE.Matrix4();
  const _p = new THREE.Vector3();
  const _proj = { visible: false, sx: 0, sy: 0, depth: 0 };
  const nameItems = [];
  const otherItems = [];
  let camRX = 1, camRY = 0, camRZ = 0, camUX = 0, camUY = 1, camUZ = 0;
  let camPX = 0, camPY = 0, camPZ = 0;
  let attrsDirty = true;
  let lastStats = { labels: 0, names: 0, glyphs: 0, bars: 0, markers: 0, overflow: 0 };

  function getLayout(str) {
    let l = layoutCache.get(str);
    if (l) return l;
    l = layoutText(str, (ch) => atlas.glyph(ch), atlas.padX);
    if (layoutCache.size > 16384) layoutCache.clear();
    layoutCache.set(str, l);
    return l;
  }

  function ensureLayouts(records) {
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const label = rec.label;
      if (label.kind !== "name" && label.kind !== "damage") continue;
      const str = label.kind === "name" ? t(label.textKey) : formatDamage(label.value);
      if (rec._layout && rec._text === str && rec._layoutGen === atlas.generation) continue;
      rec._layout = getLayout(str);
      rec._text = str;
      rec._layoutGen = atlas.generation;
    }
  }

  function setViewModel(vm, nowMs = typeof performance !== "undefined" ? performance.now() : 0) {
    if (validate) {
      const res = validateWorldModel(vm);
      if (!res.ok) throw new Error(`L1 view-model 非法：${res.errors[0]}`);
    }
    tracker.setViewModel(vm, nowMs);
    attrsDirty = true;
  }

  function writeGround(mesh, idx, px, py, pz, dx, dz, w, h) {
    const a = mesh.instanceMatrix.array;
    const o = idx * 16;
    a[o] = dx * w;
    a[o + 1] = 0;
    a[o + 2] = dz * w;
    a[o + 3] = 0;
    a[o + 4] = -dz * h;
    a[o + 5] = 0;
    a[o + 6] = dx * h;
    a[o + 7] = 0;
    a[o + 8] = 0;
    a[o + 9] = -1;
    a[o + 10] = 0;
    a[o + 11] = 0;
    a[o + 12] = px;
    a[o + 13] = py;
    a[o + 14] = pz;
    a[o + 15] = 1;
  }

  function bbArr(a, o, px, py, pz, w, h) {
    a[o] = camRX * w;
    a[o + 1] = camRY * w;
    a[o + 2] = camRZ * w;
    a[o + 3] = 0;
    a[o + 4] = camUX * h;
    a[o + 5] = camUY * h;
    a[o + 6] = camUZ * h;
    a[o + 7] = 0;
    a[o + 8] = 0;
    a[o + 9] = 0;
    a[o + 10] = 1;
    a[o + 11] = 0;
    a[o + 12] = px;
    a[o + 13] = py;
    a[o + 14] = pz;
    a[o + 15] = 1;
  }

  function color3Arr(a, o, col) {
    a[o] = col[0];
    a[o + 1] = col[1];
    a[o + 2] = col[2];
  }

  function color4Arr(a, o, col, alpha) {
    a[o] = col[0];
    a[o + 1] = col[1];
    a[o + 2] = col[2];
    a[o + 3] = alpha;
  }

  function factionOf(camp) {
    const i = (((camp | 0) % 3) + 3) % 3;
    return palette[FACTION_KEYS[i]];
  }

  function update(timeMs, camera, width, height) {
    if (!camera || !(width > 0) || !(height > 0)) return lastStats;
    camera.updateMatrixWorld();
    if (camera.matrixWorldInverse) camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const vp = _vp.elements;
    const e = camera.matrixWorld.elements;
    camRX = e[0];
    camRY = e[1];
    camRZ = e[2];
    camUX = e[4];
    camUY = e[5];
    camUZ = e[6];
    camPX = e[12];
    camPY = e[13];
    camPZ = e[14];
    const fov = camera.isPerspectiveCamera ? camera.fov : 45;
    const tanHalf = Math.tan((fov * Math.PI) / 360);
    const halfH = height * 0.5;
    const scalePx = textHeight / atlas.lineH;
    const records = tracker.sample(timeMs);

    let attempts = 0;
    while (attempts < 2) {
      const gen = atlas.generation;
      ensureLayouts(records);
      if (atlas.generation === gen) break;
      layoutCache.clear();
      for (let i = 0; i < records.length; i++) records[i]._layout = null;
      attempts++;
    }

    nameItems.length = 0;
    otherItems.length = 0;
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      const label = rec.label;
      const kind = label.kind;
      toWorldFn(rec.x, rec.y, _p);
      let el = 0;
      if (kind === "name") el = elev.name;
      else if (kind === "hp") el = elev.hp;
      else if (kind === "damage") el = elev.damage;
      else if (kind === "selection") el = elev.selection;
      const wx = _p.x;
      const wy = _p.y + el;
      const wz = _p.z;
      projectPoint(vp, wx, wy, wz, width, height, _proj);
      if (!_proj.visible) continue;
      const dx = wx - camPX;
      const dy = wy - camPY;
      const dz = wz - camPZ;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      rec._wx = wx;
      rec._wy = wy;
      rec._wz = wz;
      rec._pxPerUnit = halfH / (tanHalf * dist);
      if (kind === "name") {
        const layout = rec._layout;
        if (!layout) continue;
        const w = layout.width * scalePx + padX * 2;
        const h = textHeight + padY * 2;
        let item = rec._item;
        if (!item) item = rec._item = { key: rec.id, rec };
        item.priority = label.priority || 0;
        item.distance = dist;
        item.sx = _proj.sx;
        item.sy = _proj.sy;
        item.halfW = w * 0.5 * rec._pxPerUnit;
        item.halfH = h * 0.5 * rec._pxPerUnit;
        item.visible = true;
        nameItems.push(item);
      } else {
        otherItems.push(rec);
      }
    }

    const selected = selectDense(nameItems, {
      width,
      height,
      cellPx: densityCellPx,
      marginPx: 0,
      maxLabels: maxVisible,
    });

    let pillN = 0;
    let textN = 0;
    let hpN = 0;
    let groundN = 0;
    let overflow = 0;
    const textColor = palette.text;
    const badColor = palette.bad;
    const okColor = palette.ok;
    const pillM = pill.mesh.instanceMatrix.array;
    const pillC = pill.buffers.aColor.array;
    const hpM = hp.mesh.instanceMatrix.array;
    const hpC = hp.buffers.aColor.array;
    const hpFillA = hp.buffers.aFill.array;
    const hpShieldA = hp.buffers.aShield.array;
    const textM = text.mesh.instanceMatrix.array;
    const textUv = text.buffers.aUv.array;
    const textC = text.buffers.aColor.array;
    const groundM = ground.mesh.instanceMatrix.array;
    const groundShapeA = ground.buffers.aShape.array;
    const groundParamA = ground.buffers.aParam.array;
    const groundC = ground.buffers.aColor.array;

    // 名牌：高优先级后写（同 mesh 内后写者覆盖绘制在上层）。
    for (let i = selected.length - 1; i >= 0; i--) {
      const rec = selected[i].rec;
      const label = rec.label;
      const layout = rec._layout;
      if (!layout) continue;
      const textW = layout.width * scalePx;
      const pillW = textW + padX * 2;
      const pillH = textHeight + padY * 2;
      const faction = factionOf(label.camp);
      if (pillN < cap.labels) {
        bbArr(pillM, pillN * 16, rec._wx, rec._wy, rec._wz, pillW, pillH);
        color3Arr(pillC, pillN * 3, faction);
        pillN++;
      } else overflow++;
      const qs = layout.quads;
      for (let q = 0; q < qs.length; q++) {
        if (textN >= cap.glyphs) {
          overflow++;
          break;
        }
        const gq = qs[q];
        const offX = (gq.x + gq.w * 0.5) * scalePx - textW * 0.5;
        bbArr(
          textM,
          textN * 16,
          rec._wx + camRX * offX,
          rec._wy + camRY * offX,
          rec._wz + camRZ * offX,
          gq.w * scalePx,
          textHeight,
        );
        const uo = textN * 4;
        textUv[uo] = gq.u0;
        textUv[uo + 1] = gq.v0;
        textUv[uo + 2] = gq.u1;
        textUv[uo + 3] = gq.v1;
        color4Arr(textC, uo, textColor, 1);
        textN++;
      }
    }

    // 血条 / 伤害数字 / 选中环（视口内全部绘制，不受名牌密度裁剪影响）。
    for (let i = 0; i < otherItems.length; i++) {
      const rec = otherItems[i];
      const label = rec.label;
      if (label.kind === "hp") {
        if (!(label.maxHp > 0)) continue;
        if (hpN >= cap.labels) {
          overflow++;
          continue;
        }
        const fill = clamp01(label.hp / label.maxHp);
        const shield = Math.min(clamp01((label.shield || 0) / label.maxHp), 1 - fill);
        bbArr(hpM, hpN * 16, rec._wx, rec._wy, rec._wz, hpWidth, hpHeight);
        color3Arr(hpC, hpN * 3, factionOf(label.camp));
        hpFillA[hpN] = fill;
        hpShieldA[hpN] = shield;
        hpN++;
      } else if (label.kind === "damage") {
        const layout = rec._layout;
        if (!layout) continue;
        const ttl = label.ttlFrames || 1;
        const alpha = clamp01(1 - rec.ageFrames / ttl);
        if (alpha <= 0) continue;
        const rise = (rec.ageFrames / ttl) * damageRise;
        const grow = 1 + 0.18 * (1 - alpha);
        const dScale = (damageHeight * grow) / atlas.lineH;
        const textW = layout.width * dScale;
        const baseY = rec._wy + rise;
        const col = label.tone === "ok" ? okColor : badColor;
        const qs = layout.quads;
        for (let q = 0; q < qs.length; q++) {
          if (textN >= cap.glyphs) {
            overflow++;
            break;
          }
          const gq = qs[q];
          const offX = (gq.x + gq.w * 0.5) * dScale - textW * 0.5;
          bbArr(
            textM,
            textN * 16,
            rec._wx + camRX * offX,
            baseY + camRY * offX,
            rec._wz + camRZ * offX,
            gq.w * dScale,
            damageHeight * grow,
          );
          const uo = textN * 4;
          textUv[uo] = gq.u0;
          textUv[uo + 1] = gq.v0;
          textUv[uo + 2] = gq.u1;
          textUv[uo + 3] = gq.v1;
          color4Arr(textC, uo, col, alpha);
          textN++;
        }
      } else if (label.kind === "selection") {
        if (groundN >= cap.markers) {
          overflow++;
          continue;
        }
        const faction = factionOf(label.camp);
        writeGround(ground.mesh, groundN, rec._wx, rec._wy, rec._wz, 1, 0, selectionSize, selectionSize);
        groundShapeA[groundN] = SHAPES.circle;
        groundParamA[groundN] = 0;
        color4Arr(groundC, groundN * 4, faction, 0.9);
        groundN++;
      }
    }

    // 地面标记（projectile/aoe/summon）。
    const markers = tracker.markers;
    for (let i = 0; i < markers.length; i++) {
      const rec = markers[i];
      const m = rec.marker;
      const shape = SHAPES[m.shape] !== undefined ? SHAPES[m.shape] : SHAPES.circle;
      if (groundN >= cap.markers) {
        overflow++;
        break;
      }
      const faction = factionOf(m.camp);
      if (shape === SHAPES.line) {
        const from = m.from || [rec.x, rec.y];
        const to = m.to || [rec.x, rec.y];
        toWorldFn(from[0], from[1], _p);
        const ax = _p.x;
        const ay = _p.y;
        const az = _p.z;
        toWorldFn(to[0], to[1], _p);
        const bx = _p.x;
        const by = _p.y;
        const bz = _p.z;
        const mx = (ax + bx) * 0.5;
        const my = (ay + by) * 0.5 + elev.marker;
        const mz = (az + bz) * 0.5;
        projectPoint(vp, mx, my, mz, width, height, _proj);
        if (!_proj.visible) continue;
        let dx = bx - ax;
        let dz = bz - az;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;
        writeGround(ground.mesh, groundN, mx, my, mz, dx, dz, len, markerSize * 0.28);
      } else {
        toWorldFn(rec.x, rec.y, _p);
        const my = _p.y + elev.marker;
        projectPoint(vp, _p.x, my, _p.z, width, height, _proj);
        if (!_proj.visible) continue;
        let dx = 1;
        let dz = 0;
        if (shape === SHAPES.sector && m.from && m.to) {
          toWorldFn(m.from[0], m.from[1], _p);
          const ax = _p.x;
          const az = _p.z;
          toWorldFn(m.to[0], m.to[1], _p);
          const vx = _p.x - ax;
          const vz = _p.z - az;
          const len = Math.hypot(vx, vz);
          if (len > 1e-6) {
            dx = vx / len;
            dz = vz / len;
          }
        }
        toWorldFn(rec.x, rec.y, _p);
        const size = m.kind === "projectile" ? markerSize * 0.5 : markerSize;
        writeGround(ground.mesh, groundN, _p.x, my, _p.z, dx, dz, size, size);
      }
      groundShapeA[groundN] = shape;
      groundParamA[groundN] = shape === SHAPES.sector ? Math.PI / 3 : 0;
      color4Arr(groundC, groundN * 4, faction, 0.85);
      groundN++;
    }

    pill.mesh.count = pillN;
    hp.mesh.count = hpN;
    text.mesh.count = textN;
    ground.mesh.count = groundN;

    if (pillN > 0) pill.mesh.instanceMatrix.needsUpdate = true;
    if (hpN > 0) hp.mesh.instanceMatrix.needsUpdate = true;
    if (textN > 0) text.mesh.instanceMatrix.needsUpdate = true;
    if (groundN > 0) ground.mesh.instanceMatrix.needsUpdate = true;
    if (attrsDirty) {
      pill.buffers.aColor.needsUpdate = true;
      hp.buffers.aColor.needsUpdate = true;
      hp.buffers.aFill.needsUpdate = true;
      hp.buffers.aShield.needsUpdate = true;
      text.buffers.aUv.needsUpdate = true;
      text.buffers.aColor.needsUpdate = true;
      ground.buffers.aShape.needsUpdate = true;
      ground.buffers.aParam.needsUpdate = true;
      ground.buffers.aColor.needsUpdate = true;
      attrsDirty = false;
    }
    atlas.flush();

    lastStats = {
      labels: records.length,
      names: selected.length,
      glyphs: textN,
      bars: hpN,
      markers: groundN,
      overflow,
    };
    return lastStats;
  }

  function dispose() {
    object.removeFromParent();
    pill.mesh.geometry.dispose();
    hp.mesh.geometry.dispose();
    text.mesh.geometry.dispose();
    ground.mesh.geometry.dispose();
    pillMat.dispose();
    hpMat.dispose();
    textMat.dispose();
    groundMat.dispose();
    atlas.texture.dispose();
  }

  return {
    object,
    palette,
    setViewModel,
    update,
    stats: () => lastStats,
    dispose,
  };
}
