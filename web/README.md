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

## 已实现（P0.2，2026-12-01）

- `world.html` / `world.js` / `world.css`：gate 登录 + BFF WS `world` 流 + 4000×4000 画布。
- HUD 显示 role / pack / frame / entities / keys / notices。
- 实测 role 26045、72 实体、2 个关键帧、frames 4→19，浏览器 console 零错误。
- 入口：`http://127.0.0.1:18080/world.html`，账号 `gui1` / token `tok-1`。

## 已实现（P0.3，2026-12-01）

- `index.html` / `app.js` / `style.css`：HUD + 全屏 iframe。
- HUD 读 `iframe.contentWindow.__b3d`：`READY / units / frames / errors`。
- BFF 提供 `/`、`/art/**` 和动态 `server_replay_data.js`；实测 20 单位/295 帧、
  `__b3dErrors=[]`、`checkRendered().lit=9216/9216`。
- 启动：`.\bin\wtbridge.exe -root .`，打开 `http://127.0.0.1:18080/`。

## 已实现（P0.4，2026-12-01）

- `index.html` 接入真实 6v6 战报：battle 900027 = 6 单位 / 112 帧 / 零错误；
  `checkRendered().lit=9216/9216`。
- 顶部新增「布阵」入口（`/lineup.html`）。

## 已实现（P0.5，2026-12-02）

- `lineup.html` / `lineup.js` / `lineup.css`：9×9 棋盘（左 4 列我方，右 5 列敌方），
  点选英雄 → 点格放置/移动、点已放置格撤下、占位格互换、随机布阵。
- 「开战」→ `POST /api/battle/start`（role + request_id + 3 格阵型）→ campaign 播种/开战
  → BFF 取回放 → iframe 播 battle3d → 结算面板（胜负/帧数/单位/存活/奖励）。
- 「领取奖励」→ `POST /api/claim`；重复点击/重复请求返回 `replayed=true`，不重复入账。
- 开战重试：慢战斗或网关抖动时，同一 `request_id` 每 4s 重试（≤120s），
  `localStorage["wt.pending"]` 保存请求，刷新后自动续取；504 `pending` 时显示 battle id。
- 档案（金/经验/战绩）来自 `GET /api/profile?role=`；实测 900031：胜利 / 101 帧 /
  `__b3dErrors=[]` / lit 9216/9216；金 130→230、经验 40→70。
- 入口：`http://127.0.0.1:18080/lineup.html`（BFF 需带 `-campaign`，见 bridge/README）。

## 下一步

1. P1：战争桌（3D 沙盘/军团/行军），布阵页从结算回路升级为出征入口。
2. 拖放、英雄池/职业/克制提示、多套阵容存档。
3. P2：battle3d 实时注入/镜头过渡。
