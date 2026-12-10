# Agent-First 主界面（对话首页 + 结构化卡片）

用户要求：把「回解」做成像 Sigma 那样的形态——数据由 Agent 调度获取，计划由 AI 在交互界面里制定，主界面换成 AI 对话，其余功能退为小功能。本轮完成计划中的 Phase 0、Phase 1 与 Phase 2。

## 目标与边界

- 目标：`/` 打开即是星澪的对话首页；工具取数产出结构化卡片；AI 负责编排与解释；用户的关键动作仍走确定性写入路径。
- 边界：不引入新框架（继续自研 `runReAct`）、不改数据层与业务口径、不改备份格式语义、保留本地优先与 Pages 双端能力。

## 关键设计

**卡片通道（artifact）**：`shared/artifact-domain.ts` 定义 kind、标题、载荷、摘要（≤800 字符）与确定性动作。工具执行时把真实数据写进 `agent:<cf>:<ac>` 分区并广播 `artifact` 事件，事件只带 id 与摘要；渲染层用 `GET /agent/artifact?id=…` 取回载荷。载荷上限 256 KB（超限降级为摘要提示），每会话最多保留 50 张。

**摘要进模型，数据进界面**：复合只读工具（`home_briefing`、`problem_query`、`mastery_radar`、`plan_today`、`knowledge_query`、`evidence_snapshot`）一次调用产出一屏数据，模型只拿到摘要，因此绕开工具结果 48KB 截断、历史 24KB 裁剪、12 次工具调用与 6 轮模型调用这几道预算。

**直调通道**：`POST /agent/tool` 允许前端直接调用只读工具（首屏卡片与快捷指令用），不经过模型、不占模型预算；写工具不在白名单，修改仍走 `propose_change` 提案确认。

**降级**：`GET /agent/status` 在无账号、无密钥时仍可读（放在 `requireOwner()` 之前）。未绑定账号、未配置 AI、模型不可达或用户手动切换时，主界面降级为经典训练台（导航「今日训练」→ `/classic`），复习、重做记录、备份不受影响。

**备份兼容**：卡片是可重建产物，留在库里但不进备份；因沿用 `agent:` 命名空间，`restore()` 仍走 `agentRecordSchema.parse`，不触碰未知命名空间会直接报错的兜底分支。

## 前端

- 新增 `src/cards/`：注册表、`CardHost` 与今日题单 / 错题列表 / 题目详情 / 掌握度 / 计划 / 学习证据 / 知识检索卡片，尽量复用 `TrainingLane`、`ProblemTable`、`RadarChart`。
- 新增 `src/agent/useAgentChat.ts`：会话、流式、提案、记忆与卡片时间线的共用逻辑，`/` 与 `/companion` 共用。
- 新增 `src/pages/AgentHome.vue`（对话首页）与 `src/pages/AgentView.vue`（错题库深链接的 Agent 视角卡片，经典页面在其下方，布局位置不变）。
- 路由：`/` → AgentHome，`/classic` → 经典训练台，`/problems`、`/problems/:key` → AgentView；导航仍为 9 项，「星澪伙伴」入口并入对话首页。
- 首页状态判定为「探测中 / 对话 / 经典」三态，未探测完不会先闪经典界面；经典模式下 AgentHome 不再输出第二个 `h1`。

## 验证

- 单元测试新增 `tests/artifact.test.ts`（6 项）：状态接口、直调工具、模型产出卡片且上下文只有摘要、备份排除卡片、载荷上限。
- 端到端新增 `tests/e2e/agent-home.spec.ts`：首屏卡片不等待模型、快捷指令出卡片、对话可用、经典模式回落。
- 既有断言首页的用例通过 `tests/e2e/helpers/classic.ts` 显式固定经典模式，避免受其它用例留下的 AI 配置影响。

## Phase 2：复盘与数据中心卡片化（2026-12-10）

- 新增复合只读工具 `contest_report`、`training_stats`；`monthly_report` 沿用既有模型工具，额外产出一张月报卡片。
- 口径复用既有纯函数：赛时画像用 `contestPerformance`（与计划难度校准同一份），数据中心用 `buildInsights` 与 `combinedStatistics`，月报用 `monthlyReport`；卡片不自造指标，也不新增数据层。
- 复盘卡覆盖 Codeforces 与 XCPC：校赛行直接搬运原始历史与复盘记录，不复制 `ContestHub` 的派生口径；AtCoder 赛事的分析口径在 AtCoder 服务内，仍只在经典列表出现。
- 卡片载荷的类型契约放在 `shared/agent-tools.ts`（`ContestReportPayload`、`TrainingStatsPayload`、`MonthlyReportPayload`）：工具按此产出、卡片按此消费，字段不匹配会在类型检查里暴露，而不是在卡片里留一份自声明接口。
- 新增卡片 kind `insights`，配套 `ContestReportCard`、`InsightsCard`、`MonthlyReportCard`；指标块使用独立类名 `.agent-stat`，避免与经典页面的 `.metric` 定位器冲突；雷达图组件新增 `variant="card"`，卡片不与经典页面共用 `.mastery-radar` 定位器。
- 抽出 `src/cards/AgentPanel.vue` 复用「Agent 视角面板」逻辑，`AgentView`（错题库）、`AgentContests`（比赛复盘）、`AgentInsights`（数据中心）共用；经典页面在前、卡片在后，既有布局与断言不受影响；两个新页面按需加载，不进首屏包。
- 首页快捷指令扩展为八项，新增「比赛复盘」「数据中心」「月度报告」。
- 验证：新增 `tests/phase2-cards.test.ts`（6 项）与 `tests/e2e/agent-review.spec.ts`（2 项，本地与 Pages 均通过）。

## 未完成（后续阶段）

- Phase 3：知识中心、连战、成长卡片化。
- Phase 4：删除经典页面组件，只保留经典模式所需的最小界面。
- `problem_detail` 工具目前仍把完整题目记录交给模型（单题体量小且解题助手依赖原文），只对批量数据走摘要；如需严格收敛可在下一轮调整。
