# bridge — Go BFF

## 定位

浏览器唯一入口；把 gate/gateway/SKRP2/campaign_srv 包成简单 JSON/WS API。
它是**产品边界**：浏览器不碰 TCP/protobuf（登录/世界流由 BFF 代持）。

## 已实现（P0.3，2026-12-01）

- 默认 `127.0.0.1:18080`（8080 被 IDE 占用；可用 `-addr` 覆盖）。
- 启动时调用 `upstream/simple-art/tools/server_replay.mjs`，把 `-skrp` 转成
  `build/replay/server_replay_data.js`。
- `GET /api/health`、`GET /api/replay`；`/` → `web/`；`/art/**` → `upstream/simple-art`。
- battle3d 页的 `replay_data.js` 返回空数组，`server_replay_data.js` 返回这一场转码数据，
  因此页面只加载指定 `.skrp`，不加载 8 MB 演示合集。
- 实测 `go_replay_920.skrp`：20 单位 / 295 帧；浏览器 `__b3dReady=true`、
  `errors=[]`、`checkRendered().lit=9216/9216`。

```powershell
cd bridge
go build -o ../bin/wtbridge.exe .
cd ..
.\bin\wtbridge.exe -root .
# http://127.0.0.1:18080/
```

| flag | 默认 | 说明 |
|---|---|---|
| `-root` | `.` | 仓库根 |
| `-addr` | `127.0.0.1:18080` | 监听地址 |
| `-skrp` | `battle3d/testdata/go_replay_920.skrp` | 回放输入 |
| `-node` | `node` | Node 可执行 |
| `-art` / `-web` / `-cache` | 仓库内默认目录 | 覆盖路径 |

## 依赖

- `simple-client` 的**公共包（登录 + stream，D4/D14）**；禁止 import `internal/**`。
- gate 的登录/心跳协议（复用 simple-client 的生成类型）。
- gateway 的 stream 连接（world/battle）。
- campaign_srv 的内部 API（gRPC/JSON，二选一，P0 定）。

## API（计划）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/login` | 账号/token → roleId + 会话 |
| GET | `/api/world/stream` | WS：world 快照/增量/通知 |
| POST | `/api/march` | 军团 → 目的地；幂等 `request_id` |
| POST | `/api/battle/enter` | 到达/触发战斗；返回 battleId |
| GET | `/api/battle/:id/stream` | WS：SKRP2 尾部/网关战斗流 |
| GET | `/api/profile` | 等级/资源/章节/英雄 |
| POST | `/api/claim` | 领奖；幂等 |
| GET | `/` `/art/**` | 静态 Web/资产 |

## 下一步（P0.2）

1. 上游暴露公共包（登录 + stream；D14）；
2. 登录 gate，拿到 `gate_addr`/`stream_token`；
3. 连 gateway `world`，把关键帧/增量转成 WS JSON；
4. 浏览器最小页能收到 1 个关键帧 + 后续增量。

> 不在 P0 做鉴权重放/限流/多租户；先保证真实链路。
