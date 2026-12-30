# dsh-async-memory-compactor

Asynchronous context compaction for DSH 0.4.x (`engines.dsh: ^0.4.0-rc.1`). A hidden child session summarizes older history while the main session keeps running; the checkpoint is installed at the next model-call boundary after it is ready.

## English summary

- The bundle selects a compactor inside every shipped `standard`, `chat`, `ptc`, `minimal`, and `cordis` preset, and provides a host-level compactor for sessions without preset-owned compaction. The `coveredPresets` setting chooses which presets use the asynchronous backend; unselected presets keep the built-in compactor. `standard`, `ptc`, and `cordis` are covered by default.
- Delegated subagent sessions use the compactor of the preset they run under; for a covered preset such as `ptc`, that includes asynchronous pressure compaction, overflow recovery, and model-switch compaction. Only `origin: 'side'` sessions, including the plugin's own hidden memory children, are excluded.
- Triggers are the configured pressure threshold, context-window overflow, a model switch, and `/compact` when available. Each compaction adds one or more model requests on the inherited route and sends the copied conversation prefix, system prompt, preset, and tool schemas to that provider, adding token cost.
- Only a validated summary plus selected tool-call excerpts enter the main checkpoint. Child sessions cannot execute tools. `debugPersistFork` persists the full inherited child log; debug children are hidden from lists and have no delete affordance in DSH.
- Configure the host row `async-memory-compactor` in the profile patch; preset-scoped instances read the same settings. Remove the whole bundle, not just the host row, to restore the shipped compactor.
- The fields, including the covered-preset selection, are editable in **Settings → Async memory compaction**. Saving applies live without restarting the plugin.
- `engines.dsh` accepts compatible DSH 0.4 updates. The preset overrides are still copies of the shipped preset declarations, so regenerate them when DSH changes its shipped plugin lists. Existing agents retain their preset revision; restart DSH before verifying a changed composition in a new session.
- Development: `pnpm install`, `pnpm build`, `pnpm test`, and `pnpm generate:presets -- <path-to-@deepseek-ai/dsh-web-app>`.
- Install: in DSH open **Plugins → Add plugin** and enter `https://github.com/theRMM714/dsh-async_memory_compactor`. The built `dist/` is committed, so the Git install needs no build step.

The detailed current instructions below are in Chinese, like the repository's design documentation.

## 集成方式

本 bundle 同时处理三种角色：

- Host 层禁用内置 `compaction-basic` 行，并插入 `async-memory-compactor` 行，为没有 preset-owned compactor 的会话提供异步压缩；
- 覆盖随 DSH 发布的 `standard`、`chat`、`ptc`、`minimal`、`cordis` preset：完整复制其插件列表，只在各自隔离的 `compaction` 组中用一个 selector 行替换 `compaction-basic`；
- selector 读取 Host 行的 `coveredPresets`：选中的预设在自己的 realm 内挂载异步记忆压缩服务；未选中的预设挂载 DSH 原生 `@deepseek-ai/dsh-compaction-basic`，保留原生行为和策略。默认选中 `standard`、`ptc`、`cordis`。

当 agent 已有 preset-owned compactor 时，Host 实例自动退让，由该 preset 的提供者负责这个 agent，避免双重自动压缩。

DSH 版本声明为 `^0.4.0-rc.1`，接受兼容的 0.4 系列版本。preset 覆盖以 DSH 0.4.0-rc.1 的 shipped 声明为基线生成；DSH 改动预设插件清单时需要用 `pnpm generate:presets -- <path-to-@deepseek-ai/dsh-web-app>` 重新生成这些行。Windows 桌面版的 `app.asar` 路径需由 Electron 的 Node（`ELECTRON_RUN_AS_NODE=1`）读取。涉及 preset 子插件的变更可能需要按插件管理器提示重启 DSH；现有 agent 保持旧 preset revision，重启后的会话才使用新组合。若在 Web 编辑器里修改这些 preset，用户层覆盖会优先于本 bundle；编辑后的声明若不再保留本插件的 selector，该 preset 就不在可覆盖列表中。

请启用或移除**整个 bundle**：只停用 Host 的 `async-memory-compactor` 行不会恢复内置压缩器；接入 selector 的 preset 仍在，并会回退到默认覆盖，没有 preset 的 profile 还会失去 Host 压缩服务。

## 设置界面

DSH 的设置对话框新增「异步记忆压缩」项，位于「Agent 预设」之后。页面展示当前草稿的触发比例、保留尾部和检查点上限，并提供保存、放弃修改和恢复默认值。

- 保存通过 DSH Settings 服务写入 Host 行的 `async-memory-compactor` 配置，不会直接编辑文件；这些字段声明为 volatile，因此 Host 引擎和共享配置的 preset 实例会立即读取新值，不重启插件。
- 「覆盖的预设」通过 DSH 的 Agent preset remote 读取当前预设列表和声明组成，只允许勾选声明中包含本插件 selector 的预设。选中的 ID 存入 Host 配置的 `coveredPresets`；Host 压缩器始终启用，未选中的预设由 selector 保持原生压缩。预设列表读取失败只影响这一组字段，页面提供重试，其他字段仍可保存。
- 「保留尾部」可在按比例和固定 token 数之间切换，页面用一次原子写入设置所选字段并清除另一个字段。手工配置同时包含两项时，页面会提示选择其中一种；如果一种保留字段来自更低的配置层，页面会锁定到该模式并说明无法在此切换。
- 写入失败、被更高配置层覆盖或配置版本冲突时，页面会显示错误并保留草稿；「恢复默认值」先进入只读的默认值草稿，保存后才提交 unset 并清除 Host 行的所有本插件配置覆盖，放弃修改可以取消。
- 页面只在这个 Host 行激活、且 DSH Settings 服务提供该配置命名空间时出现。调试落盘开关的说明和费用/数据提示直接显示在页面中。
- 更新本 bundle 后，插件管理器可能因为覆盖的 preset 声明统一提示重启 DSH；请按管理器结果重启后再核对最新页面。

## 安装

### 从 GitHub 地址安装

在 DSH 的**插件**页选择**添加插件**，填入 GitHub 仓库地址并确认安装：

```text
https://github.com/theRMM714/dsh-async_memory_compactor
```

启用整个 bundle，并按插件管理器的提示重启 DSH。仓库已提交构建好的 `dist/`，从 GitHub 安装不需要在本机执行构建，也不需要批准 `prepare` 构建脚本。

### 从 Release 压缩包安装

1. 在 GitHub 的 Releases 页面下载对应版本的 `dsh-async-memory-compactor-<version>.tgz`。
2. 在 DSH 的**插件**页选择**添加插件**，在安装对话框的包名输入框填入该压缩包或它的绝对路径，按提示确认安装。
3. 启用整个 bundle，并按插件管理器的提示重启 DSH。

### 从源码开发

```sh
pnpm install
pnpm build
pnpm test
```

`pnpm build` 同时构建 TypeScript Host/router 与设置页 Client bundle（`dist/client.js`）；`pnpm typecheck` 检查 Host 与 Client。`pnpm test` 还覆盖 preset selector 的异步/原生切换（含 volatile 配置变更后实时替换提供者）、覆盖预设列表模型、提交协议、内存模式、后台压缩、溢出恢复、模型切换、保留工具调用、子会话 guard、调试落盘、会话停止清理和 preset-scoped（真实 group isolation）压缩，包括 `origin: 'subagent'` 的子代理在已覆盖 preset 下触发异步压缩。构建后在 DSH 的**插件**页添加本目录作为本地 bundle，并启用整个 bundle。安装与构建依赖只用于开发，宿主侧插件没有运行时 npm 依赖。

## 行为与时序

- 达到阈值时，从主会话当前 surface 复制可压缩前缀，启动隐藏记忆子会话；主会话继续运行。
- 子会话继承主会话的 preset、system prompt、工具集和最近一次已路由的模型；通过一条追加的用户消息接收提交协议和预算。子会话由根上下文持有，但 preset revision 仍保留用于提示与缓存一致性。
- 子会话的真实工具调用由 `guard` 拒绝，只能按协议在最终回复中提交摘要和要保留的工具调用。`turn-stopping` 负责校验、预算与 steering 纠正。
- 本插件的自动触发不处理 `origin: 'side'` 的会话（包括本插件创建的记忆子会话）；通过 DSH `subagent` 服务启动的子代理（`origin: 'subagent'`，例如议题模式的执行者）按其自身 preset 的压缩后端处理。执行者预设为已覆盖的 `ptc` 时，这些子代理的自动压力压缩、溢出恢复和模型切换前压缩也使用异步后端。
- 摘要要求使用 Markdown 分节、短段落和列表；超过 600 字符且没有任何换行的单段摘要会被拒绝并进入纠正流程。DSH 的压缩预览读取 `compaction/summary.summary`，所以它同时包含一个 `## Retained tool calls` 附录（没有保留项时显示 `None.`），用于在上下文预览里核对该会话实际保留了哪些工具调用。
- 自动压缩结果就绪后，在下一次 `agent/pre-step` 的旧前缀上提交；尚未就绪时主会话继续使用旧上下文。因此不保证压缩在下一次模型调用前一定完成。
- `/compact`（在命令行可用时）走同一条子会话路径，需要 agent 空闲并等待结果；它在工具配对平衡的范围内替换完整可压缩前缀，已有进行中的压缩任务时返回 busy。
- `debugPersistFork=false` 使用内存子会话，提交或放弃后释放；`true` 会把带完整继承前缀、模型输出和失败尝试的子会话写入会话存储。调试子会话在会话列表隐藏，当前没有删除入口。

每次触发都会增加一次或多次同模型请求，产生 token 费用；子会话会把被压缩前缀、system prompt、preset 和工具 schema 发送给当前模型服务商。只有校验通过的摘要和选中的工具调用摘录会写入主会话 checkpoint，调试落盘是例外，它保存完整子会话日志。

## 配置

配置可以通过上面的设置界面修改，也可以写在 profile 的 `cordis.patch.yml` 中，目标是 Host 行 `async-memory-compactor`；不要把用户配置写进本包内的 `cordis.patch.yml`。preset 内实例读取同一份 Host 配置，因此只改 preset 内插件行不会生效。

```yaml
- id: async-memory-compactor
  name: dsh-async-memory-compactor
  config:
    thresholdRatio: 0.5
```

| 字段 | 默认 | 取值与含义 |
| --- | --- | --- |
| `thresholdRatio` | `0.5` | `(0, 1]`；按上下文窗口比例触发 |
| `headroomTokens` | `65536` | 非负整数；有效输出预留之外的压力余量 |
| `retainRatio` | `0.10` | `[0, 1)`；保留尾部占 `W - O` 的比例，与 `retainTokens` 互斥 |
| `retainTokens` | 未设置 | 非负整数；保留尾部的绝对 token 预算，与 `retainRatio` 互斥 |
| `maxCompressedTokens` | `10000` | 正整数；最终 checkpoint 消息的估算 token 上限 |
| `debugPersistFork` | `false` | 是否把记忆子会话完整落盘 |
| `coveredPresets` | `['standard', 'ptc', 'cordis']` | 使用异步记忆压缩的 preset ID 列表；每项为小写字母、数字和连字符。未列出的 preset 使用原生压缩 |

`W` 是路由解析到的上下文窗口，`O` 是有效输出预留。触发阈值是 `floor(min(W * thresholdRatio, W - O - headroomTokens))`。解析不到窗口、算不出正阈值，或保留预算不小于阈值时，该路由的自动压力压缩不启用并记录一次警告；溢出恢复和手动路径不依赖该压力策略。`headroomTokens` 的默认值会让窗口较小的路由自动停用，必要时可调低。

这些字段都是 volatile：保存设置后就地更新运行中的 Host 值和共享它的 preset 实例，不重启插件。`coveredPresets` 改动时，对应 preset 的 selector 会在自己的 realm 内卸载旧压缩提供者并挂载新提供者，因此进行中的压缩任务可能被取消或需要重试；新任务使用新后端。其他设置已在进行中的压缩任务按创建时捕获的预算、调试落盘和压缩范围完成；更改 preset 组合后仍需按插件管理器提示重启。

## 已知限制

- 提交协议是提示词级协议，不是模型工具；正确性依赖校验与 steering，纠正轮数用尽后会放弃本次压缩。
- 保留的工具调用以文本摘录进入 checkpoint，不恢复原生工具消息对；之前被压缩遮蔽的调用不可再选。
- token 预算使用 DSH 的启发式估算，中文和 JSON 场景可能低估实际 token 数。
- 调试落盘子会话会长期占用存储且不受列表管理；依赖完整日志，仅排障时临时开启。
- 若父会话使用 agent-local 工具限制或不可重现的 composition，子会话无法保证完全一致的工具集与缓存复用。
- 子会话不复制历史工具增删消息（`developer/message` 中的工具更新）；父会话期间发生过工具 schema 变更时，该段的缓存前缀复用会下降，但当前工具 schema 仍来自同一 host 注册表。
- `engines.dsh` 接受兼容的 0.4 系列更新，但 preset 覆盖是随某个 DSH 版本生成的完整声明副本；DSH 新增/删除 preset 内条目时，本 bundle 不会自动合并，需要重新运行生成器并重启。生成前不会静默假装 preset 保持最新。
- 默认覆盖列表为 `standard`、`ptc`、`cordis`；`chat`、`minimal` 已接入 selector，可在设置页按需开启。自定义 preset 只有在自己的 `compaction` 组包含本插件 router 时才会显示为可覆盖。
- `/compact` 的可见性由模式和 `command-compact` 行决定；在选中异步后端的 preset 中，preset 组内的命令调用本插件，在未选中的 preset 中调用原生压缩后端。
- 设置页依赖 Host 行的配置命名空间；Host 行被禁用或被兼容性检查跳过时，页面不会出现。
