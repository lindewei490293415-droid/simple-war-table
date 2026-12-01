# bridge — Go BFF

## 定位

浏览器唯一入口；把 gate/gateway/SKRP2/campaign_srv 包成简单 JSON/WS API。
它是**产品边界**：浏览器不碰 TCP/protobuf（登录/世界流由 BFF 代持）。

## 依赖

- `simple-client` 的**公共 `streamclient`**（D4）；禁止 import `internal/**`。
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

## 第一个任务

1. 上游加公共 `streamclient`（或临时 bridge 放 simple-client，先跑通）；
2. 登录 gate，拿到 `gate_addr`/`stream_token`；
3. 连 gateway `world`，把关键帧/增量转成 WS JSON；
4. 浏览器最小页能收到 1 个关键帧 + 后续增量。

> 不在 P0 做鉴权重放/限流/多租户；先保证真实链路。
