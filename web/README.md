# web — 产品客户端（Three.js）

## 组成

1. **战争桌**：3D/2.5D 沙盘；城市/据点/资源点/军团；相机环绕/缩放；点击行军。
2. **布阵**：9×9 斜俯视板；英雄池拖放；职业/技能/克制提示；提交阵容。
3. **战斗**：嵌入 `battle3d`（iframe + `postMessage`），由产品 HUD 包裹；
   后续接上游注入 API 做实时/无缝。
4. **HUD/结算**：资源/等级/目标/战报/领奖/回放控制。

## 边界

- 不复制 `battle3d`/`arena3d` 源码；从 `upstream/simple-art` 静态服务资产与页面。
- 战争桌/布阵的玩法交互在本仓；渲染管线/英雄资产复用 simple-art。
- 数据只从 BFF 拿（JSON/WS），不直连 gate/gateway。

## 资产

- `upstream/simple-art/experiments/heroes3d/assets/<hero>/`：38 英雄（.mesh/anim/tex）。
- `battle3d` 页：`upstream/simple-art/experiments/battle3d/index.html`。
- 由 BFF 以 `/art/**` 静态服务；本仓不放 32MB 资产副本。

## 第一个任务

1. 起一个静态页，iframe 加载 battle3d（静态 `server_replay_data.js`）；
2. `postMessage` 能切换战报/播放/暂停；
3. 用 BFF 的 world 数据画一个最小战争桌（点/线/城）；
4. 布阵板先做静态 9×9 + 拖放占位（不做战斗）。
