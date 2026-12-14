/* screens\i18n.js — 由 simple-ui 同步，请勿手改。
   源：simple-ui/src/screens/i18n.js
   同步：cd simple-ui && npm run vendor:web
   校验：npm run vendor:web -- --check（不一致即失败） */
// 屏幕 i18n：零依赖、无框架。
//
// 屏幕只认 key，不认语言；宿主可以把自建的 t 通过 bind(root, { t }) 传进来（活动页/多语言）。
// 缺 key 时直接返回 key 本身：截图与测试会立刻看见，而不是静默留空白。
import { messages as zhCN } from "./messages.zh-CN.js";

export function createI18n(catalog) {
  return function t(key, params) {
    const text = catalog[key];
    if (text == null) return key;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (_, name) => String(params[name] ?? ""));
  };
}

export const t = createI18n(zhCN);
