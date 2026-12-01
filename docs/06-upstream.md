# 06 · 上游依赖与跨仓流程

## 1. submodule 清单

| 路径 | 远程 | 用途 |
|---|---|---|
| `upstream/simple-server` | `https://github.com/lindewei490293415-droid/simple-server.git` | 框架/gate/stream/battle_orch/存储 |
| `upstream/simple-battle-go` | `https://github.com/lindewei490293415-droid/simple-battle-go.git` | battle-service/worldsim/gateway/SKRP2 |
| `upstream/simple-art` | `https://github.com/lindewei490293415-droid/simple-art.git` | battle3d/arena3d/heroes3d |
| `upstream/simple-client` | `https://github.com/lindewei490293415-droid/simple-client.git` | Go 串流库/Fyne |
| `upstream/simple-protocols` | `https://github.com/lindewei490293415-droid/simple-protocols.git` | 协议 |
| `upstream/simple-xlsgen` | `https://github.com/lindewei490293415-droid/simple-xlsgen.git` | 配置表工具 |

### 嵌套 submodule

- `simple-server` 自带 `protocols` 与 `skynet`；`simple-client` 自带 `protocols`。
- 初始化：`git submodule update --init --recursive`。
- 产品仓另有顶层 `upstream/simple-protocols` 作为**产品契约**；嵌套副本仅供各上游
  自身构建，不要把两者混用。

## 2. 常用命令

```bash
# 首次
git clone --recurse-submodules <本仓>
git submodule update --init --recursive

# 查看 pin
git submodule status

# 升级某个上游（示例）
git -C upstream/simple-battle-go fetch origin
git -C upstream/simple-battle-go checkout <SHA>
git add upstream/simple-battle-go versions.json
# 跑 overlay + e2e 后提交

# 全部同步到各自 origin/main（只在明确要做批量升级时）
git submodule foreach 'git fetch origin && git checkout origin/main'
```

> 不要用 `git submodule update --remote` 作为日常 bump：它会漂移；显式 checkout SHA
> 并在提交信息里写清 bump 理由与验证。

> **大仓提示**：`simple-art` 资产较大，GitHub clone 偶发 `early EOF` / SSL 断开。
> 可重试，或 `git submodule update --init --depth 1 upstream/simple-art`；
> 也可从本地副本 clone 后把 submodule 的 `remote.origin.url` 改回 GitHub
> （本仓初始化时即用这种方式补齐）。

## 3. 跨仓改动归属

| 需求 | 归属仓库 | 说明 |
|---|---|---|
| battle_orch 多单位/开战入口 | `simple-server` | 已完成 `dda65dd`（`OnStartBattle` N source、`SortOrchUnits`、`pair_key` 排序）；后续 20v20 再扩 |
| SKRP2 每帧 Flush / `--replay-live` | `simple-battle-go` | 实时 3D 尾部 |
| battle3d 注入/实时 API、嵌入模式 | `simple-art` | `window.__b3d` 扩展；不复制 |
| 公共 `streamclient` 包 | `simple-client` | BFF 依赖；Go internal 限制 |
| 核心 gate/stream/协议字段 | `simple-protocols` + 相关仓 | 只有原生客户端/核心变更才动 |
| 游戏规则/内容/章节/奖励 | **本仓** | `game/`、`content/` |
| 战争桌/布阵/客户端壳 | **本仓** | `web/` |
| BFF/部署/e2e | **本仓** | `bridge/`、`deploy/`、`e2e/` |

## 4. 版本清单

- `versions.json`：产品版本 + 上游短 SHA（易读）。
- submodule：完整 SHA（权威）。
- 产品 tag：`v0.x.y`，发布说明写清上游 SHA 与内容版本。
- 升级后必须跑：overlay 编译、game core 测试、全栈 e2e、battle3d 浏览器验收。

## 5. 纪律

- **不修改 `upstream/**` 里的任何文件**；submodule 的 dirty 状态会让 pin 失去意义。
- 需要上游改动时：在上游仓提交/推送 → 本仓 checkout 新 SHA → bump 提交。
- bump 提交与业务代码分开；提交信息写清"为什么升/验证了什么"。
- 上游破坏性变更（协议/字段/状态机）先在本仓 e2e 暴露，再决定是否跟进。
