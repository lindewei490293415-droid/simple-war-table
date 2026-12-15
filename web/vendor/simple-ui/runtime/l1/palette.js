/* runtime\l1\palette.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/runtime/l1/palette.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// L1 渲染器调色板：颜色唯一来源是 tokens.css（src/tokens/tokens.json 生成）。
// 这里不发明新色值；FALLBACK 只用于页面没有加载 tokens.css 的场景，必须与
// src/tokens/generated/tokens.css 同步（tests 会比对）。

export const PALETTE_VARS = {
  panel: "--color-surface-panel",
  deep: "--color-surface-deep",
  border: "--color-border-subtle",
  text: "--color-text-primary",
  muted: "--color-text-muted",
  ok: "--color-status-ok",
  bad: "--color-status-bad",
  info: "--color-status-info",
  accent: "--color-status-accent",
  factionBlue: "--color-faction-blue",
  factionPurple: "--color-faction-purple",
  factionTeal: "--color-faction-teal",
};

export const FALLBACK_PALETTE = {
  panel: [13 / 255, 20 / 255, 28 / 255, 1],
  deep: [5 / 255, 7 / 255, 10 / 255, 1],
  border: [34 / 255, 48 / 255, 65 / 255, 1],
  text: [207 / 255, 227 / 255, 245 / 255, 1],
  muted: [127 / 255, 147 / 255, 168 / 255, 1],
  ok: [83 / 255, 192 / 255, 138 / 255, 1],
  bad: [224 / 255, 108 / 255, 117 / 255, 1],
  info: [106 / 255, 169 / 255, 255 / 255, 1],
  accent: [214 / 255, 164 / 255, 90 / 255, 1],
  factionBlue: [90 / 255, 169 / 255, 230 / 255, 1],
  factionPurple: [176 / 255, 125 / 255, 224 / 255, 1],
  factionTeal: [111 / 255, 211 / 255, 199 / 255, 1],
};

export const FACTION_KEYS = ["factionBlue", "factionPurple", "factionTeal"];

// 支持 #rgb / #rrggbb / #rrggbbaa / rgb() / rgba()；也原样接收 [r,g,b(,a)]。
export function parseCssColor(css) {
  if (Array.isArray(css)) {
    if (css.length < 3) return null;
    const ok = css.every((v) => Number.isFinite(v));
    if (!ok) return null;
    return [css[0], css[1], css[2], css.length > 3 ? css[3] : 1];
  }
  if (typeof css !== "string") return null;
  const s = css.trim();
  let m = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (m) {
    const hex = m[1];
    const h2 = (i) => parseInt(hex.slice(i, i + 2), 16) / 255;
    if (hex.length === 3) {
      const h1 = (i) => parseInt(hex[i] + hex[i], 16) / 255;
      return [h1(0), h1(1), h1(2), 1];
    }
    if (hex.length === 6) return [h2(0), h2(2), h2(4), 1];
    return [h2(0), h2(2), h2(4), h2(6)];
  }
  m = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(s);
  if (m) {
    return [
      Math.min(1, Number(m[1]) / 255),
      Math.min(1, Number(m[2]) / 255),
      Math.min(1, Number(m[3]) / 255),
      m[4] === undefined ? 1 : Math.min(1, Number(m[4])),
    ];
  }
  return null;
}

export function readPalette(style) {
  const out = {};
  for (const [key, varName] of Object.entries(PALETTE_VARS)) {
    const raw = style && typeof style.getPropertyValue === "function" ? style.getPropertyValue(varName) : "";
    out[key] = parseCssColor(raw) || FALLBACK_PALETTE[key].slice();
  }
  return out;
}

// 调用方显式传 palette（CSS 字符串或数组）时优先，其余回落到页面 CSS 变量 / 兜底值。
export function resolvePalette(palette, style) {
  if (!palette) return readPalette(style);
  const out = {};
  for (const [key, varName] of Object.entries(PALETTE_VARS)) {
    const given = parseCssColor(palette[key]);
    if (given) {
      out[key] = given;
      continue;
    }
    const raw = style && typeof style.getPropertyValue === "function" ? style.getPropertyValue(varName) : "";
    out[key] = parseCssColor(raw) || FALLBACK_PALETTE[key].slice();
  }
  return out;
}

export function withAlpha(color, alpha) {
  return [color[0], color[1], color[2], alpha];
}
