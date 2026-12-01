# web — 产品客户端（Three.js）

## 组成

1. **战争桌**：3D/2.5D 沙盘；城市/据点/资源点/军团；相机环绕/缩放；点击行军。
2. **布阵**：9×9 斜俯视板；英雄池拖放；职业/技能/克制提示；提交阵容。
3. **战斗**：同源 iframe 嵌入 `battle3d`，父页读 `window.__b3d` 做 HUD/验收；
   P0.3 用 BFF 动态数据文件（D15），实时注入 API 留 P2。
4. **HUD/结算**：资源/等级/目标/战报/领奖/回放控制。

## 边界

- 不复制 `battle3d`/`arena3d` 源码；从 `upstream/simple-art` 静态服务资产与页面。
- 战争桌/布阵的玩法交互在本仓；渲染管线/英雄资产复用 simple-art。
- 数据只从 BFF 拿（JSON/WS），不直连 gate/gateway。

## 资产

- `upstream/simple-art/experiments/heroes3d/assets/<hero>/`：38 英雄（.mesh/anim/tex）。
- `battle3d` 页：`upstream/simple-art/experiments/battle3d/index.html`。
- 由 BFF 以 `/art/**` 静态服务；本仓不放 32MB 资产副本。

## 已实现（P0.3，2026-12-01）

- `index.html` / `app.js` / `style.css`：HUD + 全屏 iframe。
- HUD 读 `iframe.contentWindow.__b3d`：`READY / units / frames / errors`。
- BFF 提供 `/`、`/art/**` 和动态 `server_replay_data.js`；实测 20 单位/295 帧、
  `__b3dErrors=[]`、`checkRendered().lit=9216/9216`。
- 启动：`.\bin\wtbridge.exe -root .`，打开 `http://127.0.0.1:18080/`。

## 下一步

1. P0.2：用 BFF 的 world 数据画最小战争桌（点/线/城）。
2. P0.5：9×9 布阵板（拖放/提交阵容）。
3. P2：battle3d 实时注入/镜头过渡。
