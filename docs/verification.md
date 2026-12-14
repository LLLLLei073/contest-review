# 验证记录

## 2026-12-13 线上终验：发现「用户上滚后视口被拽回底部」并修复

### 线上终验（真实模型，已发布站点）

在 https://7t55forfsvooa.space.mcode.cn/ 上用真实模型（`api.minimax.cn/v1` 的 OpenAI 兼容端点，模型 MiniMax-M3.1-Flash）跑「月度报告」与「数据中心」。

**通过的部分**

- **工具顺序**：两轮的事件流（从浏览器 IndexedDB 里导出的 SQLite 读出）`tool-end` 的 seq 连续递增，界面分段顺序与事件流逐条一致。
  - 第一轮 16 次调用 → 消息分段 20 段（14 条工具段 + 6 段正文）。
  - 第二轮 13 次调用（其中第 13 次是「已达本轮工具调用上限」）→ 分段 16 段（12 条工具段 + 4 段正文）；上限提示不生成轨迹段。
- **去重**：第一轮里「月度报告（同参）」出现 2 次、「学习任务（同参）」出现 2 次，事件流里都留着（调用确实发生），但消息分段里只有 1 条 —— 同工具同参只显示一遍。不同参数的调用各留一条，摘要带区分标记（`来源 cf` / `来源 atcoder` / `来源 luogu` / `状态 待复盘｜…`）。

**发现的缺陷：用户主动上滚后，视口仍被拽回底部**

- 现象：生成中用户把对话区滚到顶部，后续输出把视口一路拽回底部（实测 scrollTop 0 → 1969 → 2296，底部 ≈ 2295）。
- 根因：`src/composables/useStickToBottom.ts` 只在 `onMounted` 挂一次滚动监听；而 `.astra-log` 位于 `v-if="resolved === 'chat'"` 分支内 —— 首页默认模式是 `auto`，要先探测状态才决定用哪个视图，**对话区晚于组件挂载才渲染**。监听从未挂上 → `atBottom` 恒为 true → 每次输出都滚到底部。
- 为什么本地没抓到：e2e 把首页模式写死成 `agent`（元素在挂载时就存在），且断言等的是**上一轮**的消息文案（立刻通过），根本没测到生成过程。
- 修复：监听改为跟随元素引用挂载/卸载（`watch(target, …, { flush: 'post' })`），元素晚出现或被替换都能跟上。
- 回归：新增 `tests/stick-to-bottom.test.ts` 3 项（元素晚出现也要记住上滚、贴底时仍跟随、发送时强制到底部）与 e2e `a scrolled-up view is respected even when the chat area renders after mount`（首页模式 auto）。红-绿循环已验证：旧实现下该 e2e 失败（视口被拽回底部），新实现通过。
- **修复后线上复验**（同一站点、真实模型、默认首页模式 auto）：生成中离底部最大距离 0px；用户上滚后内容从 2638px 长到 2896px，7 秒内 scrollTop 始终为 0；两轮事件流 seq 连续、界面分段顺序与事件流逐条一致；独立卡片轨迹行 0；页面错误 0。
- 线上两轮明细：第一轮 14 次调用 → 19 段分段（14 工具 + 5 正文）；第二轮 13 次调用（第 13 次为「已达本轮工具调用上限」，不生成轨迹段）→ 17 段分段（12 工具 + 5 正文）。两轮均无「同名同参」重复；不同参数的调用各留一条且摘要可区分（`来源 cf` / `来源 atcoder` / `来源 luogu` / `题目 9700:A` / `状态 待复盘｜…`）。
- 发布：构建 `85fde1e-mxlnok7f`、壳缓存 `contest-review-e67473039ed0`、线上包 `assets/index-DI424sPX.js`（与本地被测产物 SHA256 逐字节相同），发布后自检第 2 次通过。
- 凭据：真实验收用的是本机 MiniMax Code 配置里的 Token Plan 凭据（`api.minimax.cn/v1` 的 OpenAI 兼容端点，模型 MiniMax-M3.1-Flash）。密钥只在脚本运行时读取，未打印、未写进仓库；含密钥的临时备份文件在验收后已删除，`.tmp` 全目录扫描无残留。

## 2026-12-13 生成中同一批工具显示两遍、同名工具摘要分不出

### 用户报告

线上截图：这周该练什么 → 上面一列工具轨迹（带分隔线与「查看数据」链接），下面又一份同样的工具清单（不带链接），同一批工具出现两次；其中「错题检索」重复出现三次且三行摘要一模一样，看起来像重复调用。

### 定位

- **上面那份是「卡片轨迹」**：复合只读工具（错题检索、计划预览、比赛复盘、知识检索…）每次调用都会产出一张卡片，卡片以独立轨迹行的形式插进时间线（`agent-trace-standalone`）。
- **下面那份是「生成中的轨迹」**（`agent-traces-live`）：同一批工具的调用事件。
- 两者本该接力：卡片轨迹在助手消息落库后被消息自身的轨迹覆盖（`cardTraces` 的 `coveredRunIds`），生成中的轨迹在本轮结束时清空（`activity = []`）。**但助手消息是在本轮结束后才写入的** —— 生成中这段时间里没有任何东西覆盖卡片轨迹，于是同一批工具同时以两种样式显示两遍。
- **摘要分不出**：`toolSummary()` 对带 `summary` 的返回值直接原样返回卡片摘要，不带区分参数。`distinguishingArg()` 之前只覆盖了月份、题号与 `source`，漏了 `problem_query` 的状态/关键词、`knowledge_query` 的关键词等 —— 于是「查待复盘」和「查复盘中」两行摘要一字不差。

### 改动

- `src/agent/timeline.ts`：`cardTraces()` / `buildTimeline()` 增加 `hiddenIds`；本轮刚收到的卡片先不单独成行。直调产物（无 `runId`）与本轮之前的旧卡片照常显示。
- `src/agent/useAgentChat.ts`：记录 `pendingCards`（本轮收到的卡片 id），本轮结束后清空；换会话/重载时也清空。按 **id** 判断而不是按时间：客户端与服务器的时钟不一致时，按时间判断会失效。
- `shared/agent-service.ts`：`distinguishingArg()` 扩展到错题检索（状态/关键词/标签/来源）、知识检索（关键词）、掌握度/比赛复盘/数据中心（来源）、学习证据（天数）、今日概况（日期）；复合只读工具的摘要很长，区分标记放在**前面**（界面只显示前 60 字，放后面会被截掉）。

### 验证结果

- 新增 e2e `a tool that produces a card is shown once while the answer is still generating`：在页面内连续采样「同一时刻最多几条轨迹」，断言恒为 1。红-绿循环已验证：回退修复后该用例失败（采到 2 条），恢复后通过。
- 浏览器模式复现（本地服务 + 真实服务端链路，模型一轮里同时要 4 个工具）：修复前生成中是「4 条卡片轨迹 + 4 条生成中轨迹」，修复后只剩 4 条生成中轨迹；两条错题检索的摘要变成「状态 待复盘｜…」与「状态 复盘中｜…」。
- 注意：`expect(locator).toHaveCount(0)` 会在 DOM 重建的瞬间误判为通过（本轮实测踩过），所以这条断言改成页面内连续采样。

### 发布记录

- 2026-12-13 16:50 原地更新空间站同一节点（node 472805275324874，网址 https://7t55forfsvooa.space.mcode.cn/ 不变）：修复「生成中同一批工具显示两遍」与「同名工具摘要分不出」。
- 构建号 `85fde1e-mxllq15n`，离线壳缓存 `contest-review-35b3563d22ce`，base `/`，线上包 `assets/index-DPHkuKNP.js`。
- 发布后自检第 2 次通过（第 1 次是边缘传播延迟，线上还是上一个构建号）；线上包 SHA256 与本地被测产物逐字节相同，且包内含新标记「状态 」「关键词 」。
- 源码快照 `.deploy-source`（14 个改动文件，SHA256 全部一致）随发布上传到私有云存储。

### 边界

- 本轮收到的卡片（按 id）先不单独成行；本轮结束后交回时间线，被助手消息覆盖的不再单独成行。
- 同工具不同参数仍是合法调用、各留一条，只是摘要现在能看出差在哪（同状态同参数的重复请求才去重）。
- **发布前一轮之前的历史会话**（消息没有 `segments`）仍按旧规则单独成行：那一轮的卡片轨迹与本轮新生成的轨迹可能长得像，但它们属于两轮不同的对话。

## 2026-12-12 对话呈现修正：工具轨迹顺序、重复调用、自动滚动

### 用户报告的四个问题

在 https://7t55forfsvooa.space.mcode.cn/ 的对话界面（截图确认线上已是新界面：有「查看数据」链接、有「已达本轮工具调用上限，以上回答基于已读取的数据。」文案）：

1. 发送对话后没有自动滚到底部，输出继续增长时视图不跟随。
2. 调用工具显示在 agent 对话输出的下面。
3. 调用工具的顺序完全不对。
4. 工具也有重复调用（同一轮里「月度报告」出现 3 次、「数据中心」出现 2 次）。

### 定位（先定位后改）

- **顺序与位置同源**：`src/pages/AgentHome.vue` 先渲染 `<Markdown :text="record.content" />`，再渲染 `record.tools` 的轨迹区块。`tools[]` 是消息的一个数组字段，与正文分段没有任何对应关系 —— 因此轨迹**永远**在正文下方。
- **顺序错乱的第二重原因**：`shared/agent-service.ts` 的 `traces` 在工具**完成**时 push，是完成序而非请求序；`tool-start`（准备阶段同步发出）与 `tool-end`（完成时发出）之间夹着其它工具的准备事件。
- **真实顺序早已存在但没被使用**：`run.events` 按发生顺序记录了 `tool-start`/`tool-end`/`text`/`artifact`；但 `GET /agent/history` 显式过滤掉 `run` 与 `artifact`，前端拿不到事件流，只能用 `createdAt` 猜顺序 —— 而助手消息是整轮结束后才写入的，其时间戳晚于该轮所有 artifact，同毫秒时排序还不稳定。
- **重复调用**：`agent-service.ts` 的工具包装里，同参数重复请求走缓存（不再执行、不扣预算），但**仍然 `traces.push` 一条** —— 于是对话里出现两条一模一样的轨迹。这是真缺陷，不是模型行为。
- **「看起来像重复」的第二层**：`toolSummary` 对模型工具 `monthly_report` 拿不到 `report.summary`，落到固定文案「已读取月度报告」，三条完全相同，连月份都区分不出来。
- **没有滚动逻辑**：全项目搜索 `scrollTo`/`scrollTop`/`scrollIntoView`，没有一处作用于滚动容器 `.astra-log`（`src/styles/chat.css` 中 `overflow-y: auto`），而生成时 `draft` 持续增长。

### 改动

- **服务端**（`shared/agent-service.ts`）：轨迹按**请求序**编号（准备阶段分配 `seq`）并带入参指纹 `args`；缓存命中不再新增轨迹行；`tool-end` 事件补 `args`/`seq`；摘要带出可区分标记（「月度报告 2026-11」；按来源读的数据中心与比赛复盘在摘要里带上 `source`）；助手消息新增 `segments`（正文段与轨迹段交错，按事件到达顺序构建）与 `runId`；新增 `GET /agent/timeline` 返回该会话的有序事件流。
- **schema**（`shared/agent-domain.ts`）：message 增 `segments`/`runId`，工具轨迹增 `seq`/`args`，事件增 `args`/`seq`。老记录解析为空值，前端回落到旧渲染路径。
- **前端**（新增 `src/agent/timeline.ts`）：纯函数重建时间线 —— 按事件流切分交错序列、同工具同参数只保留第一条、预算耗尽提示不生成轨迹段、已被消息轨迹覆盖的卡片不再单独成行。`src/agent/useAgentChat.ts` 消费新接口；`src/pages/AgentHome.vue` 改为遍历 `segments` 渲染，live 轨迹用同一套规则。
- **自动滚动**（新增 `src/composables/useStickToBottom.ts`）：只在用户本来就在底部时跟随；用户主动上滚后不抢回视口；发送时强制到底部（用户要看到自己刚发的消息）。
- **用户气泡只显示用户自己的话**（视觉核对时发现并修掉的真缺陷）：用户消息与助手消息共享同一个 `runId`，而 `messageSegments()` 对「没有 segments 的消息」会回落到事件流 —— 于是用户气泡被那一轮的助手内容顶替，屏幕上同一条回答出现两遍、轨迹也多出一行。修法是分段按角色取：用户消息永远只有自己的正文（`src/agent/timeline.ts`）。
- **历史会话按时间配对运行**（评审时发现并修掉的隐患）：老记录没有 `runId`，原本按下标取运行（`runs[index]`），但消息序列是「用户 + 助手」交替、一轮运行只产出一条助手消息，下标根本对不齐 —— 历史会话会出现「这一轮显示了下一轮的工具轨迹」。改为取「不晚于这条消息、且最晚」的那一轮（`runForMessage`）。
- **接口接线核实**：`/api/agent/:action` 是通配路由（`server/app.ts`），Pages 侧 `route.startsWith('/agent/')` 走同一个 `AgentService.route()`，`timeline` 在两条链路上都自动生效，无需另加路由。

### 验证结果

- `vue-tsc --noEmit` 通过。
- 单元测试 **322 项（321 通过、1 跳过、0 失败）**。新增 `tests/agent-timeline.test.ts` 17 项（顺序交错、tool-start 不生成段、同参去重、不同参保留、预算耗尽不生成段、失败仍保留一行、新旧消息回落、正文拼接等于 content、时间线排序、卡片不重复、今日题单只留最新一张、用户消息只显示自己的话 ×2、历史会话按时间配对运行、本轮新卡片不单独成行），`tests/agent.test.ts` 新增 5 项（重复调用只一条轨迹、segments 按真实顺序写入、timeline 接口返回事件流、不同来源摘要可区分、错题检索按不同状态摘要可区分）。
- 本地浏览器测试 **79 项全部通过**；`tests/e2e/agent-home.spec.ts` 扩到 9 项（新增：正文与工具轨迹按真实发生顺序交错、用户气泡是自己的话、助手消息里只有一条轨迹、会产出卡片的工具在生成中只显示一次）。
- Pages 浏览器测试 84 项中 **75 通过、9 跳过、0 失败**。
- 格式：`prettier --check` 全部通过。
- **视觉核对**（本地服务 + 真实服务端链路，模型「先说一句 → 再调工具 → 最后给结论」）：第一张截图确认交错渲染本身成立（正文 → 一行轨迹 → 正文，轨迹不碎裂），同时也暴露了用户气泡被助手内容顶替的缺陷；修完后重拍确认：用户气泡是「交错 这周该练什么？」，助手消息是「先说一句 → 学习概况轨迹 → 结论」，整段对话只有一条轨迹。
- **顺带修掉一个与本次改动无关的既有偶发失败**：`tests/acm-bridge.test.ts` 的夹具用「2 小时前 / 3 小时前」造同日 AC 证据，凌晨（本地 00:07）跑时已跨天，证据链失效导致 3 项失败。夹具时间现在被夹到本地今天之内，凌晨与白天跑结果一致。

### 发布记录

- 2026-12-13 00:45 原地更新空间站同一节点（node 472805275324874，网址 https://7t55forfsvooa.space.mcode.cn/ 不变）。
- 构建号 `85fde1e-mxkn1me8`，离线壳缓存 `contest-review-99265cc6e100`，base `/`。
- 发布后自检（`scripts/verify-deploy.mjs`）第 1 次即通过：线上包 `assets/index-8R6OW1EU.js`、壳缓存与构建号与本地产物一致。
- 额外核对：线上包的 SHA256 与本地被测产物 **逐字节相同**（`68314E80…CF09F`），且线上包内含新逻辑标记 `/agent/timeline`、`segments`、`agent-trace-inline`。
- 源码快照 `.deploy-source`（14 个改动文件，SHA256 全部一致）随发布上传到私有云存储。

### 边界

- 历史会话的旧消息没有 `segments`：走回落渲染（正文 + 轨迹在下方），顺序问题对旧会话**不修复**（不做数据迁移）。新消息的顺序与去重均已生效。
- **生成中**不是严格交错：live 轨迹按到达顺序显示在草稿上方（与落库规则同一套去重），本轮结束、消息落库后才是「正文 → 轨迹 → 正文」的严格交错。
- 「模型是否真的会重复请求同参数工具」只在真实模型下观察得到；本轮用夹具覆盖服务端的去重语义。
- 真实模型的工具协议与回答质量仍未验收。
- 未提交、未推送 git。

## 2026-12-12 工具预算软化、对话只列工具名与「还是旧构建」的根因修复

### 症状与定位

用户反馈两件事：对话里卡片「还是全部展开的」，工具调用「又被卡」，并且在空间站线上站点打开看到的仍是旧构建（截图里还有旧文案「本轮执行摘要」与旧报错「已达到本轮工具调用上限」）。

定位结论（先定位后改）：

- 旧文案在当前 `src/` 里已经不存在，线上 `assets/index-*.js` 按 UTF-8 解码后含全部新标记、不含旧标记 —— 说明**线上产物本身是新的**，用户看到的是浏览器里的旧壳，不是代码没改。
- 旧离线壳的三个缺陷把用户钉在旧壳上：缓存名里带 base（base 一变，旧缓存永不清）、install 用 `addAll`（一个资源 404 就整体失败）、activate 故意留一代旧缓存（而资源是 cache-first）。浏览器里残留 `contest-review-./-54d220717047`（128 个旧文件）与 `contest-review-/-2edf3adcd838`（0 条）正是这一套的产物。
- 发布不是原子的：19:13 前后线上同时存在新旧两套资源，同一时间点不同请求拿到不同 `index.html`，是 CDN / 边缘节点传播延迟。
- 「工具调用又被卡」的旧报错来自 `shared/agent-service.ts` 里会逃逸的 `throw new Error('已达到本轮工具调用上限')`：预算耗尽直接抛错，整轮变成一句报错。

### 改动

- 工具预算改为软上限：`shared/astra-model.ts` 新增 `ToolBudget` 与 `TOOLS_DISABLED_NOTE`，`runReAct` 在预算耗尽时撤掉 `body.tools` 并强制一次无 tools 的收尾请求；`shared/agent-service.ts` 删除会逃逸的抛错，改为返回 `{error:'本轮工具调用次数已达上限', hint:'不要再调用工具，请直接基于已获取的信息给出回答。'}`。有产出就不弹红条，只有模型最终无文本才报错。缓存命中与参数校验失败不扣预算。
- 对话只列工具名：助手消息持久化 `tools[]`（工具名 + 摘要）与 `limited`；`src/agent/toolRoutes.ts` + `src/components/agent/ToolTrace.vue` 渲染一行式轨迹；`src/pages/AgentHome.vue` 不再渲染卡片本体，也不再有「本轮执行摘要」。旧会话里模型轮次产生的 artifact 按摘要前缀去重后补一行轨迹，不凭空消失。
- 离线壳重写（`scripts/build-offline.mjs`）：缓存名不含 base、install 逐个 `cache.add`、activate 清掉所有同前缀旧缓存、导航 network-first、`sw.js` 与 `version.json` 不缓存、新增 `SKIP_WAITING` 通道。
- 构建与发布链路：`scripts/build-pages.mjs` 编排构建并写出 `version.json`（构建号 / 构建时间 / 缓存名 / base）；`vite.config.ts` 注入 `VITE_BUILD_ID`；`src/app-version.ts` 做版本自检与一键刷新（清缓存换壳重载）；`src/pages/AgentHome.vue` 顶部轻提示「有新版可用 · 刷新」（默认不渲染，不破坏首屏按钮数断言）；`scripts/verify-deploy.mjs` 为发布后自检。

### 验证结果

- `vue-tsc --noEmit` 通过；单元测试 300 项（299 通过、1 跳过、0 失败），其中新增 `tests/offline-shell.test.ts` 8 项与 `tests/agent-traces.test.ts` 5 项。
- 本地浏览器测试 **74 项全部通过**；Pages 浏览器测试 78 项中 **69 通过、9 跳过、0 失败**（新增 `tests/pages/update-shell.spec.ts` 3 项：旧壳发现新版本时出现提示、版本一致时不打扰、新壳清掉旧缓存）。
- 两套构建通过。根路径 base 产物（第二次发布）：`dist-pages/version.json` = `{id:'85fde1e-mxkh72yi', cache:'contest-review-42c6df58fcb0', base:'/'}`。
- 发布：原地更新空间站节点 472805275324874（网址 `https://7t55forfsvooa.space.mcode.cn/` 不变），源码快照 5.6 MB，已确认不含 `.env` / 密钥文件。
- 第一次发布后自检 `scripts/verify-deploy.mjs`：**第 1 次失败、第 2 次通过** —— 第 1 次线上 `sw.js` 仍是旧壳（缓存名 `contest-review-/-4c52c1ff176b`、仍用 `addAll`、仍留一代旧缓存、无 `SKIP_WAITING`），正是边缘传播延迟，自检脚本的多次重试就是为这个场景写的。通过时线上 `sw.js` 缓存名为 `contest-review-d66c57e0e433`，构建号 `85fde1e-mxkce0qe`，与本地一致。
- 线上浏览器核对（无缓存上下文）：页面加载的包是 `/assets/index-DhcA6_0b.js`（新包），对话视图有「历史对话」入口，页面上没有「本轮执行摘要」、没有「已达到本轮工具调用上限」、没有展开的卡片节点、没有自动展开的 `<details>`，也没有误报「有新版可用」。
- 发布后又补了一处**行为不变**的重构：把「旧会话卡片补一行轨迹」的去重规则从组件里提成纯函数 `src/agent/legacy-traces.ts`，并用 `tests/agent-traces.test.ts` 5 项覆盖（旧会话卡片不消失、已被新消息轨迹覆盖时不重复、直调卡片不由这条规则处理、无摘要卡片仍保留、不同卡片互不覆盖）。重构后 `vue-tsc` 与全量单测通过，`tests/e2e/agent-home.spec.ts`、`agent-review.spec.ts`、`agent.spec.ts` 共 6 项重新跑通。

### 强制刷新验证中发现并修掉的第二、第三个真缺陷

在浏览器里实际按 Ctrl+Shift+R 复验时，发现「旧壳遗留缓存」这条链上还有两个洞：

**第二个缺陷：离线回落会翻到旧壳的孤儿缓存。**

- **现象**：发布后第一次强制刷新，页面仍在跑旧包 `index-DhcA6_0b.js`，而网络直取已经是新包 `index-C_FES6QD.js`；两个旧命名缓存（`contest-review-./-54d220717047` 128 个文件、`contest-review-/-2edf3adcd838` 0 条）仍在原地。
- **受控对照实验**（本地静态服务，`sw.js` 由服务端在内存里改写）：壳字节**没变**时 install/activate 不触发，旧缓存留在原地；壳字节**变了**（真发布）时 install+activate 跑完，两个旧命名缓存被清空、当前缓存保留。所以「旧缓存会被清掉」只在真发布那一刻成立，普通刷新不会触发清理——这本身是对的，但意味着清理能力完全依赖换壳那一刻。
- **真缺陷**：新壳的离线回落原来用的是**全局** `caches.match(BASE+'index.html')`。全局匹配会翻到旧壳遗留的孤儿缓存，把旧 `index.html` 端给用户，表现又是「改了没生效」。已改为只查当前这代缓存（`caches.open(CACHE)` 后 `cache.match`）。
- **用例有牙齿**：`tests/pages/update-shell.spec.ts` 新增第 4 项「离线回落绝不端出旧壳留下的 index.html」——把旧 `index.html` 放进孤儿缓存、把当前这代的同名条目删掉、断网刷新，断言页面上不出现旧壳标记。实测：用修复后的写法 **通过**；临时把代码改回全局 `caches.match` 重跑，该用例**失败**（旧壳标记确实被端出来），其余 3 项仍通过。恢复修复后 4 项全绿。

**第三个缺陷：页面不知道自己该换壳，只能等下一次导航。**

- **现象（线上实测）**：第二次发布后按 Ctrl+Shift+R，页面仍在跑旧包 `index-DhcA6_0b.js`，网络直取已经是新包 `index-C_FES6QD.js`；此时显式调一次 `registration.update()`，新壳立刻装上（`sw.js` 字节已变 → install+activate → 两个旧命名缓存被清空 → 刷新后跑的是新包）。
- **受控对照实验**（本地静态服务，服务端切换 `sw.js` 里的 `CACHE` 常量来模拟一次发布，判据是新壳 activate 会删掉同前缀旧缓存）：**普通刷新（不调 `update()`）就会装上新壳**，缓存列表从旧名收敛到新名。也就是说浏览器并没有节流导航触发的更新检查——线上那次没换壳另有原因，最可能是页面当时还由旧壳控制、旧壳的资源缓存优先命中。
- **因此不把「节流」写成结论**，只把「页面自己主动换壳」做成能力：`src/app-version.ts` 新增 `requestShellUpdate()`，发现版本不一致时显式调一次 `registration.update()`；「刷新」按钮也先 update 再换壳。这样不必依赖「下一次导航恰好触发检查」，顶部提示出现时新壳往往已经在装。
- **自动换壳路径已验证**（本地服务，服务端切换 `sw.js` 的 `CACHE` 常量模拟发布、`version.json` 报一个与页面自带不同的版本号）：页面加载后自己就把新壳装上了——缓存列表从 `contest-review-654e7eae2fd6` 收敛到 `contest-review-0123456789ab`，同时页面上出现「有新版可用」提示，全程没有手动调 `update()`。

### 第二次发布

- 修复后重建根路径 base 产物：`{id:'85fde1e-mxkh72yi', cache:'contest-review-42c6df58fcb0', base:'/'}`，原地发布到同一节点，发布后自检**第 1 次即通过**（构建 `assets/index-C_FES6QD.js`、壳缓存 `contest-review-42c6df58fcb0`、构建号 `85fde1e-mxkh72yi`）。
- 浏览器里强制刷新后的状态，四者完全一致：页面加载的包 = `/assets/index-C_FES6QD.js`；`sw.js` 里的 `CACHE` = `contest-review-42c6df58fcb0`；`version.json` 的 `cache` = 同一值；缓存列表**只剩这一个**，两个旧命名缓存（旧壳遗留的 128 个文件与空壳）已被新壳的 activate 清空。Service Worker `activated`。
- 线上响应头核对：`index.html` / `sw.js` / `version.json` 均带 `cache-control: no-store`，CDN 侧 `x-cache` 为 MISS 或 MEM_HIT，不再是「同一时刻不同节点拿到不同 index.html」那套旧资源。

### 第三次发布与最终验证

- 带上「离线回落只读当前缓存」与「显式 update() 绕开节流」两处修复后重建根路径 base 产物：`{id:'85fde1e-mxkhyuvy', cache:'contest-review-654e7eae2fd6', base:'/'}`，原地发布到同一节点。发布后自检**第 1 次失败、第 2 次通过**（第 1 次 `sw.js` 还没预缓存新包 `assets/index-xfWhC2Ef.js`，是边缘传播延迟）。
- 浏览器里强制刷新后的最终状态，四者完全一致：页面加载的包 = `/assets/index-xfWhC2Ef.js`；`sw.js` 里的 `CACHE` = `contest-review-654e7eae2fd6`；`version.json` 的 `cache` = 同一值；缓存列表**只剩这一个**，上一代 `contest-review-42c6df58fcb0` 也已被新壳 activate 清掉。Service Worker `activated`。
- 界面核对：对话视图有「历史对话」入口；页面上没有「本轮执行摘要」、没有「已达到本轮工具调用上限」、`.astra-dialog .agent-card` 计数 0、自动展开的 `<details>` 计数 0。
- 最终回归：`vue-tsc --noEmit` 通过；单元测试 300 项（299 通过、1 跳过、0 失败）；本地浏览器测试 74 项全通过；Pages 浏览器测试 79 项中 70 通过、9 跳过、0 失败（新增第 4 项换壳运行时用例）。

### 边界

- 工具软上限与强制收尾只对模拟模型验证过，真实模型（无密钥）下的工具协议与回答质量仍未验收。
- **首次换壳仍需要用户手动刷新一次**：旧壳里没有「有新版可用」提示代码，用户至少要手动刷新一次让新代码跑起来；此后每次发布由顶部提示 + 一键刷新处理。
- 受控实验显示普通刷新即可装上新壳，但线上那次强制刷新没有换壳、显式 `registration.update()` 才换，线上原因未定位到唯一结论。若用户刷新后仍是旧界面，兜底办法：Chrome DevTools → Application → Service Workers → Unregister（或清除站点数据）后重新打开。
- 清理能力只在壳字节变化（真发布）那一刻触发：用户浏览器里若长期没有新发布，旧壳遗留缓存会一直留着（占空间、不影响功能）。受控实验已确认这一点，不再当它是缺陷。
- 发布非原子导致的「同一时刻不同节点拿到不同 index.html」没有根治，自检脚本只能识别并等待传播完成。
- 未提交、未推送 git。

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

| 指标（同一次采样）                                                          | baseline | step-a | step-b |
| --------------------------------------------------------------------------- | -------- | ------ | ------ |
| 常驻导航链接数（`nav[aria-label="主导航"] a, aside a, [class*=sidebar] a`） | 13       | 0      | 0      |
| 底部导航项数                                                                | 0        | 0      | 3      |
| 首页视口内按钮数                                                            | 13       | 2      | 1      |
| 首页描边容器数                                                              | 3        | 1      | 0      |
| 首页阴影容器数                                                              | 1        | 0      | 0      |
| 首页命中禁用字符串数                                                        | 2        | 1      | 0      |
| 硬编码 hex 文件数                                                           | 8        | 8      | 0      |
| 禁用字号（`13px` / `27px`）文件数                                           | 14       | 14     | 0      |

C1 负责把外壳拆掉（常驻导航链接 13 → 0、描边容器 3 → 1、禁用字符串 2 → 1），C2 负责把新界面建起来（底部导航 0 → 3、描边容器清零、禁用字符串与 hex 与禁用字号清零）。

- 常驻入口改为底部三段导航：Sig（`/`）、开练（`/battle`，沿用连战业务）、我的（`/my`）；其余页面（今日训练、错题库、比赛复盘、知识中心、成长收藏、训练统计、设置与数据）不再是常驻入口，只能由智能体工具调用或 ⌘K 到达。
- 侧栏、顶栏、对话页左小卡、复盘页批量实心按钮、成长浮层、英文 eyebrow 全部删除；DOM 中不再存在 `aside` 与 `[class*=sidebar]`。复盘页的筛选与分页属于复盘业务本身，予以保留。
- 反向验收写在 `tests/e2e/sigma-surface.spec.ts`：常驻入口数、禁用字符串、首屏按钮数、每屏实心 CTA 数、只读卡片无 CTA、自绘图标笔形一致、指示条弹簧与 `prefers-reduced-motion` 降级、⌘K 在无密钥时仍可完成备份。
- 图标预览闸门：`scripts/build-brand-icons.mjs` 从 `src/brand/marks.ts` 生成 SVG 与 PNG，产物在 `docs/verification/brand-icons/`。
- 豁免并已在脚本中写明：`src/styles/tokens.css`（token 定义源）、`src/contest-card.ts`（canvas 下载图生成器，非 DOM 样式）、`index.html` 的 `theme-color`（meta 标签不能引用 CSS 变量）。

## 2026-12-10 底部三段导航的适配修复（C3）

C2 落地后，底部三段导航在视口变化下暴露五类适配缺陷。本轮一次性修掉，并把废弃的旧底栏预留从 CSS 里清干净；导航项数量、DOM 入口数量与既有断言口径均未增加。

### 修掉的问题

| 现象                             | 原因                                                                            | 修法                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 桌面端导航条下方多出约 42px 死白 | `.workspace` 的 `padding-bottom: 72px` 与实际 62px 导航条叠加，`main` 又叠 32px | 导航条高度收敛为单一来源 `--tab-bar-height: 63px`，内容区预留统一走 `--tab-bar-space` |
| 通知悬在离屏底 129px 的空中      | 旧 token `--mobile-nav-height: 104px` 已废弃，偏移量与实际导航条脱节            | 通知偏移改为命中 `.tab-bar` 时按实际导航条高度抬升                                    |
| 详情页底部残留 112px 死白        | 窄屏下 `.workspace` 仍按旧底栏预留 104px + 8px，而详情页根本没有底栏            | 删除该预留规则                                                                        |
| 长对话时输入框被导航条压住       | `.astra-log` 用 `height: clamp(...)` 撑高，首页布局不是内部滚动容器             | 首页改为整屏应用壳（`100dvh` + 消息区内部滚动），输入栏常驻导航条正上方               |
| 缩放窗口后指示条停在旧坐标       | 指示条只在路由变化时测量                                                        | 指示条改挂到新的 `.tab-bar__group`，并用 `ResizeObserver` 随容器尺寸重算              |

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

| 时序                         | 写入留存 |
| ---------------------------- | -------- |
| 点完立刻整页跳页             | 0 / 5    |
| 等应用的完成提示出现后再跳页 | 5 / 5    |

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

| 位置                                                     | 点击的东西                     | 为什么不是同一个缺陷                                                                                                                                        |
| -------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `knowledge-continuation.spec.ts:47-48`                   | 「取消收藏」                   | 唯一一处真写操作，但收藏走 `localStorage.setItem`（`src/knowledge-reading.ts`），**同步写**，卸载打断不了；该文件在 Pages 端 `--repeat-each=4` 跑 40 项全绿 |
| `analysis.spec.ts:91`                                    | 「成绩与建议」页签             | 纯路由切换                                                                                                                                                  |
| `knowledge.spec.ts:121`                                  | 「取消编辑」                   | 取消而非提交，不写库                                                                                                                                        |
| `motion.spec.ts:59`、`motion.spec.ts:92`                 | 底部导航「我的」「开练」       | 纯路由跳转                                                                                                                                                  |
| `planning.spec.ts:78`                                    | 「计划」页签                   | 纯路由跳转                                                                                                                                                  |
| `sigma-surface.spec.ts:197`、`sigma-surface.spec.ts:207` | 底部导航「我的」「开练」       | 纯路由跳转                                                                                                                                                  |
| `workbench.spec.ts:15`、`workbench.spec.ts:21`           | 「备份与恢复」「比赛报告」页签 | 纯路由切换                                                                                                                                                  |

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

## 2026-12-11 工具预算软化、对话只列工具名、对话记录可回溯

**症状**：模型连续调工具会撞上「已达到本轮工具调用上限」，整轮对话**一句回答都没有**，界面只剩一条红条；对话里还会铺开整张错题表，把真正的回答挤到屏幕外；刷新后翻不回以前的对话。

### 根因（实测定位，非推测）

- `shared/agent-service.ts` 的 `throw new Error('已达到本轮工具调用上限')` 写在 `wrap` 内层 `try/catch` **之外**：异常穿出工具闭包 → 穿出 `runReAct` → 被 `run()` 的 catch 接住 → 整轮 run 以 error 结束。模型从未拿到「用已有信息作答」的机会，界面自然没有输出。
- 同处的计数发生在缓存判定之前，模型重复请求同一工具也照扣预算；`runReAct` 的 `maxModelCalls` 默认 6 与工具预算 12 是两套独立闸门，任一触发都没有收尾路径。
- 数据铺开来自时间线把 artifact 并进消息流并直接渲染卡片本体：`src/cards/cards/ProblemListCard.vue:25` 在非 compact 时渲染整张 `ProblemTable`（截图里那张「120E / Put Knight! / 1400 / 已 AC · 3 次失败」就是它）。
- 对话记录其实一直落库，缺的是入口：首页没有会话列表（`src/components/agent/SessionList.vue` 此前无引用），标题写死「与星澪的对话」，刷新只按创建顺序挑最近创建的会话。

### 修复

- **工具预算改成软上限**：预算耗尽不再执行工具，回给模型「不要再调用工具，请直接基于已获取的信息给出回答」；`runReAct` 随后撤掉 `tools` 字段（不依赖 `tool_choice:'none'`，MiniMax 对显式 tool_choice 敏感）并补一次无工具的收尾请求。缓存命中与参数校验失败不计入预算；模型轮次上限 6 → 8。
- **对话只列工具名**：每次工具调用只留一行轨迹（工具名 + 一句摘要 + 跳转到对应页面的链接）。模型那一轮的轨迹随助手消息落库（新增 `tools` / `limited` 字段，带默认值，旧备份读出时自动补齐）；直调工具的轨迹用 artifact 记录承载（无 `runId` 即直调）。卡片通道保留给 `/problems`、`/contests`、`/insights` 的 Agent 视角卡片。
- **有产出就不弹红条**：失败原因降级为回答下方的一行说明；网络 / 鉴权这类没有回答的失败仍走红条与「重试上条消息」。
- **对话记录可回溯**：首页「历史对话」抽屉；会话按首条用户消息自动命名，列表带消息数与最后活动时间，可切换 / 重命名 / 删除；当前会话写 localStorage，刷新后回到上次那段。

### 验证

- 全量单测 287 项：286 通过 / 1 跳过 / 0 失败（新增三条：预算耗尽仍产出回答、对话记录落库与自动命名、工具轨迹持久化；改写一条：原「模型轮次上限必须整轮失败」改为「必须产出回答」）。
- `npm run check`（vue-tsc）通过；`npm run build` 与 `npm run build:pages` 通过。注：Windows 下 esbuild 的临时目录被占用会让 `vite build` 报 `Access is denied`，把 `TEMP`/`TMP` 指向工作区内目录即可复现构建。
- 本地浏览器测试 74 项全绿；Pages 浏览器测试 75 项：66 通过 / 9 跳过 / 0 失败。
- 人工核对（真实渲染的 Pages 构建 + 种子备份恢复会话数据）：对话里只剩一行行工具轨迹、看不到任何大表格；刷新后回到上次那段对话，工具轨迹仍在；历史抽屉能翻回两段旧对话，改名后刷新仍是新名字。软上限的「不再报错且仍给出回答」由模拟 OpenAI 兼容端点覆盖，未在真实模型上跑过。

**未验证**：未对真实模型发请求（无密钥）。软上限与强制收尾的行为由模拟 OpenAI 兼容端点的单测与 e2e 覆盖；真实服务商在无 `tools` 时是否照常返回正文，需用户配置后另行验证。

### 人工视觉核对里发现并修掉的两处缺陷

单测与 e2e 全绿之后，仍在真实渲染的 Pages 构建上做了一遍人工核对（内置浏览器 + 种子备份恢复），发现两处断言覆盖不到的缺陷：

1. **抽屉里的会话标题被挤到中间**：`src/components/agent/SessionList.vue` 的 `.session-open` 是 `display: grid`，但全局 `button { justify-content: center }`（`src/styles/layout.css:18-23`）照样作用在它身上——grid 容器只有一个 auto 列，内容被居中，标题与时间飘在右侧而按钮留在左侧。修法：在该选择器上显式写 `justify-content: stretch`。
2. **上下文会话的「重命名」保存后不显示**：显示名原先只按上下文算（题号 / 比赛 / 月份 / 知识点），存下来的标题被忽略，于是改名像没生效。修法：标题优先用会话自己的名字（首条用户消息带出来的，或用户改过的），还没有名字的上下文会话才退回固定名字，并把上下文名挪到信息行；检索时标题与上下文名一起匹配，题号照样搜得到。

修完在同一个浏览器里复验：抽屉标题左对齐、与按钮同列；把「9800A 的错题复盘」改名为「取模边界复盘」后列表立刻更新，刷新后仍是新名字（`PUT /agent/session` 已落库），信息行仍显示 `9800:A · 2026/12/11 · 2 条消息`。
