# AcM 本地测评机联动

回解与本机运行的 [AcM 测评机](https://github.com/LLLLLei073/acm-local-judge)组成闭环：回解当复习调度大脑，AcM 当判题执行器。

```
回解（127.0.0.1:3210）                      AcM测评机（127.0.0.1:27123）
      │ ▲ ① AcM 每 60s 探测 /api/health        │
      │ │  ② AcM 拉取每日计划 /api/training/day │
      │ │ ── CF 题自动抓题入库 ─────────────────→ 题单「回解·每日计划」
      │ └── ◀── ③ AC 回写（attempts + review）──┘  真实判题重做
      └──── ④ 反向拉取 /api/review-bridge/judge-data ┘  （Bearer 专用令牌）
```

## 回解侧接口（AcM 消费）

| 方法 | 路径 | 说明 |
| ---- | ---- | ---- |
| GET | `/api/health` | 存活探测，返回 `{ok:true}` |
| GET | `/api/training/day` | 每日计划；AcM 只消费 `source=='cf'` 的项 |
| GET | `/api/problems/{key}` | 回写前读取当前 review（嵌套在 `problem.review`） |
| PUT | `/api/problems/{key}/review` | 体 `{review, action:'complete'}` |
| POST | `/api/problems/{key}/attempts` | 体 `{result, minutes, note}` |

访问控制：Host 仅回环；写请求需 `x-review-app: 1` 头；无 CORS（AcM 服务端直连不带 Origin）。

## 阶段 0 口径修复（本轮）

契约核对发现两处不匹配，已修复：

1. **POST attempts(independent) 曾恒被拒**：attempt 要求 `awaitingEvaluation`，而 AcM 的 AC 不来自 CF 同步、永远不会触发它。修复：新增 `ingestAcm`（core-store），把 AcM 判题记录落为 `source:'acm'` 的本地判题提交——`reconcileAcceptedRedo` 据此自然成立 `awaitingEvaluation`，attempt 不再被拒，BKT/成长统计同日 OK 证据链全部打通。
2. **PUT review(complete) 无法标记 mastered**：body 的 status 曾被丢弃。修复：`action:'complete'` 且 body `status:'mastered'` 时，若存在**同日 `source:'acm'` 的 OK 提交**（真实判题证据）则接受 mastered；无证据仍按「请先重做题目」拒绝——不破坏「AI/外部不代填掌握度」的权限模型。

## 阶段 1：测评机数据源（本轮新增）

- **设置**：`设置与数据 → 测评机联动`——AcM 地址（仅 `http://127.0.0.1` / `http://localhost`，可带端口）、judge-data 令牌（password 输入、masked 回显）、自动同步开关（10 分钟周期，可在设置关闭）。唯一 UI 写入 `PUT /api/acm/settings`。
- **同步器** `shared/acm-bridge.ts`：`GET {acm}/api/review-bridge/judge-data?since=游标`（Bearer 令牌、15s 超时）→ 按提交 id 幂等落库（`ingestAcm`）→ 游标推进。`cfKey=null` 的 AcM 自建题忽略。断线/401 均给出可执行错误，存储不受影响。
- **端点**：`GET /api/acm/settings`（masked）、`PUT /api/acm/settings`、`GET /api/acm/status`、`POST /api/acm/sync`（立即同步，前端唯一调用方式为带空 body 的 POST）。
- **备份 v13**：`acm` 命名空间（config 含令牌 + 同步游标）纳入备份/恢复校验；旧备份（≤v12）不受影响。

## 使用

1. 本机同时运行回解（3210）与 AcM（27123），AcM 管理端填回解地址并确认「已连接」。
2. 回解「设置与数据 → 测评机联动」页签：可「自动发现本机 AcM」（探测 27123/27124 端口）或手动填地址，粘贴 judge-data 令牌，保存并立即同步。
3. 在 AcM 重做题目并 AC → 回解自动出现 AcM 提交记录；今日题单的该题显示「AcM 已判 AC」徽章，评价表单默认「独立做对」，一键记录即可推进复习。

令牌泄露：在 AcM 的 settings.json 删除 `reviewBridgeToken` 键重启即重新生成。

## 阶段 2：评价联动（本轮）

- 每日计划的评价任务带 `acmRedo` 标记（当日 AcM 报了 AC 且处于待评价状态）：TrainingLane 显示「AcM 已判 AC」徽章，评价表单默认选「独立做对」。
- 评价仍需用户一键确认（权限模型：外部判题数据 ≠ 自动代填）；确认后 attempt(independent) 由 AcM AC 证据支撑，BKT accepted=true、成长 XP 正常计入。

## 阶段 3：体验增强（部分本轮）

- **星澪数据源**：智能体固定工具集新增 `judge_snapshot` 只读工具——返回本地测评机最近 20 条判题记录（key/判定/时间），讲解重做情况时可直接引用。
- **自动发现**：`GET /api/acm/discover` 探测本机 27123/27124 端口的 AcM healthz，找到即回填地址（不自动保存，需用户确认）；设置页提供按钮。
- 题目详情页的提交下拉自然包含 AcM 记录（来源「AcM 本地判题」）；提交源码抓取对 acm 来源明确报错（本地判题无平台源码页）。
