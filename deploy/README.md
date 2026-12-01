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
| BFF | 18080（dev；8080 被 IDE 占用） |

> 同一 world 的 battle_orch 多实例必须不同端口（上游约束）。

## 已实现（P0.1 / P0.2 / P0.3，2026-12-01）

- `build.ps1`（仓根）：overlay 构建，复制上游 `src/{framework,pb,service,share}` + `game`；
- `deploy/dev.ps1`：`-Action build|sync|start|stop|restart|status|all`，经 SSH
  （`D:/ssh_key/id_rsa`，端口 1000）同步到容器 `/app/simple-server`；
- `deploy/config/campaign.ini`：`start = "game/service/campaign_srv.lua"`，debug console 21038；
- `deploy/launcher/campaign`：容器启动脚本；
- `bridge/`（宿主机，不部署到容器）：P0.2/P0.3 BFF，默认 `127.0.0.1:18080`；
  gate 登录 + WS world 流 + battle3d 回放数据。

```powershell
powershell -NoProfile -File build.ps1
powershell -NoProfile -File deploy\dev.ps1 -Action all

cd bridge
go build -o ../bin/wtbridge.exe .
cd ..
.\bin\wtbridge.exe -root . -gate 127.0.0.1:20031
# battle3d: http://127.0.0.1:18080/
# world:    http://127.0.0.1:18080/world.html
```

P0.2 联调还要求：容器内 gate（20031）+ 20031 SSH 隧道 + 宿主机 gateway
（`--world-synth`，20035）；完整命令见 `bridge/README.md` 的“本地联调”。

## 待实现

1. P0.4：battle-service / worldsim / gateway / battle_orch 全栈编排与 6v6。

## 纪律

- 密钥（HMAC/stream secret）走 env，不入库；示例值只用于本地。
- 部署脚本 `.ps1`/`.sh` 保持 ASCII（上游同类脚本的编码坑）。
- 不把 `engine/`、二进制、日志入库。
