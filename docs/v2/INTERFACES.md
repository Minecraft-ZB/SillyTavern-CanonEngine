# 2.0 接口约定与后续功能

[总设计](README.md) · [开发蓝图](BLUEPRINT.md) · [存储](STORAGE.md) · [记忆](MEMORY.md) · [回合](TURN.md)

第一阶段需要能替换存储、检索方法和模型，也要允许未来的人物、地图和任务系统接入。先定义共用的数据格式、权限与调用时机，用模拟模块验证接入即可。以下名称均为建议，尚未实现。

## 1　跨模块共用的标识

```ts
type Id = string
type Hash = string
type StoryTime = { lo: number, hi: number, precision: 'minute' | 'day' | 'range' | 'approx' }
type Snapshot = {
  worldId: Id, branchId: Id, head: Id, revision: number,
  sourceFingerprint: Hash, packHash: Hash, policyVersion: string,
  at: StoryTime, overlayHash: Hash
}
type Scope =
  | { kind: 'world-check' }
  | { kind: 'actor', actorId: Id }
  | { kind: 'narration' | 'player' | 'director' }
type RequestContext = {
  schemaVersion: 1, operationId: Id, taskId: Id,
  snapshot: Snapshot, scope: Scope, deadlineMs: number
}
type EvidenceRef = {
  ref: Id, sourceVersion: Id, precision: 'gist' | 'detail' | 'outcome'
}
type Proposal = {
  kind: string, subjectId: Id, at: StoryTime,
  evidence: EvidenceRef[], payload: unknown
}
type Result<T> =
  | { ok: true, value: T, warnings: string[] }
  | { ok: false, code: string, step: string, retryable: boolean }
```

- `head` 指当前确认到的最后一次提交，`revision` 是单调增加的分支版本。`sourceFingerprint` 校验选中消息及顺序。`overlayHash` 校验本轮尚未提交的临时变化。`at` 使用与现有剧情时钟兼容的时间区间，两个端点都是整数分钟。
- 读取权限由已认证会话、当前世界、任务和当前策略共同决定。`scope` 是服务端实际授予的范围，外部请求写上 `director` 不会获得导演权限。任务取消和超时向下传递。`deadlineMs` 为服务端截止时间，与剧情时间无关。
- `payload` 必须用登记过的类型和版本校验。未知类型、缺必填字段、越权证据和不匹配的版本都不能提交。新增可选只读字段可向后兼容，改变语义时升主版本，提供迁移与旧样本回放。
- 适配器使用稳定的错误码，至少区分 `STALE_SNAPSHOT`、`SCOPE_DENIED`、`NEEDS_EVIDENCE`、`AMBIGUOUS`、`BUDGET_EXCEEDED`、`UNAVAILABLE`、`SAVE_UNCERTAIN`、`UNSUPPORTED_VERSION`。普通界面显示原因与恢复动作，具体技术信息进入获准的报告。

## 2　第一阶段落地的接口

每项请求均携带适用的上下文，首个绑定请求先认证并核对宿主来源。表中读写权是上限。模型不能直接调用数据库、确认发布或改权限。

| 所属模块与调用 | 关键输入 | 返回与责任边界 | 异常处理 |
| --- | --- | --- | --- |
| 宿主 `HostPort.readSelection` | 聊天绑定、消息编号及回复版本 | 有序来源、当前选中项、内容指纹、保存状态。由酒馆适配器读 | 聊天变更时取消旧回合 |
| 版本 `WorldStore.openSnapshot` | 绑定、预计版本、当前来源指纹 | 不可变快照和有效前缀，只有服务端可建立 | 指纹不符转入对齐或恢复 |
| 来源 `EvidenceStore.resolve` | 候选编号、时点、用途 | 限定视角的来源片段、结果、后续变化与证据 | 过期或无权不得返回标题 |
| 记忆 `MemoryPolicy.recall` | 人物、已知片段、可感知提示、人设版本 | 清晰度档位、允许的细节、来源。只读，无巩固副作用 | 失忆、未知、低精度按[记忆规则](MEMORY.md)处理 |
| 搜索 `RetrievalProvider.search` | 已过滤范围、词与实体、时间、触发原因 | 候选、命中原因、索引进度。首版支持标签、中文文字与因果 | 可选通道失效时切换本地路径，必要缺口显式返回 |
| 编排 `ContextBuilder.build` | 任务、必需资料、可选资料、剩余预算 | 按任务裁剪的输入、未满足项、材料清单 | 必需资料装不下时阻止调用 |
| 模型 `ModelPort.runTask / generateDraft` | 任务角色、模型绑定、独立输入、返回格式、预算 | 适配层补充 `maxConcurrency`、`isolatedInputs` 和实际发送时间。分析任务经独立通道，主笔独用酒馆原队列。结果、用量和请求标识分别返回 | 能力不足标记串行或拒绝私密任务，超时按任务必要性处理 |
| 复核 `ReviewGate.verify` | 草稿指纹、全部断言、新查证据、修改建议 | 通过、修稿或停止，以及覆盖清单 | 必需证据未知或越权不能通过 |
| 提交 `TurnCoordinator.prepare` | 有效快照、候选、通过的清单、变更集 | 暂存凭据和预计目标版本，仅协调程序能调用 | 冲突不发布 |
| 宿主 `HostPort.publishAndSave` | 暂存凭据、目标消息及内容指纹 | 真实保存回执和新前缀指纹 | 不确定进入恢复 |
| 提交 `TurnCoordinator.confirm / recover` | 原提交编号、保存回执、当前选中版本 | 单次提交、新快照或待核对状态 | 同一操作重复确认只取已有结果 |
| 诊断 `TraceReader.export` | 回合编号、授权级别、报告范围 | 脱敏报告、漏项及预算 | 无权信息从查询开始排除 |

优先在现有 `HostPort`、`ModelPort` 外做适配，保持 [核心与宿主边界](../ARCHITECTURE.md)。这些是内部调用约定，可以同进程调用。酒馆只需暴露绑定、回合、结果、确认、恢复和报告等有限入口。暂不为每个模块单独开网络服务。

## 3　后续功能从哪里接入

每个模块声明 `id / version / reads / proposes / listensTo / required`。新模块默认关闭。开局或开启模块时核对能力与兼容性。只允许注册过的读取、建议和通知。**模拟模块通过接入测试即可验收预留接口，实际玩法另行开发。**

| 接入点 | 输入 → 返回 | 权限与未启用时的行为 | 何时启用 |
| --- | --- | --- | --- |
| `SemanticSearch.search` | 允许检索的片段、查询 → 相似候选及分数 | 只读，不能越过已知范围。缺失时走标签、文字和因果 | 独立样本证明间接提及召回改善且成本可接受 |
| `PresetParser.split` | 预设标识、选中版本、输出 → 正文、附加块、位置和警告 | 沿用现有隔离逻辑。未识别的疑似控制块提示检查，不擅自删除正文 | 首版兼容现有配置，后续接入新的标签格式 |
| `FatePolicy.resolve` | 规则层级、篇章、事件、已确认后果 → 可行边界和冲突 | 只提供约束。未启用保留原裁定，不能改写过去 | 第二阶段，先通过锁定、禁止与覆盖冲突测试 |
| `ActorPlanner.propose` | 本人记忆、目标、行动机会、剧情时点 → 行动建议 | 只读本人资料。停用后不产生额外自主行动 | 第二阶段，人物分级与动机可解释后 |
| `BeliefTransfer.propose` | 传播者、接收者、实际说法、感知条件 → 听闻或误解建议 | 只传听到的内容。无模块时依旧记录当场有证据的知情 | 第二阶段，启用跨场景传播 |
| `RelationshipPolicy.propose` | 有方向的人物对、事件、现有态度 → 各维度变化及依据 | 不推测玩家内心，停用沿用本局正式记录与已有显示 | 第二阶段，关系变化有可靠依据后 |
| `WorldScheduler.due` | 旧时刻、新时刻、未结事项、预算 → 有序场外事项 | 无新剧情时间不行动。停用仍检查既有到期约束 | 第二阶段，跳时、重放和预算测试通过后 |
| `FactionEconomy.propose` | 组织、领地、资源、时段 → 资源与立场变化建议 | 按组织隔离，不直接扣资源。关闭后无自动演化 | 组织和资源状态稳定后 |
| `RpgRules.resolve` | 玩家动作、物品、技能、任务状态 → 代价、判定、变更建议 | 禁止替玩家决定行动。关闭后沿用叙事模式 | 第三阶段，叙事和数值同源通过后 |
| `WorldView.project` | 当前快照、视角、图层 → 地图、关系或时间轴的可见节点 | 只读。导演查看无法影响人物认知。缺失时保留原世界线 | 第三阶段，手机交互与剧透隔离通过后 |
| `BranchLab.compare` | 已授权的两个版本 → 差异和来源 | 试演只写隔离副本，不合并回主线。缺失时仍可用宿主原生分支 | 第三阶段，回放一致后 |
| `ClientAdapter` | 客户端能力、选中来源、保存回执 → 宿主操作 | 新客户端须通过同一保存与恢复试验。未启用只用酒馆 | 有独立客户端需求时 |

## 4　通知和兼容性

首版只需提供几种固定时机。`turn.preparing` 可收集有界的只读建议。`candidate.reviewing` 可提交受限校验结果。`turn.committed` 只在确认后发送。`branch.changed` 和 `source.invalidated` 令旧缓存失效。已提交的记忆变化可在 `turn.committed` 里按授权范围携带受影响编号。

```json
{
  "schemaVersion": 1,
  "eventId": "demo-notice-9",
  "type": "turn.committed",
  "worldId": "demo",
  "branchId": "harbour",
  "commitId": "demo-c9",
  "revision": 9,
  "changedKinds": ["occurrence", "memory"]
}
```

通知只发给有权限的订阅者，不能携带秘密正文。消费者用 `eventId` 去重，发现版本跳跃就重新读取授权快照，晚到的旧版本不能覆盖当前版本。通知失败可重试，不撤销已经确认的故事。后续模块不得通过订阅已提交事件再次触发同一回合。

### 接口验收

- 用模拟的「食物记忆专长」验证分类和人设可以替换，无需修改主笔与数据库提交路径。用只读地图模块验证玩家看到的节点不含秘密。
- 关闭所有可选模块，同一份输入和固定模型输出应得到相同的已确认状态。缺少已保存世界必需的规则模块时只读打开并提示，不能默默按其他规则继续。
- 注入未知格式、跨人物证据、旧版本、重复通知和故意延迟。预期分别拒绝、隔离、作废、去重和重新同步。复用同一组合同测试检查新旧适配器。
