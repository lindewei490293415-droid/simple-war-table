# deploy — 运行时与部署

## 组成

```text
simple-server 底座（engine/skynet + logic/lua + config）
  + build/lua/game（campaign_srv）
  + battle-service / worldsim / gateway（上游二进制）
  + battle_orch（上游服务）
  + web 静态 + bridge（本仓）
  + Mongo/Redis/etcd（按上游配置）
```

## 端口（参考）

| 服务 | 端口 |
|---|---|
| gate | 20031 |
| stream | 20035 |
| battle-service | 50051（gRPC）/ 50052（ops） |
| worldsim | 50060（line）/ 50061（RPC） |
| gateway | 50062（ctrl）/ 50063（stream） |
| battle_orch | 20037（gRPC）/ 21037（debug） |
| BFF | TBD（建议 8080） |

> 同一 world 的 battle_orch 多实例必须不同端口（上游约束）。

## 第一个任务

1. `dev.ps1`：构建 overlay → 同步容器 → 起 battle-service/worldsim/gateway/battle_orch
   + campaign_srv → 起 BFF；
2. 健康检查：端口 + 关键日志；
3. `stop.ps1` 幂等清理。

## 纪律

- 密钥（HMAC/stream secret）走 env，不入库；示例值只用于本地。
- 部署脚本 `.ps1`/`.sh` 保持 ASCII（上游同类脚本的编码坑）。
- 不把 `engine/`、二进制、日志入库。
