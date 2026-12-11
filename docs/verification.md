# 验证记录

## 2026-12-10 Agent-First 主界面（Phase 0–2）

本轮把主界面换成 Agent 对话首页，并让比赛复盘与数据中心长出结构化卡片。自动验证结果：类型检查通过；单元测试 283 项（282 通过、1 跳过、0 失败）；本地与 Pages 构建均通过（首屏包 505.52 kB，Phase 2 前为 504.90 kB）；本地浏览器测试 60 项全部通过；Pages 浏览器测试 61 项中 52 项通过、9 项按环境条件跳过、0 失败。新增用例为 `tests/artifact.test.ts`、`tests/phase2-cards.test.ts`、`tests/e2e/agent-home.spec.ts`、`tests/e2e/agent-review.spec.ts`。

验证边界：智能体对话链路仍以固定夹具回放模型回答，真实模型的工具协议与回答质量未做验收；比赛复盘与数据中心卡片的口径复用既有纯函数，卡片本身不引入新的业务判定；复盘卡覆盖 Codeforces 与 XCPC 原始记录，AtCoder 赛事的分析口径在 AtCoder 服务内，仍只在经典列表出现；经典页面保留在前、Agent 卡片追加在后，Phase 4 删除经典组件前两套界面并存。

## 2026-11-03 日常体验与可靠性

自动备份、训练续接、分析页面分工和四平台状态已实现。当前验证结果与环境边界见 [本轮验收记录](verification/daily-reliability-2026-11-03.md)。未提交、推送或发布。

## 2026-10-23 知识点连战

- 同知识点连续选题、个人 AC 自动换题、补评、暂停恢复、1.1～1.5 倍递增奖励和 v12 备份已实现；统计掌握度与 BKT 学习转移率共享证据，三题先修验证要求保留。
- 核心测试 188 通过、1 项原有可选执行验收跳过；双模式构建通过；服务端浏览器 36 通过，Pages 34 通过、5 项模式限定跳过。连战专项测试包含在上述结果中。
- 详细环境、测试边界与日志见 [连战验收记录](verification/knowledge-battle.md)，功能范围见 [连战实施记录](plans/2026-10-23-knowledge-battle.md)。未提交、推送或部署。

## 2026-10-20 紧凑布局调整

- 压缩通用页头和卡片间距；统计摘要并排、手机图表/领域明细切换、趋势分区、每日题单折叠；账号摘要并排，学习路径详细要求按需展开。
- 修复手机底部导航的内部滚动，全部八入口完整显示；保存栏采用共用导航高度。
- 同一 503 × 706 空统计页面，高度从 1781 降至 1047px（约减少 41%），可滚动距离从 1075 降至 341px（约减少 68%）。图表提前约 220px。滚轮次数取决于设备，未直接测量。见 [测量口径](verification/compact-layout-measurements.json)。
- 类型检查及双端构建通过。完整本地浏览器 **31 通过**；Pages **30 通过、4 项既有模式限定跳过**。新增用例验证四宽度布局、八入口、分区刷新/返回及按需明细；既有十页面三宽度双主题检查通过。
- 本轮没有业务规则变更，未重复执行核心算法测试；完整回归涵盖原有训练、规划、复盘、设置、备份与离线流程。
- [当前预览截图](verification/screenshots/compact-statistics-live.png)、[桌面统计](verification/screenshots/compact-statistics-desktop.png)、[手机设置](verification/screenshots/compact-settings-mobile.png)。设计与实现记录见 [紧凑布局](plans/2026-10-20-compact-layout.md)。日志为 `layout-check.log`、`layout-build.log`、`layout-pages-build.log`、`layout-e2e.log`、`layout-pages-e2e.log`。
- 已更新本地 4174 预览；未提交、推送或发布。

## 2026-10-19 训练工作台重构

范围与逐项文件/用例对应关系见 [F01–F57 验收索引](verification/workbench-matrix.md)，使用方法见 [训练工作台说明](workbench.md)。以下检查使用内存、临时数据库或隔离浏览器存储，不写入用户的正式数据。

### 构建与核心规则

- 类型检查通过。核心测试 171 项中 170 通过、1 跳过、0 失败。跳过项需要显式提供 `LEARNING_TEST_PYTHON`，用于实际执行下载的 Python/C++ 对拍脚本；材料生成、报告导入用例通过，但不称为执行器验收完成。
- BKT 手算及证据筛选、先修图闭包与非法依赖、预算 DP 随机穷举对照、计划预览/采纳/撤回、ReAct 工具循环和 v1–v11 备份兼容均通过。知识缓存额外验证返回值不可污染后续结果、时间截断和账号切换；恢复 epoch 参与缓存失效。
- 正常权限下两种生产构建通过，无需启用受限 Windows 兼容选项。Pages 成功下载 AtCoder 6581 场比赛、9801 道题、5183 条难度模型，生成 116 个离线资源文件。目录数量仅为当次快照。保留第三方大分块及 Zod 注释警告。
- 自动审批容量错误与受限环境 EPERM 曾阻止执行；用户检查后重试成功。`VITE_PRESERVE_SYMLINKS=1` 仍是默认关闭的受限 Windows 构建兼容选项，正常构建未使用。

### 浏览器与视觉

- 本地完整回归：**30 通过，0 失败**（2.0 分钟）。
- Pages 完整回归：**29 通过，4 跳过，0 失败**（2.8 分钟）。跳过项依赖本地服务的数据竞态或故障拦截，不适用于浏览器数据库模式；Pages 自身的离线、持久化、AtCoder 和重做场景均已执行。
- 初始化导航焦点修复后的这轮完整回归已经通过；验收不依赖修改超时或放宽焦点断言。

覆盖 ReAct 六阶段与刷新续接、计划换题/采纳/撤回、账号切换、旧链接和草稿、成长奖励幂等、AI 配置竞态、备份失败无写入、IndexedDB 离线重载及多标签占用。测试使用固定模型，真实执行工具循环并观察工具反馈，不调用用户的模型服务。

十个页面分别在 1440、768、390px 和明暗两主题生成截图；每端 60 张，检查页面没有横向溢出，并人工查看关键页面与子视图。另验证完整图谱超过 40 节点仍可检索、键盘焦点、减少动画、深色月报打印为白底。视觉审查中修复了多根组件导致的设置/补题分区显示错误、手机学习路径排版，以及初始化未结束便导航时的焦点丢失；后者加入延迟打开数据的回归场景。

保留的隔离测试截图：[今日训练](verification/screenshots/today-desktop.png)、[手机学习路径](verification/screenshots/learning-path-mobile.png)、[手机引导复盘](verification/screenshots/guided-review-mobile.png)、[手机设置](verification/screenshots/settings-mobile.png)。完整截图在忽略提交的 `test-results/` 与 `test-results-pages/` 中。

### 体积与算法回放

- [构建比较](verification/build-comparison.json)：首页入口 JS 从 259.20 kB（gzip 90.69）到 280.00 kB（gzip 99.26）；全局 CSS 从 81.38 kB（gzip 16.32）到 80.83 kB（gzip 16.26）。新增算法与交互增加入口体积，不宣称性能提升。Vite 报告资源合计包含字体、图片等，不包括复制的 public 文件；没有把构建耗时作为性能结论。
- 同一周目标夹具下，首页第五项新知任务仍位于 1000px 高度以内，推荐理由展开时也保留该断言。
- [合成回放报告](verification/planner-synthetic-report.json) 可由 `scripts/create-planner-fixture.ts` 与 `scripts/evaluate-planner.ts` 重建。固定 90 分钟预算下，旧规则估计 175 分钟，新计划分配 70 分钟；无真实训练观察，Brier 为 null。这只证明约束处理，不证明学习效率改善。

### 边界与交付

真实 AI 服务兼容性、真实手机、下载脚本的实际执行及长期学习效果尚未验证。未提交、推送或部署。本地预览可执行 `npm run preview:pages`；本次另在 [4174 端口](http://127.0.0.1:4174/contest-review/) 提供已构建预览，进程停止后需重新启动。

本次日志：`refactor-final-core.log`、`refactor-final-check.log`、`refactor-final-build.log`、`refactor-final-pages-build.log`、`refactor-final-e2e.log`、`refactor-final-pages-e2e.log`。日志被 Git 忽略，稳定结论保存在本页。

## 2026-09-19 自动比赛复盘

- 核心测试 27 / 27，覆盖四项公式、并列排名、虚拟场次、零提交正式参赛、赛后补题排除、重判、个人历史时间隔离、缓存保护和 v1/v2 迁移。
- 本地浏览器 3 / 3、Pages 浏览器 4 / 4：新增自动报告、评分依据、建议、笔记保留、刷新持久化、离线报告及网络失败保留缓存；桌面与移动端无横向溢出。
- 真实官方接口独立核对比赛 2000：公开个人参赛记录 `harshit_singhal`，榜单 #8340、官方得分 4、赛前 Rating 910、赛时 4 题 AC / 6 次提交。缺少完整个人历史时正确省略节奏项，产生 90 分暂估分。该验证使用内存数据库，不改个人数据。
- 公式、边界和运行方式详见 [自动比赛复盘](contest-analysis.md)。线上发布仍以对应提交的 GitHub Actions 和部署后浏览器检查为准。

## 首版验证

验证日期：2026-09-18。环境：Windows、Node.js 26.4.0。

## 已通过

- `npm test`：18 / 18。覆盖去重、初次全量、增量、重判、分页位移、中断恢复、安全停止、首次导入未完成时禁止错误地增量截断、复习阶段、账号隔离、备份校验及 API 来源保护。
- `npm run build`：类型检查及生产构建通过。首页与详情页按路由拆包；公式和代码渲染资源仅在详情页加载。
- `npm run test:e2e`：2 / 2。在独立临时数据库中，使用测试专用 CF 固定数据，从浏览器完成绑定 → 同步 → 编辑笔记与公式预览 → 完成复盘 → 手动调整日期 → 重做 → 比赛复盘 → 统计 → 导出与恢复。
- 第二个浏览器场景验证手动添加、忽略和恢复、难度与算法筛选、损坏备份不覆盖数据，以及账号分区隔离。
- 桌面 1440 × 1000 和移动端 390 × 844 截图检查；移动端页面没有横向溢出。完整流程没有捕获到页面 JavaScript 错误。
- `start.ps1` 通过 Windows PowerShell 实际运行，完成构建并启动 127.0.0.1:3210。生产配置为空，没有写入演示账号。
- 数据库关闭重开后，笔记和代码保持；运行中的同步任务重启后显示为中断。
- `npm run build:pages`：浏览器存储版类型检查、静态页面和离线缓存构建通过。
- `npm run test:pages`：3 / 3。前两项完整业务流程在纯静态服务器上通过；另验证 SQLite 版备份迁移、IndexedDB 刷新持久化、离线刷新及编辑导出、多标签页写入保护和恢复前自动备份。浏览器版没有请求本地后端 API。

## 真实 Codeforces 验证

`npm run check:cf` 使用官方 HTTPS API 读取公开账号 tourist，仅使用内存数据库：

| 接口                | 验证结果                 |
| ------------------- | ------------------------ |
| user.info           | 成功返回用户名           |
| user.status         | 成功获取并解析 10 条提交 |
| contest.list        | 成功读取 2154 场比赛     |
| user.rating         | 成功读取 307 条评级记录  |
| problemset.problems | 成功读取 11401 道题目    |

这些数字是当次响应，不是产品固定数据。沙箱内直接访问互联网曾返回 EACCES；正常权限下调用成功，当前预览服务也以正常权限启动。

## 验证边界

- 全历史分页、重试和数据一致性使用固定样例验证；尚未导入用户本人的真实全部历史，因为用户还未填写 handle。
- 真实接口检查与浏览器固定数据测试分别进行；不将测试样例等同于真实完整历史验收。
- 构建有第三方 Zod 注释及详情页体积提示，不影响构建结果。公式、代码展示模块按需加载。
- GitHub Actions 会分别运行核心测试、本地版浏览器测试和 Pages 版浏览器测试，通过后发布；公网发布结果以对应 Actions 和在线检查为准。

## 2026-12-10 Sigma 形态重构（先拆后建）

### 提交拆分（先拆后建）

本次重构分两个提交落地，两个 diff 不混：

- `refactor(ui): 拆除旧界面外壳（先拆：只删不建）`（`3a97049`）—— 只做删除：左侧整栏、顶栏、对话页左小卡、比赛复盘页冗余的批量复盘按钮、右下角 +20 EXP 成长浮层、装饰性英文 eyebrow、旧对话页 `/companion` 与人设头像组件、BackupReminder。净变化 59 个文件，+153 / −949 行；顶栏删除后账号入口与主题切换下移到内容区顶部，`/companion` 改为重定向到首页。
- `feat(ui): Sigma 形态重建（底部三段导航 + 对话主场 + 我的）` —— 重建：自绘图标与品牌标记、底部三段导航（Sig / 开练 / 我的）、首页对话主场、⌘K 命令注册表与卡片 CTA 共用同一 `runXxx()`、「我的」训练数据页、样式与令牌收敛。

C1 是可编译、可构建、单测与浏览器测试全绿的中间状态；C2 落地后回到上表口径。

量化脚本：`scripts/measure-sigma.mjs`（对 Pages 构建逐路由 × 深浅两主题采样，结果写入 `docs/verification/sigma-metrics.json`）。三次测量用同一个脚本、同一条口径，基线与 C1 都在独立 git worktree 里重新检出并构建 Pages 后测得，避免用估计值充当证据。

`docs/verification/sigma-metrics.json` 分三段保存：`baseline` 是重构前的提交 `1f6245d`，`step-a` 是 C1（`3a97049`），`step-b` 是 C2。逐项对比：

| 指标（同一次采样）                          | baseline | step-a | step-b |
| ------------------------------------------- | -------- | ------ | ------ |
| 常驻导航链接数（`nav[aria-label="主导航"] a, aside a, [class*=sidebar] a`） | 13 | 0 | 0 |
| 底部导航项数                                 | 0        | 0      | 3      |
| 首页视口内按钮数                             | 13       | 2      | 1      |
| 首页描边容器数                               | 3        | 1      | 0      |
| 首页阴影容器数                               | 1        | 0      | 0      |
| 首页命中禁用字符串数                         | 2        | 1      | 0      |
| 硬编码 hex 文件数                            | 8        | 8      | 0      |
| 禁用字号（`13px` / `27px`）文件数            | 14       | 14     | 0      |

C1 负责把外壳拆掉（常驻导航链接 13 → 0、描边容器 3 → 1、禁用字符串 2 → 1），C2 负责把新界面建起来（底部导航 0 → 3、描边容器清零、禁用字符串与 hex 与禁用字号清零）。

- 常驻入口改为底部三段导航：Sig（`/`）、开练（`/battle`，沿用连战业务）、我的（`/my`）；其余页面（今日训练、错题库、比赛复盘、知识中心、成长收藏、训练统计、设置与数据）不再是常驻入口，只能由智能体工具调用或 ⌘K 到达。
- 侧栏、顶栏、对话页左小卡、复盘页批量实心按钮、成长浮层、英文 eyebrow 全部删除；DOM 中不再存在 `aside` 与 `[class*=sidebar]`。复盘页的筛选与分页属于复盘业务本身，予以保留。
- 反向验收写在 `tests/e2e/sigma-surface.spec.ts`：常驻入口数、禁用字符串、首屏按钮数、每屏实心 CTA 数、只读卡片无 CTA、自绘图标笔形一致、指示条弹簧与 `prefers-reduced-motion` 降级、⌘K 在无密钥时仍可完成备份。
- 图标预览闸门：`scripts/build-brand-icons.mjs` 从 `src/brand/marks.ts` 生成 SVG 与 PNG，产物在 `docs/verification/brand-icons/`。
- 豁免并已在脚本中写明：`src/styles/tokens.css`（token 定义源）、`src/contest-card.ts`（canvas 下载图生成器，非 DOM 样式）、`index.html` 的 `theme-color`（meta 标签不能引用 CSS 变量）。

## 2026-12-10 底部三段导航的适配修复（C3）

C2 落地后，底部三段导航在视口变化下暴露五类适配缺陷。本轮一次性修掉，并把废弃的旧底栏预留从 CSS 里清干净；导航项数量、DOM 入口数量与既有断言口径均未增加。

### 修掉的问题

| 现象                                                        | 原因                                             | 修法                                                                             |
| ----------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------- |
| 桌面端导航条下方多出约 42px 死白                            | `.workspace` 的 `padding-bottom: 72px` 与实际 62px 导航条叠加，`main` 又叠 32px | 导航条高度收敛为单一来源 `--tab-bar-height: 63px`，内容区预留统一走 `--tab-bar-space` |
| 通知悬在离屏底 129px 的空中                                 | 旧 token `--mobile-nav-height: 104px` 已废弃，偏移量与实际导航条脱节 | 通知偏移改为命中 `.tab-bar` 时按实际导航条高度抬升                            |
| 详情页底部残留 112px 死白                                   | 窄屏下 `.workspace` 仍按旧底栏预留 104px + 8px，而详情页根本没有底栏 | 删除该预留规则                                                                 |
| 长对话时输入框被导航条压住                                 | `.astra-log` 用 `height: clamp(...)` 撑高，首页布局不是内部滚动容器 | 首页改为整屏应用壳（`100dvh` + 消息区内部滚动），输入栏常驻导航条正上方        |
| 缩放窗口后指示条停在旧坐标                                 | 指示条只在路由变化时测量                         | 指示条改挂到新的 `.tab-bar__group`，并用 `ResizeObserver` 随容器尺寸重算         |

### 结构变化

- 导航条从「560px 居中悬浮块」改为「通栏贴底 + 内部居中分组」：`.tab-bar` 铺满视口宽度、顶部一条发丝线，三项在 `.tab-bar__group`（`width: min(560px, 100%)`）里排布。窄屏铺满整宽，宽屏收成一段不散开的入口。
- 废弃 token `--mobile-nav-height` 整条移除，替换为 `--tab-bar-height` / `--tab-bar-safe` / `--tab-bar-space`；引用它的三处（通知偏移、`.workspace` 预留、复盘编辑栏 sticky 偏移）同步改掉。
- 随 token 一并删除的死代码：`.growth-reward` 一整套 CSS（C1 删除成长浮层后已无对应元素）、`ReviewEditor.vue` 里指向旧 token 的 sticky 偏移；打印样式里补上导航条与详情页页头的隐藏（固定定位的导航条原本会在每一页重复印出）。

### 验证

- `vue-tsc --noEmit` 通过；单元测试 283 项（282 通过、1 跳过、0 失败），既有断言口径未改。
- `npm run build` 与 `npm run build:pages` 均通过。
- 本地浏览器测试 73 项全绿（原 70 项 + 新增 3 项）；Pages 浏览器测试 74 项中 64 通过、9 跳过、1 失败（失败的是 `weekly.spec.ts`，属既有间歇失败，见「已知边界」；同一断言在 C2 基线上也复现）。
- 新增 `tests/e2e/tab-bar-adapt.spec.ts`（3 项）：① 导航条贴底、通栏、高度稳定，缩放后指示条仍与激活项对齐，宽屏三项分组居中；② 输入栏不被导航条压住、通知被抬到导航条之上；③ 详情页无底部死白且没有底栏。用例按「一次加载 + 连续改视口」组织，只开三个浏览器上下文。
- 手工测量（Chromium）：1440 / 900 / 390 三档视口下导航条底边与视口底边重合、高度 63px、指示条与激活项偏移 0px、输入栏底边与导航条顶边重合；390×560 矮视口下同样成立；注入 `--tab-bar-safe: 34px` 后导航条高 97px、输入栏仍紧贴其上；`/my` 滚到底时末尾内容距导航条 13px。
- `node scripts/measure-sigma.mjs --label step-c`：逐路由 × 深浅两主题的采样结果与 `step-b` 完全一致（常驻导航链接 0、底部导航 3、首页按钮 1、首页描边容器 0、首页阴影容器 0、禁用字符串 0、硬编码 hex 文件 0、禁用字号文件 0）。`docs/verification/sigma-metrics.json` 现有四段：`baseline` / `step-a` / `step-b` / `step-c`。

### 已知边界

- 浏览器全量回归在本机不是完全稳定的：`tests/e2e/weekly.spec.ts` 的「补题清单」断言会间歇失败。已定位到根因并修复（见下一节）。
- 桌面端导航条形态取「通栏 + 560px 居中分组」，是按移动端参考图做的适配取舍，尚未经用户确认。
- Chromium 上安全区高度恒为 0，`--tab-bar-safe: 34px` 为注入模拟；真机安全区与折叠屏未验证。

## 2026-12-11 Pages 端补题写入丢失的根因修复（C4）

### 症状

`tests/e2e/weekly.spec.ts` 的「赛后补题清单」段间歇失败：页面显示「已 AC 0 / 0 题、还没有补题」，`getByText('Old B')` 找不到元素。该失败在 Pages（浏览器存储）端高频出现（修复前跑过的 6 次 Pages 全量回归里失败 4 次），本地（服务端 SQLite）端未复现——本地端写入走服务端事务，即使客户端随后整页重载，服务端那侧的数据已经落库。本地端曾出现过同一用例文件的另一次失败（`weekly.spec.ts:125` 的计划目标用例），现场是 `page.goto: net::ERR_NO_BUFFER_SPACE`（操作系统套接字缓冲区耗尽），与补题写入无关。

### 根因（实测定位，非推测）

「未 AC 题加入补题清单」在浏览器存储模式下是一次异步 IndexedDB 写入（`src/browser/database.ts` 的 `flush()`：导出 SQLite 字节 → 写入 `files` object store）。用例点完按钮就立刻 `page.goto('/insights')`——该路径相对 baseURL 解析到站点根目录，触发**整页重载**，未完成的 IndexedDB 事务随之被中止，写入丢失。

对照实验（同一 Pages 构建，各 5 次）：

| 时序                                    | 写入留存 |
| --------------------------------------- | -------- |
| 点完立刻整页跳页                        | 0 / 5    |
| 等应用的完成提示出现后再跳页            | 5 / 5    |

点击到写入提交可见的实测耗时约 65 ms。`beforeunload` 守卫实测：点完立刻整页跳页时守卫 **8 / 8 次触发**（0 ms 延迟下也是 8 / 8），即真实用户会收到「离开此网站？」提示；守卫拦截的语义是「提示用户由用户决定是否离开」，不是「自动保证写入不丢」。写入在 10 ms 及以上延迟后跳转时 12 / 12 留存。

守卫窗口有一处缺口：`pendingWrites` 在 `src/browser/database.ts` 的 `flush()` 内自增，而 `flush()` 由 `src/browser/api.ts` 在路由处理之后才调用，因此「内存态已改、IndexedDB 尚未开始写」这段区间内若发生整页卸载，守卫不会触发。本轮未改产品代码，该缺口留到 C5 修复。

### 修复

`tests/e2e/weekly.spec.ts` 在点击后等应用自己的完成信号（「已将 N 道未 AC 题加入补题清单」提示出现即代表写入已提交）再跳页，与 `workflow.spec.ts` 的「保存比赛复盘」写法一致。产品代码未改：数据模型、写入路径与守卫行为都不动。

### 验证

- Pages 端该用例 `--repeat-each=6`：12 / 12 通过（修复前同组必然失败）。
- Pages 全量回归 74 项：65 通过 / 9 跳过 / **0 失败**（修复前为 64 通过 / 1 失败）。
- 本地全量回归 73 项全绿；283 项单测 282 通过 / 1 跳过 / 0 失败。
- 以上四组（目标用例 12/12、Pages 全量、本地全量、单测）都在 C4 的提交文本上复跑过；此后只改过本文档，C5 的产品改动另行验证（见下一节）。
- `weekly.spec.ts` 其余断言口径保持不变，只补了一条等待。

### 同类模式排查

全量扫了 `tests/e2e/` 下所有 `.spec.ts`，找「点完某处后立刻整页卸载（`page.goto('/...')` 或 `page.reload()`）且中间没有任何完成信号等待」的地方。判据做了自检：把修复前的 `weekly.spec.ts` 喂进同一判据，能抓到 2 处原始缺陷点（补题按钮后的两跳），说明判据能命中真缺陷、不是空转。

判据在全量套件里命中 10 处，逐个查过，只有 1 处是真的写操作，其余都是导航或取消：

| 位置                                                    | 点击的东西                    | 为什么不是同一个缺陷                                                                |
| ------------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------- |
| `knowledge-continuation.spec.ts:47-48`                  | 「取消收藏」                  | 唯一一处真写操作，但收藏走 `localStorage.setItem`（`src/knowledge-reading.ts`），**同步写**，卸载打断不了；该文件在 Pages 端 `--repeat-each=4` 跑 40 项全绿 |
| `analysis.spec.ts:91`                                   | 「成绩与建议」页签            | 纯路由切换                                                                          |
| `knowledge.spec.ts:121`                                 | 「取消编辑」                  | 取消而非提交，不写库                                                                |
| `motion.spec.ts:59`、`motion.spec.ts:92`                | 底部导航「我的」「开练」      | 纯路由跳转                                                                          |
| `planning.spec.ts:78`                                   | 「计划」页签                  | 纯路由跳转                                                                          |
| `sigma-surface.spec.ts:197`、`sigma-surface.spec.ts:207` | 底部导航「我的」「开练」      | 纯路由跳转                                                                          |
| `workbench.spec.ts:15`、`workbench.spec.ts:21`          | 「备份与恢复」「比赛报告」页签 | 纯路由切换                                                                          |

浏览器存储模式下所有写操作都走同一条异步 IndexedDB 落盘路径（`src/browser/api.ts` 在每个写路由处理完才调 `runtime.flush()`），所以补题写入并不特殊；它特殊的地方在于：它是唯一一个「写完立刻整页卸载、且中间不等任何完成信号」的写入——别的写入要么等到了提示（`workflow.spec.ts` 的「比赛复盘已保存」），要么写的是 `localStorage`（同步写）。只有它会丢。

### 与「只追加 E2E」约定的偏离

本轮**改了一条既有用例**（`tests/e2e/weekly.spec.ts`），而不是新增用例。原因是失败断言本身就位于这条用例内部：只追加新用例无法让这条既有用例转绿。改动仅是「点击后等应用完成提示」一条等待，未删改任何断言、未放宽任何口径；该文件其余部分逐字未动。

## 2026-12-11 写请求「未落盘窗口」的守卫修复（C5）

C4 留下的缺口：守卫只覆盖落盘阶段，不覆盖「内存态已改、尚未落盘」的区间。

### 缺口的真实形状

`flush()` 从被调用到 `pendingWrites++` 全程同步，所以「改完内存立刻落盘」的同步写路由（如补题）窗口为零。真正有窗口的是先改内存、中间 `await`、最后才落盘的异步写路由：`/agent/*`、`/learning/*`、`/training/battle/*`、`/acm/sync`、`/xcpc/*` 等——它们在路由处理里等网络或模型返回，落盘要等到 `browserApi` 末尾那次 `runtime.flush()`。

### 修复

守卫窗口从「落盘阶段」扩到「整个写请求」：

- `BrowserRuntime` 新增 `beginWrite()` / `endWrite()`，与 `flush()` 共用 `pendingWrites`，守卫条件一行未改。
- `browserApi` 在写请求开始时 `beginWrite()`，在 `finally` 里 `endWrite()`；`assertWritable()` 抛错时不会误开窗口（用 `writeWindow` 标记是否真的开过）。
- 自动后台请求（`/training/recent` 近期提交检查、`/learning/agent` 自动学习调整）不计入窗口：它们不是用户写的，丢了会自己重跑；而首页一挂载就会自动发这两条，给它们弹「离开此网站？」只会打扰正常浏览。

数据模型、写入路径、落盘时机与守卫语义都没动——守卫仍然是「提示用户由用户决定是否离开」，不是自动保存。

### 验证

- 守卫覆盖（Pages 构建，各 3 次）：把 Codeforces `user.info` 挂住，让绑定请求停在「已发出、未落盘、也没有后台任务在跑」的飞行途中，再整页卸载。修复前守卫触发 0 / 3，修复后 3 / 3。
- 不误伤自动请求（各 3 次）：让首页自动发的近期提交检查挂在飞行途中再整页卸载，守卫触发 0 / 3（期望 0）。
- `vue-tsc --noEmit` 通过；283 项单测 282 通过 / 1 跳过 / 0 失败（断言口径未改）。
- `npm run build` 与 `npm run build:pages` 均通过。
- 本地浏览器测试 73 项全绿；Pages 浏览器测试 74 项：65 通过 / 9 跳过 / 0 失败。

## 2026-12-11 UI 全面升级 S0：渲染适配器与基线

渲染适配器 `.design/render.adapter.json` 已接入并通过 `adapter_check`（无警告）。三条命令均实跑成功：

- `node .design/tools/render.mjs` —— 构建 Pages 产物并起 preview，输出 `READY http://127.0.0.1:4173/contest-review/`。
- `node .design/tools/capture.mjs --route /my --seed` —— 先恢复确定性种子数据再截图，产物 `.design/artifacts/smoke-my-light.png`。
- `node .design/tools/regions.mjs --route /my` —— 输出可指认区域的包围盒（本次命中 `tab-bar` / `main` / `metrics`）。

种子数据由 `npx tsx .design/tools/seed.ts` 生成（`.design/fixtures/seed-backup.json`，备份版本 13：两场比赛、12 道手动题、每周目标与一条已完成的同步任务）。

基线（提交 `5f3d760`，本阶段未改动任何产品代码）：

- 单测 283 项：282 通过 / 1 跳过 / 0 失败。
- 本地浏览器测试 73 项全绿；Pages 浏览器测试 74 项：65 通过 / 9 跳过 / 0 失败。
- 量化闸门新增 `pre-upgrade` 段（`docs/verification/sigma-metrics.json`）：首页描边卡 0 / 阴影 0 / 实心 CTA 0；`/battle` 1 / 1；`/contests` 2 / 2；`/my` 4 / 4；`/settings` 1 / 1；静态扫描硬编码 hex 0 个文件、禁用字号 0 个文件。

补一处口径修正：此前把「描边卡片 0、阴影容器 0」当作全站闸门，实测只有首页成立，其余路由本来就有描边卡片与阴影。S6 重写闸门时以这份实测基线为准。

## 2026-12-11 UI 全面升级 S1：视觉方向探索（真实渲染）

本阶段未改动任何产品代码；三个方向通过 `.design/directions/{a-paper-ink,b-layered-glass,c-structural-line}.css` 注入覆盖层实现，同一页面、同一视口、同一主题、同一内容下只变视觉变量。

实验 `exp-s1-direction-01`（状态 `closed`，`closedAt` 2026-12-11T10:53:42.999Z）：

- 受控变量 10 个（page / viewport / theme / content / layout / grid / navigation / iconography / imagery / data_viz），放开变量 11 个（card_style / color_strategy / typography / radius / shadow / visual_density / spacing / decoration / brand_tone / contrast / visual_hierarchy）。
- 4 个变体（baseline / dir-a-paper-ink / dir-b-layered-glass / dir-c-structural-line）的 `controlledViolations` 全部为空；`preference_diff` 三组（A-B / A-C / B-C）受控检查 10 项全部 held。
- 真实渲染产物 16 张：13 张单页截图（`/my` 与 `/`、浅色与深色、baseline 与三个方向，另含一张不强制模式的默认首页）+ 3 张四方向总览（`compare-my-light.png` / `compare-home-light.png` / `compare-my-dark.png`）。
- 字体经 CDP `CSS.getPlatformFontsForNode` 核实：方向 A 的 `.workspace main h1`、`.statistics-mastery h2`、`.statistics-weekly h2` 实际使用 STSong；`.statistics-content .metric strong` 使用 Palatino Linotype + Microsoft YaHei。

用户选择（`fb-s1-direction-01`，`mixed-select`）：原话「A和B都做」——`dir-a-paper-ink` 与 `dir-b-layered-glass` 同时入选，`baseline` 与 `dir-c-structural-line` 未入选。

机械提取（`preference_extract`）结果为空（`written: []`、`demoted: []`、`notes: []`）。该规则只在「所有选中变体取值一致」的属性上产出条目，而实测 A 与 B 在 11 个放开变量上取值全部不同（`sameCount: 0`）。这是机械规则的正确结果，不是「用户没有偏好」；双方向取值改由 project 作用域的显式条目记录（`visual_density` / `spacing` / `color_strategy` / `typography`，source `explicit`，confidence 0.8）。全局 profile 未写入任何条目（`entryCount: 0`），`profile_conflicts` 为 0。

裁决（`dec-s1-dual-direction`）：两套方向都落地为可切换的材质方向轴（`data-surface`），不做融合、不做「先一套预留」。理由与代价见 `.design-memory/records/decision/dec-s1-dual-direction.json`。G2 的形式要求是四个属性各有单一取值，本次以双值条目满足存在性与置信度（0.8 ≥ 0.5），形式上偏离单一方向门禁。

未决：默认方向（A 纸墨 / B 层叠玻璃）与切换入口位置，需用户确认后才能定 `data-surface` 的初始值。

### 首页显示经典训练台的核实（不是升级造成的回归）

`src/pages/AgentHome.vue:134-141` 的 `resolved` 判定：`mode` 取自 localStorage `contest-review:home-mode`（默认 `auto`），`auto` 下由 `GET /agent/status` 的 `status.mode` 决定 `chat` 还是 `classic`。实测（不写 home-mode 的真实默认首页，`.design/artifacts/default-home-light.png`）：`homeMode: null`、`hasAstraLayout: false`、`hasAgentDegrade: true`、`h1: "今日训练"`，降级文案「还没有配置 AI 接口，智能体暂时无法工作。」。

`shared/agent-service.ts:1371-1379`：`configured` ＝ 库里存在 `ai`/`config`；`hasOwner` ＝ 已绑定 Codeforces 或 AtCoder 用户名；两者同时成立 `mode` 才为 `agent`。文档依据 `docs/astra-agent.md:8,11` 与 `docs/plans/2026-12-10-agent-first-home.md:18`。

因此首页显示经典训练台是既有自动降级，与本次升级无关；升级计划不改产品行为。注：`.design/tools/capture.mjs:78` 在 `addInitScript` 里强制写 `contest-review:home-mode=agent`，所以方向样例里的首页是强制对话模式拍的，不代表本机默认画面。

## 2026-12-11 智能体运行时 400：流式请求漏发 model

**症状**：设置 → AI 助手「测试工具调用能力」报「工具调用可用」，但首页发消息立即报错「模型拒绝工具调用，请在设置中测试能力」。

**根因（实测定位，非推测）**：两条路径的请求体不同。

- 能力探测走 `chatOnce`（非流式），请求体带 `model`（`shared/astra-model.ts:105`）。
- 智能体运行时在生产环境走 `streamChat`（流式），请求体漏了 `model`（`shared/astra-model.ts:135`）；浏览器端 `src/browser/api.ts:101` 构造 `AgentService` 时不注入 fetch，必然走这条路径。

没有 `model` 的 OpenAI 兼容请求会被直接拒绝（HTTP 400），而界面把 400 一律翻译成「模型拒绝工具调用」，于是与探测结果矛盾。

引入于 `52cf4a8`（移除 LangChain 改手写客户端）：旧 `ChatOpenAI` 总会带 `model`。既有单测全部注入 `fetch` 走非流式路径，流式路径无覆盖。

**修复**：

- `shared/astra-model.ts:135` 流式请求体补 `model: config.model`。
- `shared/astra-model.ts:278` 不再显式发送 `tool_choice: "auto"`：带 tools 时本就是默认值，而 MiniMax 的请求校验比 OpenAI 严，会把显式的 `"auto"` 判为非法设置；对其它服务是无操作。
- `shared/agent-service.ts:1318` 400 时保留服务商原始报错，不再吞成固定文案。

**验证**：

- 新增 `tests/astra-model.test.ts` 两条测试，修复前均为红（流式请求体 `model` 为 `undefined`、400 报错文本被吞），修复后转绿。
- 全量单测 285 项：284 通过 / 1 跳过 / 0 失败；`npm run check`（vue-tsc）通过。

**未验证**：未对真实 MiniMax 接口发请求（无密钥）。`tool_choice` 一项依据第三方接入文档；若仍有 400，界面现在会显示服务商原文（如 `invalid chat setting (2013)`），可据此继续定位。
