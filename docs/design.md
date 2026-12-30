# 异步记忆压缩插件设计

本插件是 DSH bundle，包含 TypeScript Host 插件与设置界面 Client 插件。Host 部分接管会话压缩服务：当会话接近上下文阈值时，在后台启动一个隐藏的记忆子会话整理历史；结果就绪后，在主会话下一次 `agent/pre-step` 把旧的上下文前缀替换为插件拼装的 checkpoint。主会话在压缩期间继续运行；子会话与主会话共享模型、preset、system prompt 和工具 schema，但任务说明与提交协议以追加消息的方式注入，不注册新工具。Client 部分在 DSH 设置对话框中提供同一份 Host 配置的编辑页面。

设计针对 DSH 0.4 系列的 Host 与 Client 公共 API（`engines.dsh: ^0.4.0-rc.1`，preset 覆盖以 `0.4.0-rc.1` 的 shipped 声明为基线），依赖 `ctx.compaction`、`ctx.agentPresets`（当 preset 注册表存在时）、`ctx.tokenMeter`、Session surface 与数据持久化、Agent 与工具管线，以及设置界面的 Settings service、slots、Client locale 与主题 tokens。

## 目标与非目标

目标：

- 主会话不被压缩阻塞：自动压力压缩在后台进行，主会话照常执行。
- 压缩过程不进入主会话上下文：子会话的推理、提交过程和工具尝试都留在子会话或插件内存中。
- 在 Host 层使用异步压缩；在所有接入的 shipped preset 中通过 selector 按 `coveredPresets` 选择异步或原生后端，使选中的 preset 的自动压缩与 `/compact` 使用同一套压缩策略，未选中的 preset 保持原生。
- 保留最近尾部与新事件；只替换可压缩的旧前缀。
- 阈值、保留尾部、压缩后内容预算和调试落盘均可配置。
- 压缩结果由插件校验、拼装；不合格的结果不提交，主会话保持原状。
- 原始日志始终保留；主会话历史仍是 append-only 日志。

非目标：

- 不暂停主会话，不伪造 `turn/start`、`turn/end`。
- 不新增 DSH 模型工具，不改变任何 Agent 的工具 schema。
- 不把保留的工具调用重新注入为原生 assistant/tool 消息对；它们以文本摘录进入 checkpoint。
- 不引入跨会话记忆库、向量库或独立存储。
 - 不实现会话删除或外部备份清理。
- 不改变 `dsh-command-compact`；`/compact` 通过 `ctx.compaction` 服务进入本插件。

## 依赖的 DSH 机制

- `ctx.compaction` 是压缩服务接口，`/compact` 只调用 `compactNow()`。在 Host 层或某个 preset 的隔离 `compaction` 组内替换服务提供者，该作用域内的命令就会走新的提供者；仅替换 Host 层不能覆盖 preset 隔离组中的 `compaction-basic`。`@deepseek-ai/dsh-compaction-basic` 的自动触发监听器属于该后端自身，替换后必须由本插件接管。
- Session 是 append-only 事件日志；模型看到的历史是派生 surface。`compaction/start`、`compaction/summary`、`user/message` 的 replacement、`compaction/end` 构成一次压缩事务，原始事件不会删除。
- 子会话可以交给 `ctx.agents.createFromData()`；本实现从主会话当前 surface 逐节点复制可压缩前缀作为子会话 seed，内存模式用 `checkSessionLog()` 和 `ArraySessionData`，调试落盘模式用 `ctx.sessionData.create()`。不直接复制原始日志前缀。
- 之所以不直接用原始日志前缀 fork：前一次压缩的替换事件 seq 可能高于被保留的旧节点，按 seq 取前缀会复活已遮蔽历史或漏掉替换事件；当前 surface 副本始终与主会话模型可见历史一致，也不携带父会话的 inbox 与无效的 shadow 事件。
- Session header 的 `origin: 'side'`（或 `'subagent'`）会被左侧会话列表与搜索隐藏；这是显示过滤，不是授权。
- 权限（sandbox mode、approval policy）通过追加的 runtime-context 快照进入模型上下文，不重写稳定 system prompt；工具 schema 或模型路线的变化才会从发生变化的位置破坏前缀复用。

## 压缩归属与 preset 集成

在 DSH 0.4 的 Web/桌面与 SDK preset profile 中，`compaction-basic` 和 `command-compact` 可以挂在每个 agent preset 的隔离 `compaction` 组里，而不是 Host 根层；Host 根的 `compaction-basic` 行在这些模式里可能本来就是禁用的。只禁用 Host 行并插入本插件，无法替换 agent 实际使用的 preset 压缩后端，`/compact` 也会继续调用该 preset 内的原生服务。

本 bundle 同时配置两层：

- 在 Host 根禁用内置 `compaction-basic` 并插入 `async-memory-compactor`，服务没有 preset-owned compactor 的会话；
- 完整覆盖随 DSH 发布的 `standard`、`chat`、`ptc`、`minimal`、`cordis` preset 声明；在各自隔离的 `compaction` 组内保留 shipped 的其余行（例如 `command-compact`、工具结果裁剪行），把 `compaction-basic` 替换成 `dsh-async-memory-compactor/router` selector；
- selector 的静态 `presetId` 标明所在预设。它自己不实现 `CompactionEngine`，而是根据 Host 的 `coveredPresets` 选择并串行挂载一个 provider：选中时挂载 `AsyncMemoryCompactor`，未选中时挂载原生 `BasicCompactionEngine`（原生自动策略继续生效）。同一 realm 同时只有一个 provider，`command-compact` 和自动监听使用当前 provider；
- Host 实例与 preset provider 都监听 agent 事件。Host 实例先通过 preset 注册表解析 agent 的有效 `compaction` 服务，再与自身服务代理上的 owner marker 比较；两者不同时 Host 实例退让，避免双重自动压缩。

通过 DSH `subagent` 服务启动的子代理（`origin: 'subagent'`，例如议题模式的执行者）不是本插件的记忆子会话。它们保留自身 preset 的压缩后端；执行者预设被本插件覆盖时，该 preset 的异步 provider 照常处理自动压力、溢出恢复与模型切换检查。自动触发只排除 `origin: 'side'` 的会话（包括本插件创建的记忆子会话）以及正在被本插件作为记忆子会话跟踪的会话。

`coveredPresets` 默认保留原来的 `standard`、`ptc`、`cordis`；`chat`、`minimal` 已接入 selector，可在设置页开启。Host 行监听自身的 `loader/volatile-update`，`coveredPresets` 变化时通过 `host-state` 发布给所有 selector。selector 串行卸载旧 provider、挂载新 provider，因此改动保存后对应 preset 立即切换后端，不重启插件；正在进行的旧任务随提供者卸载被取消或需要重试。Host 配置暂不可用时，selector 和 preset 内异步 provider 回退到默认覆盖与自身行默认值。

`engines.dsh` 使用 `^0.4.0-rc.1`，以当前运行版本为下界，接受兼容的 0.4 系列更新，而不是精确锁定。preset 声明本身仍是静态副本：它们必须完整重述 shipped 插件列表才能替换组内服务，DSH 没有公开的 partial patch API。`scripts/generate-preset-overrides.mjs` 从指定 `@deepseek-ai/dsh-web-app` 的 shipped preset 文件重新生成这五行，并在 shipped 插件清单变化时使用；升级后若未重新生成，本 bundle 的覆盖仍会以旧声明为准。用户对 preset 的 profile 层编辑优先于本 bundle；编辑后若不保留 router，该 preset 不再可被覆盖。已有 agent 保留旧 preset revision，重启 DSH 后才用新组合。

## 总体流程

1. 主会话在 `agent/pre-step` 检查当前 surface 的 token 压力。
2. 达到阈值且该会话没有进行中的压缩任务时，按保留尾部计算可压缩前缀的结束位置（cut），并在该位置取 fork 快照；随后启动后台任务并立即让当前 step 继续。
3. 记忆子会话收到一条追加的 user 消息：说明只做记忆压缩、给出提交协议和预算、要求按协议在最终回复中提交结果。子会话不停止主会话，也不登记为 subagent。
4. 子会话在继承的历史上运行；插件在子会话的 `agent/turn-stopping` 校验提交，不满足要求时用 steering 继续提示。
5. 校验通过后，插件解析被保留的工具调用，拼装单条 checkpoint 消息并做预算检查。
6. 主会话下一次 `agent/pre-step` 时，如果结果仍有效，按 compaction 事务把旧前缀替换成该 checkpoint；保留尾部与期间新增事件都不动。
7. 成功后释放子会话；调试落盘模式除外。

主会话不会因等待子会话而停止；结果未就绪时主会话继续使用旧上下文。主会话空闲时也不主动唤醒，等下一次 `agent/pre-step` 边界应用结果；因此自动压缩只保证“就绪后在下一个模型调用边界提交”，不保证在下一次模型调用前就绪。手动 `/compact` 会等待本次压缩完成，因为命令要返回结果。

## 触发阈值与保留尾部

压缩压力使用 `ctx.tokenMeter` 测量，按当前路由模型的上下文窗口 `W` 和有效输出预留 `O` 计算。触发阈值与保留尾部都通过插件配置声明：

- `thresholdRatio`：默认 `0.5`。大上下文模型在上下文占比过半后容易出现细节召回下降，默认尽早压缩。
- `headroomTokens`：默认 `65536`。
- 触发阈值：`floor(min(W * thresholdRatio, W - O - headroomTokens))`；解析到具体路由时若算不出正阈值，该路由不启用自动压力压缩并记录一次警告。
- `retainRatio`：默认 `0.10`，表示保留 `W - O` 的比例；也可用 `retainTokens` 指定绝对 token 数，二者互斥。
- 保留预算必须小于触发阈值；解析具体路由时不满足此条件会拒绝该路由的自动压力压缩。

保留尾部按 token 从 surface 尾部向前累加确定，不按消息条数。保留起点如果不是工具调用/结果配对平衡的边界，则向旧消息方向收拢到平衡边界。可压缩范围的开始位置是初始 system 节点之后的第一个 surface 节点，结束位置是保留尾部之前最后一个平衡节点，即 fork 的 cut。初始 system 节点不进入替换范围。

阈值与保留预算共同保证子会话前缀（cut 之前的全部历史）加上注入指令后仍能放进模型窗口。如果找不到安全的平衡 cut，或可压缩范围不值得压缩，本轮不启动任务。切点优先落在已完成的 turn 或 step 边界；落在开放 turn 内时必须是工具配对平衡的边界。

## Fork 与记忆子会话

### 快照范围

子会话的 seed 由主会话当前 surface 从节点 0 到 cut 的事件副本构成，不包含保留尾部，也不包含 cut 之后主会话新增的事件，也不复制已遮蔽的原始事件、inbox splice 或构造标记。这样得到的是当前模型可见历史的前缀，而不是日志物理前缀。主会话在 cut 之后继续追加的内容不会被已经取得的快照看到；因此主会话可以继续运行，不需要停在阈值处。插件必须以固定的 cut 和固定的 surface 节点集合构造快照，不能等异步步骤结束后再读取最新日志来确定范围。

### 复用主会话

工具集未发生动态增删时，子会话在提示和缓存层面与主会话保持一致：

- 使用相同的 `agentPreset`，mount 同一 preset composition；
- 使用相同的 provider、model 与路由参数；
- 不注册新工具，不改工具 schema，不改 system prompt；
- 子会话只继承前缀，并通过追加的普通 user 消息接收任务与协议。

这样父会话在 cut 之前的请求前缀仍可被子会话复用；新增的只有尾部指令和子会话输出。不要用 subagent 服务创建记忆子会话：它会引入子代理身份提示、完成通知和子代理目录。

子会话虽然挂载同一 preset revision，但其 Agent handle 由根上下文创建和持有，而不是由 preset 内的压缩引擎 fiber 持有。这样既保留提示、工具与缓存前缀，又避免 preset revision 的卸载等待子会话、子会话释放又等待引擎卸载的循环。

子会话的模型路线优先采用父会话最近一次 `request/header` 的已路由路线，而不是尚未发出请求的模型选择；这样能命中父会话的缓存，也避免模型切换时用目标窗口尚未确认的路线生成摘要。模型切换前的同步压缩因此由旧路线产出摘要，主会话随后的 step 才使用新路线。

当前实现不复制父会话历史上的 `developer/message` 工具增删事件：`tool-addition` 依赖同会话的 `request/header` 引用，而合成 seed 不复制请求头；只复制普通 developer 消息。若父会话期间发生过工具 schema 变更，子会话首轮请求不携带那段增量工具历史，缓存前缀复用下降；可用工具仍来自同一 host 注册表并受 guard 限制。静态工具集下没有这一差异。

当前 surface 副本不包含父会话的 inbox splice，因此子会话不会执行父会话排队的用户消息；切点仍应避开排队输入，不能将这些输入复制进压缩范围。

### 隐藏与权限

子会话 header 写 `origin: 'side'` 和 `parentSession`，不挂载到 Workspace 导航；左侧列表与搜索会隐藏它。显示过滤不构成安全边界，Host API 仍可能访问该会话；调试落盘子会话同样隐藏。

子会话继承主会话的工具可见集，但默认通过子 Agent 作用域的 `ctx.tools.guard()` 拒绝真实工具调用，使它只能阅读继承的对话并输出提交协议。guard 是执行期策略，不改变工具 schema，因此不破坏前缀缓存。不得用 `ctx.tools.restrict()` 隐藏工具，也不得新增工具定义。未来若需要只读工具，应作为显式 allowlist 设计，而不是默认放开。

### 调试落盘

`debugPersistFork` 控制 fork 子会话是否写入会话持久化：

- `false`（默认）：使用内存 SessionData；不写会话日志，不进入持久化；主会话成功提交后释放子会话，失败、取消或插件卸载时也释放。进程崩溃会丢失该任务，下一次达到阈值时重新触发。
- `true`：通过 `ctx.sessionData.create()` 创建带同一 seed 的持久化隐藏子会话，保留完整日志用于排查；成功或失败后运行句柄释放，但会话文件保留。DSH 当前不提供会话删除 API，因此这些调试会话不会被自动清理。

模式在任务创建时捕获；修改配置只影响之后的任务。

## 提交协议

这里不调用模型工具，也不产生提交工具的 `tool/call` 事件。协议是追加在子会话任务消息中的一段文本约定，由插件解析；模型在最终 assistant 回复中给出一个带标记的 JSON 对象：

```text
<memory_submission>
{
  "summary": "...",
  "kept_tool_calls": [
    { "callId": "...", "reason": "...", "excerpt": "..." }
  ]
}
</memory_submission>
```

约束：

- `summary` 必填且非空，使用 Markdown 概览已完成的工作、关键决定与约束、当前进展、下一步，以及继续任务所需的引用或数据。多个主题应使用小标题、短段落和列表，并在标题/段落间留空行；不复述 system prompt 和工具定义。超过 600 个字符且没有任何换行的单段摘要会被协议拒绝并进入纠正流程。
- `kept_tool_calls` 必填；没有要保留的调用时显式提交空数组。每个条目用子会话继承历史中可见的 provider tool call id 引用工具调用；模型看不到 session seq 或行号。
- 不额外注入全部工具调用的候选清单。模型已经能在继承历史中看到调用及其结果；几百个调用不应再复制一份列表。选中的调用才由插件从 fork 快照取出。
- 之前已被压缩遮蔽的工具调用不在子会话可见历史中，不能选择，这是接受的取舍；旧事实应已存在于之前的摘要中。
- `excerpt` 可选。未提供时，插件取原始调用的内容；如果原始内容放进预算会超限或单条过大，插件会拒绝该提交并要求提供 `excerpt` 或移除该条，不静默截断。
- 调用 id 不存在、重复歧义或指向不可见调用时，校验失败并进入纠正流程；歧义提示只列出有问题的候选及必要的上下文，不重新注入全部调用。

插件在子会话的 `agent/turn-stopping` 读取最终 assistant 消息并校验 JSON、字段、调用引用、预算和完整性。失败时调用 `agent.steer()` 把具体错误（缺少哪个字段、哪个 id、当前估计 token、超出多少）作为下一条 user 消息追加，保持该 turn 继续；纠正轮数有上限（默认 3 轮），超过后取消并放弃本任务。由于提交不是真实工具调用，没有 DSH 的工具参数校验或工具结果回执，解析与 steering 是正确性保障。

子会话的全部提交内容和推理只存在于子会话（调试落盘时为它的日志，否则为内存）；插件只把校验后的摘要和选中的摘录用于主会话 checkpoint。

DSH 的上下文压缩预览只读取 `compaction/summary` 事件的 `summary` blocks，不读取稍后的替换消息。因此插件的 `summaryBlocks` 除摘要正文外，还包含一个带标题的 `## Retained tool calls` 附录；没有保留调用时写 `None.`。这让用户在上下文预览里能核对插件实际保留了哪些工具调用。模型可见的 checkpoint 仍只在摘要标签之后附带同一附录，不改变“工具调用以文本摘录保留、不是原生工具消息”的语义。

## 拼装与提交到主会话

最终替换内容由插件拼成一条 user-role checkpoint 消息：

1. DSH 识别为压缩 checkpoint 的 source（由 `compactCheckpointSource()` 基于本次 `compactionId` 创建）；
2. DSH 的 checkpoint framing 与摘要正文；
3. 选中的工具调用条目：工具名、调用 id、保留理由，以及从子会话快照解析出的内容摘录，明确标记为旧工具调用记录；
4. 不包含子会话推理、子会话的工具尝试、system prompt 或工具定义。

这正是要写进模型历史的新上下文。保留的工具调用是摘录文本，不是原生 assistant/tool 消息对；一次替换只能产生一条替换消息，插件不为配对或重放重新构造工具消息。

预算规则：

- `maxCompressedTokens`（默认 `10000`）是最终 checkpoint 消息的估算 token 上限，包含 framing、摘要和所有保留调用摘录；不包含保留尾部、system prompt 和工具 schema。
- 用 `ctx.tokenMeter.estimateMessage()` 估算最终消息。该估算是启发式的，对中文和 JSON 偏低；不按字符数判断，预算配置本身作为硬上限，部署时可按实际模型调低。
- 最终 checkpoint 还必须严格小于被替换前缀的 token 估算；否则没有压缩意义，不提交。
- 超预算时由子会话继续修改提交；无法在纠正上限内满足就放弃，不提交过大的结果。

提交发生在主会话下一次 `agent/pre-step`。只有以下条件全部满足才执行：

- 任务仍是该会话当前的任务，结果已通过协议和预算校验；
- 没有活动的压缩锁；
- 目标 start/end 仍在当前 surface 上，边界仍满足工具配对平衡，且旧前缀与快照一致到 cut；
- 主会话没有被归档、销毁或取消到不能写入的状态。

提交使用既有 compaction 事件，不新增事件类型：

1. `compaction/start`（自动路径使用当前开放 turn 的编号；手动路径使用 `turn: null` 和 idle maintenance）；
2. `compaction/summary`，记录 `compactionId`、摘要 blocks（摘要正文与保留工具调用附录，供上下文预览使用）、`shadowedRange`、`shadowedSeqs`、`shadowedTokenCount`、摘要所用 provider/model 等；摘要由子 Agent 产生，不是单次 `ctx.llm.stream()` 调用，不设置 `llmStreamCall`；
3. 带 `surfaceOp: { op: 'replace', startSeq, endSeq }` 的 `user/message`，`sourceEventSeqs` 包含所有被遮蔽的 surface 节点及本次事务事件；
4. `compaction/end`。

`compaction/summary` 与替换事件保持相邻，整个追加序列在一次同步提交中完成，中间不等待异步工作。主会话只在旧前缀上发生替换；保留尾部以及期间新增的事件继续存在。原始日志仍保留全部被遮蔽事件，不需要额外备份。

子会话结果就绪而主会话空闲时不唤醒主会话；下一次 `agent/pre-step` 才提交。若目标 surface 已变化、压缩锁被占用或任务失效，丢弃结果；不留下部分提交。若写入失败，按压缩契约记录带错误的关闭事件并报告失败。

## 与原生压缩的关系

插件在选定的作用域内替换原生压缩后端，而不是与它并存：

- Host 层通过 bundle 的 Loader patch 禁用 `@deepseek-ai/dsh-compaction-basic` 的 `compaction-basic` 行，并挂载本插件提供的 `CompactionEngine` 服务作为 `ctx.compaction`；
- 所有接入的 shipped preset 在同一隔离 `compaction` 组内使用 selector；选中的 preset 挂载本插件，未选中的 preset 挂载原生 `BasicCompactionEngine`，并继续保留该组的 `dsh-command-compact`；
- 没有被 selector 接入的自定义 preset 仍由自身原生后端处理；Host 实例检测到 agent 的有效 compactor 来自 preset 时退让，避免与原生或 preset 内的本插件并存。

在 Host 或选中异步后端的 preset 作用域内，`/compact` 直接调用本插件的 `compactNow()`，因此走同一套记忆子会话和拼装流程；未选中的 preset 仍调用原生后端。手动路径要求主会话 idle，使用 `turn: null` 的独立压缩事务，不保留尾部并替换工具配对平衡的完整可压缩前缀，等待任务完成后返回 `CompactionResult`；失败映射到既有 `ManualCompactionError` 语义，已有压缩任务在进行中时返回 busy。该路径按 compaction 契约完成持久化 flush。

因为服务实现被替换，插件还必须承担 `CompactionEngine` 的其余契约：

- 自动压力压缩：异步启动记忆子会话，下一次 pre-step 提交结果；
- context-overflow 恢复：必须在失败请求重试前完成，使用同步路径，不能启动等待中的后台任务；
- 模型切换前检查：目标路由装不下当前历史时必须在切换前完成压缩或拒绝切换；
- `compactNow()`：手动、idle、可取消，结果满足 compaction 事务与错误码；
- `compactRegion()`：显式范围压缩，端点校验和事务符合契约。

自动压力与 `/compact` 使用本设计的子会话协议；必须同步完成的重试/切换路径可以复用同一事务和数据模型，或使用同步摘要实现，但同样必须满足压缩锁、checkpoint 事件、缩小校验、预算和取消语义。

## 配置

配置由插件 Config schema 声明，字段均为 volatile。用户可以在设置界面编辑，也可以在 profile 的 `cordis.patch.yml` 中设置 Host 的 `async-memory-compactor` 行。selector 和 preset 内的压缩 provider 读取同一份 Host 配置，而不是各自的行配置；只有 Host 实例不存在时才回退到自身行配置。Config schema 校验字段类型、默认值和单字段范围，`resolveConfig` 额外拒绝互斥、非法 preset ID 或无法使用的组合，不做静默修正。

| 字段 | 默认 | 含义 |
| --- | --- | --- |
| `thresholdRatio` | `0.5` | `(0, 1]`；触发阈值占模型上下文窗口的比例 |
| `headroomTokens` | `65536` | 非负整数；输出预留之外的额外压力余量 |
| `retainRatio` | `0.10` | `[0, 1)`；保留尾部占 `W - O` 的比例；与 `retainTokens` 互斥 |
| `retainTokens` | 未设置 | 非负整数；保留尾部的绝对 token 预算；与 `retainRatio` 互斥 |
| `maxCompressedTokens` | `10000` | 正整数；最终 checkpoint 消息的估算 token 上限 |
| `debugPersistFork` | `false` | 是否把记忆子会话落盘保留 |
| `coveredPresets` | `['standard', 'ptc', 'cordis']` | 使用异步压缩的 preset ID 数组；每项为小写字母、数字和连字符，重复项会合并；空数组允许 |

`W` 是当前路由解析到的上下文窗口，`O` 是该路由的有效输出预留。字段类型、取值域和 `retainRatio`/`retainTokens` 互斥关系在插件加载时校验；具体路由的阈值与保留预算在使用该路由时校验，解析不到窗口、算不出正阈值或保留预算不小于阈值时，该路由不启用自动压力压缩并记录一次警告，溢出恢复与手动路径仍可用。

字段是 volatile，因此通过设置界面保存会就地更新 Host 实例和共享它的 preset 实例，不重启插件。`coveredPresets` 改变时，selector 会卸载旧 provider 并挂载新 provider；进行中的压缩任务可能被取消或需要重试。其他进行中的压缩任务按创建时捕获的 `maxCompressedTokens`、`debugPersistFork` 和压缩范围完成，新值从后续判断或后续任务开始生效。预设子插件变化可能要求按插件管理器提示重启；preset revision 已由旧 agent 持有，新的 preset 组合只对新绑定或重启后的 agent 生效。

## 设置界面

设置界面是本 bundle 的 Client 插件，需要 Host 行的配置命名空间由 Settings 服务提供时才注册；Host 行被禁用或因兼容性被跳过时页面不出现。

- 向 `settings.section` 注册 id 为 `async-memory-compactor`、order 为 30 的页面，位于「Agent 预设」之后；同时向 `settings.section.icon` 注册同 id 的导航图标。导航标签和页面文本通过 Client locale 服务提供中英文，其余 DSH locale 回退英文。
- 页面通过 `ctx.configForms` 读取 Settings 的共享配置镜像，并通过带 revision 的原子 mutation 保存，不直接改写 profile 文件。这样保存会走 Settings 服务的 schema 校验、只读/版本冲突语义和持久化路径。
- 「覆盖的预设」通过 Client `remote.agentPresets.list()` 与 `read()` 获取当前预设列表和有效声明；声明中包含本插件 router 的预设才可勾选。勾选结果写入 Host 配置的 `coveredPresets`，与其它字段走同一份草稿和保存/放弃/恢复默认值流程。预设列表读取失败时只在这一组显示错误和重试，不阻断其它字段；已保存但当前不可用的 ID 会单独提示，可移除。
- 页面把 `retainRatio` 与 `retainTokens` 表示成互斥的「按比例 / 固定 token」模式；切换模式时在同一次 mutation 中 set 所选字段并 unset 另一个字段。手工配置同时包含两项或 Host 返回非法组合时，页面提示选择一种。若更低的配置层已经提供其中一种保留字段，页面锁定到该模式并说明原因，因为 Settings 的 unset 会回落到下层值，不能用来移除它。
- 「恢复默认值」先进入只读的默认值草稿（值来自继承层和 schema 默认值），用户保存后才对所有本插件字段提交 unset；放弃修改或版本冲突可以取消这次预览。保存期间保持已聚焦按钮可聚焦、文本字段只读，避免键盘焦点丢失。
- 页面顶部用当前草稿实时显示触发比例、保留尾部和检查点上限，让用户在保存前确认三个预算；输入错误、保存失败、被更高配置层覆盖和配置版本冲突都显示在页面上并保留草稿。
- 字段为 volatile，保存后 Host 引擎与共享配置的 preset 实例读取新值，页面不重启插件。覆盖范围改变会触发 selector 更换 provider，因此旧 provider 上进行中的压缩可能被取消或需要重试。
- 页面继承 DSH 设置对话框的外壳、明暗主题和响应式布局，颜色使用 DSH alias tokens；调试落盘开关旁明确说明完整子会话日志会落盘且当前界面无法删除，页脚说明压缩会增加模型请求并把前缀发送给当前服务商。

## 并发、失败与生命周期

- 同一 agent 只有一个有效压缩后端：agent 有 preset-owned compactor 时 Host 实例退让；同一会话同一时间最多一个压缩任务，结果就绪但尚未提交也算进行中。手动 `/compact` 遇到进行中的任务返回 busy，不启动第二个。
- 记忆子会话由根上下文创建和持有，并挂载父会话同一 preset revision；释放后解除对 preset revision 的引用。这样避免 preset revision 的卸载等待子会话、而子会话的释放又等待压缩引擎 fiber 的循环。
- 任务状态只保存在插件内存中，不写自定义 session 事件。Host 重启会丢失未提交任务和内存子会话；会话仍超过阈值时，下一次 pre-step 会重新触发。
- 主会话 Agent 被销毁、会话被归档/停止、插件卸载或任务被取消时，取消并清理子会话（调试落盘时保留其持久化日志）；不得产生遗留的订阅或后台子会话。
- 子会话失败、协议无法满足、预算无法满足或主会话提交条件失效时，不修改主会话；释放子会话并丢弃结果。
- 每个会话最多一个任务；不同会话的任务互不影响。插件不持久化待处理任务，也不依赖外部备份目录。

## 缓存与安全约束

- 静态工具集下，子会话使用与主会话相同的 system prompt、工具 schema 和模型，新增内容只追加在历史尾部，因此 cut 之前的前缀可复用主会话的缓存。子会话第一次请求新增的指令与输出本身未缓存。
- 权限策略变化通过追加的 runtime-context 快照生效，本身不重写前缀；但替换工具集、改模型、改 system prompt、给子会话注册新工具都会破坏前缀复用。本设计通过“不注册新工具、不改 system prompt、guard 而非 restrict”避免这些变化。
- 主会话在提交替换后，从被替换的第一处开始失去前缀复用；这是压缩的固有代价，不由本插件额外制造。
- 主会话若有 agent-local 工具限制，fork 子会话不会自动继承这些限制，工具集可能与主会话不一致；这种会话无法同时保证缓存复用与完全一致的工具集。
- 原始日志是唯一事实来源；压缩只追加遮蔽操作，不删除旧事件，也不创建独立备份文件。当前 DSH 没有会话删除功能，因此不存在可挂接的删除清理钩子。
- 子会话默认拒绝真实工具执行，避免后台记忆管理产生写文件、执行命令等副作用；其继承的工具 schema 仅用于保持缓存一致，不应用于执行。
- 压缩后的模型上下文来自校验过的提交；子会话笔记、推理和失败尝试不会直接进入主会话。
- 每次自动压力、溢出恢复、模型切换前压缩或手动 `/compact` 都会额外发起至少一次模型请求；子会话还会把复制的对话前缀、system prompt、preset 和工具 schema 发送给当前或最近已路由的模型服务商。这些请求消耗 token，并受现有模型路由与授权控制。
- `debugPersistFork=true` 会把带完整继承前缀的子会话写入会话存储，包括模型输出、steering 和失败尝试；它只对列表隐藏，仍保存在磁盘上，当前没有删除 API，因此只应作为排障时的临时开关。

## 测试与验收

自动测试使用 DSH 的 agent-loop testkit，命令为 `pnpm test`。当前用例覆盖：

- 配置默认值、阈值公式、保留预算、互斥与非法策略拒绝、`coveredPresets` 的默认/去重/校验，以及 volatile schema 的默认值和实时字段读取；
- 设置页草稿解析、字段校验、按比例/固定 token 模式切换、下层保留字段锁定、隐藏草稿比较、冲突修复、默认值草稿、覆盖集合比较与原子 mutation 构造；设置页预设列表模型对已接入、未接入和损坏预设的分类；
- 提交协议解析、长单段摘要拒绝、可见工具调用解析、framing 与未知调用拒绝、上下文预览用的保留调用附录；
- 手动 `compactNow()` 完整替换工具配对平衡的可压缩前缀、子会话释放，以及提交不合格时通过 steering 纠正；
- 自动压力在后台启动子会话，并在后续 `agent/pre-step` 提交；
 - 后台任务进行期间新增的主会话内容在提交后仍位于旧保留尾部之后，不被摘要或丢弃；
- `agent/request-finish` 的 context-overflow 恢复成 checkpoint 后重试成功；
- 模型切换前按目标窗口同步压缩；
- 选中工具调用及其结果进入 checkpoint；
- 子会话真实工具调用被 guard 拒绝，以及调试落盘子会话保留；
- preset-scoped selector 在选中时挂载异步 provider 并读取 Host 配置，在未选中时挂载原生 `BasicCompactionEngine`；通过 Loader 更新 volatile `coveredPresets` 时，在运行中的 preset revision 内实时替换 provider；Host 实例仍会退让；
- `origin: 'subagent'` 的子代理在已覆盖 preset 下使用其 preset 的异步 provider，达到阈值后启动记忆子会话并在后续 pre-step 提交检查点；
- 子会话通过 preset 注册表加入父会话保留的精确 preset revision；
- 多会话 `workspace/session-stop` 列出的父会话或子会话会释放对应的记忆子会话和任务；
- bundle 清单仍将 `engines.dsh` 保持为 `^0.4.0-rc.1`，五个 shipped preset 的覆盖都包含 selector、不再直接挂载 `compaction-basic`，也不包含已移除的 workflow 行。

验收时应确认：任何提交都不拆分工具调用/结果配对；保留尾部与期间新增事件不变；checkpoint 同时满足预算和严格缩小检查；子会话只能通过提交协议影响主会话；失败、取消、空闲、busy、溢出和模型切换错误映射符合 compaction 契约；恢复后不遗留后台子会话。设置界面需要在启用 bundle 后从设置对话框打开「异步记忆压缩」，检查页面与导航图标、字段校验、保存、放弃、恢复默认值、保留模式切换、只读/冲突提示，以及保存后运行中的 Host 和 preset 实例是否读取新值；同时核对「覆盖的预设」列出的真实预设名称/ID 与默认勾选、切换并保存后 `coveredPresets` 的持久化，以及未选中的预设是否回到原生压缩；同时检查明暗主题与窄窗口布局。实际 profile 中，预设覆盖与插件升级由于涉及 preset 子插件，可能需要重启 DSH；重启后应在新会话中验证选中预设的异步压缩与 `/compact`、未选中预设的原生行为，再报告生效。

## 已知限制

- 子会话仍有读取历史前缀的成本；它不能通过减少工具 schema 或换模型来降低该成本而不牺牲缓存复用。
- 提交协议是提示词级的，不如原生工具调用参数校验严格；正确性依赖插件解析、`turn-stopping` 校验和 steering 纠正，无法在纠正上限内满足时只能放弃本次压缩。
- 已压缩遮蔽的工具调用不能跨代保留；模型只能引用当前可见的工具调用。
- Token 预算使用 DSH 的启发式估算，实际计费与不同 provider 的 tokenizer 可能有偏差；`maxCompressedTokens` 是硬上限，对低估风险敏感时可下调。
- 调试落盘子会话会长期占用会话存储且不会自动删除；它们同样被左侧列表隐藏。
- 子会话完全复用的前提是父会话使用可重现的 preset、工具集和模型路线；自定义 agent-local composition 可能使缓存或工具集不一致。
- 父会话发生过工具增删时，子会话不继承历史的工具更新消息，因此不保证该段的缓存前缀复用；工具 schema 本身仍来自同一 host 注册表。
- context-overflow、模型切换或显式范围压缩是压缩引擎必须处理但无法等待后台任务的路径；这些路径可能同步阻塞，属于可用性回退，不属于自动压力的异步主路径。
- `engines.dsh` 接受兼容的 0.4 系列更新，但 preset 覆盖仍是以 `0.4.0-rc.1` shipped 声明为基线的静态副本；DSH 增删 preset 内插件时应重新运行生成器并重启，否则新插件清单不会自动合并进生效的 preset。
- 默认覆盖列表为 `standard`、`ptc`、`cordis`；`chat`、`minimal` 已接入，可在设置页开启。用户自定义 preset 只有在自己的 `compaction` 组保留本插件 router 时才会出现在可覆盖列表。
- 用户通过 Web 编辑器保存的 preset 配置位于 profile 层，会优先于本 bundle 的覆盖；如果该配置未保留本插件 router，那些 preset 会使用自己的压缩后端。
- `/compact` 是否出现在命令界面由模式和 preset 决定；接入 selector 的 preset 组内保留了 `command-compact`，选中的预设调用本插件，未选中的预设调用原生后端。
- 设置页依赖 Host 行处于激活状态、Settings 服务提供该配置命名空间，以及 Client 的 `remote.agentPresets` 列表/声明读取接口；预设列表读取失败时覆盖区域显示错误和重试。
