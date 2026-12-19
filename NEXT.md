# 世界织机 2.0 交接

**2026-12-19　·　世界织机 1.102.0（已发布 `main` / 100% 纯前端更新，`__CANON_ASSET_RULES__ = 2c717487fea9a54f...` 与 19 文件 `__CANON_SERVER_RULES__ = a40fadccbd77833e...` 均与 `1.96.0`–`1.101.0` 比特级一致，免重打 `--server`、免重启 Luker 容器、零 PG DDL、旧存档 0 迁移、0 额外 LLM 费用）落地 M21「离线 0 费用 GraphRAG 势力社区聚簇 & 宏观格局卡（Offline Zero-Cost Community Clustering & Faction Overview）」：① 新建 `community-graph.ts` 并在 `views.ts` 补齐 ID 保留的 `visibleOrgMemberships()`：纯确定性两阶段签权 Louvain + Leiden 连通性 BFS 精炼（零 `Math.random()`、经 `../hostility` 调用 `grudgesNow`、超大组织 `S > 24` 防团炸护栏、死敌/仇恨硬隔离转跨圈冲突桥；920 节点/2,340 边冷算 **14.3–22.2 ms**、12 槽 `O(1)` 复合指纹 LRU 热缓存 **0.018 ms**），物理分轨密封 8 项防剧透与 M15 隔离红线（含/无保密马甲盲玩比特级一致、`grudgesNow` 显式传 `visibleLinks` 且仇恨严格挂 `(g.holder, g.target || player)`、匿名事件禁按 `o.actors` 归圈、活世界零参与聚簇且近况仅按可见文本/解锁圈层匹配、盲玩出口统一过 `leaksSecretIdentity` 复查、含玩家社区无主导组织时优先非玩家枢纽或中性「你所在圈子」命名）；② 更新 `context.ts` / `engine.ts`：新增默认开启的 `EngineSettings.factionBriefContext`（零迁移）、`factionOverview()`/`packFactions()` 只读入口及 6 门控 `<= 320` 字 `optional[]` 宏观格局简报（共用 `relationSectionPairKeys()` 与 `pulseId` 精确去重、日常回合 0 噪音、不改 `required[]` 缓存前缀、不触发 `capacity` 报错），并通过 `Packet.includedMacroFactionBrief` 保证审稿 `review` 仅在正文包实际写入该简报时才只读回显；③ 更新 `network.ts` / `graph.ts` / `i18n.ts` / `style.css` / `ui.ts` / `web/app.ts`：保持 7 顶栏页签与 7 参构造，在「关系」页签提供 `关系网 | 势力格局 | 列表` 三档切换、双列/单列暗亮格局卡（`含你` 徽章、组织与关系倾向、枢纽点击开 `.cg-detail` + 定位此人、红虚冲突/绿实盟友跨圈桥、动态近况、未归圈折叠与盲玩空态一键叠加原作基础）、默认关闭的 8 色「按社区着色」（避开 M15 金/品红，保持 M10/M15 布局与 HTML 比特一致）与一键双向网图聚焦（自动全量防裁切、居中 `viewBox`、悬停恢复聚焦、`.cn-comm-pill`、`Escape` 优先清聚焦不关世界线），双端接入 `getCommunities` 与设置页开关；已通过 217 组 / 1,941 项单测、8 套 Playwright E2E（含 100% 离线 `m21-community-graphrag.mjs` S1–S5 与 12 张暗/亮 `1440`/`390`/`320` 肉眼审图、`ui-polish-audit` 74/74）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验（跳过个人 Chrome 弹窗强刷）。**

## 下一对话接班速览（截至 `v1.102.0` 收官）

- **当前基线与原则**：
  - 仓库与公开订阅分支 `main`、开发分支 `codex/canon-2-phase1` 与标签 `v1.102.0` 全部对齐；本机 Luker 扩展目录为 `1.102.0`，服务端插件 `canon-memory` 沿用 `1.96.0` 且双规则哈希完全一致（`__CANON_ASSET_RULES__ = 2c717487fea9a54f7bd6c7c9e6545eb47d964b674b4ac9417267f4821b6cf4ea`，19 文件 `__CANON_SERVER_RULES__ = a40fadccbd77833e9200b7680fd26a9daf60ac7f09b5f8ed37675c9df867d907`）。
  - **已确立的开发总原则**：项目尚处开发期、暂无外部正式用户，今后设计**优先追求 RP 效果最强与架构最干净直观**，不再为了迁就旧存档/旧数据结构而折损效果或写拧巴绕路——如有结构变动只需如实说明是否需要开新档、自动重建索引或重打 `--server` 服务端插件。
  - **本机环境与操作红线**：前端目录同步时务必保留本机 `dist/checkpoint.local.json`，服务端插件 `--server` 重打时务必保留 `scope.json`，PostgreSQL 7 张 `ce.*` 表含不可重建的 `world_atlas`/`sync_part` 付费缓存，严禁删库；未经授权不发起真实计费模型调用、不 `git push`。
  - **部署验收约定**：发版部署后不再弹窗强刷用户个人 Chrome；改用本地只读接口/无头冒烟与产物 SHA-256 核验，用户本机酒馆页面由用户游玩时手动刷新。
- **1.89.0 → 1.102.0 已收官的核心能力里程碑**：
  - `1.89.0–1.90.0`：M0–M3 稳定基线、多世界书扫描、预设与自定义忽略标签兼容（`storyForReview` + `exclude`）、全界面联动打磨。
  - `1.91.0`：前端全异常反馈 UI 成品化重构、世界书每局静默屏蔽批量管理（`#ce-lore-manager`）、一键体检自修复（`#ce-checkup`）、AI 工作台接管世界书/顺位/SQL、服务端防丢已付费回执与 `world_atlas` 防降级保护。
  - `1.92.0`：世界线两线对照 2D 顺位因果流 + 0 费用本地推测；人物关系网 300+ 全景聚簇 + 已出场原作基础虚线叠加 + 关系演变历程；世界书立体文字关系提取（阶段二，零数字好感，三分流防剧透）。
  - `1.92.1–1.93.0`：实体重名与别名治理两层闭环（0 费用本地高精准扫描 + 4 分类 AI 一键整理 + 旧存档无损投影 + 源头提取公开 `aliases` 与打包期 4 条件自动归并安全闸门）。
  - `1.94.0`：信息来源渠道区分与唤醒知情边界（M14）。
  - `1.95.0`：多身份表里隔离与神念分身连线（M15）。
  - `1.96.0`：`[InitVar]` 初始变量 0 费用白名单提炼与复杂资产流转补完（M16）。
  - `1.97.0`：长局防焦躁与导演控场套件（M17，备忘 F，纯前端更新）。
  - `1.98.0`：双轨活世界引擎（M18，备忘 E，纯前端更新）。
  - `1.99.0`：日历对照双侧均衡 + Focus+Context 局部手风琴展开 + 风闻 8 项体验精修（纯前端更新）。
  - `1.100.0`：多世界观档案槽位 + 动态世界书基线差分热增量同步 + 防串台恢复 + EJS 静态引用与通用分组（M19，纯前端更新）。
  - `1.101.0`：硅基流动（付费优先）等 OpenAI 兼容向量异步混合召回（M20，纯前端更新）。
  - `1.102.0`：离线 0 费用 GraphRAG 势力社区聚簇 & 宏观格局卡（M21，纯前端更新，详见下方；保留 `v2.0.0` 给第一阶段收官大满贯版）。
- **待观察与后续推进方向**：
  - 实机手机真机触控验证；
  - 在本机酒馆多势力大卡中实测「关系 → 势力格局」卡片与网图双向聚焦，以及跨势力场景下 6 门控 `<= 320` 字宏观简报的实局 RP 效果；
  - 可在下一新对话继续推进剩余专项并冲刺第一阶段收官大满贯版 `v2.0.0`。

## 从这里继续

**1.102.0（已发布 `main` / 100% 纯前端更新，免重打 `--server`、免重启 Luker）**　在 `1.101.0` 基础上落地 M21「离线 0 费用 GraphRAG 势力社区聚簇 & 宏观格局卡（Offline Zero-Cost Community Clustering & Faction Overview）」（全题材通用、0 额外 LLM 费用、旧存档 0 迁移）：① **纯确定性离线签权聚簇与 8 重防剧透/M15 隔离（`community-graph.ts` / `views.ts` / `core/index.ts`）**：`views.ts` 新增 ID 保留的 `visibleOrgMemberships()` 杜绝同名实体碰撞；`community-graph.ts` 经 `../hostility` 调用 `grudgesNow`，实现零 `Math.random()` 的两阶段签权 Louvain + Leiden 连通性 BFS 精炼、超大组织 `S > 24` 防团炸护栏与死敌/仇恨硬隔离（负向边清零同组织/共现加权并转跨圈 `conflict` 冲突桥）；920 节点 / 2,340 边实测冷算 **14.3–22.2 ms**，12 槽 `O(1)` 复合指纹 LRU 热缓存 **0.018 ms**；物理分轨执行 8 项防剧透密封（盲玩含/无保密马甲产出比特级一致、`grudgesNow()` 显式传 `visibleLinks` 且仇恨严格挂 `(g.holder, g.target || player)`、匿名事件剥离 `o.actors`、活世界零参与聚簇且近况锚点仅按可见文本/解锁圈层匹配、盲玩出口统一过 `leaksSecretIdentity` 复查、含玩家社区无主导组织时优先非玩家枢纽或中性「你所在圈子」）。② **6 门控 `<= 320` 字宏观简报与审稿精准回显同步（`context.ts` / `engine.ts`）**：`EngineSettings.factionBriefContext` 默认开启（零迁移），新增 `factionOverview()` / `packFactions()` 只读入口；仅在跨有桥多社区或触及未明说活跃冲突桥时向 `optional[]` 尾部写入 `<= 320` 字只读简报（与 `RELATIONSHIPS` 共用 `relationSectionPairKeys()` 去重并与 `worldRumors` 按 `pulseId` 去重，日常回合 0 噪音、不改 `required[]` 前缀、不触发 `capacity` 报错），并以 `Packet.includedMacroFactionBrief` 确保 `review` 仅回显正文包实际成功写入的简报。③ **世界线「势力格局」子视图、双向网图聚焦与双宿主接线（`network.ts` / `graph.ts` / `i18n.ts` / `style.css` / `ui.ts` / `web/app.ts`）**：保持 7 顶栏页签与 7 参构造，在「关系」页签接入 `关系网 | 势力格局 | 列表` 三档切换、响应式暗亮格局卡（`含你` 徽章、枢纽详情+网图定位、红虚冲突/绿实盟友跨圈桥、近况锚点、未归圈折叠、盲玩空态一键叠加原作基础）、默认关闭的 8 色「按社区着色」（避开 M15 金/品红，保持 M10/M15 比特级一致）与一键网图聚焦（自动 `showAll`、`viewBox` 居中、悬停恢复、`.cn-comm-pill`、`Escape` 先清聚焦不关面板），同步接入酒馆与 Web 双端 `getCommunities` 与设置页开关（`#canon-engine-status` 单按钮零改动）。双规则哈希与 `1.96.0`–`1.101.0` 100% 比特一致（`__CANON_ASSET_RULES__` = `2c717487fea9a54f...`，`__CANON_SERVER_RULES__` = `a40fadccbd77833e...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**217/217** 单元测试（**1,941** 项）、8 套 Playwright E2E（含 100% 离线 `m21-community-graphrag.mjs` S1–S5 920 节点渲染 `< 100 ms`、320px 中英 7 页签单行与 12 张暗亮肉眼审图、`ui-polish-audit` 74/74）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验全部通过（个人 Chrome 弹窗按约定跳过）。

**1.101.0（已发布 `main` / 100% 纯前端更新，免重打 `--server`、免重启 Luker）**　在 `1.100.0` 基础上落地 M20「硅基流动（付费优先）等 OpenAI 兼容向量异步混合召回（Async Semantic Vector Hybrid Recall）」（全题材通用、通吃原版 SillyTavern 与 Luker、默认关闭零打扰）：① **纯前端直连、本机独立密钥与 `pk-` 全链路脱敏（`vector-config.ts` / `vector-client.ts` / `diagnostics.ts` / `settings.ts`）**：浏览器直连 `/v1/embeddings`（`mode:'cors'`, `credentials:'omit'`, `cache:'no-store'`），内置 6 项付费稳态优先预设（`Qwen3-Embedding-8B/4B` 1024 维、`Pro/BAAI/bge-m3` 与 `BAAI/bge-m3` 自动省略 `dimensions`、本地 Ollama、OpenAI/自定义），实现 `Qwen3-Embedding` 不对称 Query 前缀（仅查询附加 `Instruct:`，文档与探测纯文本）与分模型阈值校准（`0.39` vs `0.45`）；API 密钥兼容 `pk-`/`sk-`/任意令牌且**仅存本机 `localStorage` 键 `canon-embed-secret.v1.<owner>`**（物理脱离 `sync-store`、`extensionSettings`、`CampaignData`、`.canon.json` 与 PG），`diagnostics.ts:13` 补齐 `\bpk[-_][a-z0-9_-]{12,}\b` 脱敏（保留 `PK_A`），附 Mixed-Content / CORS（`OLLAMA_ORIGINS=*`）/ 401 / 429 精准诊断。② **后置异步增量索引与独立 IDB `Int8` 量化缓存（`vector-store.ts` / `vector-recall.ts` / `host.ts` / `engine.ts` / `index.ts`）**：独立库 `canon-semantic-vectors-v1`（与 `canon-world-studio-v1` 隔离、满盘/阻塞降级有界内存 LRU），按 `sha256(normalizedText)|endpointKey|model|actualDim` 内容寻址（删楼/翻页/编辑/切分支 0 脏数据且跨分支复用）；对称 `Int8Array` + `float32 scale` 量化（1,028 B/条、严检有限数与 `norm > 1e-12` 拒绝 `NaN`/零向量、4× 展开内积钳位 `[-1, 1]`、8,000 条惰性 LRU）；回合 `commit` 后经 `HostPort.onTurnCommitted` 异步微批索引（1–3 条/回合，绝不向 `runOperation` 抛错），与手动限速「补建本局语义索引」共用 `inflightHashes` 去重并在 `chatId`/`branchId` 变化时立即 `AbortController` 中止，打开开关 0 自动补算。③ **严格「先防剧透过滤、再向量排序」与双模式 RRF 混合召回（`vector-whitelist.ts` / `core/index.ts` / `live-recall.ts` / `checkpoint.ts`）**：每轮先从实时回放态 `WorldIndex` 与活世界过 5 道防剧透闸门（排除全部 `secret`、双重检查父记录、`restricted` 仅放行显式玩家 `knower_ids` 且禁匿名、匿名不拼 `o.actors`、双端 M15 `leaksSecretIdentity` 扫除，风闻严禁 `secretTruth` 与熟人 `PersonalAgenda`），再仅对合法集合查缓存算余弦相似度；模式 1（独立轻量）2.5s 硬超时 fail-open、剔除 `excludeOccurrenceIds` 与 `excludePulseIds` 防同条风闻重复注入、Top 2–4 `<= 1,100` 字注入；模式 2（PG+DeepSeek 协作）与 PG `lookup()` 并行，打通 `planLanes` 4 处早筛并以 RRF（`k=60`）融合零重合词远古伏笔与风闻，同时保持 `perActor` 100% 物理隔离；保持 `occurrenceCatalogue` 同步不变。④ **零噪点配置弹窗、双通道遥测与全端暗/亮样式（`vector-recall-ui.ts` / `ui.ts` / `monitor-model.ts` / `monitor-ui.ts` / `style.css`）**：居中模态 `#ce-vector-recall`（默认关闭折叠 0 请求、6 预设、密码显隐/清除、显式「测试连通」、补建进度条/取消、两步内联 `role="alertdialog"` 清空缓存、0 原生弹窗），挂接设置页/Hub/`#ce-recall`（单复选框跨链）与 `#ce-monitor`（Tab 0/2）/ 独立 `.canon-timing` 非按钮 `<span>` 双通道遥测，严守 `#canon-engine-status` 单按钮与 `.canon-time-row b` 契约。双规则哈希与 `1.96.0`–`1.100.0` 100% 比特一致（`__CANON_ASSET_RULES__` = `2c717487fea9a54f...`，`__CANON_SERVER_RULES__` = `a40fadccbd77833e...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**213/213** 单元测试（**1,895** 项）、8 套 Playwright E2E（含 100% 离线 Mock `m20-vector-recall.mjs` S1–S6 全端暗亮 16 张肉眼审图、`ui-polish-audit` 74/74）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验全部通过（个人 Chrome 弹窗按约定跳过）。

**1.100.0（已发布 `main` / 100% 纯前端更新，免重打 `--server`、免重启 Luker）**　在 `1.99.0` 基础上落地 M19「多世界观档案槽位（World Profile）+ 动态世界书基线差分热增量同步 + 防串台恢复 + EJS 静态引用与通用分组」（全题材通用、单世界默认卡零噪音、旧缓存与 SQL 零迁移）：① **多世界观档案槽位与全链路隔离（`world-profiles.ts` / `settings.ts` / `types.ts` / `atlas-source.ts` / `card-map.ts` / `atlas-aliases.ts` / `atlas-sync.ts` / `card-ui.ts` / `engine.ts`）**：默认档维持 `effectiveCardKey === baseCardKey`，非默认档派生 64-hex `sha256(baseCardKey + '/profile/' + profileId)` 零改服务端直接复用 `ce.world_atlas`/`ce.sync_part`/`ce.atlas_job` 且隔离 `409 atlas_downgrade` 与 `cardBridges`（统一 `mappingKey()`）；注册表主存 `extensionSettings.canonEngine.worldProfiles[baseCardKey]` 并安全镜像至 `baseCardKey` 空间 PG `focus.worldProfiles`（按不可变 `id` 并集合并 + 白名单/凭据/16 KB 封顶）；`CampaignData.worldProfileId` 绑定单局且切聊不回退 `lastSelectedId`，新设备可确定性还原 Key 并一键补录；删除永禁默认/已绑定/运行中任务且绝不删 PG 数据。② **世界书基线快照、0 费用差分与热增量同步（`world-baseline.ts` / `engine.ts` / `workshop.ts` / `atlas-ui.ts` / `ui.ts`）**：在 `CampaignData.worldBaseline` 与 `CardPeriodState.worldBaseline` 保存轻量全量条目基线（标题 `<= 80`、超千条省略单条冗余 `unitHashes`、凭据脱敏、1.5 MiB 封顶）；修复 `workshop.ts:sqlSync` 硬编码 `includeDisabled: true` 幽灵复活 BUG；一键增量同步仅对 `addedOrEnabled ∪ modified` 未命中缓存单元计费（纯停用/删除或缓存命中 0 费用），为已确认 `modified` 条目显式绕过 `possibleRevisions()`/`heldBack()` 假暂停，从 `focus.pins` 与新包清退幽灵同时保留底层 `cache.<oldHash>`（重开 MOD 0 费用秒命中，严守不删 `line.*`），全新 `atlasDraft` 后经 `applyPackUpdate` 无损热更新本局（更新向导补齐实体/关系增减预览）。③ **多存档 `>= 45%` 防串台保镖 + 先备份后写回 + 体检零回归与开局防呆（`lore-manager.ts` / `checkup-ui.ts` / `ui.ts` / `guide.ts` / `style.css`）**：`baselineActiveCount >= 6 && changeRatio >= 0.45 && disabledOrRemoved >= max(5, ceil(0.35 * active))` 触发 3 选 1 内联预警（纯新增/改文案不误报，0 原生弹窗）；`applySourceBookToggles()` 新增 `beforeSave` 钩子确保先下载原书 JSON 备份再写入（备份失败真正 0 写入中止），`computeBaselineRestorePlan()` 严格不复活基线原本 `enabled: false` 条目与未记录 UID；`#ce-checkup` 无基线保持 6 卡与 `'全部 6 项体检已通过'` 零回归，有基线时条件挂载全宽第 7 卡 `worldbook_drift` 并升级亮色主题对比度；绑定向导与新手引导对多世界卡提供温和防呆提醒。④ **0-`eval` 静态 EJS 引用扫描 & 5 级通用标题分组（`atlas-ejs-refs.ts` / `atlas-groups.ts` / `atlas-source.ts` / `atlas-ui.ts` / `style.css`）**：在 `preprocess()` 前用 O(n) 注释/字符串感知词法扫描识别 `getwi`/`getWorldInfo`/`getLore`/`getLorebookEntries`/`{{getwi::...}}`（含开场白/系统提示词 `seedTexts`、深度 `<= 3` 防环、动态表达式温和提示），两遍 `scanBooks()` 保证普通启用条目哈希、顺序与 `refs[0]` 比特级不变；零硬编码 5 级中/日/英通用标题分组芯片（单世界/少分组自动隐藏、不改哈希、320px 单行零溢出）。双规则哈希与 `1.96.0`–`1.99.0` 100% 比特一致（`__CANON_ASSET_RULES__` = `2c717487fea9a54f...`，`__CANON_SERVER_RULES__` = `a40fadccbd77833e...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**207/207** 单元测试（**1,840** 项）、10 套 Playwright E2E（含 `m19-profiles-sync.mjs` S1–S6 全端暗亮 23 张肉眼审图、`ui-polish-audit` 74/74）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验全部通过（个人 Chrome 弹窗按约定跳过）。

**1.99.0（已发布 `main` / 100% 纯前端更新，免重打 `--server`、免重启 Luker）**　在 `1.98.0` 基础上合发两项纯前端体验升级：① **日历对照「双侧均衡分布 + Focus+Context 局部手风琴展开」（新建 `comparison-balance.ts`，更新 `comparison.ts` / `graph.ts` / `i18n.ts` / `style.css`）**：在 `calendar` 对照模式新增「双线联合 / 原作均衡 / 本局均衡」3 档横轴均衡切换（记住会话选择、外侧对数单点哨兵杜绝远古负 X），压缩侧按 `>= 5` 阈值自动归并为堆叠虚线时段聚合卡（`paired` 优先前 2 条预览，241 件本局密集与 1,428 件远期原作 0 摩天楼、`< 50ms`，搜索命中跳过聚合）；点击主轴事件或聚合卡时将 `[winLo, winHi]`（含全部 `paired` 与同格聚合块）临时并入共享横轴断点，仅局部展开该区段并在双轨绘制半透明高亮带、在标尺绘制自动避让刻度与分隔手柄的 `已局部展开 · N 件 [收起 ×]` 胶囊且平滑居中视野；点击聚合卡同步打开右侧可实时搜索且首点不吞点击的明细清单（附一键切均衡模式），支持 `[收起 ×]` / 空白画布 / `Esc`（先收起不误关世界线）/ 切换模式 4 种收起路径，顺带修复亮色高亮标题对比度与 `320×568` 2 行紧凑工具栏。② **风闻（Living World）8 项实机体验精修（`living-world.ts` / `prompts.ts` / `engine.ts` / `graph.ts` / `i18n.ts` / `app.ts` / `style.css`）**：① 纯确定性 SHA-256 `staggeredPulseTick()` 错落过去时间戳（严格钳位 `[startTick, targetTick]`、零 `Math.random()`、重载 100% 一致）；② 去主角中心化并严禁复述当场剧情或变相派活；③ `ORG_INTERNAL_DOC_RE` 护栏堵死内部便笺/通告仅凭 `contact_ids` 越权解锁（自动改绑 `pulse.orgIds` 或丢弃 `circle_scoped` 保 `secret_truth`）；④ 提示词引导合理 `expires_time` + 代码拦截 `followed` 脉搏未超期时的无故 `expire` + 卡面展示 `.cg-pulse-expiry` 有效期标签；⑤ Discord 式点击/键盘防剧透遮罩（`幕后真相` 与 `私密打算` 默认模糊遮盖，点按切换、会话记忆、关闭剧透清空，`discoveredByPlayer` 明文例外）；⑥ 卡片挂接 0 费用「忽略」按钮同步更新未读数；⑦ 修复剧透态 `markPulseRead('all')` 仅标 `livingWorldView(false)` 可见风闻不污染未解锁暗线；⑧ 移除重复 `topicLabel` 标签并补齐现代都市/职场/校园媒介举例。双规则哈希与 `1.96.0`–`1.98.0` 100% 比特一致（`__CANON_ASSET_RULES__` = `2c717487fea9a54f...`，`__CANON_SERVER_RULES__` = `a40fadccbd77833e...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**201/201** 单元测试（**1,764** 项）、8 套 Playwright E2E（含压测 `comparison-balance.mjs` 11 张 + 扩展 `m18-living-world.mjs` 30 张多端暗亮肉眼审图、`ui-polish-audit` 74/74）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验全部通过（个人 Chrome 弹窗按约定跳过）。

**1.98.0（已发布 `main` / 100% 纯前端更新，免重打 `--server`、免重启 Luker）**　在 `1.97.0` 基础上落地 M18「双轨活世界引擎（Living World Engine · 备忘 E）」（全题材通用、复用廉价分析模型单次合并推进）：① **轨道 1 世界脉搏与防全知三重锁（`living-world.ts` / `living-world.schema.json` / `prompts.ts`）**：维护 3–5 条生命周期清晰的世界暗线（`brewing` → `foreshadowed` → `escalating` → `resolved`/`archived`），媒介标签由当前世界观自适应生成；代码层确定性强制隔离 `secret_truth`（盲玩 100% 物理拦截且 0 隐藏计数）、`circle_scoped`（`computePlayerAccess()` 从 `playedProfile`/`orgsOf`/实访地盘/真实人脉确定性判定门路并标明来源，排除已亡联系人、不扩保密马甲并标记 `covertToActiveGuise` 防表身份场景穿帮）与可留空 `public_open`（必填 `public_basis` + 未曝光黑幕口吻强置 `null` + M15 身份防漏三重锁）。② **轨道 2 熟人幕后生活与休眠懒补全（`engine.ts` / `model.ts` / `normalize.ts`）**：自动挑选 3–5 位不在场活跃熟人（按 M15 `mindClusterOf` 单脑去重、`bodyClusterOf` 防同身双地分身）打包在单次 `living_world` 分析调用内推进；其余休眠熟人平时 0 费用，阔别 ≥ 24 剧情小时且重返场景或被玩家明确提及时触发按需懒补全（上限 2 人/轮 + 确定性缓存键防翻页重扣）；落盘前过 6 道确定性过滤（存亡、未发生 `HARD` 锚点、M17 `BINDING` 屏蔽话题与 `avoidedScopes`、M15 保密与同身、`public_open` 三重锁、生命周期上限）。③ **分支安全回放、原子落盘与内存动态召回（`types.ts` / `engine.ts` / `context.ts` / `live-recall.ts` / `checkpoint.ts`）**：采用独立 `CampaignData.livingWorld` 日志 + 共享唯一 `basisHashForAnchor()`，`runOperation` 预演化/懒补全仅在 `commit()` 成功时落盘（取消/失败 0 脏批次，同用户消息右滑复用防重扣，编辑/删楼回滚，全分支无条件裁剪，`stateHash` 零漂移）；支持 `auto`（12h/跨日/跳时）/ `manual` / `off` 与 `nsfwMode` 全局静默；GM 仅注入 ≤2 条可选背景风闻与本场熟人近况（同步传给 `planMinds` 并向 `review === true` 透传只读 `livingWorldBackground` 防误判 `unsupported`）；`live-recall.ts` 与 `checkpoint.ts` 接入纯前端内存风闻召回并支持日后入局动态解锁。④ **世界线「风闻」页签与双端联动（`graph.ts` / `i18n.ts` / `leap.ts` / `ui.ts` / `overview.ts` / `workshop-data.ts` / `app.ts` / `style.css`）**：新增世界线第 7 页签「风闻 / `Pulse`」（`320px` 中英文 7 页签单行零溢出），盲玩态仅展示可见风闻与有合法 `publicSummary` 的极简「熟人近况」（0 隐藏计数，完整 4 行议程/`privatePlan`/`休眠追平`/静默暗线锁在剧透后），支持 0 费用关注/已读/切模式、显式手动演化、先关世界线再开自定义标题 `openLeapDialog` 的「⏩ 跳到预告时刻围观」与 `suggestNextDock()` 公开预告停靠，Hub 与浮窗按需展示新风闻入口且 `#canon-engine-status` 按钮数不变。双规则哈希与 `1.96.0`/`1.97.0` 100% 比特一致（`__CANON_ASSET_RULES__` = `2c717487fea9a54f...`，`__CANON_SERVER_RULES__` = `a40fadccbd77833e...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**199/199** 单元测试（**1,732** 项）、8 套 Playwright E2E（含 `worldline` 9 视口、`ui-polish-audit` 74/74 与新增 `m18-living-world.mjs` 5 视口暗亮主题 23 张实图肉眼审图）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验全部通过（个人 Chrome 弹窗按约定跳过，待用户游玩时手动刷新）。

**1.97.0（已发布 `main` / 100% 纯前端更新，免重打 `--server`、免重启 Luker）**　在 `1.96.0` 基础上落地 M17「长局防焦躁与导演控场套件（备忘 F）」（0 额外模型调用、全题材通用）：① **模块 1 话题级防牛皮糖屏蔽（`integration.ts` / `side-lines.ts` / `types.ts` / `engine.ts` / `inspector.ts` / `i18n.ts` / `ui.ts`）**：玩家角色内明确强硬回绝（`strong_dismissal`）或二次拒绝同话题/支线/联络事由（`repeat_rejection`）自动升级为话题级 `BINDING` 屏蔽，跨传话人/跨渠道/跨支线同步拦截，豁免普通寒暄、玩家主动重提（`reopened`）与必然世界因果；检查面板「参与意愿」重构为 3 段式（置顶强制屏蔽卡 + 触发原因标签 + 盲玩防剧透掩码 + 0 费用本地一键「解除屏蔽 / 允许重提」与「降为建议」，`manualAnchorMessageId()` + `{ allowModel: false }` 杜绝离线失败或在线误触发模型调用），总览横幅、Hub 计数条与「接触」跨徽标联动。② **模块 2 中日繁简引号保真与时钟防丢防倒流（`util.ts` / `scenetime.ts` / `replay.ts` / `card-map.ts`）**：`foldQuoteText`/`quoteIndexInText`/`quoteInText` 在反幻觉红线下增加两级确定性规范化匹配（统一中/日/英引号、全半角标点、CJK 空白与 978 组正统繁简/日文新字体映射，精确 UTF-16 `origIdx[]` 稳定 `time_evidence` `pos` 相对顺序）；`scenetime.ts` 补齐 `HH:MM - HH:MM`（含跨午夜/12h）与日语/繁简时长表达（`十数秒`/`小一時間`/`半時間`/`N日間`/`刻钟`/`时辰`），并以统一 `floor` + `jumpTo` 单向校准根治跨月跳时后次轮回退；`card-map.ts` 兼容日语星期与时段。③ **模块 3 3 档叙事节奏 + 按事件自动停靠 + 审核减噪止损（`pacing.ts` / `prompts.ts` / `prompt-policy.ts` / `voice.ts` / `leap.ts` / `gate.ts` / `hostility/review.ts` / `engine.ts` / `prompt-ui.ts` / `ui.ts` / `overview.ts` / `workshop-data.ts` / `style.css`）**：`slow` / `episodic`（默认）/ `chapter` 同步注入 `legacy`/`guided`/`character` 与 `replyLengthNote`，非战斗场景放行无后果日常惯性并按档放宽无标注时长上限（`20/45/120` 分钟），联动提示词管理中心（仅存提示词不改 `campaign()`）、Hub、悬浮速览 `.co-quick-bar` 与设置面板且不改 `#canon-engine-status` 按钮数量；0 费用 `suggestNextDock()` 在盲玩下将原作事件与待到期仇恨合并为中性「下一处剧情活跃时段」防元剧透、60 分钟过近跳过、平静日回落 `08:00/12:00/18:00/次日 08:00`，接入时间跳跃弹窗（一键填入 `{{time_leap:...}}` + 保留完整手动选择）；`gate.ts` 与 `hostility/review.ts` 落地 31 处返修降噪清单，非致命瑕疵降为 `warning`，`recognition`、非截止日 `required` 联络与到期仇恨保留首轮 1 次纠偏、次轮放行不卡死，且 `engine.ts` `reviewCandidate` 与离屏二次 `runGate` 参数完全对齐。④ **模块 4 聚光灯上限与盲玩自然登场（`context.ts` / `pacing.ts`）**：柔化 `CAST_RULE` 与 `AT THE EVENT UNDER WAY`，保留客观在场事实、按当前交互对象优先排序、单场焦点限 2–4 人其余退为背景群像，新配角首次入镜附外观/身份锚点、多人同行先由 1 位代表报姓名。双规则哈希与 `1.96.0` 100% 比特一致（`__CANON_ASSET_RULES__` = `2c717487fea9a54f...`，`__CANON_SERVER_RULES__` = `a40fadccbd77833e...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**194/194** 单元测试（**1,678** 项）、6 套 Playwright E2E（含 `ui-polish-audit` 74/74 与新增 `m17-ui.mjs` 4 视口暗/亮主题 29 张实图肉眼审图）以及本机 Luker 6 文件纯前端 SHA-256 同步与受保护文件完好核验全部通过（个人 Chrome 弹窗强刷按用户要求跳过，待用户游玩时手动刷新）。

**1.96.0（已发布 `main` / 含 `assets.ts` 双规则哈希更新，`ce.checkpoint_asset` 自动重建无需删库）**　在 `1.95.0` 基础上落地 M16「`[InitVar]` 初始变量 0 费用白名单提炼 + 复杂资产流转补完」（0 额外模型调用、全题材通用）：① **模块 B `[InitVar]` 0 费用白名单解析与双去向（`atlas-initvar.ts` / `atlas-source.ts` / `lore-manager.ts` / `atlas-ui.ts`）**：零 `eval`/`new Function`、`Object.create(null)` 四级确定性解析（严格 JSON / 字符串感知宽松 JSON / 有界 YAML 缩进子集拒 `&anchor`/`*alias` / 扁平 `stat_data`），解包 MVU `[值, 注释]` 元组并剥离 `$meta`/脚本/宏/凭据/提示词注入；解析中心提供默认关闭的 `#at-extract-initvar` 开关（定向放行停用 `[InitVar]` 条目、混合正文拆独立 `initVar: true` 单元且普通条目哈希 100% 不变，直通 `job-plan.mjs:26`），`lore-manager.ts` `MVU_PROTECT_RE` 补齐 `<initvar>` 防误屏蔽；去向 2 在本局资产按需提供「从 `[InitVar]` 导入开局初始资产（0 费用预演）」，支持 `open`/`register`/`borrow`（`mode: 'existing'` + `@<opIndex>` 最终索引重算）、严格未绑定玩家隔离与 `CardBridge` 锁定。② **模块 C 复杂资产流转状态机、桥接与工作台（`assets.ts` / `card-bridge.ts` / `workshop-data.ts` / `workshop-assets.ts` / `workshop-ai.ts`）**：扩充至 23 项纯确定性操作（`money()` 严限正数）：新增资金暂扣 `hold_money`（`hm*`）/物品暂扣 `hold_item`（`hi*`，纳入 `register` 唯一编号检查）/签收成交 `settle_hold`（默认沿用并锁定预填接收方）/拒收退回 `cancel_hold`（安全合堆或在原堆叠变更/入箱时独立重建不丢物）、独立于 `loan`（借出）的外部借入 `borrow` 与减免核销 `forgive`（不动余额）；`loan`/`borrow` 支持 `mode: 'disburse' | 'existing'`、同批 `@<opIndex>` 与纯文本 `terms <= 200`；`assetState()` 深拷贝 `holds`/`debts` 保异常回滚干净，`assetRows()` 纳入 `holds`（旧档无 `holds` 时比特一致），`assetContext()` 扩展金融/暂扣触发词并注入在途暂扣与条款（`note` 严禁入上下文），导出 `debtParties()` 消除全仓库非空强断言；`card-bridge.ts` 按 `i*`/`hi*` vs `hm*` 精准分域并投影 `sourceId → player`（保留 M15 保密马甲独立隔离）。③ **多端零负担交互（`asset-ui.ts` / `asset-style.ts` / `workshop.ts` / `overview.ts` / `ui.ts` / `style.css`）**：保留 5-Tab 结构，顶部条件显隐待收/暂扣卡片（1 键签收 + 内联拒收退回、0 原生弹窗），右栏 3 态切换明确区分借出/借入 + 200 字条款实时计数，`workshop.ts` 宽容多条批量 `previewAsset` 且 `sqlSync` 透传 `includeInitVar: true`，浮动速览 HUD 新增条件显隐的待收/借贷条款折叠区并兼容 `320px`/`390px` 窄屏。`__CANON_ASSET_RULES__` 更新为 `2c717487fea9a54f...`，19 文件 `__CANON_SERVER_RULES__` 更新为 `a40fadccbd77833e...`。全量验证 `check:boundary`、`typecheck`、`npm run build`、**189/189** 单元测试（**1,621** 项）、7 套 Playwright E2E（含 `ui-polish-audit` 74/74 与新增 `m16-assets-initvar.mjs` 6/6 场景 17 张多端肉眼审图），以及本机 Luker 前后端实装重启 `/capabilities` 与 Chrome 强刷零报错验收全部通过。

**1.95.0（已发布 `main` / 含前后端与 19 源码文件 `__CANON_SERVER_RULES__` 规则哈希更新）**　在 `1.94.0` 基础上落地 M15「多身份表里隔离 + 神念分身连线（Identity Links）」（0 额外运行时调用、全题材通用）：① **唯一领域真相层与 Schema（`identity-links.ts` / `canon-pack.schema.json` / `evaluate.schema.json` / `types.ts` / `pack.ts` / `reducer.ts` / `world-query.ts` / `canonical-entities.ts` / `player-identity.ts` / `replay.ts`）**：引入 `CanonPack.identity_links`（`people: [Id, Id]`、`same_body | linked_mind`、`secrecy`、`knower_ids`、`note`）与运行时 `WorldState.identityLinks`（保持双独立 `person` 节点不合并，明确排除独立意识普通分身）；按思维簇（`same_body ∪ linked_mind`）与身体簇（仅 `same_body`）双层传递聚簇、按单边路径判保密；`CanonicalIndex` 与 `PlayerIndex` 统一投影连线并护航 `playerByName` 防吞玩家马甲；无运行时变动时 `stateHash` 零漂移。② **双渠道零负担发现与服务端校验（`atlas-aliases.ts` / `atlas-alias-ai.ts` / `atlas-pipeline.ts` / `atlas-channel.ts` / `atlas-pack.ts` / `world-draft.ts` / `workshop.ts` / `sync.mjs` / `jobs.mjs` / `index.mjs` / `scripts/build.mjs`）**：`atlas-alias-ai.ts` 升级 5 分类将 `secret_guise` 正式转为 `same_body` 连线并新增 `linked_mind`（两遍防误合并 + 纯计数无剧透摘要）；世界书解析源头零增次提取可选 `person.identityLinks`（保 `BLOCK_SCHEMA_VERSION = 2`）；`rejectedIdentityLinks` 与 `dismissed` 独立存储并落地直接/传递防合并与规范名重映射；`atlas-pack.ts` 施以存在性闸门与别名防泄底；`scripts/build.mjs` 将 `schemas/canon-pack.schema.json`、`pack.ts`、`identity-links.ts` 纳入 `__CANON_SERVER_RULES__`（19 源码文件哈希 `a0c5de95611410e4...`，无需删库/重建 PG 索引）。③ **运行时 4 大闭环、战斗/敌对与私有记忆共享（`gate.ts` / `engine.ts` / `context.ts` / `prompts.ts` / `adjudicator.ts` / `combat/*` / `hostility/*` / `live-recall.ts` / `checkpoint.ts`）**：`gate.ts` 实施 `same_body` 3 道物理互斥硬闸门（精准豁免对话提及/闪回/远程误标/换装掉马/幻象替身）、引文动态掉马/建链与 `NameBinding` 防污染；`planMinds` 按思维簇单脑聚簇并跳过玩家簇；`context.ts` 注入 `IDENTITY LINKS & SECRECY` 及 `same_body` 伤势联动；战斗动态联动同身伤势并跨脑共享敌方能力认知；敌对 `Grudge` 新增可选 `target?: Id` 且 `grudgesNow()` 按 `${holder}|${target}` 分别追踪（平民和解不覆写马甲仇恨、`hostileDue` 同身在场顺延防死锁）；`live-recall.ts` 放行 `secret` 仅入 `perActor` 通道，在开启 PG `db` 索引时仍正确本地匹配并带内部共享防泄底前缀同步至同脑搭档（0 第三方泄漏、匿名隔离），`checkpoint.ts` 非剧透打码。④ **12 项非剧透密封与专属视觉（`views.ts` / `relationship-map.ts` / `network.ts` / `graph.ts` / `timeline.ts` / `i18n.ts` / `atlas-ui.ts` / `ui.ts` / `web/app.ts` / `style.css`）**：补齐 `playerVisible`、`currentGraph`、`sharedRecords`、`inspector(false)` 与 `spoilers` 透传 4 处既有缺口；未知情私密连线 100% 隐身且布局比特级一致；可见连线在关系网以暖琥珀金双轨点划线（`表里同身`）与兰紫珠串柔光（`神念同体`）沿平行贝塞尔弧线与表面关系共存；解析中心提供默认闭合的「防剧透折叠」管理面板。全量验证 `check:boundary`、`typecheck`、`npm run build`、**185/185** 单元测试（**1,585** 项）、7 套 Playwright E2E + 8 张暗/亮桌面/手机肉眼审图，以及本机 Luker 前后端实装重启 `/capabilities` 与 Chrome 强刷零报错验收全部通过。

**1.94.0（已发布 `main` / 含前后端与 `search-index.ts` 服务端规则哈希更新）**　在 `1.93.0` 基础上落地 M14「信息来源渠道区分 + 唤醒知情边界」（0 额外模型调用、全题材通用）：① **数据结构与防串盒（`types.ts` / `util.ts` / `evaluate.schema.json`）**：`Occurrence` 新增 `channel`（`in_person` / `direct_message` / `group_channel` / `public_media`，普通面对面省略）、`channelNote`（≤24 字载体短名）、`anonymous?: true`、`unverified?: true`；Schema 宽容 `null` 并保持 `SHAPE` 自动枚举展开；`breaksSceneBox`/`segmentSceneChain` 禁止不同渠道或不同 `visibility.mode` 混入同一场景盒。② **唤醒知情、收紧 `present` 与防传闻写事实（`prompts.ts` / `gate.ts`）**：`GM_INTEGRATION_RULES`、`PROMPTS.evaluate` 与 `PROMPTS.mind` 明确区分四类渠道与可信度；`present` 彻底移出异步文字与实时语音/视频通话（保留 `scene_entities`/`actors` 正常驱动关系与角色盘算）；`gate.ts` 自动将 `direct_message`/`group_channel` 收窄为 `restricted`、兜底补全 `knower_ids`（匿名私聊隐藏未知发件人但必保玩家本人作为收/发件人在知情名单内，`secret` 仅兜底 `actors` 不牵连受害者），并在程序侧拦截 `unverified: true` 附带的 `transitions` 与 `pack_event_id`。③ **索引、记忆协作标签与非剧透防泄底（`search-index.ts` / `live-recall.ts` / `world-query.ts` / `context.ts` / `views.ts` / `player-identity.ts` / `graph.ts` / `v2/*` / `scripts/build.mjs`）**：`searchRows` 纳入渠道/匿名/未核实与 `channelNote` 关键词（保留既有 SQL 数组下标，纳入 `__CANON_SERVER_RULES__` 16 文件哈希 `6b6697b9717a08a3...`，PG 索引自动重建无需删库）；`live-recall.ts` 候选行与最终摘录携带紧凑标签（如 `[飞讯私聊]`、`[论坛热帖·匿名·未核实]`），`restricted` 严限知情者本尊 `perActor` 绝不漏给第三方；`context.ts` 保护非面对面/匿名/未核实记录不被折成纯标题并在 `KNOWLEDGE BOUNDARIES` 覆盖 `restricted`/`secret`/远程/`unverified` 及 `public_media + anonymous`；清理 `player-identity.ts` 绕路使既有 `knower_ids` 里的 `sourceId` 直接映射为 `playerId`；`views.ts` 与 `graph.ts`（`sceneRefs` + `epistemicDetailLines`）在非剧透模式下放行玩家已知私聊联系人、同时屏蔽匿名发件人真身防止搜索或详情页泄底；世界线卡片/详情与 `v2` 查看器补充轻量化渠道/知情标签。全量验证 `check:boundary`、`typecheck`、`npm run build`、**180/180** 单元测试（**1,529** 项）、9 视口 `worldline.mjs` + 双端截图回归，以及本机 Luker 前后端实装重启 `/capabilities` 规则哈希核对与 Chrome 强刷零报错验证全部通过。

**1.93.0（已发布 `main` / 含前后端与服务端规则哈希更新）**　在 `1.92.1` 基础上完成「实体别名归并与去重治理 · 第二层」：① **源头提取与三道卫生护栏（`entity-id.ts` / `atlas-pipeline.ts` / `atlas-channel.ts` / `server/canon-memory/jobs.mjs`）**：共享句级保密表里身份校验 `isAliasSecretGuised()`，为 `person`/`org`/`place` 扩展纯可选 `aliases?: string[]`（单条 ≤ 40 字、最多 8 条，自动过滤泛称、占位词、裸职务、保密身份、控制字符与凭据，旧缓存 100% 兼容不强制重跑），同步纳入 `ENRICH_FIELDS` 与服务端 `jobs.mjs:139` 增量补全提示，并在提取提示、终审与 Tool Schema 写入三道零增次护栏（禁保密马甲、禁把设定分段小标题拆成独立 `person`、禁把组织/阵营/地点填入 `relation.people`）。② **4 条件打包期自动归并安全闸门与主名方向修正（`atlas-aliases.ts` / `atlas-pack.ts`）**：`computeSourceAutoAliases()` 严格同时满足全书唯一归属且安全非保密、同 `kind` 实体存在、无原始直接关系、未入 `dismissed` 黑名单且不覆盖用户/AI 显式规则四条件才自动归并（屏蔽条件锁定与梦境/虚构条目，确定性拆解双向互指无环），冲突声明转交第一层且不误进 0 费用自动合并；`isAnnotatedHeadingName()` / `preferCanonicalDirection()` 修复带长括号/主题后缀的分段标题倒挂为主名的问题。③ **编辑器保真、第一层可拆回与服务端校验（`atlas-ui.ts` / `style.css` / `server/canon-memory/sync.mjs` / `scripts/build.mjs`）**：核对编辑器仅在有 `aliases` 时紧凑展示并允许编辑/清空（改其他字段自动保真、旧缓存零占位）；「整理重名与别名」弹层以 `源头自动` 绿标呈现生效中的源头自动归并并支持一键「拆回并忽略」；服务端 `sync.mjs` 为 `focus.aliases` 补齐严格结构、512 KiB 体积与凭据校验（兼容缺省 `aliases` 老客户端）；`scripts/build.mjs` 将 `entity-id.ts` 纳入 `__CANON_SERVER_RULES__`（15 文件，新哈希 `fd8f6ef709d91252...`）。全量验证 `check:boundary`、`typecheck`、`npm run build`、**179/179** 单元测试（**1,522** 项）、3 套 Playwright E2E 回归及本机 Luker 前后端实装重启与只读 `/capabilities` 握手全部通过。**待跟进/观察项**：实体手机真机触控验证，以及后续新世界书实测中观察源头 `aliases` 提取命中率。

**1.92.1（已发布 `main` / 纯前端更新、免重启酒馆）**　在 `1.92.0` 基础上落地通用「人物重名与别名治理（第一层 + AI 一键自动整理）」并完成本机真实 910 人大卡端到端验收：① **0 费用本地扫描与高置信批量合并（`atlas-aliases.ts` / `atlas-ui.ts`）**：严限 `person` 扫描（自动剔除仅在 `org`/`place` 注册的误入实体），支持主语简介显式代号匹配、严格左右词边界、归属动词与斜杠多人列表拦截，并通过前置索引与弹窗签名缓存将 900+ 人大卡交互从 10 秒压至 `<250ms`；提供「一键合并高置信项（N 组 · 0 费用）」，自动排除含直接关系警告与保密表里身份词的配对。② **AI 一键自动整理重名（`atlas-alias-ai.ts` / `workshop-model.ts` / `atlas-ui.ts`）**：复用步骤 1 独立终审模型（回退提取模型），发送前在内联确认卡明示模型名、人物总数、预估请求次数与费用粗估（绝不静默扣费，支持 `AbortController` 随时取消）；按每批 22,000 字紧凑打包全卡人物（`人名 | 精简简介 ≤80 字 | 关系前 5 位`，覆盖异字代号与称号），强制四分类（`merge` / `secret_guise` / `distinct` / `unsure`）并由程序侧拦截捏造名、保护已有手动规则、阻止无显式铁证的直接关系误合并、将含保密词的误判自动降级至 `secret_guise` 隔离，附 `AI 自动` 徽标与「一键撤销全部 AI 合并」（仅撤 `auto: true`）。③ **安全持久化与打包归并（`entity-id.ts` / `atlas-pack.ts` / `workshop.ts` / `graph.ts`）**：`updateCardPeriodState()` 统一 read-merge-write 读写 `periods:` 保住同级 `focus`/`size`（首次写同步失败自动清理回滚、内置凭据/标签校验），全部 3 处 `atlasDraft()` 入口与世界线「角色/关系」页 `合并重名人物 ↗` 打通；打包期合并实体 `aliases` 并过滤泛称/重名称呼通过 `validatePackText`，保持 `event.id` 稳定，去重 `entity_ids`/`location_ids`/`knowers`、剔除自环并合并阶段二 `views`/`address`/`together` 与多阶段演进。④ **旧存档无损读时投影（`canonical-entities.ts` / `engine.ts` / `relationship-map.ts`）**：`projectCanonicalEntities` 与 `CanonicalIndex`（含 `supportingOccurrences`/`factKeyExists`/`isNameOf`/`nameDenied` 全转发）透明折叠旧包 ID 与空壳期 `rt.entity.*`，按时间合并 `facts`、保私密 `knower_ids`、`applyPackUpdate` 自动迁移有效 `playerIdentity`。全量验证 `check:boundary`、`typecheck`、`npm run build`、**178/178** 单元测试（**1,508** 项）、3 套 Playwright 双端 E2E 全部通过，`__CANON_SERVER_RULES__` 仍为 `d2be023feaf8c476...`（未动 `server/`，免重启酒馆）；本机 Luker 真实备份存档（明日方舟 `Checkpoint #3`，237 消息、910 人）实测 3 批 HTTP 200 零截断零报错、88 条合并规则同步 PG（版本 790，`focus`/`size` 完好）、SQL 入库（`2,098` 实体 / `315` 关系 / `1,426` 事件）并安全同步旧局（`recoveryState: ok`），角色 `923 → 837`、原作全景 `253/323 → 238/315`、`陈/陈晖洁` 合为唯一 10 关联中心、旧局 `临光` 无损投影为 `玛嘉烈·临光` 且 0 哈希裸露、世界织机控制台 0 报错。**后续计划**：按需启动「第二层：世界书解析源头提取显式 `aliases`」（届时涉及服务端规则哈希更新，另行开版）。

**1.92.0（已发布 `main` / 含前后端与解析规则更新）**　在 `1.91.0` 基础上完成三组面向所有角色卡通用的深度升级：① **世界线因果图方案 A（`comparison-order-flow.ts` / `comparison-projection.ts` / `comparison.ts` / `graph.ts`）**：顺位模式且固定日期极少（`主线 >= 5 && 上轨日历节点 <= 3`）时默认首选「顺位因果流」（传统多日期卡仍默认「日历对照」），仅展开主线至多 3 行 2D 因果网、隐藏重复 6 格窄条、长跨幕边默认弱化并在悬停/选中沿外走廊高亮、上下轨独立横轴与点击双向居中，顺带补齐单看「原作 → 因果图」空画布与修复移动端 `<svg>` 触控拖动 `lostpointercapture` 冒泡中断；新增纯内存「含本地推测 (0 费用)」虚线开关（零存档写入、零因果边污染）及日历对照稀疏自适应收窄引导。② **人物关系网阶段一（`network.ts` / `relationship-map.ts` / `engine.ts` / `graph.ts` / `ui.ts`）**：新增 `[分页 (N)]` / `[显示全部 (共 M 条)]` 切换与通用 `O(V+E)` BFS 连通分量 + 枢纽社区 + 3×3 空间哈希防重叠布局（彻底替换 `n > 140` 扁平方格，零作品硬编码），大图背景弱化 + Obsidian 式悬停/点击聚焦与平滑居中；本局关系新增防剧透开关「叠加已出场角色的原作基础关系」（浅蓝虚线 `PackBase`，严限已出场节点间、零未出场角色泄漏）；零新存档字段在详情栏与表格呈现按时间排序的「关系演变历程」（未开剧透严隐藏未来阶段），并区分两类原作关系空状态提供一键跳转引导。③ **世界书立体关系提取阶段二（`atlas-pipeline.ts` / `atlas-channel.ts` / `atlas-pack.ts` / `atlas-ui.ts` / `server/canon-memory/jobs.mjs` / `scripts/build.mjs`）**：为 `relation` 新增纯可选 `views`（`sees <= 80` 字 + 原文特殊称呼不含全名）、`together`（`<= 100` 字）、`relationTiming`（`initial` / `after_event`），严禁编造 NPC 数字好感度、原文未提一律省略，三通道（人物关系/地理组织/历史任务）零增次召回并同步 `ENRICH_FIELDS` 与服务端 `jobs.mjs` 增量补全提示；`atlas-pack.ts` 改为两遍打包三分流（分支 B 宁缺毋滥，仅唯一匹配自身已含双方的 `w.events` 绝不篡改 `entity_ids`，否则安全降级 `w.sandbox.hints` 防提前剧透）；`BLOCK_SCHEMA_VERSION` 维持 `2` 零强制重跑，解析中心新增「人物与组织条目」筛选与一键「仅选人物与组织」及编辑器三字段保真；`scripts/build.mjs` 已将全部 7 个 `server/canon-memory/*.mjs` + `atlas-pipeline.ts` + `atlas-channel.ts` 纳入 `__CANON_SERVER_RULES__`（14 文件），Luker 服务端插件用户升级须执行 `--server` 重打（保留 `scope.json`）并重启酒馆。全量验证 `check:boundary`、`typecheck`、`npm run build`、**175/175** 单元测试（**1,488** 项）与 Playwright Chromium 桌面 `1440×900` + 手机 `390×844` 回归全部通过。

**1.91.0（已发布 `main` `5a19488` / 含前后端止血与防烧钱更新）**　在核心闭环之上完成蜂群并发前端成品化重构（`ui-feedback.ts` 覆盖 401/402/429/超时/断网/5xx/校验全部人话报错卡与折叠原始报错；`atlas-ui.ts` 5 步卡片流首屏直达主按钮与部分成功重试；全站零原生 `window.confirm` 与防连点锁；320px/390px 手机端重构；新增 `m7-ui-feedback.test.ts`、`m7-ui-bindings.test.ts` 与 43 张双端截图审计套件 `tests/e2e/ui-polish-audit.mjs`，独立验收官 D 打回 8 项缺陷并二次截图复核全部闭环 PASS，74/74 自动检查全绿）及两轮独立审计止血补强（修复原书改写误复活已停用条目、收敛 `non_mechanism` 预设与英文机制标题、修复 CRLF 换行屏蔽失效与卡内嵌书/旧酒馆全链路防呆、全速模式诚实改名并按费用暂停线分级封顶 12–32 路且保留 RPM、`bulkAuto`/`acceptMany` 严禁放行 AI 终审异议、补齐新弹窗切聊回收、`live-recall` 不再钉死淘汰候选、顺位手动跳过永不复活与工作台保核对缓存、`hardStuck` 重算与 KV Cache 前缀排序、服务端触预算不置 `fault=true` 保在途 200 OK 落库、`bootId` 消除 90s 快重启盲窗与幽灵锁/冷启动 `to_regclass` 防 503、PostgreSQL `world_atlas` 防降级及前后端 `409 atlas_downgrade` 二次确认 `force: true` 闭环、原版 SillyTavern `501 host_unsupported` 友好提示）。最终验证 `check:boundary`、`typecheck`、`npm run build`、**169/169** 单元测试（**1,447** 项，含 `m6`/`m7`/`m8` 全套专项防复发单测）与 Playwright Chromium E2E 回归全部通过；`scripts/build.mjs` 已将全部 7 个 `server/canon-memory/*.mjs` 纳入 `__CANON_SERVER_RULES__`（新哈希 `b5ddd6740c748a73…`，已与 1.89.0–1.90.0 的 `4c9d033f5f9f2f5b` 区分），原版 SillyTavern / 仅前端用户无需服务端插件，已启用 Luker `canon-memory` 服务端插件的用户升级时须执行 `node scripts/build.mjs --server <仓库外的绝对目录>`（保留 `scope.json`）并重启酒馆。核心能力与真模型实测：① **世界书批量管理（`#ce-lore-manager`）**：默认走酒馆 `WORLDINFO_ENTRIES_LOADED` 钩子仅在本局静默屏蔽（`worldSettings.overrides`，精简保存 160 字前缀与原文哈希，兼容 CRLF 与旧存档，不膨胀存档且跨 `recheckWorld` 保留，**原世界书文件 0 修改**），自动分类「机制/变量/文风（保护）」「已入顺位剧情」「冲突节点/思路追踪指令」「已入资料库设定」「常规设定」，提供安全 4 键预设与每轮省流 Token 估算；另在折叠警示区内提供先导 JSON 备份后改写原书开关的高级选项（绝不复活原书停用条目）；② **解析中心临时包含已停用条目**：`atlas-source.ts` + `#at-include-disabled` 复选框（默认关闭）允许在原书条目停用状态下照常扫描解析；③ **本局一键体检与自修复（`#ce-checkup`，0 模型费用）**：自动检测原版方案遇结构化标签、最近 5 轮未排除额外标签、同名未绑玩家身份、变量桥接、PostgreSQL `world_atlas` 未同步以及生效中的冗余/冲突世界书条目（含纯卡内嵌书警告与旧酒馆防呆）并支持多选一键修复；④ **原作顺位手动控制**：`OriginalOrder` 新增可逆的 `manualDone` 与 `manualSkipped`，`orderProgress()` 确定性推进下一幕不把跳过错算为完成，顺位卡片新增「标为已完成 / 撤销完成」「跳过此幕 / 撤销跳过」「移入支线 / 移回主线」；⑤ **AI 工作台升级**：顶栏新增「体检」「世界书」「SQL同步」（0 费用防降级核对与一键入库/同步），新增 `worldbook`、`order`、`local_prompt` 三张资料表（可写字段前置避免 2400 字读窗截断）走完整预演/确认/撤销闭环。本机 Luker 已同步前端产物、重打 `canon-memory` 服务端并重启验证：`/capabilities` 返回 `200 OK` 且 `serverRules` 与线上 `dist/index.js` 完全一致、启动零报错。明日方舟 `Checkpoint #3` 真实宿主与真实模型实测：① `#ce-lore-manager` 准确识别 2 本挂载书 1,079 条（原书开 907 / 停 172、12 条顺位剧情、3 条冲突追踪指令、5 条 MVU 机制保护），一键仅本局静默屏蔽 907 条后原书两份 JSON 的 SHA-256 比特级不变；② `#ce-atlas` 勾选「包含已停用条目」后 14 章原书停用剧情完整召回扫描（停用 172 → 0，1,105 段）；③ AI 工作台实测 `deepseek-flash`（25 秒）读取 `worldbook` 与 `order` 准确汇报 907 条屏蔽并提出 `第 51 幕` 标为已完成提案，预演与写入后状态栏即时推进至 `第 52 幕`；④ 开启 907 条本局静默屏蔽后跑通第 3 轮真实对话（`msg[235]→msg[236]`，同预设 + `gemini-4-neon-low` + `deepseek-flash`）：Luker `[WI]` 日志实证 `No new entries activated`（`Entry 0 disabled`），**1 次直过、0 返修**，总耗时再降至 **1 分 44 秒**（较第 1 轮提速 3.86 倍、较第 2 轮快 30 秒），总输入 **390,542 Token**（Gemini 单轮输入 318,276），DeepSeek 分析费仅 **$0.0161**（较第 1 轮省 81.9%），输出 12,311 字团战正文且 `<story_scene>`/`<status>`/`<selection>` 完整、0 `<silu>`/`<weizhi>` 泄漏；`migrate-save.mjs --scan` 0 错误 0 警告。**待跟进/观察项**：实机手机触控验证仍待在真实手机浏览器确认。

**1.90.0（已发布 `main` / 仅前端更新）**　在 `1.89.2`（本聊天世界书默认勾选并保留选择、一键通过已终审、`blockingProblems()` 容忍缺 `result`、`storyForRetainedReview()` 剥离历史注释/思考块、旧消息首轮自动接受与 10 条保底存盘）之上，聚焦真实游玩全界面体验审计暴露的两批核心问题：① **预设与世界书标签兼容**：`storyForReview()` 容忍顶层孤立闭合标签（如 `</status></status>`、`</wlog>`）不再整段放弃剥离，`PromptPolicy` 新增自定义「额外忽略标签（`exclude`）」与自动检测并一键加入，「提示词管理中心」新增「一键切到协作叙事（保面板）」，`detectCompetingLore()` 扩展识别主线/剧情/章节类并行世界书，AI 工作台左侧聊天预览剥离驱动与思考标签、默认优先选用分析用连接并新增「世界线」快捷入口，`parsePanel()` 优先解析 `【字段】值` 修复含冒号时间被误劈分；② **跨界面联动与体验打磨**：解析中心「保存到数据库」后若当前聊天已绑定即提示一步同步（走安全差异预览与强制备份），「记忆协作」明确查库范围；「世界线」锁定「原作/本局」范围不弹回、角色/组织支持「看相关事件 ›」一键筛选时间轴、事件详情支持「定位聊天楼层 #N ›」直跳聊天框高亮、过滤玩家简档英文前缀并隐藏单轨空泳道；主菜单在已启用聊天优先置顶游玩入口并加副标题与异常/同名待核对高亮，宽屏状态栏空闲时显示可点击时钟与下一幕快捷胶囊；「本局速览」时间/角色芯片可点击跳转并新增「下一幕」卡片，「原作顺位」第二页更名为「全部分类总览（只读）」、隐藏只读页底部保存栏、移除支线重复下拉并加「在世界线查看」，「运行监控」翻译常见思考/标签英文拦截并提供「去提示词管理调整标签 ›」，「检查面板」补入同名玩家待核对提醒并柔化技术字段，「解析中心」过滤 `__MEMORY_GRAPH__` 并折叠已确认终审说明。验证 `check:boundary`、`typecheck`、`npm run build`、**162/162** 单元测试（**1,370** 项）与 **13 组** Playwright Chromium 浏览器回归（覆盖桌面与移动端多视口）全部通过；重新打包 `canon-memory` 服务端产物与 `1.89.0` 字节完全一致（`36D94C97…`），无需重启酒馆。明日方舟 `Checkpoint #3` 真机双轮对照实测（同卡、同预设 `咩咩预设 6.1.2`、同模型 `gemini-4-neon-low` + `deepseek-flash`）：开启「协作叙事 + 忽略 `silu, weizhi`」后，第 2 轮（`msg[233]→msg[234]`）**1 次直过、0 次返修**（第 1 轮为 3 次生成/2 次返修），总耗时从 **6 分 41 秒** 降至 **2 分 14 秒**（快 3.0 倍），总 Token 从 **1,233,075** 降至 **406,194**（省 67.1%），DeepSeek 分析费从 **$0.0891** 降至 **$0.0339**（省 61.9%），`<silu>`/`<weizhi>`/`<status>`/`<selection>` 面板 100% 完整保留，PostgreSQL 同步至版本 9（199 非保密事件），`migrate-save.mjs --scan` 通过（0 错误、0 警告）。**待跟进/观察项**：① 实机手机触控验证仍待在真实手机浏览器确认；② 当玩家以局部改写替代原著角色（如第 51 幕中米莎因放火威胁勉强同意跟随、尚未完全信任）时，审稿模型对顺位推进仍偏保守（未直接标为完成），后续可按实玩反馈评估是否需要补强或提供顺位手动标记入口。

**1.89.2（已并入 1.90.0）**　在明日方舟 `Checkpoint #3` 全流程实测中定位并修复 6 项真实阻塞：① 「本聊天」世界书改为默认勾选，且「刷新进度」重开时保留用户勾选；② 审核栏新增「一键通过已终审」，支持带软提示的片段一次通过、部分剔除个别缺陷单项、自动排除纯指令空段（均可恢复）；③ `blockingProblems()` 容忍已有 `text` 的 `history` 条未单列 `result`（入库时复用 `text`，不破坏 `line.*` 缓存哈希与服务端规则）；④ 新增 `storyForRetainedReview()` 剥离历史回复中的 HTML 规划注释、预填/成对思考块及孤立闭合标签（实测 116 条助手回复体积从 483,641 瘦身至 195,167，0 残留 0 空段，原文与哈希不变）；⑤ 绑定前首次回读的旧消息自动按原样接受（`waived` 留痕，后续编辑仍严检）；⑥ `reconcileBody` 每 10 条自动存盘并在取消时保底保存。验证 `canon-memory` 后台插件重新打包产物与 `1.89.0`/`1.89.1` 字节完全一致，无需重启酒馆。明日方舟 `Checkpoint #3` 已全部就绪：352/352 有效世界书段已通过并写入 PostgreSQL 资料库（2,184 实体 / 323 关系 / 1,426 历史 / 1,773 设定），231/231 旧消息全部补读完成（0 冲突，224 件本局经历 / 515 条账本记录），已回拨第 144～230 条因历史跨日偏移多算的 1 天（166 处时间戳字段），时钟对齐 `1096-12-30 20:29 (D7)`，顺位起点第 51 幕「找到米莎并取得信任」，状态栏显示「世界织机 就绪」，`migrate-save.mjs --scan` 0 错误 0 警告。

**1.89.1（已发布 `main` / 仅前端更新）**　补齐多本聊天世界书读取（数组形式 `chatMetadata.world_info` 与 `getChatWorldInfoNames`）、角色额外挂载世界书（`getCharaAuxWorlds` 与 `charLore`）、可选预设绑定世界书；未勾选聊天世界书新增醒目提示与一键「勾选并重扫」（默认仍保持不勾选，避免串入角色卡级缓存）；`第 X 幕/章/回/卷/篇` 等中英章节标题归入历史/剧情通道；覆盖检查拆分「待解析」与「条件暂存」。已完成 161/161 单元测试（1,362 项）与 3 项解析中心浏览器测试；验证 `canon-memory` 后台插件重新打包产物与 `1.89.0` 字节完全一致，无需重启酒馆。并已使用明日方舟 `Checkpoint #3` 测试存档完成真实模型联调（`主线第一至第五章（4月9日更新）` 40/40 段精读 + 17/17 步编排，总计 \$0.1965，零失败；绑定基准日 `1096-12-23`、开局 `1096-12-23 08:00`，按顺位写入 312 条原作参考 / 274 幕顺位 / 2 条固定日期 / 194 条因果连接，起点设为第 51 幕「找到米莎并取得信任」，`migrate-save.mjs --scan` 零错误零警告）。**待跟进/已知提醒**：① 正在或待进行 `明日方舟v0.6` 剩余 909 段百科解析；② `Checkpoint #3` 前 231 条旧消息尚未回读；③ 已知小交互瑕疵：在解析中心点「刷新进度」会重置已勾选的世界书列表。

**1.89.0（首版稳定版，已发布 `main`）**　已完成 M0（安全止血与防重复计费）、M1（解析分类/覆盖账本/缓存保活/梦境与规则隔离）、M2（独立支线/6 类因果边/沙盒核心谓词/顺位与对齐前瞻/总览缓存）、M3（界面与移动端体验、五步安全迁移工具 `scripts/migrate-save.mjs`、统一单引号转义、CI 与文档同步）及 6 处浏览器实测 UI/防抖修复。已完成本地全量单元测试（160/160 文件、1,358 项）、26 项 Playwright 浏览器测试（含真实临时 PostgreSQL 与后台任务联动）、旧存档安全迁移与回滚演练，以及 Luker 本机桌面端只读直连巡检（与 `TavernHelper`、`EjsTemplate` 共存，零报错）。**待继续实测/提醒**：真实付费模型调用、实体手机真机触控手感与实际推进对话；升级后如使用后台服务，请同步运行 `node scripts/build.mjs --server <仓库外绝对目录>`（保留 `dist/checkpoint.local.json` 与 `plugins/canon-memory/scope.json`）；若沿用旧快模型密钥槽，请在 `canonEngine.flashCredentialLabel` 中配置或改名为 `WorldLoom - Flash`。

**1.88.0（仅本机）**　原作顺位新增本机剧情分类预览。分类在编排结果和已有手改合并后计算，写入时使用可选字段 story。旧局不自动迁移。仅补分类标签时 originalReviewVersion 沿用原核对版本，原作内容或顺位变化后失效。不要因升级重跑已付费批次。仅前端更新，无服务端迁移。分类测试见 v188-story、v188-pack、story-preview、story-editor-188、studio-readings-188。

**1.87.0（仅本机）**　两线对照图补回可见原作前因，顺位栏支持后续预览和幕号跳转。人物和组织使用可见简档补足列表。玩家资产与速览可读当前选中回复的原卡字段，原卡数据只供查看，显式桥接和现有账本优先。核对诊断按每条经历保留，手动更正不删除旧结果，不触发模型请求。无服务端或存档结构变更。

**1.86.0（仅本机）**　「两线对照 → 因果图」上轨按本局时间显示已对应的顺位剧情。「总览 → AI 核对剧情」预览新增与旧疑点，按选中回复、原作来源和后续结果核对，保留旧首轮和手动覆盖。支持局部改写。带依据的变化说明现在可进入本局普通正文，需以最新卡状态和正文为准。未更新服务端及公开订阅分支。复核仍在网页运行。

单条回复也按编号、引文校验。遇到已发未能核实的请求，可选择不重发并留待判断。真实分支复核后再次预览为零请求。原作对应和已发生的状态变化分开处理，已复核的插曲和疑点必要时只摘取本局可见摘要里的状态变化，不采信争议推理。已用真实分支离线检查摘录，未追加收费续写。

> **历史归档提示**：下方第 1–3 条指向的 `docs/v2/*` 早期蓝图，以及文末 `## 旧局离线测试入口`、`## 先前码头试验证据与限制`（1.57.2）与 `## 下一道确认` 为**历史归档，非当前 1.89.0 运行状态**。

1. 先读[总设计与决定](docs/v2/README.md)，再读[开发蓝图](docs/v2/BLUEPRINT.md)。本文件是唯一进度记录。1.x 使用者仍按[原使用说明](docs/USER_GUIDE_ZH.md)操作。
2. 第一阶段同时覆盖数据库、记忆检索和多 AI 并行。个人记忆的时间衰减、过目不忘、永久核心内容及特殊例外已进入首版验收范围。
3. 从[码头试验](docs/v2/TRIAL.md)核对已验证路径。代码位于 [世界织机仓库](https://github.com/Minecraft-ZB/SillyTavern-WorldLoom)，`main` 供酒馆订阅，`codex/canon-2-phase1` 用于开发。`runtimePersistentBlueprintBudget = 0`，只保留一个活动步骤。

## 当前交付

**1.85.0（仅本机）**　「世界线 → 两线对照（含剧透）→ 总览 → AI 核对剧情」可批量核对旧推测和未对应经历。先预览模型、发送内容和请求次数，确认后本页分批执行。疑点和疑似偏离用同一连接独立复核，最多再发一次。筛选「待我判断」集中查看剩余疑点。结果按聊天与选中的回复保存在存档中，优先保留手动标记。核对记录只影响显示，有单独的撤销入口。中断后跳过已保存结果，待复核只补复核，回执不明须用户确认后再发。切换页面或关闭对照会中断。

自动化检查通过。136 个文件、1,180 项测试，类型、边界、构建与清单通过，保留 requires 和 optional 字段的原有警告。浏览器模拟通过 `node tests/e2e/alignment-ai.mjs`、`node tests/e2e/alignment.mjs`、总览、分界线与世界线回归。指定分支离线只读预览共 132 条待模型核对，首轮 13 组，含复核最多 26 次，保留 2 条手动标记。用模拟答复在内存跑完后再次预览为 0 条，不能据此评估真实模型准确率。

已备份本机 1.84.0 与测试分支，仅替换入口、样式、清单。运行中的酒馆容器已核对三份文件和本机专用配置的校验值，分支文件未变。未刷新用户网页、未发真实模型请求、未用实体手机、未提交或发布。下一步由用户刷新并主动启动真实 AI 核对，验收引文、偏离判断和未决记录数量。

**1.84.0（仅本机）**　「世界线 → 两线对照（含剧透）→ 总览」默认按剧情对齐，保留分轨浏览。上下同列展示对应的原作幕次和本局经历，顶部提示下一幕，可分别定位最近对应和本局当前事件。直接证据优先，旧历史根据文字和顺序在本机推测。明确的偏离、未发生、插曲和待核对分开显示。手动对应、偏离和插曲须预览后确认，支持撤销。标记仅作用于本局对照，换回复或修改依据后会重新核验。

自动化检查通过。133 个文件共 1,151 项测试，另测类型、边界、构建和清单，保留原有 requires 和 optional 字段警告。浏览器回归覆盖对齐 4 种尺寸、总览 6 种尺寸、旧世界线 9 种尺寸、触控横滑、分界线、模拟标记偏离及撤销。对齐回归可运行 `node tests/e2e/alignment.mjs`。

本机已备份旧扩展与指定测试分支，仅更新入口、样式与清单，核对容器文件及本机专用配置。真实酒馆中保存一条第 10 幕对应和一条本局插曲，刷新重开后两条均保留。比对备份，121 条消息内容与附加数据、原作参考、顺位和账本一致，下一幕仍为第 11 幕。除两条标记和标记版本外，仅保存校验字段变化。未新增付费测试，未在真档制造偏离，未使用实体手机，未提交或发布。之后可在正常游玩中观察新幕次记录及手机触控效果。

**1.83.0（仅本机）**　世界线默认打开总览。读取原作参考时先保留完整资料，再分出日历视图。顺位和本局各用自己的顺序，只有回放中能唯一对应的已推进记录才连接两线。跨轨浏览、分组缩放、搜索和调整分界线只改视图，浏览器按屏幕尺寸记忆布局。编辑仅作用于本局原作参考。预览锁住起点前、已经历和下一幕，确认保存前重查本局、回复、版本和因果顺序。

类型、模块边界、构建及清单检查通过，清单保留原有的 requires 和 optional 字段警告。129 个文件共 1,115 项测试通过。浏览器离线测试覆盖总览 6 种尺寸、分界线交互及旧世界线 9 种尺寸。另用指定分支的原作与账本做离线只读预览，未接入真实模型或执行真实编辑。备份后仅替换本机入口、样式、清单，已在运行中容器核对文件。未刷新用户页面，未用实体手机验证，未提交或发布。下一步在用户正常刷新后核实真实酒馆显示和触控体验。浏览器回归另跑 `node tests/e2e/overview.mjs`、`node tests/e2e/worldline-split.mjs` 和 `npm run e2e:worldline`。

**1.82.0（仅本机）**　「原作顺位」在本局保存有序的剧情编号、起点和可选的重开标识。未启用时沿用日历。固定日期仍入日历，推定时间只留作编辑和切回日历的依据。正文按场景取下一幕，沿用审核的 step_enactments 引文和有效 occurrence，在本局记录单独保存 orderStepIds，按当前回复重放。旧局切换不调用模型，不改变本局已发生的事件。工作台独立导出仍用日期，不同步改原卡变量。上线范围只含本机，不发布。下一步用玩家自然生成的楼层核实真实模型能否准确识别一幕完成，关注多行动同楼层和隐含前置。

**1.81.0（仅本机）**　旧局可以在「世界织机 → 玩家身份」确认或解除本局关联。关联只在读取时统一事件和关系，保留旧编号、原作、账本和私密知情范围。新分支、检查点单独确认。绑定旧聊天时在首次回读之前读取玩家人设。Luker 正常保存会轮换写入校验标记，因此只在操作期间比对当前标记，不再要求它与初次绑定时相同。

「两线对照（含剧透）」默认显示原作在上、本局在下的因果图，共用横轴，保留按日列表。构建、类型检查、121 个文件共 1,036 项测试、9 种浏览器尺寸通过。扩展清单校验通过，保留既有的两个旧字段警告。本机仅更新扩展入口、样式和清单，已在指定测试分支验证两个关系视图、实际保存和上下对照。未改后端、未重跑模型或解析、未用实体手机测试。未提交或推送。备份和真实数据留在项目外。

**世界织机改名**　GitHub 仓库现为 Minecraft-ZB/SillyTavern-WorldLoom，保留 TaihouKai 原项目的出处和提交历史。原项目与世界织机分别更新。公开版仅同步名称、署名、安装说明与新旧订阅识别。保留旧目录、存档和凭据键名。后续发布功能时先核对 main 的改名提交。

**1.80.1（仅本机）**　修复行尾空格误拦截、专项检索泛词误命中、基础记忆包与专项证据重复，以及成功重试后重开仍显示旧错误。核验过的公开叙述在正文与返修共用，人物盘算和审核不引用未附带的补充资料。测试分支已开启自动召回，原楼层只重试一次。浏览器、分支存档和 PostgreSQL 均核实成功，重开就绪。类型检查、构建及 116 个文件共 1,006 项测试通过。未更改服务端和索引格式。真实报告与备份仅存项目外。

## 1.80.0 交付记录

**1.80.0（仅本机，未发布）**　酒馆输入区只留「编年史」入口。世界书按配置、执行、审核、应用处理，支持临时全速逐段提取、终审、证据修订、只补失败、跨页多选、可恢复删除和批量入库。已保存的模型及速度设置不会被临时加速覆盖。引用有误的项目不因批量确认而绕过校验。无事件的长设定可独立补查一次。

原作线编辑页可选择有章节编号的主线，按本局开场日对齐日期。保留手改和明确时间，对章节内的回忆、章节间的错序、总览把年份当相对天数、漏回的场景和无凭据的因果分别处理。对照见[试验说明](docs/v2/TRIAL.md#ai-编排原作线)。已备份并更新本机前后端。本版通过类型检查、构建、113 个文件共 984 项测试、模拟手机多选和隔离数据库回归。真实测试分支已验证高并发、批量通过和写入、原作线应用、剧情回复和数据库同步。该分支自动专项召回关闭，实机手机未验证。私有验收资料在项目外。不要提交真实聊天、凭据、素材或日志。

## 以前的交付

**1.79.0（仅本机）**　[AI 编排原作线](docs/v2/TRIAL.md#ai-编排原作线)。以选定范围的已终审历史和关联资料生成目录，再结合跨组摘要分批安排时间、前因与顺序。模型不生成无来源的新事件。原文明确给出的日期、时刻分别保留，遗漏可补排，标记和依据保存在编辑侧。桌面与手机支持重新打开、修改和排除，整份确认后才应用到本局。未绑定时可转工作台草稿。

独立后台任务通过已有同步表保存编排结果，按账户、卡、资料内容和故事起点复用。遇到未核实回执不会自动重发。类型检查、构建、清单、104 个测试文件共 930 项通过。模拟浏览器和隔离 PostgreSQL 覆盖跨设备、总览失败、请求上限、失联、续跑与防重复。已备份并更新本机前后端，重启 Luker 并核验容器文件及新旧范围索引。设置、缓存、隔离与测试分支校验一致。真实资料只在本机只读统计并在内存副本模拟应用。未触发付费编排，未替用户应用到真实存档。待用户刷新后自行选择范围、核对用量并实测模型质量。未发布 GitHub。

**1.78.0（仅本机）**　[通用索引与原作对照](docs/v2/TRIAL.md#通用索引与原作对照)。保留定向绑定，新单人聊天按账户、卡和聊天分开核验。协作默认不在新范围内付费。原作参考在世界解析中心从已终审、无解锁限制的历史候选生成，确认后只挂到本局。修复插图造成重复回读、变量尾块误判、旧消息进度、时钟和关系显示。失败终审可单独补做。更改过的片段只按多条引文提醒，不猜测旧身份，不移除隔离。

类型检查、构建、清单、103 个测试文件共 926 项通过。模拟浏览器覆盖世界线、解析、门控、进度、教程、订阅、监控、工作台、桥接、偏好与资料导出。隔离 PostgreSQL、模拟后台任务与模拟出站请求通过。前后端及原本机配置已备份，安装并重启 Luker。容器内校验所加载路径、版本与文件摘要，按新旧两种范围查询后回滚。设置、历史包、解析缓存与隔离记录留存。待实际登录页刷新后核对新入口及自选原作事件，不代替用户确认历史，不自动重发付费任务。现有单人宿主适配器不接管群聊。

[1.74.0 安装与升级指南](README.md)包含通用扩展、检查点绑定、PostgreSQL 初始化、前后端核对和回退。仓库内只保留通用构建，个人绑定在本机单独生成。

| 内容 | 位置 | 作用 |
| --- | --- | --- |
| 目标、决定与可玩体验 | [总设计](docs/v2/README.md) | 记录已确认方向、建议参数与未决定项 |
| 阶段、退出条件与对照试验 | [开发蓝图](docs/v2/BLUEPRINT.md) | P1.0 至 P1.5，包含复用边界和回退 |
| 数据归属、迁移与恢复 | [数据库](docs/v2/STORAGE.md) | 解决选中回复与世界记录一致性 |
| 按人物衰减的记忆与查漏 | [记忆](docs/v2/MEMORY.md) | M01–M18，覆盖个人特性与非正常遗忘 |
| 分工、预算和报告 | [并行协作](docs/v2/TURN.md) | T01–T08，区分排队、真正发送、重试和提交 |
| 扩展与兼容 | [预留接口](docs/v2/INTERFACES.md) | 第一阶段合同及后续玩法接入条件 |

## 当前检查点实测

**1.77.0（仅本机）**　[后台任务](docs/v2/TRIAL.md#交给酒馆服务器运行)。服务插件的 jobs.mjs 负责当前账户每张卡的任务，沿用 ce.sync_head、ce.sync_part 和相同的提取、补查、合并终审、粗读逻辑。新增 ce.atlas_job 暂存计划和最近一轮进度。job-models.mjs 只解析酒馆已保存的连接。隔离测试见 v2-job-dispatch.mjs 和设置 CE_BACKGROUND_TEST=1 后的 v2-sync.mjs。构建、类型、清单及 102 个文件 920 项测试通过。桌面关闭后 365 像素窄屏暂停、恢复，12 段各提取和终审一次。隔离模拟回执丢失、重启、跨设备同时提交、粗读、次数保护。补上首次建表等待后，连续三轮通过。已备份并安装到本机，Luker 重启后监听恢复。容器内直接检查已安装服务插件的任务列表处理函数，数据库历史记录校验一致。未用真实模型，实体手机、实际登录页及长时间高并发待验证。交付仅限本机，未发布。

**1.76.0（仅本机）**　[迁移与双端接力](docs/v2/TRIAL.md#电脑和手机接着解析)。服务端 `server/canon-memory/sync.mjs` 使用独立的 ce.sync_head 和 ce.sync_part，前端以 sync-store 与 atlas-sync 校验版本、合并未冲突记录和管理短期任务锁。跨设备的首次迁移需在保存旧资料的浏览器预览。后续继续沿用本地副本，后台执行模型任务未纳入本轮。用 `tests/e2e/v2-sync.mjs` 配合隔离的 PostgreSQL 和 1.75.0 旧构建验收。

构建、类型检查、920 项单元测试和 14 组浏览器脚本通过，清单保留旧 Extras 字段提示。已更新本机并重启 Luker，真实酒馆核验覆盖迁移预览、无冲突项写入、重复预览及刷新后恢复设置与进度。服务器中的记录均与客户端逐项校验一致，复查没有待写入项。前端、服务插件和迁移前后两份数据库备份留在仓库外。没有向真实模型发起请求。自动化双端测试使用两个独立浏览器环境和临时 PostgreSQL。局域网浏览器入口的现有登录账户不同，未切换账户，尚未在实体手机验收。

**1.75.0（仅本机）**　[设置范围与升级](docs/v2/TRIAL.md#保留解析设置)。浏览器中按酒馆账户使用独立的 `canon-panel.v1` 设置记录。解析配置先读初始值、全局和本卡覆盖，旧资料中的解析预设和处理量作为本卡旧值只读继承。保留原 IndexedDB 缓存、失败标记、草稿和已确认结果。未保存过的旧参数不能找回。世界线工作台、记忆协作、监控和图视图补齐偏好保存。仅更新本机，不发布或推送。可用 `CANON_PREVIOUS_BUNDLE` 指向 1.74.1 的构建，运行 `node tests/e2e/v2-preferences.mjs` 演练从旧版升级。已备份并校验 1,055 个文件，本机前端与容器挂载一致，绑定、主分支聊天和检查点校验值未变。构建、类型检查、920 项单元测试与 13 组浏览器脚本通过，清单保留旧 Extras 字段提示。用安装文件在模拟浏览器验证 32 路、64 组、单路终审、每批 16 组关闭再打开及刷新均保留。无真实模型请求。尚待用户在空闲时自行刷新真实页面，核对设置和解析缓存。

**1.74.1（仅本机）**　新手教程恢复居中小窗，其余工作区保持全屏。世界解析可识别按行提供工具名、字段名和数组的 `<call>` 文本，只接受已开启的本步骤工具，保留原有逐段校验。「待核对」和「失败」独立统计。真实运行中三批终审均正常返回。修复后用已有返回离线验证，不重跑、不修改缓存。下一步待用户自行刷新，选择「仅重试失败片段」复验。未授权发布此补丁。

**1.74.0**　[终审排查与恢复](docs/v2/TRIAL.md#如何判断终审有没有卡住)。跟随正文和普通聊天补全配置可使用解析专线，代理、限速和需要酒馆特殊处理的连接保留原路径。提取、补查、终审分别统计，报告按请求号关联组号。联合终审先保存有效编号，重试开启且预算允许时只补一次异常编号。按卡保存失败标记，升级不清缓存。用模拟资料验证 720 段、32 路提取、每批最多 16 组、单路终审，29 段分散提取失败，其余 691 段通过，漏答单独补审。普通 HTTP 和 Luker 实时送达路径均以模拟返回验证。构建、类型检查、102 个文件的 918 项单元测试和 11 组界面测试通过。清单校验通过，保留旧 Extras 字段提示。未向真实模型发送资料。下一步按用户选择先跑小批并核对提取和终审的请求号及返回格式。

**1.73.1**　[解析专线与模型预设](docs/v2/TRIAL.md#解析专线与模型预设)。Luker 生成接口先返回空对象和任务编号，实际答复从实时连接送达。专线在私有对象上使用宿主收取结果的模块，保留原会话与取消处理，不改写全局请求。已用本机 Luker 的收取模块和模拟连接验证提取、终审与工具计数。另用模拟连接检查 37 个乱序返回及单独取消。桌面和手机主面板全屏。构建、类型检查、102 个文件共 913 项单元测试和 11 组界面测试通过，清单保留旧 Extras 字段提示。未重放真实卡、未发付费请求，后续先试 1 组，对照本轮报告和请求检查器，再按需继续。

**1.73.0**　[解析专线与模型预设](docs/v2/TRIAL.md#解析专线与模型预设)。粗读、精读和终审输出上限默认留空。普通 DeepSeek 聊天预设和协作 Flash 可通过同源独立请求关闭思考。正文与其他扩展没有全局修改。支持按卡保存前置提示与提交工具选项，沿用旧分段和原缓存。写满后默认补查一次，报告分列推理和答复，注意未知用量及估算费用。构建、类型检查与清单校验通过，清单保留两项旧 Extras 字段提示。102 个测试文件共 908 项通过，10 组浏览器模拟覆盖桌面与手机。用已安装的 Luker 发送模块替换上游网络做离线检查，确认关闭推理、不额外指定输出长度及工具声明。未调用付费模型、未在实际浏览器重跑现有缓存、未写真实数据库、未在实体手机验证。下一步由使用者核对确认页和真实返回的推理量，再检查合并终审、补查效果与费用。

**1.72.0**　[变量条件与人物档案](docs/v2/TRIAL.md#变量条件与人物档案) · [联合终审](docs/v2/TRIAL.md#解析速度费用和续跑)。新扫描按来源和条件保留分支，可复用未变化的旧分段与缓存。复杂表达式留在本机核对。条件资料逐段确认，按当前选中回复已共享的变量和触发词引用。终审默认每批最多 4 组，优先合审关联资料，按实际请求字符数调整。构建、类型和清单检查通过，清单保留两项旧 Extras 字段警告。101 个测试文件共 899 项通过，10 组浏览器模拟覆盖桌面和手机尺寸。收紧请求长度计算后复测解析相关的 3 组和全部单元测试。现有服务端校验器离线通过条件资料包。未调用付费模型、未写真实数据库、未在实体手机验证。下一步先用一个小组核对引文、分支与模型输出长度，再逐步扩大范围。

**1.71.0**　[解析速度、费用和续跑](docs/v2/TRIAL.md#解析速度费用和续跑)。世界书精读、终审和 AI 粗读分别设置并发、输出和处理范围。取消 6 路、64 组上限。每次确认有独立请求额度，费用暂停线依赖报价或估算。在当前页面收起后继续，切换聊天停止。沿用原缓存和资料库。构建、类型和清单检查通过，清单仍提示两个旧的 Extras 字段。100 个测试文件共 886 项通过。模拟模型和浏览器覆盖 70 组连续截断、收起恢复、暂停后只补终审、手机说明与复制诊断、切换聊天取消。已回归教程、桥接、工作台、世界线、订阅、提示词与悬浮窗。未调用真实模型或重放真实世界书。下一步在真实连接试 1 小组，确认输出长度、服务端限制与费用反馈。

**1.70.0**　[新手教程](docs/v2/TRIAL.md#新手教程)。在未启用的单人聊天中自动提示，教程不调用模型，不自动绑定。预览启用向导只统计消息数量。旧局优先保留副本，暂停状态提示恢复方法，独立数据库范围不变。步骤导航参考 [GOV.UK 多任务指引](https://design-system.service.gov.uk/patterns/complete-multiple-tasks/)，允许跳过已有资料的步骤。构建、类型和清单检查通过，99 个文件共 876 项测试通过。模拟浏览器覆盖新旧聊天、暂停、已启用、群聊、切换、提醒偏好、预览和绑定、4 种视口。回归变量桥接、工作台、世界解析、世界线、订阅、提示词和悬浮窗。未使用真实重型卡或模型，宿主刷新、原卡脚本与实体手机待用户验证。

**1.69.0**　[角色卡兼容与变量桥接中心](docs/v2/TRIAL.md#角色卡兼容与变量桥接中心)。按卡配置，按回复读取，默认关闭。玩家资金与物品可独立指定维护方。保护在前端资产视图、工作台提交和剧情组装生效，保留旧账和数据库校验。构建、类型及清单检查通过，99 个文件共 875 项测试通过。模拟浏览器验证四种视口、确认、刷新、切换回复和卡间隔离，回归工作台、悬浮窗、世界解析、世界线工作台、提示词和订阅。实际聊天仅在本机只读检查字段。待在用户自选的卡上核对连续发言、原卡脚本执行、切换回复与重新加载后的数值，尚未用真实模型或实体手机验收。

**1.68.0**　[AI 粗读与原卡配合](docs/v2/TRIAL.md#ai-粗读未定资料)。选段可用有原文依据的关联时段和跨时期关键设定。建议按账户与卡在浏览器中缓存，原始资料和日期不会被建议改写。MVU、状态栏由原卡维护。没有改服务端或资料包格式。构建、类型、清单通过，98 个测试文件共 864 项通过。模拟浏览器验证发送前确认、失败补查、重开、采纳、原文跳转、数据库请求隔离及 4 种视口，回归工作台、提示词、订阅和悬浮窗。真实资料只在本机统计，未发给模型。后续在自选小样本上核对同名误判、跨期设定、存疑线索、模型费用及原卡变量更新，实体手机尚待验证。

**1.67.0**　[时段与补全](docs/v2/TRIAL.md#按游玩时段精读)。默认每组按篇幅、日期密度控制在 14 段以内，保留独立终审。本机时间识别逐条检查日期和区间，跨时段整体覆盖。未定材料可手动加入。资料包使用原有编辑来源保存已确认的简线，继续兼容 1.66.0 的资料库。97 个测试文件共 859 项通过。时段下拉框与精读范围按相同的区间相交规则计数，同一片段在同一选区内只计一次。模拟浏览器覆盖选择范围、零调用粗读、跨设备格式的资料包读回、补全、移动布局和现有功能回归。真实世界书只读统计用于比较计划，未发真实模型请求，不代表真实生成质量或耗时。

**1.66.0**　[世界解析中心](docs/v2/TRIAL.md#世界解析中心)。新增角色卡来源扫描、本地增量缓存、分组提取、独立终审、人工核对、原生资料包和可选 PostgreSQL 成品库。96 个测试文件共 852 项通过，含万条片段预算测试。使用虚构角色卡和模拟模型跑通桌面与窄屏、失败后补审、核对、读写与导出，回归工作台、提示词、订阅和悬浮窗。配套服务端通过本机 PostgreSQL 事务测试，使用虚构样本，已回滚。没有用真实模型评估提取质量和费用。旧版客户端不识别新包的 sandbox 字段。

**1.65.1**　[时间补全与检修](docs/v2/TRIAL.md#核对自动补齐的时间)。提取事件保留有效时刻，按日期、时刻分别核对原文，缺失时按上下文补齐。时间来源随工作草稿保存。下载或入库后，本机用账户与文件内容找回标记，不修改历史包结构。只有作者明确启动的单条时间检修请求读取标记。

**验证**　构建、类型检查、扩展清单校验、95 个测试文件共 844 项通过。模拟模型运行正常剧情，确认原作事件出现在请求中，私有时间标记不随请求发送。模拟宿主验证筛选、检修前确认、原文保护、重新打开和账户隔离。模型为模拟应答，未验证真实模型的日期推断质量或实体手机。

**1.65.0**　[世界线工作台](docs/v2/TRIAL.md#世界线工作台)。提取原文和按设想创作分开处理。当前阶段只编辑独立历史包，草稿与来源核对在浏览器进行，不把书稿送入 PostgreSQL 索引。启用时走原有引擎的绑定向导。单次默认 2 段，最多 64 段，2 路并行，每段最多 12 个事件。未匹配的原文摘录需逐项核对。旧包默认保留时间范围。

**自动化**　构建、类型检查、95 个测试文件共 839 项通过。扩展清单校验通过，沿用两个旧版兼容字段的弃用警告。模拟酒馆在桌面、手机窄屏及横屏通过手写、TXT 导入、模型答复与重试、核对、预览、恢复、入库和空世界书开局。用本机 Luker 的读取函数与依赖，另验自制文字 PDF 和 EPUB。提示词、订阅及输入栏回归通过。

**下一步验收**　用自选的两章短样本对照真实模型，核对时间、同名人物、引文与跨章因果，再决定是否增加合并工具。未用玩家作品做付费提取、在旧局试写或用实体手机验收。

**1.64.1**　创建通知会暂存当时生效的提示词。首次加载副本分配独立分支编号，复制当前配置，保留工作台随存档写入的补充。旧局不按家族关系批量启用新版。修正嵌套读取时替换酒馆设置对象的问题。仓库的前端脚本读取仅在本机保存的 `dist/checkpoint.local.json`，数据库仍由服务端检查账户、分支和存档。

**自动化和边界**　构建、类型检查及 829 项测试通过。四种尺寸核对提示词中心。在隔离浏览器用发布脚本、模拟账户与原生通知格式验证配置刷新、立即分支、晚开检查点、再分支和旧局隔离。未在玩家存档新建分支或发送剧情。以下为以往版本验证记录。

**提示词管理 1.64.0**　[使用说明](docs/v2/TRIAL.md#提示词管理中心)。只有完整绑定匹配的初始检查点默认使用协作叙事。其他旧局和后代分支默认沿用原版。全局、角色卡、当前聊天依次覆盖。八步可单独调整，工作台的本局补充随确认写入，旧存档无需迁移。

**自动化**　类型检查、构建和 94 个测试文件共 825 项测试通过。模拟回合覆盖初稿、退回、返修和复审。运行 `tests/e2e/v2-prompts.mjs` 核对 1440×940、390×844、320×568 和 844×390 的两个入口、编辑、别名、确认、历史、切换分支和请求脱敏。工作台、输入栏、监控和专项检索的浏览器测试通过。测试中修正了隐藏确认层拦截点击和标签首尾不配对时的分离问题。

**本机与真实宿主**　校验并备份 1.63.0 的脚本、样式和清单，再安装定向构建。安装后逐文件校验一致。服务端、绑定和数据库结构未变。重新加载本机 Luker，打开原检查点的「更多 → 提示词管理」，显示「本局 · 协作叙事」，正文预览 2,575 字符。关闭后聊天就绪。只读回放检查点 313 层、730 条账本记录、30 条资产相关记录，父聊天 305 层、714 条账本记录，父聊天方案为原版。两份回放均通过，文件在回放前后相同。

**尚待验证**　按当前权限，正文、玩家意图和剧情审核三份固定模板合计从 50,757 缩短至 36,811 字符。返修、人物盘算和事实识别模板略长。未验证整轮 Token、费用、速度或多卡真实剧情质量。下一步在玩家正常发言后对照「最近请求」与运行监控，检查记忆、资产和面板。尚未测试实体手机或真实工作台提示词写入。未发布新版。

**界面 1.63.0**　[本局速览](docs/v2/TRIAL.md#本局速览)支持拖动标题和收起的小框，分别记忆相对位置。桌面和窄屏展开状态分别保存。关闭后从「更多」重新启用，圆箭头复位。按玩家账户显示余额，物品可展开说明、状态、归属和来源。「说明与状态」沿用 condition 字段，补写遵循预演确认流程。资产规则和服务端不变。

**自动化**　构建、类型检查、93 个文件的 818 项单元测试通过。6 种浏览器尺寸验证鼠标和触控拖动、四角边界、重新挂载、开关、收起、复位及多币种账户隔离。模拟手机可视区域缩小和转屏。工作台、监控与专项协作各 4 种尺寸，模拟存档验证编辑物品、确认和撤销。未用实体手机或真实软键盘测试。

**真实宿主**　已备份 1.62.0 前端，在本机 Edge 原检查点验证展开窗和小框拖动、复位、关闭和重开。已核对现金账户余额。打开原有物品的补充说明入口，确认选中正确物品，未提交。保留原先收起状态。存档 560 的 311 条消息、725 条账本、15 笔资产操作及父分支未变，仅保存校验标记刷新。未调用模型。下一步可由用户在常用手机浏览器检查输入法弹出和横屏拖动。

**界面 1.62.0**　修复资产分类与关系列表分页栏上方露出滚动内容，以及窄屏检查面板关闭键被遮挡。新增[本局速览](docs/v2/TRIAL.md#本局速览)，与检查面板并存。随身物品按持有人和最外层容器位置判断，在场人物只取最近选中回复实际生效的解读。仅使用本局状态与现有运行监控。切换对话时清空，收起时停止计时刷新。

**自动化**　类型检查、构建和 93 个文件的 818 项单元测试通过。世界线 9 种尺寸测试日期、详情和关系分页栏，输入栏和速览 6 种尺寸测试宽屏停靠、收起、窄屏抽屉、并行请求、失败与清空。工作台、运行监控、专项协作各 4 种尺寸。资产长列表和关系分页检查在改动前均能复现问题。

**真实宿主**　原检查点已重载并验证桌面右栏收起、展开、打开本局资产、滚动一屏和退出。剧情时间 18:48，两位同行者、随身 14 项、装备 3 项与存档一致。311 条消息、725 条账本、15 笔资产操作及父分支均未变化，存档 560，仅保存校验标记刷新。只更新本地前端，已备份 1.61.0，后端与绑定校验一致。未调用模型或用实体手机测试。下一次真实生成时可比对右栏并发数和监控的逐次请求。

**界面 1.61.0**　统一输入框工具栏、运行监控、记忆协作、工作台、资产、世界线、检查面板与设置的配色和按钮。输入框保留世界线、资产、AI 工作台、运行监控和更多。原来的「2.0 协作」移到「更多 → 记忆协作」。剧情显示当前阶段，返修会回到正文。上轮汇总按首次开始排列。监控可选当前优先、执行顺序或耗时最长，排序仅改变显示，步骤仍按原编号定位和导出。操作历史新增四类筛选。

**自动化**　类型检查、构建、818 项单测通过。四种浏览器尺寸检查输入栏、上一轮耗时、检查面板、并行提示、工作台、资产确认、专项检索和监控。世界线覆盖 9 种尺寸。新增 `tests/e2e/v2-composer.mjs`，使用示例包和模拟生成进度。

**真实宿主**　在原检查点验证主入口和更多菜单。使用已有的 9 步故障记录核对三种排序，默认第 8 步置顶，切换后编号仍与报告一致。已建档的资产页优先整理本轮。重开后存档 560、311 层消息、725 条账本、1 批 15 笔资产及父分支保持一致，保存校验标记正常刷新。仅安装前端，服务端与绑定未动。尚未验证实体手机和下一次真实剧情的动态进度，未代玩家调用模型。

**工作台 1.60.2**　玩家确认后存档从 559 升到 560。旧服务端缺少登记时同时装备的规则，遇到装备部位字段会暂停整批。用同一存档在回滚事务中复现旧版 0 条、新版 30 条。已备份并同步更新两端，保留原有绑定，重启本机 Luker。构建时为资产规则生成校验值。两端不匹配时提示同步更新，索引失败可以单独重试。确认区固定在明细下方，区分预演与最终确认，按实际资产操作计数，并拦截快速连点。

**真实宿主**　重新打开原检查点，23:33:12 的同步耗时 3013 毫秒，监控显示已核对 323 个非保密事件和 30 条资产与流水。数据库独立核实 14 件物品（含 3 件装备）、1 个账户和 15 笔流水，共 1 批。重开前后 311 层消息、725 条账本、资产日志和父分支一致，本局引擎元数据仅保存校验标记变化。没有代替玩家确认、撤销或发起模型查询。

**验证边界**　类型检查、构建、815 项单元测试通过。工作台、运行监控与专项协作的浏览器模拟在 320×568、390×844、844×390 和 1440×940 通过。长清单、双击保护、断网、重开及单独重试用模拟数据检查。未在真实聊天重复记账、制造故障或用实体手机验收。下一次由玩家按剧情需要发起新操作。

**工作台 1.60.1**　1.60.0 的 Flash 自动模式在真实查询中先收到结构化文字、再收到三次原生调用。工作台第二次只收到非结构化文本，无法确认具体是哪一层改写。新版自动模式全程使用 JSON，手动选择原生工具时专用 Flash 连接直接解析响应正文。首次建档使用专门的操作数组，逐笔校验后才能预演。不会自动重发。

**实测与界限**　类型检查、构建、813 项单测、四种尺寸的工作台浏览器模拟和现有存档的离线回放通过。已备份 1.60.0，在原酒馆中另开工作台会话，保留旧失败记录。按授权仅发起一次初始化，真实 Flash 请求 1 次，输入 4,116、输出 982，返回 1 批 15 笔提案。未预演或写入。存档仍为 559，311 层消息、725 条账本与备份一致，资产流水为零，父分支未变。多轮查询与手动原生模式仅在模拟测试中验证。

**工作台 1.60.0**　根据一次工具调用后无提案的故障记录，正文连接和连接配置在自动模式下改用结构化文字。旧日志只见三个工具调用，不能确定预设当时如何处理。无法识别的回复进入失败记录。新增[初始化、整理本轮和全面核对](docs/v2/TRIAL.md#本局资产)，分段定位状态栏、相关交易与既有台账。按聊天在浏览器本地保存会话和待确认提案，恢复后仍须预演。旧版本没有保存的问答无法恢复。沿用单次六次请求上限与逐批确认。没有改动全局预设或服务端。

**自动检查**　构建、类型检查、93 个文件共 811 项测试通过。工作台、运行监控、专项协作三套浏览器模拟测试覆盖 320、390、844、1440 像素。核对了关窗重开、刷新、会话切换与删除、存档变化后旧提案失效和模拟入账撤销。实际存档的断网内存回放中，首次请求含 #310 的状态栏、持有金和行囊，模拟两轮查询与一批两笔记账，撤销后原文和账本相同。

**已安装与待验**　通用包未绑定私人数据。已备份本机 1.59.0 并核对本地安装文件和容器内摘要一致。真实 Luker 页面已加载新按钮及会话入口，默认玩家的「初始化资产」问题预填后停在发送前。存档仍为 559，311 条消息和 725 条账本与备份一致，父分支不变，酒馆重开更新了保存标识。尚未调用真实工作台模型或写入用户资产，未在实体手机测试。本次仅在本机开发和安装。

**专项协作**　见[专项调用和补查边界](docs/v2/TRIAL.md#20-协作与数据库)。默认每轮额外模型请求至多 2 次，可选 4 次，同时最多发 2 次。共用 35 秒。公开事件按已选编号补查一次，合计最多 3 个起点、6 条直接前因，合并重复项并丢弃越界、过期和跨分支结果。没有自动付费重试。工作台遇到没有新内容的重复查阅会提前结束。正文、返修与审核共享已核对的本轮资产，取消固定 1,400 字符的截断。

**本次验证**　类型检查、构建、805 项单测和 3 套浏览器测试通过。覆盖 320、390、844 和 1440 像素，模拟模型验证四次调用的并发峰值为二、单次补查、手动停止及 35 秒超时。60 册库存汇总和完整列举均通过。PostgreSQL 回滚事务验证重复及越界限制、公开范围和四个独立分支。真实酒馆桌面和 390 像素视口已加载，版本 559 核对 323 个非保密事件。仅查库示例得到 6 条候选并优先派发约定和物品，场景受预算限制。监控确认模型请求为零。对照备份，311 层原文、725 条账本、父聊天均未变化，重开后仅保存校验标识刷新。未验证真实付费调用、生成质量、实际速度和实体手机。

**资产**　见[本局资产](docs/v2/TRIAL.md#本局资产)。登记、流转、容器、装备、交易、借贷和流水都经工作台预演、确认、撤销。存档持有按回复关联的原始批次，数据库独立重建现状。会话不自动新增付费请求。794 项单测通过，浏览器模拟覆盖 320、390、844 和 1440 像素及手动记账、余额不足、撤销和 AI 预填。真实数据库在回滚事务内验证分支隔离及切换回复时移除旧记录。完整存档的内存副本验证写入、重载、撤销和截断。

**真实酒馆**　桌面与 390 像素视口下打开了玩家资产。只预演后取消，资产与流水 0 条，未发送模型请求。版本 559 的 311 层消息、725 条账本和父聊天均与备份一致。重开后酒馆刷新了保存标识。真实付费提案、真实记账、实体手机和真实右滑仍待玩家试用。

**模型与分支兼容**　见[工作台和分支说明](docs/v2/TRIAL.md#ai-工作台)。工作台默认跟随当前正文连接，可选其他酒馆连接或专用 Flash。原生工具与兼容工具均只能查找、读取和提出字段级修改，确认与撤销仍由玩家操作。Luker 的 `public/scripts/bookmarks.js`、`public/script.js`、`public/scripts/st-context.js` 和 `public/scripts/openai.js` 已核对。右滑到临时空位会先发出带 `pendingGeneration` 的 `MESSAGE_SWIPED`，接管生成时等酒馆恢复选中项再重建前缀。派生副本按账户、存档来源和历史包校验，分开保存索引、浏览器监控和撤销副本。

**自动化和数据库**　类型、构建、787 项单元测试及监控和工作台两套浏览器测试通过。覆盖正文模型模拟调用、其他连接选择、工具边界、分支、改名、迁移、右滑与切回。使用存档内存副本从 311 层截到 301 层，账本从 725 条变为 707 条。真实 PostgreSQL 事务中验证四个独立范围，改写测试事件后旧词命中为零，拒绝跨范围查询。事务已回滚。

**本机验收**　已备份并安装对应的浏览器扩展与服务端插件，重启 Luker。实际 Checkpoint #1 显示 23 个连接选项，默认跟随正文，已核对 320 和 390 像素宽度。本地查库确认版本 559 的 323 个非保密事件，一次检索命中 66 条。与备份相比，消息、账本和父聊天一致。尚未在真实酒馆创建额外分支、保存新检查点、发起付费模型请求或右滑生成剧情。测试未覆盖实体手机。

## 工作台初版与先前检查点证据

**AI 工作台**　仅装入指定检查点的本地构建，详见[操作和撤销说明](docs/v2/TRIAL.md#ai-工作台)。工作台以本局存档为准，走原引擎重放、酒馆保存和读回校验。所有工作台提案都由玩家逐批确认。原作和共享世界书只能在本局覆盖。保留工作台接入前的本地构建与检查点备份，私人构建和资料不进仓库。

**实际酒馆**　已在 Edge 打开工作台，读到 311 层消息、725 条账本和 1,375 条世界书内容。桌面预演单项返修次数调整，出现「确认写入 1 项」后放弃。390×844 视口核对助手、编辑区和输入按钮，随后恢复桌面。打开工作台时已为版本 559。与更早的版本 558 相比，最后一层的插图标签和空白有变化，去除插图块和空白后文字相同，原引擎重算了最后 3 条账本。对照版本 559 的酒馆备份，预演后消息、账本和本局设置一致，父分支校验一致。未代发剧情、提交工作台改动或发出真实工作台模型请求。原引擎独立重算的实际费用未核实。

**工作台测试**　类型检查、构建、784 项单元测试、`tests/e2e/v2-monitor.mjs` 和 `tests/e2e/v2-workshop.mjs` 通过。四种浏览器尺寸模拟了查询、提案、确认、重开、撤销及丢弃。使用版本 559 在断网的内存副本中改一条记忆和一项设置，经模拟保存、读回、重新加载、撤销后账本和原文一致。未在用户存档执行真实写入、撤销和付费重读，未验实体手机。下一步由用户在工作台发起查询、核对提案并决定写入。

**运行监控**　已接入指定检查点的本地构建。入口和使用说明见[运行监控中心](docs/v2/TRIAL.md#运行监控中心)。原酒馆中两次仅查数据库耗时 210 和 242 毫秒，均命中 14 条、筛出 7 条。四步记录、刷新恢复、实际页面在 390 像素宽度的布局及预览已核对。最后一次预览未带出本页候选标题列表和试查问题。原有消息、账本、父分支未变。未代发剧情，未用付费模型。通用构建未启用检查点。

**自动化证据**　类型检查、构建及 777 项单元测试通过。`node tests/e2e/v2-monitor.mjs` 使用模拟数据，在 320×568、390×844、844×390 和 1440×940 核对进度、历史、异常定位、复制、拒绝复制后的手动预览和 TXT 下载。可按 `tests/e2e/v2-lab.mjs` 的方式设置 `PLAYWRIGHT_PATH`。尚未在实体手机、真实付费剧情回合中验证本版监控。

在已有 Luker 中加载仅匹配指定检查点的本地构建，见[试用说明](docs/v2/TRIAL.md)。第一次打开副本后分支编号独立，成功保存还会更新完整性标记，后者不能用作稳定身份。仅本地构建包含由文件名、会话、分支和历史包共同计算的摘要。普通构建不开启真实召回。运行时按专用标签读取密钥编号，使用原生服务端接口。

在真实检查点只做了一次双路检索。页面显示两次官方调用都成功，选中公开事件 3/10、个人记忆 2/2，用量共 1,252 Token，请求总耗时 0.39 秒，重叠 0.38 秒。原有消息逐条一致，父分支文件校验一致。打开副本触发 1.x 的正常分支登记和元数据保存。没有代发消息、调用真实正文或审核模型。以上结果只验证此次检索，不能推断整轮提速或节省费用。

**玩家首轮**　在接数据库之前，已核对玩家自己发送的 1 轮剧情。两路调用 0.41 秒、合计 1,672 Token，在正文提示中确认了补充记忆，原引擎保存成功。人物路出现了仅凭名字选出旧事的问题。

**数据库与精简**　新增 `server/canon-memory` 和 `src/v2/search-index.ts`。数据库只保存可重建的非保密事件索引，原酒馆记录仍是事实来源。接入后在原酒馆检查点只使用「仅查数据库」，核对成功。姓名单独出现时没有召回。重复的结账行为从 9 条候选筛成 4 条，明确追问旧事时仍能找到旧场景。跨账户、跨范围请求均被拒绝。保留原有全部消息与账本。未再次调用付费模型。

**本地对照**　最近 12 轮使用对应的历史前缀，按已存玩家引用和场景重建记忆包。正文共 471,528 → 418,533 字符，审核共 443,737 → 337,289 字符。审核用已存回复正文替代当时的临时审核输入，未重跑模型发现引用。两种包共 1,015 组，保留检索事件编号，规则使用的原始事实文本一致。字符变化不代表整轮 Token 降幅。768 项自动化测试通过。

人物仍使用普通记忆衰减参数。当前仅接入事件检索库，完整事务存储、自定义人物档案和自动查漏未完成。下一步核对用户下一轮正常发言的检索、精简统计与剧情表现，按用户要求不代发。

## 旧局离线测试入口

参见[试用说明](docs/v2/TRIAL.md)。新增的 `scripts/v2-import.mjs` 只读旧局与历史包，逐条核对实际选中回复，重放并比对账本。输出原生 `backup(World)`、独立查看页与核验清单。真实资料和启动器均保存在仓库外，不得加入 Git。用户已允许读取指定分支做本地转换，不允许由此推断可以改写原局、上传真实资料或发送给模型。

已在指定分支验证重放、临时 PostgreSQL 读回与重建、三个浏览器宽度下的检索和回查、错误校验值拒绝、试验入口选文件和离线使用。保留原始时间区间、开局来源与缺失前因，缺失证据不进入裁定。仅知情记录可以预览人物记忆，重要性与清晰度属于模拟。下一步用合成副本验证重新编辑、删除和切换选项后重算依赖，继续保持真实副本只读。

## 先前码头试验证据与限制（历史归档，非当前运行状态）

- **现有基础**　项目文件显示 1.57.2。已核对 1.x 的历史检索、消息版本和串行请求路径。已有探索性回放只提供设计依据，不能代替独立的 2.0 验收。
- **自动化**　类型、构建和全量 753 项单元测试通过，其中 26 项为 2.0 新增。PostgreSQL 15 隔离容器完成并发争写、确认重试、分支、索引重建、还原、保存失败和丢失回执演练。现阶段每版存完整快照，旧局只预检。
- **浏览器**　独立试验在 Chromium 的 320、390、1440 像素宽度验证无横向溢出，演练调整记忆、切换施救者、封印、恢复、刷新和脱敏报告。旧世界线独立脚本的 9 个尺寸通过。试验入口仅存在于开发版构建中。
- **模拟对照**　`node scripts/v2-compare.mjs` 固定每次延迟 25 毫秒，12 组成对试验。相同 5 次请求、959 个输入字符、相同对白。一次本机运行的中位耗时从 153.3 毫秒降至 123.5 毫秒，减少 19.5%。只反映模拟调度，不代表整轮提速或节约实际费用。
- **真实宿主与人工试用**　此前的码头试验只覆盖模拟数据。实际检查点的召回结果单独记录在上方，真实手机与人工剧情验收仍待进行。
- **未决项**　记忆参数、部署与模型预算、实测收益、向量检索必要性仍待评审或验证。旧局的部分知情信息可能缺乏证据，导入时保留未知。

## 下一道确认

后续补按回合产生新见闻、真实检索覆盖、独立分析适配器、正式宿主确认和成本核验。当前离线试验串起 P1.0 至 P1.4 的部分路径，没有关闭各阶段的完整验收。P1.5 仅做了模拟对照。

1.63.0 的源码、通用前端、服务端模板与安装指南一同维护在当时的私有开发分支。检查点使用本地定向构建，个人绑定不入库。已在干净的源码副本重新安装依赖、构建、检查类型，跑过单元测试和 6 种尺寸的速览测试。新增 `node tests/e2e/v2-memory-stack.mjs` 用虚构存档和真实 PostgreSQL 验证空库建表、读取、切换回复后同步、错误账户和规则版本拒绝，使用模拟路由。现用酒馆只读查库成功，未重启或改写存档。

若再次发现范围变化或确实无法推进，在这里记录当前步骤、可观察证据、已尝试的恢复及待解决问题。不要把模拟结果写成真实宿主或玩家已验收。
