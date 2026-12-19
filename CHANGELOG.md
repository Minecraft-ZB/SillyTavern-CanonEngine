# Changelog

## 1.104.0 — 2026-12-19

- **跨平台 PostgreSQL 后端升级（M23 · 摆脱 Docker Unix Socket 限制，支持 Windows/Linux 原生 PG 与自备云 PG，100% 向下兼容 Docker Luker）+ GitHub 门面文档全面焕新（前后端联合更新：`__CANON_ASSET_RULES__` 保持比特级不变，`__CANON_SERVER_RULES__` 纳入 `db-config.mjs` 升级至 20 文件新哈希 `eda9702a800e1a05...`；启用 `canon-memory` 服务端插件的用户需同步执行 `node scripts/build.mjs --server <仓库外绝对目录>` 并重启酒馆，无需删库或开新档）**：
  - **多模式安全连接解析与幂等 `ce` Schema 自动初始化（新建 [db-config.mjs](server/canon-memory/db-config.mjs)、[package.json](server/canon-memory/package.json)、[init-native.sql](server/canon-memory/init-native.sql)，更新 [index.mjs](server/canon-memory/index.mjs)、[sync.mjs](server/canon-memory/sync.mjs)、[jobs.mjs](server/canon-memory/jobs.mjs)）**：
    - 严格按优先级解析连接：① 专用环境变量 `CANON_MEMORY_DATABASE_URL` 或 `CANON_MEMORY_PG_HOST`/`PORT`/`USER`/`PASSWORD`/`DATABASE`/`SSL`/`SSL_REJECT_UNAUTHORIZED`（绝不劫持宿主机通用 `DATABASE_URL` / `PG*`）；② `scope.json` 可选非敏感 `db` 配置（检测到明文凭据温和警告且绝不回显）；③ 零配置 100% 回退原 Docker Unix Socket（`/run/canon-memory`），保障现有 Docker Luker 平滑零改动升级；
    - 完整解析云 PG `sslmode`（`disable`/`require`/`verify-ca`/`verify-full`/`no-verify`）与 `CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED`，适配 Neon / Supabase / 自建 TCP PG；`redactDbError()` 统一剥离连接串、密码、用户名、IP 与主机名，确保日志、报错与接口零凭据泄露；
    - 实现 WeakMap 竞态安全 `ensureSchema(pool)` 并覆盖 `/search`、`/atlas`、`/sync`、`/jobs` 全部 4 处建表入口：先只读查询 `pg_namespace` 确认 `ce` 是否存在（存在即跳过，保护 Docker `ce_index` 最小权限角色绝不触发 `42501` 权限报错），仅空库时执行 `CREATE SCHEMA IF NOT EXISTS ce` 并安全处理并发冲突码 `23505`/`42P06`。
  - **Windows 原版 SillyTavern 全链路兼容、只读自检 CLI 与前端轻量 `dbMode` 展示（更新 [index.mjs](server/canon-memory/index.mjs)、[job-models.mjs](server/canon-memory/job-models.mjs)、[build.mjs](scripts/build.mjs)、[checkpoint.ts](src/hosts/sillytavern/checkpoint.ts)，新建 [check-server-db.mjs](scripts/check-server-db.mjs)）**：
    - 新增跨平台 `normalizeForCompare` / `isWithinRoot` / `sameCanonicalPath` 解决 Windows 盘符大小写（`G:\` vs `g:\`）、尾斜杠与 NTFS 大小写差异误拒 `403`，同时严防 `..` 越界、前缀兄弟目录、跨盘与逃逸软链；统一 `ownerOf(req)` 兼容原版 ST 单用户 `default-user` 与多用户；
    - 强化 `job-models.mjs` 在非 Luker 原版 ST 下的优雅降级：`/capabilities`、`/verify`、`/search`、`/atlas`、`/sync` 全通运行，`/jobs` 干净返回 `501 host_unsupported` 不崩插件；
    - `/capabilities` 零额外查询补充脱敏字段 `dbMode: 'unix' | 'tcp' | 'tcp+ssl'`，前端 [checkpoint.ts](src/hosts/sillytavern/checkpoint.ts) 在 `#ce-recall` PostgreSQL 状态条轻度展示连接模式（严守单复选框 `=== 1`）；
    - 新增本地 100% 只读自检脚本 [check-server-db.mjs](scripts/check-server-db.mjs)（启动酒馆前一键验证连通性与 `ce` 权限，0 写库、0 打印敏感凭据），[build.mjs](scripts/build.mjs) 将 `server/canon-memory/db-config.mjs` 纳入 20 文件 `__CANON_SERVER_RULES__`。
  - **GitHub 门面文档全面重修与零隐私合成展示图（更新 [README.md](README.md)，新建 [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md) 与 5 张 `docs/images/*.png`）**：
    - [README.md](README.md) 瘦身为 167 行大白话门面：顶部清晰声明主力支持 Windows 原版 SillyTavern 与 Luker 端（纯前端即装即用、可选 PG 增强），涵盖 7 大核心能力速览、5 张离线合成零隐私高清实拍（`worldline-comparison.png`、`factions-overview.png`、`network-focus.png`、`living-world-pulses.png`、`recall-and-vector.png`）、3 分钟纯前端上手与 7 张 `ce.*` 防误删红线；
    - 新建 430 行 [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md)，大白话分步覆盖 Docker Luker、Windows 原生 PG、Linux 原生 PG 与自备云 PG 4 条部署路径、环境变量优先级表与报错排障对照。

## 1.103.0 — 2026-12-19

- **全协议工具调用解包（OpenAI / 原生 Gemini / 原生 Claude）+ 后台任务自定义前置预设 + PG 记忆协作解除 DeepSeek 硬绑定（M22 · 全题材通用 · 100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0`–`1.102.0` 比特级一致，0 触碰 `atlas-channel.ts` 与全部 19 个服务端真源文件，免重打 `--server`、免重启 Luker 容器、零 PG DDL、旧存档与旧设置 0 迁移）**：
  - **模块 A · 三协议流式/非流式工具调用解包与双路径后台 JSON 兜底（新建 [protocol-unpack.ts](src/hosts/sillytavern/protocol-unpack.ts)，更新 [st.ts](src/hosts/sillytavern/st.ts)）**：
    - 统一支持 OpenAI Chat `tool_calls[]` / 旧 `function_call` / Responses API `output[].type === 'function_call'`、Google Gemini 原生 `candidates[0].content.parts[].functionCall`（含 SSE、JSON 数组分块流、`thought: true` 剥离与 `usageMetadata`）、Anthropic Claude 原生 `content[].type === 'tool_use'`（含 SSE `content_block_delta`/`input_json_delta`、`thinking`/`redacted_thinking` 剥离与 `cache_read_input_tokens`）；
    - 根治 `sseToCompletion` 未校验方言即置 `seen = true` 导致非 OpenAI SSE 被静默折为空串的隐蔽缺陷，并以 `res.clone().text()` + `parseResponsePayload()` 抵御第三方 `Response.prototype.json` 劫持；保留 `st.ts` 原有 `sseToCompletion` 与 `toolCallReply` re-export 100% 向后兼容；
    - 正文草稿先剥行内 `<think>` 再判断是否为空（修复 `<think>`-only 正文 + `tool_calls` 掉空草稿），当宿主或第三方桥接脚本已提供可见正文时严格零重复解包，绝不破坏 `hasPromptEvidence` 与 `[CANON ENGINE CONTEXT`；草稿 tap 排除 `[CANON_ENGINE_TASK:` 防串台；
    - `StModel.complete()` 新增**双路径工具调用 JSON 兜底**（空/纯思考返回 **或** 非 HTTP/非网络 `No message generated` 异常且未中止时，通过局部作用域 `observeFetch` + 任务标签 + 末条消息首尾 80 字锚点零串台关联并解包，不注入随机数保护 KV 缓存）；针对全 24 份 Runtime Schema 唯一碰撞点（`combat.schema.json` 必填顶层 `"reasoning"`）按 `keepKeys` 精准保留，其余 23 类任务剔除思考键防破坏 JSON 校验。
  - **模块 B · 后台内部任务自定义前置预设与安全 ST `.json` 导入（新建 [task-preset.ts](src/hosts/sillytavern/task-preset.ts)、[task-preset-ui.ts](src/hosts/sillytavern/task-preset-ui.ts)，更新 [settings.ts](src/hosts/sillytavern/settings.ts)、[st.ts](src/hosts/sillytavern/st.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)、[index.ts](src/hosts/sillytavern/index.ts)、[style.css](style.css)）**：
    - 默认关闭且不写字段（旧用户请求比特级不变），仅存于本机 `extensionSettings.canonEngine`（绝不写入 `CampaignData` 聊天 JSONL、`exportBackup`、`.canon.json` 或 PG 同步表）；支持总开关 + 单一前置文本（上限 `12,000` 字、`> 4,000` 字温和提示）+ `全部 24 类后台任务` / `按 6 大任务分组选择`；
    - 在 `StModel.runTask()` `observePrompt` 与 `gen.raw` **之前**注入单 `system` 消息 `[CANON_ENGINE_TASK:*]\n` 之后（避开 `promptReadyLast` 洗除，重试零重复注入，WorldLoom `COMMON` + `SHAPE` 始终置底优先，正文草稿 0 污染）；
    - 零 `eval` / 零第三方预设硬编码的 ST `.json` 预设导入器（`<= 2 MiB`，拒绝世界书/角色卡/脚本/`.canon.json` 误传），自动忽略 `extensions`/`scripts`/`tools`/凭据/`marker: true`/`assistant` 预填与纯 JSON 配置块，尊重 `prompt_order`（优先 `character_id === 100001`），对 6 类通用结构风险标示徽标并默认取消勾选；保存与注入双层清洗脚本/EJS/宏/伪造标记并拦截凭据；
    - 设置页新增紧凑 `.canon-preset-row`（不重绘抢焦点，保持 `#canon-engine-status` 单按钮不变），弹出居中 `<dialog id="ce-task-preset">`（`.json` 勾选预审清单、实时字数、内联校验与两步内联 `role="alertdialog"` 清空重置、`Escape` 逐层关闭、0 原生弹窗，接入 `closeChatDialogs()`）。
  - **模块 C · PG 记忆协作解除 DeepSeek 硬绑定与诚实计费（更新 [live-recall.ts](src/hosts/sillytavern/live-recall.ts)、[monitor-model.ts](src/hosts/sillytavern/monitor-model.ts)、[checkpoint.ts](src/hosts/sillytavern/checkpoint.ts)、[style.css](style.css)）**：
    - 复用服务端白名单键 `connection` 存 `'profile:<id>'`（0 改 `sync.mjs`，老 DeepSeek 密钥 100% 兼容免迁移，顺手修复 `leaveCheckpoint()` 重置 `connection`）；无 DeepSeek 密钥也可直接选用酒馆任意 Connection Manager 连接配置（无锁双路并行 `sendRequest`、`maxTokens: 1024`、`extractData: false`、`includePreset: false`、解包 `err.cause` 保留 `401/429/5xx`）；
    - `picks()` 升级先剥思考块（原始上限 `32,768`）、剥围栏与括号平衡提取 JSON 并回退模块 A 三协议工具解包；非 DeepSeek 连接如实展示连接显示名、三协议真实 Token 与「费用未知（按所选连接计费）」/「费用未返回」（绝不套用 DeepSeek 单价）；已删除配置明确报错停发绝不静默改道；
    - `#ce-recall` 升级为双 `<optgroup>` 分组下拉（异步 `secrets/read` 仅刷新 DeepSeek 组，严守单复选框 `=== 1` 零回归），同步修复桌面端 `#ce-recall` 双列栅格对称排布与亮色主题警示横幅对比度，全部 M22 样式保持 0 `#hex` / 0 `rgb()`。

## 1.102.0 — 2026-12-19

- **离线 0 费用 GraphRAG 势力社区聚簇 & 宏观格局卡（M21 · Offline Zero-Cost Community Clustering & Faction Overview · 全题材通用 · 100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0`–`1.101.0` 比特级一致，免重打 `--server`、免重启 Luker 容器、零 PG DDL、旧存档 0 迁移、0 额外 LLM 费用）**：
  - **纯确定性离线签权社区聚簇、敌对硬隔离与 8 重防剧透密封（新建 [community-graph.ts](src/core/runtime/community-graph.ts)，更新 [views.ts](src/core/runtime/views.ts)、[core/index.ts](src/core/index.ts)）**：
    - 在 [views.ts](src/core/runtime/views.ts) 新增保留规范实体 `Id` 的 `visibleOrgMemberships()`（完整对齐 `gate_*`/`privateCommits`/`playerVisible` 门控并投影至 `playerIdentityId`，彻底避免同名实体碰撞）；
    - 实现零 `Math.random()`、零 DOM、经 `../hostility` 调用 `grudgesNow` 的两阶段签权 Louvain + Leiden 风格连通性 BFS 精炼（typed array 无内层 `Map` 分配），融合可见关系、组织同圈与共现权重；引入超大组织 `S > 24` 防团炸护栏（仅星形核心加权与已有显式正边增幅，杜绝 $O(S^2)$ 团炸）与死敌/仇恨硬隔离（负向边清零同组织与共现正向权重，绝不把死敌强揉进同一阵营，而是提炼为跨圈 `conflict` 冲突桥）；920 节点 / 2,340 边大图冷算 **14.3–22.2 ms**（`< 50 ms` 目标），配套 12 槽 `O(1)` 复合指纹 LRU 缓存（热命中 **0.018 ms**，不依赖遗漏关系/仇恨的 `stateHash`）；
    - 物理分轨密封 8 项防剧透与 M15 隔离红线：绝不跨 `identity_links` 合并节点或将未揭露 `same_body`/`linked_mind` 变为盲玩聚簇边/跨圈桥（含与无保密马甲的盲玩产出比特级一致）；`grudgesNow()` 显式传 `visibleLinks` 且仇恨严格挂在 `(g.holder, g.target || player)` 绝不跨未揭露马甲合并；盲玩不吸纳未出场原作角色、不抄原作简介、匿名事件绝不按 `o.actors` 归圈、活世界零参与聚簇且近况锚点仅取已解锁 `publicOpen`/非穿帮 `circleScoped` 文本（严禁读 `secretTruth`/原始 `entityIds`/`orgIds`）；盲玩社区名/桥文案/锚点与宏观简报出口均过 `leaksSecretIdentity` 复查，含玩家社区在无主导组织时自动优先可见非玩家枢纽或中性「你所在圈子」命名。
  - **6 门控 `<= 320` 字宏观势力简报注入与精准审稿回显同步（更新 [context.ts](src/core/runtime/context.ts)、[engine.ts](src/core/runtime/engine.ts)）**：
    - `EngineSettings.factionBriefContext` 默认 `true`（零存档迁移），新增 `engine.factionOverview()` 与 `engine.packFactions()` 只读查询；
    - 仅当开启开关、非私密/非跳过、存在 `>= 2` 盲玩社区且当前场景跨越有桥多社区或触及未在 `RELATIONSHIPS` 明说的活跃冲突桥时，在 `optional[]` 尾部注入 `<= 320` 字宏观简报（与 `RELATIONSHIPS` 共用 `relationSectionPairKeys()` 精确去重并与 `worldRumors` 按 `pulseId` 去重；日常回合 0 噪音、不破坏 `required[]` 缓存前缀、绝不触发 `capacity` 报错）；
    - `Packet.includedMacroFactionBrief` 仅在实际通过 `budgetChars` 写入正文包时才赋值，`reviewCandidate()`（含离屏与返修重拼路径）仅在正文包实际包含该简报时才向 `review` 回显只读背景，绝不把被截断丢弃的内容误喂给审稿器。
  - **世界线「势力格局」子视图、网图双向聚焦与双宿主接线（更新 [network.ts](src/core/ui/network.ts)、[graph.ts](src/core/ui/graph.ts)、[i18n.ts](src/core/ui/i18n.ts)、[style.css](style.css)、[ui.ts](src/hosts/sillytavern/ui.ts)、[app.ts](src/hosts/web/app.ts)）**：
    - 严格维持世界线 7 个顶栏页签（`320×568` 中/英单行零溢出）与 7 参 `GraphPanel` 构造；在「关系」页签接入 `关系网 | 势力格局 | 列表` 三档切换（`factionsView` 仅会话态，不覆写 `table` 偏好；未挂载 `getCommunities` 时 100% 保持既有旧表现）；
    - 「势力格局」双列/单列卡片展示社区色标、`含你` 徽章、组织与关系倾向胶囊、可点开 `.cg-detail` 并支持「在关系网中定位此人」的核心枢纽、红虚冲突/绿实盟友跨圈桥（超过 4 条折叠）、动态近况锚点、未归圈折叠区、盲玩防搜索探测过滤与空态一键「开启叠加原作基础关系」引导；
    - 关系网图新增默认关闭的「按社区着色」（保持 M10/M15 布局与 HTML 比特级一致，8 色深浅调色板避开 M15 琥珀金与兰紫）；点击格局卡「在网图中聚焦此社区」自动切回网图、开启着色并在分页时切全量防裁切、居中框选 `viewBox`、悬停离开恢复聚焦、展示防遮挡 `.cn-comm-pill` 胶囊且 `Escape` 优先清聚焦不误关世界线；同步接入酒馆端与 Web 端 `getCommunities` 及设置面板「宏观势力格局简报（0 费用）」一键开关（`#canon-engine-status` 单按钮保持不变）。

## 1.101.0 — 2026-12-19

- **硅基流动（付费优先）等 OpenAI 兼容向量异步混合召回（M20 · Async Semantic Vector Hybrid Recall · 全题材通用 · 100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0`–`1.100.0` 比特级一致，免重打 `--server`、免重启 Luker 容器、零 PG DDL，通吃原版 SillyTavern 与 Luker，默认关闭零打扰）**：
  - **纯前端直连客户端、本机独立密钥与 `pk-` 全链路脱敏（新建 [vector-config.ts](src/hosts/sillytavern/vector-config.ts)、[vector-client.ts](src/hosts/sillytavern/vector-client.ts)，更新 [diagnostics.ts](src/core/runtime/diagnostics.ts)、[settings.ts](src/hosts/sillytavern/settings.ts)）**：
    - 采用浏览器直连 `/v1/embeddings`（`mode: 'cors'`、`credentials: 'omit'`、`cache: 'no-store'`，空密钥不发 `Authorization`），内置 6 项付费稳态优先预设（硅基流动 `Qwen/Qwen3-Embedding-8B` 1024 维推荐、`Qwen/Qwen3-Embedding-4B` 1024 维、`Pro/BAAI/bge-m3` 省略 `dimensions`、`BAAI/bge-m3` 免费通道限速提示、本地 Ollama、OpenAI/自定义兼容接口；文案绝不宣称第三方“永久免费”）；
    - 实现 `Qwen3-Embedding` 不对称 Query 规范（仅单次查询附加 `Instruct:` 前缀，历史文档入库与连通探测一律保持纯净文本）、分模型相似度阈值校准（`Qwen3`/`text-embedding-3` `0.39`、`bge-m3` `0.45`）与 `dimensions` 条件省略（不支持或未填时绝不传参防 HTTP 400）；
    - API 密钥完全放行 `pk-`/`sk-`/任意非空令牌，**仅存于当前浏览器独立 `localStorage` 命名空间 `canon-embed-secret.v1.<owner>`**（物理脱离 `sync-store` 的 `canon-panel.v1.*`、`extensionSettings`、`CampaignData` 存档 JSONL、`.canon.json` 与 PostgreSQL）；在 [diagnostics.ts](src/core/runtime/diagnostics.ts) 补齐 `\bpk[-_][a-z0-9_-]{12,}\b` 脱敏（保留 `PK_A` 等短词），并附主动 HTTPS→HTTP 混合内容与 CORS/`OLLAMA_ORIGINS=*`/401/429 精准报错引导。
  - **后置异步增量索引与独立 IndexedDB `Int8` 防 `NaN` 量化缓存（新建 [vector-store.ts](src/hosts/sillytavern/vector-store.ts)、[vector-recall.ts](src/hosts/sillytavern/vector-recall.ts)，更新 [host.ts](src/core/runtime/host.ts)、[engine.ts](src/core/runtime/engine.ts)、[index.ts](src/hosts/sillytavern/index.ts)）**：
    - 独立 IndexedDB `canon-semantic-vectors-v1`（与 `canon-world-studio-v1` 完全隔离，不可用或满盘时优雅降级为有界内存 LRU），主键严格采用内容寻址 `sha256(normalizedText)|endpointKey|model|actualDim`（脱离易变楼层号，删楼/翻页/编辑/切分支 0 脏数据且跨分支复用）；
    - 采用单位向量对称 `Int8Array` + 单 `float32 scale` 量化（1,028 B/条、4× 压缩、8,000 条惰性 LRU 上限、4× 展开内积扫描将得分钳位至 `[-1, 1]`），并在归一化前严检有限数与 `norm > 1e-12` 拒绝 `NaN`/零向量污染；
    - 回合 `commit` 落盘后经 `HostPort.onTurnCommitted` 触发非阻塞异步微批（1–3 条/回合，绝不向 `runOperation` 抛错），与手动「补建本局语义索引」共用 `inflightHashes` 在途去重，支持小批量限速、进度条、断点保留与 `chatId` / `branchId` 变化立即 `AbortController` 中止；打开开关 0 自动冷启动补算。
  - **严格「先防剧透过滤、再向量排序」与双模式 RRF 混合召回（新建 [vector-whitelist.ts](src/core/runtime/vector-whitelist.ts)，更新 [core/index.ts](src/core/index.ts)、[live-recall.ts](src/hosts/sillytavern/live-recall.ts)、[checkpoint.ts](src/hosts/sillytavern/checkpoint.ts)）**：
    - 绝不全表扫描 IDB：每轮先按实时回放态 `WorldIndex` 与活世界状态执行 5 道防剧透闸门（排除全部 `secret` 含玩家知情项、双重检查父记录可见性、`restricted` 仅放行显式玩家 `knower_ids` 且禁匿名、匿名不拼 `o.actors`、双端 M15 `leaksSecretIdentity` 扫除；风闻仅放行 `publicOpen` 与非表身份穿帮的已解锁 `circleScoped`，严禁 `secretTruth` 与全部熟人 `PersonalAgenda`），再仅对合法集合算余弦相似度；
    - **模式 1（独立轻量，无 PG 原版 ST 与未开协作均可用）**：2.5s 硬超时静默 fail-open，自动剔除 `excludeOccurrenceIds` 与 `excludePulseIds`（杜绝重复注入同条风闻），Top 2–4 条 `<= 1,100` 字安全注入；
    - **模式 2（PG + DeepSeek 协作增强）**：与 PG `lookup()` 并行执行，打通 `live-recall.ts:planLanes` 4 处纯词法早筛门并以 RRF（`k = 60`）融合零重合词远古伏笔与风闻，同时保持 `perActor` 100% 物理隔离；保持 `occurrenceCatalogue` 同步不变。
  - **极简零噪点配置弹窗、双通道监控遥测与全端暗/亮适配（新建 [vector-recall-ui.ts](src/hosts/sillytavern/vector-recall-ui.ts)，更新 [ui.ts](src/hosts/sillytavern/ui.ts)、[monitor-model.ts](src/hosts/sillytavern/monitor-model.ts)、[monitor-ui.ts](src/hosts/sillytavern/monitor-ui.ts)、[style.css](style.css)）**：
    - 新增居中模态 `<dialog id="ce-vector-recall">`（总开关默认关闭折叠 0 请求、6 预设、密码显隐与清除、显式「测试连通」、手动「补建本局语义索引」进度条与取消、两步内联 `role="alertdialog"`「清空本地向量缓存」、最近遥测卡，0 原生弹窗）；
    - 提供设置页 `.canon-vec-row`、Hub 偏好栏与 `#ce-recall` 跨链按钮（重构为显式 `data-rc` 且严格维持单复选框）3 处无 PG / 有 PG 全通入口；PG ON 遥测接入 `#ce-monitor`（Tab 0 & Tab 2）与 `#ce-recall`，PG OFF 接入 `.canon-timing` 非按钮 `<span>`（严守 `#canon-engine-status` 单按钮与 `.canon-time-row b` 契约），全视口覆盖暗/亮 `1440×900` / `390×844` / `320×568` 零溢出。

## 1.100.0 — 2026-12-19

- **多世界观档案槽位（World Profile）+ 动态世界书基线差分热增量同步 + 防串台恢复 + EJS 静态引用与通用分组（M19 · 全题材通用 · 100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0`–`1.99.0` 比特级一致，免重打 `--server`、免重启 Luker 容器、零 PG DDL、普通单世界卡零打扰、旧缓存与旧 SQL 资料零迁移）**：
  - **单卡多世界观 / MOD 档案槽位隔离与跨端同步（新建 [world-profiles.ts](src/hosts/sillytavern/world-profiles.ts)，更新 [settings.ts](src/hosts/sillytavern/settings.ts)、[types.ts](src/core/runtime/types.ts)、[atlas-source.ts](src/hosts/sillytavern/atlas-source.ts)、[card-map.ts](src/hosts/sillytavern/card-map.ts)、[atlas-aliases.ts](src/hosts/sillytavern/atlas-aliases.ts)、[atlas-sync.ts](src/hosts/sillytavern/atlas-sync.ts)、[card-ui.ts](src/hosts/sillytavern/card-ui.ts)、[engine.ts](src/core/runtime/engine.ts)）**：
    - 默认档严格保持 `effectiveCardKey === baseCardKey`（老缓存、SQL 与变量桥接 100% 同键零迁移）；非默认档派生不可变 64-hex 键 `sha256(baseCardKey + '/profile/' + profileId)`（重命名仅改显示名、零迁移），零改动直接复用现有服务端 `ce.world_atlas` / `ce.sync_part` / `ce.atlas_job` 且各世界观的 `409 atlas_downgrade` 判定天然隔离；
    - 统一归口 [card-map.ts](src/hosts/sillytavern/card-map.ts) `mappingKey()` 至 `effectiveCardKey`，彻底隔离不同世界观的 `cardBridges`（变量桥接配置）；
    - 档案注册表主存 `extensionSettings.canonEngine.worldProfiles[baseCardKey]`（纯同步零延迟，原版 ST 无 PG 亦生效），并安全镜像至 `baseCardKey` 空间 PG `focus.worldProfiles`，按不可变 `profile.id` 执行并集合并（同 `id` 取较新 `updatedAt`，绝不静默冲掉本地新建档案），带严格字段白名单、凭据正则过滤与 16 KB 体积封顶；
    - `CampaignData` 新增可选 `worldProfileId`：已绑定聊天切回时严格认 `campaign.worldProfileId || 'default'`（绝不随 `lastSelectedId` 乱飘），新设备缺注册表亦可确定性还原 64-hex Key 并一键补录；删除永禁默认档、拦截已绑定聊天与运行/暂停中 PG 任务，且绝不删除 PG 已付费资料；单世界默认卡在 Hub / 体检 / 桥接中心 / 状态栏保持 0 额外噪音。
  - **世界书基线快照、0 费用差分、幽灵清退与一键热增量同步（新建 [world-baseline.ts](src/core/runtime/world-baseline.ts)，更新 [engine.ts](src/core/runtime/engine.ts)、[workshop.ts](src/hosts/sillytavern/workshop.ts)、[atlas-ui.ts](src/hosts/sillytavern/atlas-ui.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)）**：
    - 在 `CampaignData.worldBaseline` 与 `CardPeriodState.worldBaseline` 双处落盘轻量基线快照（记录全量启/停条目与内容哈希，标题截断 `<= 80` 字、超 1,000 条自动省略单条冗余 `unitHashes`、凭据脱敏、1.5 MiB 硬封顶），实现 0 费用差分（`新增/新开启`、`内容修改`、`停用/移除`、`未变` 及整本卸载 `missingBooks`）；
    - 修复 [workshop.ts](src/hosts/sillytavern/workshop.ts) 既有 `sqlSync` 硬编码 `includeDisabled: true` 悄悄复活停用条目幽灵的 BUG，改为严格遵循档案/基线开关；
    - 一键增量同步仅对 `addedOrEnabled ∪ modified` 未命中缓存的差量单元计费解析（纯停用/删除或缓存命中 0 费用），为已确认 `modified` 条目显式绕过 `possibleRevisions()` / `heldBack()` 假暂停，从 `focus.pins` 与新世界包中彻底清退旧幽灵（底层保留 `cache.<oldHash>` 供重开 MOD 0 费用秒命中，严守不删 `line.*`），全新 `atlasDraft` 编译后经 `applyPackUpdate` 无损热更新本局（[ui.ts](src/hosts/sillytavern/ui.ts) 更新向导同步展示实体/关系增减预览）。
  - **多存档「防串台保镖（`>= 45%`）」+ 先备份后写回 + 体检零回归与开局防呆（[lore-manager.ts](src/hosts/sillytavern/lore-manager.ts)、[checkup-ui.ts](src/hosts/sillytavern/checkup-ui.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)、[guide.ts](src/hosts/sillytavern/guide.ts)、[style.css](style.css)）**：
    - 当 `baselineActiveCount >= 6 && changeRatio >= 0.45 && disabledOrRemoved >= max(5, ceil(0.35 * active))` 时触发防串台预警（纯新增或原地改文案不误报），提供内联 3 选 1（零原生弹窗）：一键恢复本局世界书开关 / 新建或切换独立档案 / 确认大改继续同步；
    - [lore-manager.ts](src/hosts/sillytavern/lore-manager.ts) 的 `applySourceBookToggles()` 新增 `beforeSave` 钩子，确保在序列化原始 JSON 备份之后、改动条目与 `saveWorldInfo()` 之前完成备份下载（备份失败真正 **0 写入中止**）；`computeBaselineRestorePlan()` 严格跳过基线原本 `enabled: false` 的条目与未记录 UID，绝不复活原书无关停用项；
    - `#ce-checkup` 无基线时严格保留原 6 卡与 `'全部 6 项体检已通过'` 零回归；存在基线时顶部条件挂载跨列全宽第 7 项 `worldbook_drift` 卡片（顺带统一 `#ce-checkup` 亮色主题 `--ce-*` 对比度）；多世界卡在绑定向导与新手引导给出温和防呆提醒，单世界卡完全隐藏。
  - **0-`eval` 静态 EJS 引用扫描 & 5 级通用标题分组（新建 [atlas-ejs-refs.ts](src/hosts/sillytavern/atlas-ejs-refs.ts)、[atlas-groups.ts](src/hosts/sillytavern/atlas-groups.ts)，更新 [atlas-source.ts](src/hosts/sillytavern/atlas-source.ts)、[atlas-ui.ts](src/hosts/sillytavern/atlas-ui.ts)、[style.css](style.css)）**：
    - 在 `preprocess()` 之前用 O(n) 注释/字符串感知词法扫描识别 `getwi` / `getWorldInfo` / `getLore` / `getLorebookEntries` / `{{getwi::...}}`（含开场白/系统提示词 `seedTexts` 只读入口、有界传递深度 `<= 3` 防环与动态表达式温和提醒）；两遍 `scanBooks()` 确保普通启用条目哈希、顺序与 `refs[0]` 比特级不变，支持默认关闭的「包含脚本引用的停用条目」开关、「仅选脚本引用」与溯源徽标；
    - 零作品硬编码的 5 级通用标题分组（前置括号 → 层级分隔符 → 后置括号 → 公共前缀 `>= 3` → 其他条目，中/日/英通用），单世界/少分组自动隐藏不撑高首屏，支持分组芯片一键勾选/取消且不改动缓存哈希，全视口覆盖 `1440×900` 暗/亮、`390×844` 与 `320×568` 零溢出。

## 1.99.0 — 2026-12-19

- **日历对照「双侧均衡分布 + Focus+Context 局部手风琴展开」+ 风闻（Living World）8 项体验精修（100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0`–`1.98.0` 比特级一致，免重打 `--server`、免重启 Luker 容器、零 PG DDL、0 模型调用新增）**：
  - **日历对照 3 档横轴均衡与时段聚合卡（新建 [comparison-balance.ts](src/core/ui/comparison-balance.ts)，更新 [comparison.ts](src/core/ui/comparison.ts)、[graph.ts](src/core/ui/graph.ts)、[i18n.ts](src/core/ui/i18n.ts)、[style.css](style.css)）**：
    - 日历对照工具栏（仅 `calendar` 模式显示，记住会话选择）新增 3 档横轴均衡切换：**`双线联合`**（`Union`，保持既有并集轴向后兼容）、**`原作均衡`**（`Canon balanced`，仅按原作时间点均衡铺开，彻底消除本局密集区撑出的黑洞）、**`本局均衡`**（`Play balanced`，仅按本局时间点均衡铺开，彻底消除远期原作撑出的黑洞，外侧单点对数哨兵消除远古事件负 X 越界）；
    - 压缩侧自动执行确定性区间聚合：`<= 4` 条事件照常绘制小卡，`>= 5` 条合并为堆叠式虚线**「时段聚合卡」**（展示 `[原作 / 本局] · N 件`、时间范围、`paired` 优先前 2 条预览与 `展开 ▸`，彻底杜绝 241 条本局或 1,428 条远期原作摞出竖向摩天大楼；搜索命中自动跳过聚合，永不藏匿匹配项）；
    - **Focus+Context 局部手风琴展开与聚合明细搜索**：点击均衡主轴事件 `E` 或直接单击聚合卡，将对应压缩区间 `[winLo, winHi]`（涵盖全部 `paired` 对应与同格聚合块）临时并入共享横轴断点，仅局部展开该区段、其余年代维持压缩；上下轨底层渲染半透明高亮展开带，中间标尺绘制自动避让日期刻度与分隔手柄的胶囊 **`已局部展开 · N 件 [收起 ×]`** 并平滑居中视野；单击聚合卡同步在右侧打开可实时搜索、点击跳转且不收起展开区的明细清单（附一键「切到原作均衡 / 本局均衡查看全部」）；支持切换点击另一事件自动收起旧区、`[收起 ×]`、空白画布、`Esc`（优先收起展开区而不误关世界线）及切换模式 4 种收起路径；同步修复亮色主题高亮对应标题对比度与 `320×568` 矮窄屏 2 行紧凑排布。
  - **风闻（Living World）8 项实机体验精修（[living-world.ts](src/core/runtime/living-world.ts)、[prompts.ts](src/core/runtime/prompts.ts)、[engine.ts](src/core/runtime/engine.ts)、[graph.ts](src/core/ui/graph.ts)、[i18n.ts](src/core/ui/i18n.ts)、[app.ts](src/hosts/web/app.ts)、[style.css](style.css)）**：
    - ① **确定性错落过去时间戳**：新增纯确定性 SHA-256 `staggeredPulseTick()`（零 `Math.random()`、零 `node:crypto`），在 `[max(startTick, lastTick), targetTick]`（首拍回看 360 分钟）内严格钳位并保持 `advance`/`resolve` 单调非递减，同批风闻自然错落且重载/翻页 100% 一致；
    - ② **去主角中心化 + 严禁复述或变相派活**：强化轨道 1 聚焦世界他处独立运转，仅在玩家过往行动产生公共后果时偶发 ≤1 条间接涟漪，严禁复述当场刚聊剧情或借“神秘贵客/外客”变相给主角派任务；
    - ③ **修复组织内部便笺 `contact_ids` 越权门路**：提示词界定 `contact_ids` 仅限口头闲谈与熟人自愿分享；代码层新增 `ORG_INTERNAL_DOC_RE` 护栏，对内部便笺/通告/文件/机密备忘仅凭 `contactIds` 放行时自动改绑为 `pulse.orgIds`（无明确归属组织则丢弃该越权 `circle_scoped` 并保留 `secret_truth`）；
    - ④ **合理有效期展示 + 已关注防半路刷没**：提示词引导填写 2–7 天等合理 `expires_time` 并禁半路作废/离屏截胡；代码层拦截模型对 `followed` 且未撞 M17 屏蔽话题、未过明确截止/预告时刻的脉搏发出的无故 `expire`；卡面清晰展示 `.cg-pulse-expiry`（`有效至 MM-DD HH:mm（今日内有效 / 剩约 X 天）`，无期限自动省略）；
    - ⑤ **Discord 式点击防剧透遮罩**：全局开启「剧透」后，风闻 `幕后真相` 与熟人 `私密打算` 默认呈模糊防剧透遮罩（`点击查看幕后真相` / `点击查看私密打算`），点击或键盘 `Enter`/`Space` 单独揭开与再遮住（会话记忆、关闭剧透自动清空）；玩家已在剧情中查明（`discoveredByPlayer === true`）默认直接明文展示；
    - ⑥ **补挂卡片 0 费用「忽略」按钮**：正式接入 `dismissPulse`（0 原生弹窗、0 模型调用），盲玩态即刻隐藏且不再注入 GM 背景，并同步更新 Worldline / Hub / 悬浮速览未读数；
    - ⑦ **修复剧透态「全部标为已读」误标静默暗线**：`markPulseRead('all')` 严格只按 `livingWorldView(false)` 标记当前盲玩可见风闻，不提前污染未解锁静默暗线与圈层风声；
    - ⑧ **视觉去重与全题材现代媒介补完**：移除剧透态卡面与标题重复的灰色 `topicLabel` 标签（保留空标题回退），并补入现代都市/职场/校园媒介示例（`company memo, industry news, campus forum, neighborhood notice`）。

## 1.98.0 — 2026-12-19

- **双轨活世界引擎（M18 · Living World Engine · 备忘 E · 全题材通用；100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0`/`1.97.0` 比特级一致，免重打 `--server`、免重启 Luker、零 PG DDL、旧存档 `stateHash` 零漂移）**：
  - **轨道 1 · 世界脉搏三层信息可达性隔离与 `public_open` 防全知三重锁（[living-world.ts](src/core/runtime/living-world.ts)、[living-world.schema.json](schemas/runtime/living-world.schema.json)、[prompts.ts](src/core/runtime/prompts.ts)）**：并行维护 3–5 条世界暗线（`brewing` → `foreshadowed` → `escalating` → `resolved` / `archived`，自然归档腾位），媒介名严格由当前世界观自适应生成（零单一题材硬编码）；代码层确定性强制隔离 3 层内容——① `secret_truth`（幕后真相层，盲玩 100% 物理拦截且 0 隐藏计数防元剧透）；② `circle_scoped`（圈层风声层，通过 `computePlayerAccess()` 从 `playedProfile`/`orgsOf`/实访地盘/真实人脉确定性判定门路并附明确来源徽标，严禁扩向保密马甲或已亡联系人，且对仅凭保密马甲解锁的风声加 `covertToActiveGuise` 防表身份场景穿帮）；③ `public_open`（大众媒介层，允许留空 `null`，新增必填 `public_basis` 公开依据 + 未曝光地下黑幕口吻拦截 + M15 保密身份双名/揭露词扫除三重锁，任意未过即强置 `public_open = null` 并保留真相层与合法圈层）。
  - **轨道 2 · 活跃熟人 4 行意图卡与休眠熟人懒补全（[living-world.ts](src/core/runtime/living-world.ts)、[engine.ts](src/core/runtime/engine.ts)、[model.ts](src/core/runtime/model.ts)、[normalize.ts](src/core/runtime/normalize.ts)）**：自动挑选 3–5 位近期高频且当前不在场的熟人（按 M15 `mindClusterOf` 合并单脑盘算、`bodyClusterOf` 严防同身双地分身），与轨道 1 打包在单次轻量分析模型调用（`living_world` 任务，复用廉价分析连接并接入费用监控）内推进；其余休眠熟人平时 0 调用 0 费用，阔别 ≥ 24 剧情小时且重返场景或被玩家明确提及时触发按需懒补全（每轮上限 2 人，带确定性缓存键防翻页/重生成重复扣费）；落盘前执行 6 道确定性过滤（实体存亡、`HARD` 锚点禁剧透防违背、M17 `BINDING` 屏蔽话题与 `avoidedScopes` 隔离、M15 同身与保密防漏、`public_open` 三重锁、生命周期上限）。
  - **分支安全可回溯日志、提交期原子落盘与纯前端内存动态解锁召回（[types.ts](src/core/runtime/types.ts)、[engine.ts](src/core/runtime/engine.ts)、[context.ts](src/core/runtime/context.ts)、[live-recall.ts](src/hosts/sillytavern/live-recall.ts)、[checkpoint.ts](src/hosts/sillytavern/checkpoint.ts)）**：采用独立分支安全日志 `CampaignData.livingWorld`（共用唯一 `basisHashForAnchor()` 对齐锚点楼层 `stateHashes`，`runOperation` 预演化/懒补全仅在 `commit()` 成功时落盘持久化，取消/失败 0 脏批次；同用户消息右滑复用防重复计费，编辑/删楼自动回滚，全分支无条件裁剪）；支持 `auto`（默认，跨 ≥ 12 剧情小时/跨日/跳时触发，日常几分钟连聊 0 费用 0 延迟）/ `manual` / `off` 3 档节奏，`nsfwMode` 开启时全局静音；GM 仅注入 ≤2 条通过可达性校验的「可选背景（非指令）」风闻与本场熟人近况（同步向 `planMinds` 传递议程，并向 `review === true` 审稿包透传只读 `livingWorldBackground` 防止 GM 自然提及风闻被误判 `unsupported`）；`live-recall.ts` 与 `checkpoint.ts` 接入纯前端内存风闻动态召回，支持玩家日后入组织/结交人脉后即时解锁既有活跃/归档 `circle_scoped` 线索。
  - **世界线「风闻」独立页签、双端提示与 M17 停靠联动（[graph.ts](src/core/ui/graph.ts)、[i18n.ts](src/core/ui/i18n.ts)、[leap.ts](src/core/runtime/leap.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)、[overview.ts](src/hosts/sillytavern/overview.ts)、[workshop-data.ts](src/hosts/sillytavern/workshop-data.ts)、[app.ts](src/hosts/web/app.ts)、[style.css](style.css)）**：世界线新增 7 页签布局中的「风闻 / `Pulse`」页（`320px` 中英文 7 页签单行零溢出），盲玩态仅展示可见风闻与有合法公开近况（`publicSummary`）的极简「熟人近况」（0 隐藏计数，完整 4 行议程、`privatePlan`、`休眠追平` 与静默暗线严格锁在「剧透」开关后），提供 0 费用模式切换/关注/标为已读、显式「立即演化一拍」（0 原生弹窗）以及「⏩ 跳到预告时刻围观」（先关闭世界线再打开自定义标题的 `openLeapDialog` 预填且绝不自动发送）；合法公开预告自动接入 M17 `suggestNextDock()`；Hub 与悬浮速览窗按需展示新风闻直达入口（0 未读或 NSFW 占 0px，`#canon-engine-status` 按钮数不变），设置面板与 AI 工作台同步支持默认/本局活世界模式校验。

## 1.97.0 — 2026-12-19

- **长局防焦躁与导演控场套件（M17 · 备忘 F · 全题材通用 · 0 额外模型调用；100% 纯前端更新，`__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__` 均与 `1.96.0` 比特级一致，免重打 `--server`、免重启 Luker 容器、无需开新档）**：
  - **模块 1 · 话题级防牛皮糖屏蔽（[integration.ts](src/core/runtime/integration.ts)、[side-lines.ts](src/core/runtime/side-lines.ts)、[types.ts](src/core/domain/types.ts)、[engine.ts](src/core/runtime/engine.ts)、[inspector.ts](src/core/ui/inspector.ts)）**：玩家在角色内明确强硬回绝（`strong_dismissal`）或对同一话题/支线/联络事由二次拒绝（`repeat_rejection`）时，自动升级为话题级 `BINDING` 屏蔽并跨传话人/跨渠道/跨支线同步拦截，绝不误杀普通寒暄、玩家主动重提（`reopened`）或既有因果的必然世界后果；检查面板「参与意愿」升级为 3 段式（置顶「已屏蔽话题（强制生效）」卡片 + 触发原因徽标 + 盲玩防剧透掩码 + 0 费用本地一键「解除屏蔽 / 允许重提」与「降为建议」，`manualAnchorMessageId()` + `{ allowModel: false }` 杜绝离/在线误触发计费调用），同步打通总览横幅、Hub 计数跳转与「接触」跨徽标。
  - **模块 2 · 中日繁简引号保真 + 时间段防丢与单向校准（[util.ts](src/core/domain/util.ts)、[scenetime.ts](src/core/runtime/scenetime.ts)、[replay.ts](src/core/runtime/replay.ts)、[card-map.ts](src/hosts/sillytavern/card-map.ts)）**：升级 `quoteInText()` / 新增 `foldQuoteText()` 与 `quoteIndexInText()`，在严守反幻觉红线前提下增加两级确定性规范化匹配（统一中/日/英引号、全半角标点、CJK 空白与正统繁简/日文新字体字形映射，并按精确 UTF-16 `origIdx[]` 稳定保持多条 `time_evidence` 的 `pos` 相对顺序）；`scenetime.ts` 新增 `HH:MM - HH:MM`（含全角/波浪线/跨午夜与 12 小时制）起止时段与日语/繁简时长表达（`十数秒`/`小一時間`/`半時間`/`N日間`/`刻钟`/`时辰`），并以统一 `floor` + `jumpTo` 单向校准根治跨月自然语言跳时后的次轮时钟倒流；`card-map.ts` 兼容日语星期与时段读取。
  - **模块 3 · 3 档导演叙事节奏 + 0 费用「⏩ 推进到下一件有事发生」防元剧透停靠 + 审核减噪与 1 次巧合止损（[pacing.ts](src/core/runtime/pacing.ts)、[prompts.ts](src/core/runtime/prompts.ts)、[prompt-policy.ts](src/core/runtime/prompt-policy.ts)、[voice.ts](src/core/runtime/voice.ts)、[leap.ts](src/core/runtime/leap.ts)、[gate.ts](src/core/runtime/gate.ts)、[hostility/review.ts](src/core/hostility/review.ts)、[engine.ts](src/core/runtime/engine.ts)、[prompt-ui.ts](src/hosts/sillytavern/prompt-ui.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)、[overview.ts](src/hosts/sillytavern/overview.ts)、[workshop-data.ts](src/hosts/sillytavern/workshop-data.ts)、[style.css](style.css)）**：
    - **3 档叙事节奏**：新增 `slow` 细腻慢镜 / `episodic` 剧集节奏（默认推荐）/ `chapter` 章节推进，注入 `legacy`/`guided`/`character` 全部 3 种提示词模式与 `replyLengthNote`，在非战斗场景为 `episodic`/`chapter` 放行无后果日常惯性（绝不替玩家代做关键决定），同步放宽无标注时长上限（`20 / 45 / 120` 分钟）；在提示词管理中心（保持仅存提示词不改存档的字节不变性）、Hub、悬浮速览窗与设置面板联动切换且不改变 `#canon-engine-status` 按钮数量。
    - **0 费用按事件自动停靠**：新增纯本地 `suggestNextDock()` 与 `engine.nextDock(spoilers)`——盲玩下将原作事件与待到期仇恨合并为中性「下一处剧情活跃时段」严防元剧透，仅对玩家已知约定/进行中支线展示具体名目，60 分钟过近自动跳过，风平浪静日自动推算 `08:00/12:00/18:00/次日 08:00`，接入时间跳跃弹窗（一键填入 `{{time_leap:...}}` 并完整保留手动选择）与悬浮速览 `.co-quick-bar`。
    - **审核减噪与 1 次巧合止损**：`gate.ts` 与 `hostility/review.ts` 将非致命轻微瑕疵（小幅时间漂移、未知 `pack_event_id`、已完备 delta 缺 `hc`、合成/对白 `coverageGaps`、`wrong_address`、`character_caricature`、杂项 `time`/`pacing`/`format`/`style`/`tone`、无引文空泛 `agency`、随机环境 `danger`、偶遇 `present` 漏检与宽松边界）降级为非阻塞 `warning`；`recognition`（认知隔离）、非截止日 `required` 联络与到期仇恨保持首轮（`attempt === 0`）纠偏 1 次、次轮放行防卡死；`engine.ts` `reviewCandidate` 与离屏二次 `runGate` 双入口参数 100% 对齐。
  - **模块 4 · 镜头聚光灯上限 + 柔化 `CAST_RULE` + 盲玩自然登场（[context.ts](src/core/runtime/context.ts)、[pacing.ts](src/core/runtime/pacing.ts)）**：柔化 `CAST_RULE` 与 `AT THE EVENT UNDER WAY`，保留人物客观在场事实并优先排序当前互动对象，明确单场焦点互动上限 2–4 位、其余退为背景群像，新配角首次入镜附外观/身份锚点、多人同行先由 1 位代表报姓名。

## 1.96.0 — 2026-12-19

- **`[InitVar]` 初始变量 0 费用白名单提炼 + 复杂资产流转补完（M16 · 全题材通用 · 0 额外模型调用；更新 `assets.ts` 双规则哈希 `__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__`，Luker 服务端插件需 `--server` 重打并重启，无需改 PG 表结构/删库/开新档/重跑旧世界书缓存）**：
  - **模块 B：`[InitVar]` 纯本地 0 费用白名单提炼与开局资产导入（[atlas-initvar.ts](src/hosts/sillytavern/atlas-initvar.ts)、[atlas-source.ts](src/hosts/sillytavern/atlas-source.ts)、[lore-manager.ts](src/hosts/sillytavern/lore-manager.ts)、[atlas-ui.ts](src/hosts/sillytavern/atlas-ui.ts)）**：
    - 新建零 `eval` / 零 `new Function` 纯解析与清洗模块 `atlas-initvar.ts`：全部使用 `Object.create(null)` 防原型污染，四级确定性解析（严格 JSON → 字符串感知去注释/尾逗号/无引号中文键的宽松 JSON → 有界 YAML 缩进子集并拒绝 `&anchor`/`*alias` 炸弹 → 扁平 `stat_data` 兜底），自动解包 MVU `[值, 注释]` 元组，严格剥离 `$meta`/`$schema`/`template`/`strictSet`/`required`/`zod`/`updateRule` 等 MVU 元数据、脚本/更新标签/EJS/宏指令/凭据密钥与提示词注入，并设严格原文/深度/节点上限。
    - **去向 1（世界书静态设定提炼，0 破坏普通缓存哈希）**：`atlas-source.ts` 与 `atlas-ui.ts` 提供默认关闭的 `#at-extract-initvar` 开关；勾选后定向放行停用 `[InitVar]` 条目、与正文混合的条目拆分为独立 `Unit`（`initVar: true`）且沿用标准哈希兼容服务端 `job-plan.mjs:26`，普通世界书分段哈希 100% 不变；`atlas-ui.ts` 新增 `InitVar 提炼` 筛选、徽标、统计提示与编辑器说明；`lore-manager.ts` 的 `MVU_PROTECT_RE` 补齐 `<\s*\/?\s*initvar\b` 保护防止被一键静默屏蔽。
    - **去向 2（开局初始资产 0 费用导入预演）**：按目标人物作用域精准嗅探开局账户（`open`）、物品/装备（`register`，自动避开装备槽冲突）与外部初始债务（`borrow` + `mode: 'existing'` + 自动按最终勾选项重算 `@<opIndex>`），严格遵守未绑定玩家不串写 NPC/地点、对齐 `CardBridge` `authority(bridge)` 锁定与 `visibleLedger` 去重，走既有 24 条上限与 450ms 确认/撤销闭环。
  - **模块 C：复杂资产流转补完——暂扣/待收（`holds`）+ 外部借入（`borrow`）/借出（`loan`）与纯文本条款（[assets.ts](src/core/runtime/assets.ts)、[card-bridge.ts](src/core/runtime/card-bridge.ts)、[workshop-data.ts](src/hosts/sillytavern/workshop-data.ts)、[workshop-assets.ts](src/hosts/sillytavern/workshop-assets.ts)、[workshop-ai.ts](src/hosts/sillytavern/workshop-ai.ts)）**：
    - 扩充至 23 项纯确定性资产动作（`money()` 严格仅接受正数）：新增资金暂扣 `hold_money`（`hm*`，立即扣余额防双花）、物品暂扣 `hold_item`（`hi*`，同步纳入 `register` 唯一编号占用检查）、签收成交 `settle_hold`（默认沿用并锁定预填接收方）、拒收退回 `cancel_hold`（资金原路退回，物品优先安全合堆或在原堆叠已变动/入箱时按原属性独立重建不丢物）、外部借入 `borrow`（单钱包 + 外部债权人，与借出 `loan` 彻底分离防歧义）与减免核销 `forgive`（仅减待还不动余额）；`loan`/`borrow` 支持 `mode: 'disburse' | 'existing'`、同批账户引用 `@<opIndex>` 与纯文本条款 `terms`（`<= 200` 字，拒绝自动复利脚本）；导出共享 `debtParties()` 消除全仓库对外部借贷的非空强断言。
    - 批回放与上下文加固：`assetState()` 回放前深拷贝 `holds`（含 `known`）与 `debts`（含 `external`）确保异常回滚 100% 干净；`assetRows()` 纳入 `holds`（旧档无 `holds` 时比特级不变）；`assetContext()` 扩充金融/暂扣触发词并注入 `open` 暂扣与 `terms`（保持 `note` 不入上下文）；`card-bridge.ts` 按 `i*`/`hi*` vs `hm*` 精准分域并补齐 `sourceId → player` 投影（严守 M15 保密马甲独立隔离）；AI 工作台资料表、检索词与指令同步支持全部新动作。
  - **多端零负担交互与 320px/390px 适配（[asset-ui.ts](src/hosts/sillytavern/asset-ui.ts)、[asset-style.ts](src/hosts/sillytavern/asset-style.ts)、[workshop.ts](src/hosts/sillytavern/workshop.ts)、[overview.ts](src/hosts/sillytavern/overview.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)、[style.css](style.css)）**：
    - 本局资产保留原 5-Tab 结构，在顶部条件折叠展示待收/暂扣卡片（1 键签收 + 内联拒收退回，0 原生弹窗）；右栏 3 态切换明确区分「双方账户借出 / 借出给外部 / 向外部借入」+ 200 字条款实时计数；仅在有可导入字段时展示 `[InitVar]` 0 费用导入面板（2 列复选网格 + `CardBridge` 锁定条）；`workshop.ts` 的 `previewAsset` 扩展支持多条批量预演、`sqlSync` 透传 `includeInitVar: true`；浮动速览 HUD 新增条件显隐的「待收/暂扣」与折叠「借贷条款」区（空态/桥接接管时 0 占位，直达对应面板）。

## 1.95.0 — 2026-12-18

- **多身份表里隔离 + 神念分身连线（M15 · Identity Links，全题材通用 · 0 额外运行时模型调用；`__CANON_SERVER_RULES__` 扩展为 19 个源码真源文件，Luker 服务端插件需 `--server` 重打并重启，无需改 PG 表结构/重建索引/开新档）**：
  - **统一领域真相层与双层传递聚簇（[identity-links.ts](src/core/domain/identity-links.ts)、[canon-pack.schema.json](schemas/canon-pack.schema.json)、[evaluate.schema.json](schemas/runtime/evaluate.schema.json)、[types.ts](src/core/domain/types.ts)、[pack.ts](src/core/domain/pack.ts)、[reducer.ts](src/core/domain/reducer.ts)、[world-query.ts](src/core/domain/world-query.ts)、[canonical-entities.ts](src/core/runtime/canonical-entities.ts)、[player-identity.ts](src/core/runtime/player-identity.ts)、[replay.ts](src/core/runtime/replay.ts)）**：在 `CanonPack`（`identity_links`，采用 `people: [Id, Id]`、`mode: same_body | linked_mind`、`secrecy: secret | restricted | public`、`knower_ids`、可选 `note`/`source_refs`）与运行时 `WorldState`（`RecordKind: 'identity_link'`、`LedgerRecord.identityLinks`）引入结构化身份连线，保持两个独立 `person` 节点不合并（明确排除独立意识普通分身）；采用「思维簇（`same_body ∪ linked_mind`）+ 身体簇（仅 `same_body`）+ 单边保密连通」语义，`CanonicalIndex` 与 `PlayerIndex` 统一投影连线且严防 `rt.entity.*` 或 `playerByName` 误吞玩家/NPC 马甲；无运行时连线变动时 `stateHash` 零漂移。
  - **盲玩零负担双渠道自动发现与服务端校验（[atlas-aliases.ts](src/hosts/sillytavern/atlas-aliases.ts)、[atlas-alias-ai.ts](src/hosts/sillytavern/atlas-alias-ai.ts)、[atlas-pipeline.ts](src/hosts/sillytavern/atlas-pipeline.ts)、[atlas-channel.ts](src/hosts/sillytavern/atlas-channel.ts)、[atlas-pack.ts](src/hosts/sillytavern/atlas-pack.ts)、[world-draft.ts](src/hosts/sillytavern/world-draft.ts)、[workshop.ts](src/hosts/sillytavern/workshop.ts)、[sync.mjs](server/canon-memory/sync.mjs)、[jobs.mjs](server/canon-memory/jobs.mjs)、[index.mjs](server/canon-memory/index.mjs)、[scripts/build.mjs](scripts/build.mjs)）**：升级 `atlas-alias-ai.ts` 为 5 分类（将原 `secret_guise` 正式转为 `same_body` 连线并新增 `linked_mind`，兼容旧词、两遍防误合并、纯计数无剧透摘要）；`atlas-pipeline.ts`/`atlas-channel.ts`/`jobs.mjs` 以 0 额外调用在 `person` 节点顺带提取可选显式 `identityLinks`（保持 `BLOCK_SCHEMA_VERSION = 2`）；`atlas-aliases.ts` 将 `rejectedIdentityLinks` 与 `dismissed` 拆开并落地直接/传递防合并与规范名重映射；`atlas-pack.ts` 按手动 > AI > 原包 > 源头优先级打包并施以「绝不凭空新建实体」存在性闸门、`u.gate` 隔离与别名防泄底；`scripts/build.mjs` 将 `schemas/canon-pack.schema.json`、`src/core/domain/pack.ts`、`src/core/domain/identity-links.ts` 纳入 `__CANON_SERVER_RULES__`（16 → 19 个源码真源文件，新哈希 `a0c5de95611410e4...`）。
  - **4 大运行时闭环与战斗/敌对/私有记忆联动（[gate.ts](src/core/runtime/gate.ts)、[engine.ts](src/core/runtime/engine.ts)、[context.ts](src/core/runtime/context.ts)、[prompts.ts](src/core/runtime/prompts.ts)、[adjudicator.ts](src/core/runtime/adjudicator.ts)、`src/core/combat/*`、`src/core/hostility/*`、[live-recall.ts](src/hosts/sillytavern/live-recall.ts)、[checkpoint.ts](src/hosts/sillytavern/checkpoint.ts)）**：`gate.ts` 落地 `same_body` 3 道物理互斥硬闸门（精准豁免对话提及、闪回、远程渠道误标、换装掉马与幻象替身）、引文+反未核实传闻动态掉马/建链与 `NameBinding` 防污染；`planMinds` 按思维簇单脑聚簇并跳过玩家簇；`context.ts` 注入 `IDENTITY LINKS & SECRECY` 与 `same_body` 身体状态联动提醒；`adjudicator.ts` 离屏 `kept` 扩展 `sameBodyPeers`；战斗动态联动同身伤势并共享敌方能力认知；敌对 `Grudge` 新增可选 `target?: Id` 且 `grudgesNow()` 按 `${g.holder}|${g.target || ''}` 分别追踪（平民和解不覆写马甲仇恨、`hostileDue` 同身在场顺延防死锁）；`live-recall.ts` 解除 `secret` 一刀切但严格仅放行 `perActor` 通道，在开启 PG 索引时仍支持未入库 `secret` 本地词法召回并带内部共享防泄底前缀同步至同脑搭档（0 第三方 NPC 泄漏、匿名发件人隔离），`checkpoint.ts` 非剧透模式下对私密/共享召回标题打码。
  - **12 项非剧透防泄底密封、专属关系网视觉与解析中心折叠管理（[views.ts](src/core/runtime/views.ts)、[relationship-map.ts](src/core/runtime/relationship-map.ts)、[network.ts](src/core/ui/network.ts)、[graph.ts](src/core/ui/graph.ts)、[timeline.ts](src/core/ui/timeline.ts)、[i18n.ts](src/core/ui/i18n.ts)、[atlas-ui.ts](src/hosts/sillytavern/atlas-ui.ts)、[ui.ts](src/hosts/sillytavern/ui.ts)、[app.ts](src/hosts/web/app.ts)、[style.css](style.css)）**：补齐 `views.ts:playerVisible`、`graph.ts:currentGraph`、`relationship-map.ts:sharedRecords`、`engine.ts:inspector(false)` 与 `ui.ts`/`web/app.ts` `spoilers` 透传等 4 处既有防剧透缺口；未知情私密连线在非剧透模式下 100% 隐身、零隐藏计数泄底且图谱布局比特级一致；可见连线在人物关系网以暖琥珀金双轨点划线（`表里同身`）与兰紫珠串柔光（`神念同体`）沿平行二阶贝塞尔弧线与表面关系清晰共存，兼顾暗/亮双主题与移动端堆叠卡片；解析中心「整理重名与别名」弹层新增默认闭合的「防剧透折叠」身份连线管理区支持行内编辑、手动增删与一键撤销 AI 识别连线。

## 1.94.0 — 2026-12-18

- **信息来源渠道区分 + 唤醒知情边界（全题材通用 · 0 额外模型调用；含 `search-index.ts` 索引扩展，Luker 服务端插件需 `--server` 重打并重启，PG 索引自动重建无需删库）**：
  - **轻量通用渠道与可信度结构（[types.ts](src/core/domain/types.ts)、[util.ts](src/core/domain/util.ts)、[evaluate.schema.json](schemas/runtime/evaluate.schema.json)）**：`Occurrence` 新增 4 个可选字段 `channel`（`in_person` / `direct_message` / `group_channel` / `public_media`，普通面对面省略）、`channelNote`（≤24 字载体短名，如 `飞讯私聊` / `论坛匿名帖` / `传音玉简`）、`anonymous?: true` 与 `unverified?: true`；评估 Schema 宽容 `null` 并保留 `SHAPE` 自动枚举展开；`breaksSceneBox` / `segmentSceneChain` 禁止跨渠道或跨 `visibility.mode` 事件混并进同一场景盒。
  - **唤醒 `visibility` / `knowers`、收紧 `present` 物理在场与防传闻变事实（[prompts.ts](src/core/runtime/prompts.ts)、[gate.ts](src/core/runtime/gate.ts)）**：`GM_INTEGRATION_RULES`、`PROMPTS.evaluate` 与 `PROMPTS.mind` 明确区分面对面亲历、1v1 私聊、封闭群聊与公开媒体传闻；`present` 彻底移除远程文字与实时语音/视频通话（改由 `scene_entities`/`actors` 正常驱动关系与角色盘算，杜绝远程对象瞬移到现场）；`gate.ts` 确定性将 `direct_message`/`group_channel` 自动收窄为 `restricted`、兜底补齐 `knower_ids`（匿名私聊严禁泄出隐藏发件人但必保玩家本人作为收/发件人在知情名单内，`secret` 仅兜底 `actors` 不牵连受害者），并在程序侧拦截 `unverified: true` 附带的 `transitions` 与 `pack_event_id` 杜绝网帖谣言改写客观世界状态。
  - **全链路索引、记忆协作渠道标签与非剧透防泄底（[search-index.ts](src/v2/search-index.ts)、[live-recall.ts](src/hosts/sillytavern/live-recall.ts)、[world-query.ts](src/core/domain/world-query.ts)、[context.ts](src/core/runtime/context.ts)、[views.ts](src/core/runtime/views.ts)、[player-identity.ts](src/core/runtime/player-identity.ts)、[scripts/build.mjs](scripts/build.mjs)）**：`searchRows` 直接索引渠道/匿名/未核实与 `channelNote`（保留既有 SQL 数组下标，并纳入 `__CANON_SERVER_RULES__`）；`live-recall.ts` 候选行与最终摘录附带紧凑渠道标签（如 `[飞讯私聊]`、`[论坛热帖·匿名·未核实]`），且 `restricted` 严格只进知情者本尊 `perActor` 通道绝不漏给无关第三方；`context.ts` 保护远程/匿名/未核实记录不被折成纯标题并在 `KNOWLEDGE BOUNDARIES` 覆盖 `restricted`/`secret`/远程/`unverified` 及 `public_media + anonymous`；清理 `player-identity.ts` 历史绕路使既有 `knower_ids` 里的 `sourceId` 直接投影为 `playerId`；`views.ts` 放行玩家已知的 `restricted` 私聊新角色进入非剧透名录，同时隐藏 NPC 间私聊/秘密及匿名发帖人真身。
  - **世界线轻展示、非剧透匿名防护与 `v2` 只读兼容（[graph.ts](src/core/ui/graph.ts)、[i18n.ts](src/core/ui/i18n.ts)、[style.css](style.css)、[src/v2/contracts.ts](src/v2/contracts.ts)、[src/v2/import-v1.ts](src/v2/import-v1.ts)、[src/v2/viewer.ts](src/v2/viewer.ts)）**：零新增主菜单大窗，仅对非默认事件在时间轴列表、事件详情与因果图副标题显示轻量标签（`私聊`/`群聊`/`媒体`/`匿名`/`未核实`/`限知`/`秘密`）与 `来源渠道：`/`知情范围：`；未开剧透时 `sceneRefs` 与 `epistemicDetailLines` 同步屏蔽匿名事件发件人，防止搜索或详情页泄底；`v2` 导出与查看器透传并展示渠道/匿名/未核实芯片。

## 1.93.0 — 2026-12-18

- **实体别名归并与去重治理 · 第二层（源头提取公开 `aliases`、打包期 4 条件自动归并闸门与服务端结构校验，需重打 `--server` 并重启 Luker）**：
  - **源头提取公开 `aliases` 与三道卫生护栏（零额外模型调用、旧缓存零强制重跑）**：[atlas-pipeline.ts](src/hosts/sillytavern/atlas-pipeline.ts) 为 `Item` 新增纯可选字段 `aliases?: string[]`（仅 `person`/`org`/`place` 生效，单条 `<= 40` 字、最多 8 条，经 `isUnsafePackAlias`、占位词/裸职务、共享句级保密身份判定 `isAliasSecretGuised`、防凭据/控制字符及去重清洗）；`BLOCK_SCHEMA_VERSION` 维持 `2`，`ENRICH_FIELDS` 与 [server/canon-memory/jobs.mjs](server/canon-memory/jobs.mjs) 增量补全同步补入 `aliases`；在提取车道、`instructions`、`audit` 与 [atlas-channel.ts](src/hosts/sillytavern/atlas-channel.ts) Tool Schema 写入三道源头护栏：① `aliases` 仅限原文明确公开的全名/简称/代号/外号（严禁写入保密表里身份、变身马甲或卧底双身份）；② `person.name` 必须为纯人物名（禁把设定分段小标题拆成独立人物）；③ `relation.people` 必须为两个不同真实人物（禁混入组织/阵营/地点）。
  - **打包期 4 条件源头自动归并安全闸门与主名方向修正**：[atlas-aliases.ts](src/hosts/sillytavern/atlas-aliases.ts) 新增 `computeSourceAutoAliases()` 并接入 [atlas-pack.ts](src/hosts/sillytavern/atlas-pack.ts)，仅在同时满足「全书同类型唯一归属且非泛称/非保密身份」「同 `kind` 实体 `B` 名称匹配」「原始缓存无直接 `relation(A, B)`」「未入 `dismissed` 黑名单且不覆盖用户/AI 显式 `merges`」4 个硬条件时自动归并 `B → A`（条件锁定与虚构/梦境条目不参与、双向互指确定性破环），冲突项自动交由第一层人工/AI 复核而不进入 0 费用自动合并；新增 `isAnnotatedHeadingName` / `preferCanonicalDirection`，干净人名默认优于带长括号/主题后缀的分段标题。
  - **核对编辑器保真、第一层可拆回与服务端 `sync.mjs` 补强**：[atlas-ui.ts](src/hosts/sillytavern/atlas-ui.ts) 新增 `renderAliasesField` 与 `withPreservedItemMeta`，仅在有 `aliases` 时紧凑展示并允许编辑/清空（旧缓存零占位、改其他字段不丢失），并在「整理重名与别名」弹层以 `源头自动` 绿标展示当前生效的源头自动归并且支持一键「拆回并忽略」；[server/canon-memory/sync.mjs](server/canon-memory/sync.mjs) 为 `focus.aliases` 补齐严格结构、长度、标签、512 KiB 体积与凭据校验（兼容缺省 `aliases` 老客户端）；[scripts/build.mjs](scripts/build.mjs) 将 `src/core/domain/entity-id.ts` 纳入 `__CANON_SERVER_RULES__` 哈希校验。

## 1.92.1 — 2026-12-18

- **人物重名与别名治理（纯前端更新、免重启酒馆，服务端规则哈希与 1.92.0 完全一致）**：
  - **0 费用本地扫描与一键合并高置信项**：新增 [atlas-aliases.ts](src/hosts/sillytavern/atlas-aliases.ts)，仅聚焦扫描 `person` 实体（自动过滤纯 `org`/`place` 误入项），支持主语简介显式代号匹配、严格左右词边界与归属动词护栏（防斜杠多人列举、长括号子串、组织动词与同阵营同事误报），并对 900+ 人物大卡做前置索引与弹窗签名缓存（交互响应 `< 250ms`）；疑似候选区提供 **「一键合并高置信项（N 组 · 0 费用）」**，自动跳过含直接关系/亲属警告或保密表里身份词的配对。
  - **AI 一键自动整理全卡重名与代号**：新增 [atlas-alias-ai.ts](src/hosts/sillytavern/atlas-alias-ai.ts) 并在 [workshop-model.ts](src/hosts/sillytavern/workshop-model.ts) 补齐 `atlas_alias` 纯 JSON 通道；紧凑打包全卡人物（`人名 | 精简简介 ≤80 字 | 关系前 5 位`，覆盖异字代号与称号），发送前在内联确认卡展示实际模型、人物总数、预估请求次数与费用粗估（绝不静默扣费，支持 `AbortController` 随时取消）；按 `merge` / `secret_guise` / `distinct` / `unsure` 严格四分类裁决，程序侧强制校验人名防捏造、保护已有手动规则与手动忽略、拦截无显式别名铁证的直接关系自动合并、自动将含保密词的误判降级为 `secret_guise` 隔离，并提供 `AI 自动` 徽标与 **「一键撤销全部 AI 合并」**（只撤 `auto: true`，完整保留手动规则）。
  - **可逆卡片级存储与全链路打包归并**：规则经 `updateCardPeriodState()` 安全 read-merge-write 写入 `periods:` 并支持 PostgreSQL 跨设备同步（同级 `focus` / `size` 零覆写，首次写同步失败自动清理回滚，内置凭据与标签拦截）；[atlas-pack.ts](src/hosts/sillytavern/atlas-pack.ts) 覆盖全部 3 处 `atlasDraft()` 入口，共享唯一实体 ID 公式 [entity-id.ts](src/core/domain/entity-id.ts)，打包期归并实体 `aliases`（自动过滤泛称/短别名与重名称呼以通过 `validatePackText`）、重映射并去重事件 `entity_ids`/`location_ids`/`sandbox.hints.knowers`，保留 `event.id` 稳定不漂移，自动剔除自环关系并合并阶段二 `views`/`address`/`together` 与多阶段演进；世界线「角色」「关系」页新增 **`合并重名人物 ↗`** 快捷直达。
  - **旧存档无损读时投影与玩家身份迁移**：新增 [canonical-entities.ts](src/core/runtime/canonical-entities.ts)（`projectCanonicalEntities`、`CanonicalIndex` 完整转发旧 ID 查询、`resolveUpdatedPlayerIdentity`），在不篡改原始账本、`interpretations` 与 `stateHash` 的前提下，将旧包合并掉的旧 ID 与空壳期临时 `rt.entity.*` 无损投影至新规范实体，按时间合并 `facts`、保留私密 `knower_ids`、激活旧局「叠加已出场角色的原作基础关系」，并在 `applyPackUpdate` 时自动迁移有效 `playerIdentity` 绑定。

## 1.92.0 — 2026-12-18

- **世界线「两线对照 → 因果图」顺位因果流、0 费用本地推测与空轨自适应**：
  - **2D 顺位因果流与智能默认视图**：新增 [comparison-order-flow.ts](src/core/ui/comparison-order-flow.ts)，当角色卡启用原作顺位且固定日期极少（`主线幕数 >= 5 && 上轨日历节点 <= 3`）时默认首选「顺位因果流」（传统多日期卡仍保持「日历对照」），顶部提供 `[顺位因果流]` / `[日历对照]` 一键切换；仅展开主线 2D 多行因果网（至多 3 行紧凑画布，支持 500+ 幕视口裁剪），隐藏重复的 6 格顺位窄条并将「跳到第 N 幕 / 回到下一幕 / 定位对应 ›」收敛至上轨紧凑标题栏；长跨度跨幕因果边默认弱化并在悬停/选中端点时沿外缘走廊高亮；上下轨独立横轴拖动缩放且点击配对卡片双向平滑居中高亮；顺带修好单看「原作（含剧透）→ 因果图」空画布问题，并修复移动端 `<svg>` 触控单指拖动因 `lostpointercapture` 冒泡首帧中断的隐患。
  - **0 费用「含本地推测」开关**：纯内存会话态勾选框，利用本机只读推测算法在两线对照上以冷灰蓝虚线卡片 +「本地推测」角标展示旧局初步上下对照，绝不写入存档、不推进顺位、不生成或污染因果边与顺位指引。
  - **日历对照空轨自适应收窄与直达引导**：切到日历对照且顺位卡上轨稀疏时自动收窄空白高度（不覆盖用户手工拖拽记忆），并提供人话说明与一键直达「切到顺位因果流 / 开启本地推测 / 去总览核对剧情 ›」。
- **人物关系网全景聚簇、已出场原作基础叠加、演变历程与空状态引导（阶段一）**：
  - **「显示全部（全景关系网）」与通用连通聚簇布局**：默认保持轻量分页（桌面 24 / 中屏 16 / 手机 8），工具栏新增 `[分页 (N)]` / `[显示全部 (共 M 条)]` 切换；彻底替换 `n > 140` 随机扁平方格，落地纯按图连通性与度数自动成团的 BFS 连通分量 + 枢纽社区 + 螺旋包络 + 3×3 空间哈希防重叠布局（零作品/阵营硬编码，220 节点/320 边 `< 100ms`）；大图背景连线弱化至 `0.16`，鼠标悬停或点击节点时以 Obsidian 式高亮邻接角色与连线并压暗无关背景至 `0.05`，搜索或点详情关联角色时平滑居中至可读缩放比。
  - **「本局关系」可选叠加已出场角色的原作基础关系**：严格防剧透边界——勾选后仅叠加两端角色均已在当前本局关系图中出现的 `source === 'pack'` 生效关系（绝不引入未出场角色、不覆盖本局新变动），以浅蓝虚线（`PackBase`）与实线本局关系清晰分层。
  - **「关系演变历程」轻量时间线 & 空状态直达引导**：0 新存档字段、0 费用，在关系详情栏与表格折叠区按时间顺序呈现原作多阶段与本局历次变化（未开剧透严格隐藏未来阶段）；原作关系为空时区分「空壳包未同步」与「旧解析 0 关系」并给出直达「一键体检 / 世界解析中心」按钮。
- **世界书立体关系提取、两遍打包三分流防剧透与按需补抽（阶段二，需重打 `--server` 并重启 Luker）**：
  - **零数字好感立体提取**：`atlas-pipeline.ts` 与 `atlas-channel.ts` 为 `relation` 扩展纯可选字段 `views`（双向不对称看法 `sees <= 80` 字 + 原文特殊称呼 `address` 不含直呼全名）、`together`（`<= 100` 字）与 `relationTiming`（`initial` / `after_event`），并同步加入 `ENRICH_FIELDS` 与 `server/canon-memory/jobs.mjs` 增量补全提示；强化「人物关系 / 地理组织 / 历史任务」三通道提取与终审核对（0 额外模型调用，原文未提及一律省略，严禁编造 NPC 数字好感）。
  - **两遍打包三分流防剧透**：`atlas-pack.ts` 改为先建全包实体与 `w.events`、第二遍再统一组装关系——开局既有合入 `stages[0]` 多段立体合并并经 `mergeAddress` 清洗通过 `validatePackText`；`after_event` 宁缺毋滥，仅在唯一明确匹配到同包中**本身已包含双方 `entity_ids`** 的事件且无时间冲突时才绑定为多阶段 `from_event`（绝不篡改无关事件 `entity_ids`），其余多事件歧义、缺人或无日期顺位幕次一律安全降级至 `w.sandbox.hints` 防提前剧透。
  - **旧缓存零强制重跑与按需补抽**：`BLOCK_SCHEMA_VERSION` 保持 `2`，旧缓存与旧 PostgreSQL 资料包 100% 兼容；解析中心新增「`人物与组织条目`」筛选与一键 **`仅选人物与组织`** 快捷选中按钮，并在核对编辑器展示与保真三字段；`scripts/build.mjs` 将 `atlas-pipeline.ts` 与 `atlas-channel.ts` 纳入 `__CANON_SERVER_RULES__` 哈希校验。

## 1.91.0 — 2026-12-18

- **世界书条目批量管理（默认仅本局静默屏蔽，不伤原书）**：
  - **新增「世界书批量管理」中心（`#ce-lore-manager`）**：从主菜单或 AI 工作台顶栏进入，自动扫描当前角色卡与本聊天挂载的全部世界书，按「机制/变量/文风（建议保留）」「已入原作顺位剧情」「冲突节点/思路追踪指令」「已入资料库设定」「常规设定」五类展示并估算每轮可省 Token。
  - **四键预设与按条开关**：支持一键勾选「屏蔽已入顺位剧情」「屏蔽冲突节点指令」「屏蔽已入库与冲突（保设定/MVU）」「仅本局一键恢复」，写入当前聊天的 `worldSettings.overrides`（走酒馆 `WORLDINFO_ENTRIES_LOADED` 钩子实时静默屏蔽，兼容 CRLF 与旧存档哈希，原世界书 JSON 文件 0 修改，不影响其他聊天与分支；精简保存 `original` 摘要以防存档膨胀，且跨 `recheckWorld` 自动保留；卡内嵌书与旧酒馆均给出清晰防呆拦截）。
  - **高级可选原书改写开关**：在折叠警示区内提供「先导出原世界书 JSON 备份 → 二次确认后改写原书 `disable` 开关」，严格跳过原书原本已停用条目绝不误复活，防止误改全局世界书。
  - **世界解析中心支持扫描已停用条目**：在「世界解析中心 → 选择来源与扫描详情」新增「扫描时临时包含已停用条目（不改原世界书开关）」复选框（默认关闭保持兼容），游玩期关掉原书条目后仍可无痛补解析。
- **本局一键体检与自修复（`#ce-checkup`，0 模型费用）**：
  - 自动检查 6 类高频问题：原版方案遇结构化预设标签、最近 5 轮未排除的额外包裹标签、未关联的同名玩家身份、未配置的原卡变量桥接、PostgreSQL `world_atlas` 与本局绑定包不同步、以及生效中的顺位剧情/冲突追踪世界书条目；支持多选一键修复（严格限定当前聊天，绝不污染全局或其他卡）与直达同步引导。
- **AI 工作台全面接管本局世界书、SQL 资料库、原作顺位与提示词配置**：
  - 新增 `worldbook`（本局世界书总览与 `本局静默屏蔽` 提案）、`order`（原作顺位进度与 `顺位操作` 提案）和 `local_prompt`（仅限当前聊天的正文方案与额外忽略标签提案）三张标准资料表，AI 助手可按需查阅并走完整「预演 → 确认 → 撤销」安全闭环。
  - AI 工作台顶栏新增「体检」「世界书」「SQL同步」快捷按钮，支持 0 费用在工作台内直接扫描世界书、核对并保存已确认解析资料到 PostgreSQL SQL 资料库，或通过安全备份差异预览将 SQL 资料库同步到当前聊天。
- **原作顺位手动控制**：
  - `OriginalOrder` 新增可逆的 `manualDone` 与 `manualSkipped` 字段，`orderProgress()` 确定性推进下一幕而不把跳过错算为完成；「原作顺位 → 生效推进队列」卡片新增「标为已完成 / 撤销完成」「跳过此幕 / 撤销跳过」「移入支线 / 移回主线」按钮，走草稿预览确认后保存。
- **前端 UI 信息架构重构、全异常状态覆盖与双端交互打磨**：
  - **统一反馈与异常组件库（`ui-feedback.ts`）**：覆盖 401/403 API 密钥无效、402 余额不足、429 触发限流、请求超时、断网/服务不可达、5xx 服务端异常、表单校验与未知异常全部 7+1 类场景，统一呈现人话原因、下一步修复按钮与脱敏折叠原始报错详情（`<details class="ce-err-raw">`），杜绝裸露 JSON/堆栈与白屏静默。
  - **世界解析中心 5 步分步卡片流**：重构为「1 配置 → 2 执行 → 3 审核与批量 → 4 应用与入库 → 5 高级设置」清晰布局，主按钮「开始解析并终审」桌面/手机首屏直达，有失败片段时高亮「部分成功 + 仅重试失败片段」，「一键通过已终审」随状态自动置灰并显示数量，所有参数与编辑器必填项接入实时红框内联校验。
  - **全界面防连点锁、内嵌二次确认与空状态引导**：移除 `lore-manager.ts` 原生 `window.confirm` 改为风格统一的内嵌模态确认层 `#ce-lm-confirm`；在解析中心、世界书管理、一键体检、AI 工作台、提示词管理中心、原作顺位与变量桥接中心全面接入加载骨架/防连点锁、带一键恢复按钮的结构化空状态与表单内联校验；优化 320px/390px 手机端布局（世界书管理中部整屏可滚首屏直显条目、AI 工作台 2 行顶栏与单行省略下拉、一键体检桌面 3×2 对称网格）。
- **止血、防烧钱与前后端可靠性补强**：
  - **解析与审核安全**：移除误导性的「DeepSeek Flash · 全速精读」文案并改为诚实的「临时全速模式（使用当前所选模型）」，按费用暂停线分级封顶并发（`12 / 16 / 24 / 32` 路）且始终保留 RPM 限速，按实际并发值实时提示保护状态；`bulkAuto`、`canPass` 与 `acceptMany` 统一严禁放行带 AI 终审异议（`b.issues`）的片段；切聊时统一回收 `#ce-checkup`、`#ce-lore-manager`、`#ce-original-order` 与 `#ce-player-identity` 弹窗并校验跨聊。
  - **记忆协作、顺位与省流**：修复 `live-recall` 误把已淘汰候选全部钉死的问题；顺位回退区分手动跳过与乱序暂留，工作台顺位编辑保护已有双线核对缓存且修复 `move_main` 动态锚点；对齐主线与支线局部改写引文判定；修复 `hardStuck` 漏传重算包与保存失败回滚；优化 `buildPacket()` 与审稿提示词的准静态前缀排序以提升上游 KV Cache 命中率。
  - **服务端后台任务与 PostgreSQL 防护（需重打 `--server` 并重启 Luker）**：触预算改为预期暂停（`BudgetLimit extends Pause`）绝不置 `fault=true`、保障在途 200 OK 回执正常落库记账，存在未核实回执时不提前释放锁；新增进程 `bootId` 消除 90 秒快重启盲窗并自动清理孤儿/终态幽灵锁，冷启动 `/sync` 通过 `to_regclass('ce.atlas_job')` 防 503；`POST /atlas` 新增 `ce.world_atlas` 防降级保护（`409 atlas_downgrade`）并在解析中心与 AI 工作台提供新旧条数对比与二次确认 `force: true` 覆盖出口；原版 SillyTavern 调用后台接口返回明确 `501 host_unsupported` 中文提示；`scripts/build.mjs` 将全部 7 个 `server/canon-memory/*.mjs` 纳入 `__CANON_SERVER_RULES__` 哈希校验。

## 1.90.0 — 2026-12-18

- **预设、世界书自定义标签与审稿兼容（大幅减少误拦截与返修）**：
  - **容忍预设末尾孤立闭合标签**：`storyForReview()` 在顶层遇到隐藏区块的多余闭合标签（如预设重复输出的 `</status></status>` 或孤立 `</wlog>`）时自动跳过，不再整段放弃剥离导致 `<think>` 和驱动面板泄露进审稿与 `gate` 校验；真正未闭合的正文/思考块仍严格拦截。
  - **自定义「额外忽略标签」与自动检测**：`PromptPolicy` / `PromptLayer` 新增 `exclude` 字段；「提示词管理中心 → 正文与状态栏标签」支持填写逗号/空格分隔的额外忽略标签（如世界书要求输出的 `<silu>`、`<weizhi>` 等非正文区块），兼容带 `<story_scene>` 与纯文本两种回复形态，自动检测最近回复中残留的非 HTML 包裹标签并提供「一键忽略检测到的标签」及「一键切到协作叙事（保面板）」快捷按钮。
  - **冲突世界书检测扩展**：`detectCompetingLore()` 扩展识别含「主线/剧情/章节」等命名的并行剧情世界书，减少与世界织机推演逻辑打架。
  - **AI 工作台预览与默认模型优化**：AI 工作台左侧聊天预览自动使用 `storyForRetainedReview()` 剥离驱动与思考标签，直接展示可读剧情摘要（右侧编辑区仍保留精确原文与哈希）；新对话默认优先选用「分析用连接」而非昂贵正文模型；顶部栏新增「世界线」快捷入口。
  - **变量桥接中文方括号面板解析**：`parsePanel()` 优先识别 `【时间】1096年12月30日 20:31`、`[状态] 良好` 等中英文方括号键值行，修复含冒号时间被误劈分的问题。
- **跨界面联动、数据库同步桥接与交互打磨**：
  - **数据库 → 当前聊天同步引导**：在「世界解析中心 → 保存到数据库」完成后，若当前聊天已绑定引擎，直接提供「同步设定与人物到当前聊天」一步引导（走安全差异预览与强制备份，不覆盖已游玩经历与原作顺位）；「记忆协作」查库区补充说明仅检索已绑定到当前聊天的事件与历史包，消除「已入库但查不到」的困惑。
  - **世界线范围锁定与跨页跳转**：修复在「原作（含剧透）」「两线对照」下切换「关系/角色/组织」时右上角范围弹回「本局」或切回「时间轴」的问题；「原作」范围下的「关系/角色/组织」准确展示历史包实体并给出空白引导；「角色」与「组织」卡片新增「看相关事件 ›」一键按名筛选时间轴；事件详情新增楼层号与「定位聊天楼层 #N ›」直跳聊天框并高亮闪烁；中文化过滤玩家简档的英文前缀；单轨道模式下自动隐藏无关的空泳道勾选框。
  - **主菜单与状态栏活跃游玩重排**：已启用聊天打开「世界织机」主菜单时优先置顶高频游玩入口，全部入口补充大白话副标题，并显示「玩家身份待核对」与「运行监控有异常」高亮提醒；桌面宽屏状态栏空闲时展示可点击的当前剧情时钟（跳世界线）与下一幕提示（跳原作顺位），「上一回合」明细新增「查看运行监控详情」跳转。
  - **本局速览、原作顺位、运行监控、检查面板与解析中心细节修复**：
    - 「本局速览」的剧情时间与在场角色芯片支持点击跳转世界线，新增可点击的「下一幕」卡片；修正关闭提示与教程/监控中残留的旧文案「更多」为「世界织机」。
    - 「原作顺位」第二页更名为「全部分类总览（只读）」，只读页自动隐藏底部保存栏，移除「独立支线」重复的状态下拉框并优化空态引导，推进队列卡片新增「在世界线查看」跳转。
    - 「运行监控」将常见思考标签/外部标签英文拦截原因翻译为大白话并附带「去提示词管理调整标签 ›」直达按钮。
    - 「检查面板 → 概览」的「需要你处理」补入同名玩家身份待核对提醒，并将原始 `hash`/`rev`/`branch` 标签柔化为中文。
    - 「世界解析中心」自动过滤宿主内部合成世界书（如 `__MEMORY_GRAPH__`），已确认片段默认折叠终审说明使提取项首屏可见。

## 1.89.2 — 2026-12-18

- **世界解析中心体验与一键审核**：
  - **聊天世界书默认勾选并保留选择**：当前聊天主动挂载的「本聊天」世界书默认设为勾选（`atlas-source.ts`），「全局」与「预设绑定」仍保持默认不勾选以防误解析无关条目；修复点击「刷新进度」或同步重开时重置已勾选世界书的问题（`atlas-ui.ts` `reopen()` 透传 `preserveBooks`）。
  - **新增「一键通过已终审」**：在审核栏提供 `一键通过已终审`（`bulkAuto`），保留原有严格「确认无疑点片段」按钮的同时，允许用户一次性确认全部已终审有效片段（含润色建议/同名提醒等软提示），自动排除纯写作指令空段，并对混合片段仅勾选排除个别缺引文/缺必填项单项（可随时在「核对原文」中恢复），跳过带解锁条件和失败片段。
  - **容忍历史条未单列结果栏**：新增 `blockingProblems()`（`atlas-pack.ts`），当 `history` 条目已有 `text` 与有效引文但 `result` 为空时，不再把整段拦在确认与入库之外，入库打包时自动复用 `text` 作为 `summary.result`（不改动原始 `problems()` 与 `line.*` 缓存哈希，既有付费缓存 100% 复用）。
- **已有长对话补读稳定性与预设兼容**：
  - **剥离预设思考与规划注释标签**：新增 `storyForRetainedReview()`（`story.ts`），并在 `reviewCandidate` 传入 `mode`（`draft` / `retained`），在回读既有助手回复时剥离 HTML 规划注释（如 `<!-- begin_of_Subtext_think -->`、`<!-- 累计:... -->`、`<!-- Prism:... -->`）、预填或成对思考块（`thinking`/`think`/`acg_think`/`cot`）、隐藏驱动/状态/选项/插图块及孤立闭合标签（如尾随 `</wlog>`），同时保留 `<locator>` 与 `<time_format>` 时间戳；普通 `storyForReview` 亦补充识别成对 `think`/`thinking`/`acg_think`。原文与消息哈希保持不变。
  - **绑定前旧消息首轮自动按原样接受**：对 `mode === 'existing'` 且首次回读的绑定前旧消息（无任何既有 `messageId` 解释记录），自动以 `accept = true` 记录并保留 `waived` 提示，避免长对话导入因历史预设小瑕疵或轻微口误反复中断；绑定后编辑的旧消息仍走完整冲突校验。
  - **长对话补读自动存盘保底**：`reconcileBody` 每处理 10 条消息自动调用 `host.save()` 存盘，取消时亦保底保存已完成的解释进度，避免中途刷新丢失已付费的回读成果。

## 1.89.1 — 2026-12-18

- **世界书发现与多本兼容**：
  - 兼容 Luker 多本「本聊天」世界书数组（优先调用 `getChatWorldInfoNames`，同时兼容 `chatMetadata.world_info` 为数组或单字符串），修复挂载 2 本及以上聊天世界书时漏读的问题（同步更新 `atlas-source.ts`、`st.ts` 与 `ui.ts`）。
  - 角色附加世界书（`角色附加`）优先合并 `getCharaAuxWorlds` 与 `world_info.charLore`（按头像文件名、去后缀名与角色名匹配），并新增「预设绑定」世界书（`preset_lorebook`，默认不勾选防误解析）。
  - 保持「本聊天」世界书默认不自动勾选（避免污染跨聊天共享的角色卡级解析缓存），但在「选择来源与扫描详情」标题实时显示 `已选 X / Y`，并在检测到未勾选的聊天世界书时于折叠栏外直接给出可见提示与「勾选并重扫」一键按钮。
- **章节通道分流与覆盖展示**：
  - 扩展 `lane()` 剧情分流规则，识别通用 `第 X 幕/章/回/卷/篇/节/话`、序章/终章/尾声/间章/番外及英文 `Chapter/Act/Episode/Prologue/Epilogue/Interlude`（含正文首行兜底），使以纯幕号命名的主线条目正确进入「历史任务」提取通道而非落入「综合」（不改变片段哈希，既有已付费缓存 100% 复用）。
  - 「覆盖检查」区分展示「待解析」（尚未提取且无条件拦截）与「条件暂存」，避免在首次解析前误将全部条目计为 `暂存`。

## 1.89.0 — 2026-12-17（首版稳定版）

- **安全止血与防误伤**：
  - 堵住流式请求盲目重试导致的重复计费（仅在响应为 `400` 且明确提示不支持流式参数时回退普通请求；其余 `401/403/404/408/429`、普通 `400` 与流式断连异常直接返回/抛出），同时将 `window.fetch` 临时监听收拢到单一受管观察器，避免与第三方插件交错泄漏；直连同步补齐 `408/499`/空响应/坏 JSON 的隔离口径。
  - 改写未来未演出幕次、新增无关支线/往事/规则或调整未来顺位时，不再全局作废已完成的 AI 核对（保留 `originalReviewVersion`）；合并原作线时保留既有 `!edited` 条目的 `story` 分类与手核标记，修复 `timeNote` 无全角空格时写出 `undefined` 的问题。
  - 同步与脱敏修复：跨设备设置白名单补齐字符串 `connection`（仍拒绝对象与凭据），扩展凭据正则与诊断脱敏范围；停止在发往模型的世界书原文上做 `redactDiagnostic` 误替换；后台模型响应增加 32 MB 上限并将 `models()` 解析移出数据库行锁事务；移除硬编码个人密钥标签，改用可配置的 `WorldLoom - Flash`（`canonEngine.flashCredentialLabel`）；独立 Web 宿主禁止从 URL 参数读取明文 `key` 或覆写 `baseUrl`。
  - 性能减负：服务端新增轻量 `POST /api/plugins/canon-memory/verify` 与分块只读首行 `readFirstLine()`，常规保存读回无需拉取整份聊天文件（不支持时自动回退 `/api/chats/get`）；修复保存重试退避提示 `delays[attempt]` 显示 `undefined ms`；调优 `pg.Pool` 连接与超时；构建同时注入 `__CANON_SERVER_RULES__` 用于检测前后端版本漂移。
- **解析与覆盖**：
  - 新增「世界规则（`rule`）」分类与双时间锚点、跨来源归并及梦境/虚构隔离（`dream_` / `fiction_` 不泄漏进可玩事件与实体），补齐纯模板注释剥离与自然语言解锁提示保留。
  - 引入零模型调用的「覆盖检查账本」，逐条记录跳过/暂存/去重原因（不存正文全文）并对整章零入顺位发出告警；命中既有缓存哈希的条目沿用旧切分，保护旧局已付费缓存不被击穿；后台支持增量补全与重启自恢复。
- **运行引擎**：
  - 新增独立支线状态机（未解锁/可接/进行中/暂停/已完成/失败/过期），进度随所选回复确定性派生，天然兼容切换回复、编辑与回滚，不占用主线顺位。
  - 扩展 6 类强类型因果边（`precedes` / `requires` / `causes` / `depends_on` / `motivates` / `may_affect`），仅对强序边强制无环；无事件沙盒与原作线模式在内存层补齐 7 个核心状态谓词（不改 `packHash`）并屏蔽 `PACK COVERAGE ENDED` 误报；人物死亡/失踪或前因未满足时可阻断并跳过对应幕次。
  - 支持主线顺位前瞻与 AI 对齐前瞻（默认前瞻 2 幕，可在设置中调整为 `0` 关闭），放宽顺位摘要预算至 1200 字并补齐 `actors`；二次门控补传 `orderStepIds` 与约束/警告，放开本局变化备忘至 `swipe`/`regenerate` 并缓存 `OverviewData` 避免重复构建；修复单字 `分`/`夜` 时长解析与 `sandboxHints` 泄入审核提示的问题。
- **界面与迁移**：
  - 「原作顺位」拆清「生效推进队列（已保存）」与「分类与草稿（未写入）」，解除支线硬锁、标出未分类条目并新增独立支线分页视图；世界解析中心新增前后端版本漂移横幅、「覆盖检查」面板、事前粗略费用估算、大列表分页与下拉搜索过滤，空闲轮询降频至 60 秒。
  - 统一 7 处前端 `esc()` 单引号转义、以居中小窗确认弹窗替换 4 处原生 `window.confirm()`，修复手势捕获/标尺裁切、层级 `z-index`、安全区与移动端 `>= 44px` 触控热区，并在总览侧栏补齐 `enacted` 合并与 `dream_` 资料识别。
  - 新增 1.89.0 五步安全迁移工具（`scripts/migrate-save.mjs`：`--scan` → `--diff` → `--apply --backup-dir` → `--rollback`），默认只读预览、强制带校验备份与原子写入，保护已有 `ref_*` ID、顺位起点、人工标记与 AI 核对。
  - 补齐 `.github/workflows/ci.yml` 最小安全 CI 门禁。
  - 浏览器实测修复：世界解析中心批量按钮前自动冲刷未到期的搜索防抖；修正触屏分隔条热区遮挡与移动端剧情条「收起」按钮叠压「后一组」；超小屏展开剧情条后自动重新居中；切换页签/定位当前时取消残留搜索定时器；无子章节名的独立支线改用首幕真实标题并固定移动端关闭按钮到右上角。

## 1.88.0 — 2026-12-17（仅本机）

- 「原作顺位 → 剧情分类」可按旧幕号、来源、标题查看本机建议。旧局只读预览，保留现有顺位、解析缓存和剧情进度。
- 编排原作线时区分主线、支线、人物往事、世界内的虚构作品和待确认项。可筛选、手动改判和撤销。只让主线参与自动推进，工作台单列参考资料。
- 新建世界线时区分作品本身和作品里的虚构内容，避免把书中人物、情节和因果混入世界。保留原来的条件限制。旧局明确标为虚构的剧情不再作为下一步行动或新核对候选。
- 本地分类不改变已付费的编排批次。重复确认相同内容或仅补充分类标签时保留核对依据。变更顺位、起点或原作内容仍可能需要重新核对。

## 1.87.0 — 2026-12-17（仅本机）

- 两线因果图重新连接有依据的原作前因，区分 AI 推定与单纯先后。顺位栏可翻页、按幕号定位、预览后续，不给未来事件指定日期。
- 世界线显示有记录的人物和组织简档，保留现有详细档案与玩家身份关联。本局资产可按主体类型筛选，玩家可查看当前选中回复内可识别的原卡物品、装备、账户和借贷。只读信息不自动入账。
- 复核分开提示同批漏项、重复编号、无法核实的引文与两次判断分歧。手动标记优先，处理多个疑点时保留待判断筛选。局部改写和后续影响按经历数统计。
- 无需重新解析、清缓存或迁移数据库。没有发布到订阅分支。

## 1.86.0 — 2026-12-17（仅本机）

- 两线因果图在上方保留固定日期，并把已对应的无日期原作事件对齐到本局发生位置。支持搜索、定位和触屏查看依据。同一幕可对应多条经历。
- AI 核对按实际回复顺序处理，可补查当前角色卡或聊天绑定的世界书原文及相关后果。相邻两幕可交错，历史图上的局部原卡时刻若造成倒序会退回账本估计。
- 新增「局部改写」和「后续影响」。区分改变参与人、能力、执行方式与推翻整幕结果。符合条件的本局变化可作为正文提醒，保留手动更正，不写原卡变量。
- 增量核对保留手动标记及无疑点的已存结果，旧疑点按当前证据复核一次。未完成的独立复核可以接续。无需迁移数据库、重建世界书或重新解析聊天。

## 1.85.0 — 2026-12-17（仅本机）

- 两线对照新增「AI 核对剧情」。按场景分组，结合原作候选、剧情因果、聊天正文节选与前后经历，自动标注对应、插曲和偏离。玩家意图单列，不能作为已发生的证据。
- 疑点和可能的偏离最多再核对一次，只有两次都有依据且指向同一幕的改变才标为偏离。仅需处理的疑点可筛选「待我判断」。
- 确认后才发模型请求。保留已完成结果，回执不明时不自动重发。允许在本局手动更正或撤销 AI 标记，原作顺位、正文、存档进度和世界书解析缓存不变。

## 1.84.0 — 2026-12-17（仅本机）

- 两线对照默认按剧情上下对齐，保留分轨浏览和按日期查看。最近对应、已推进和下一幕分开显示。
- 支持一幕对应多条经历、已结案历史包和多条直接证据。旧历史在本机按文字线索和先后顺序推测，用虚线标出并显示依据。
- 分开筛选偏离与未发生、待核对和本局插曲。可预览、保存、撤销本局对照标记。存档与回复变化时复核证据，不改原作顺位、聊天正文和剧情进度，不新增模型请求。

## 1.83.0 — 2026-12-17（仅本机）

- 世界线默认打开图形总览。顺位和固定日期分轨，前情、人物、支线和其他原作资料可单独查阅。原作与本局可上下对照，保留按日期查看的入口。
- 支持分组展开、搜索、定位当前、缩放、拖动及调整分界线。手机详情从底部打开，高度可调。布局只在当前浏览器按屏幕宽度分开记忆。
- 进入编辑后可安排未来幕次、调整前因。修改须预览并确认。起点前、已推进和下一幕保持锁定，保存前检查存档、回复和前因关系是否仍然有效。
- 沿用现有设置、解析缓存和原作记录。浏览总览不请求模型，无需重建数据库或重新解析。

## 1.82.0 — 2026-12-17（仅本机）

- 世界书原作线可选择按日期或按顺位推进。按章节、分段和明确前置整理顺序，保留固定日期。重复梗概、可识别的支线和传记不再阻塞主线。
- 旧局保持日历。已有资料可直接预览、选起点、手动补入、重新定位和切回日历。原作和两线对照新增独立的顺位栏。
- 顺位只把相关的下一幕作为正文参考。沿用原有审核和本局有效事件中的引文判断剧情是否完成。跳时不自动推进，切换回复或删改历史后按有效记录重算。不重读旧消息，不清空解析缓存。

## 1.81.0 — 2026-12-17（仅本机）

- 玩家身份按存档确认。新启用旧聊天时先读玩家人设再分析历史。切换聊天时拦住过期的人设结果。旧存档可手动核对同名角色，统一显示关系和共同事件，支持解除。原作、既有记录、私密知情范围和账本凭据保持原样。
- 关联后，现场角色、记忆召回和背包按同一个玩家读取，阻止新增重复账户和装备冲突。仅操作身份不请求模型。
- 「两线对照」默认打开上下因果图。原作和本局共用时间刻度，分开浏览各自的事件与因果。保留按日列表、搜索和触屏操作。

## 1.80.1 — 2026-12-17（仅本机）

- 成功重试时同时保存回复和清除过期错误。旧版残留的容量错误仅在能核对下一层确实是随后采纳的同轮引擎回复时清除。
- 正文核对与运行监控统一处理换行和行尾空格。实质改字、跨消息拼接、漏行及截断仍会拦截。
- 自动检索区分口头用语、背景动作与具体线索。保留最近场景、重要约定和人物知情边界，沿用已有索引。
- 核验后的记忆包先消除重复再核算预算。正文与补充检索共用相同的公开叙述，人物盘算、审核各自保留所需内容。监控分别显示基础记忆包节省字符数和共用条数。

## 1.80.0 — 2026-12-17（仅本机）

- 输入框旁保留一个「编年史」入口，未启用时仅显示提示。按配置、执行、审核、应用切换，手机可以单独展开核对原文。
- 世界书支持逐段精读、按原文场景查漏、并行终审和临时全速设置。后台批量登记请求和回执，显示各阶段并发峰值。明确格式错误可按次数修复，回执不明保持隔离。
- 支持重读未确认结果和只补失败的片段。新终审完成前保留旧结果，能复用的草稿直接补审。增加工具返回格式兼容和长意见列表校验。
- 审核支持跨页全选、反选、批量通过、可恢复删除和按选择保存资料包。服务端核对版本，避免同时编辑覆盖新结果。
- 原作线可用带引文的原作进程与明确编号的剧情提纲补齐漏幕。区分主线、独立故事与回忆，检查跨章编号、时距和因果方向，保留人工编辑与受限条件。

- 非剧情的长设定如被整段跳过，可在已开启补查时再独立检查一次。发现总览把年份填成天数时，参考各章明细重新估算并提示。
- 编排草稿支持将选中章节对齐本局开场日，保留来源中的历史日期与手动修订。纠正部分回忆与当下混淆、分批排序倒置、跨章误连和模型漏报编号。

## 1.79.0 — 2026-12-17（仅本机）

- 新增「AI 编排原作线」。先规划全书剧情阶段，再结合引文、人物设定和其他批次的历史推断时间和前因。只有具备依据的历史候选可以进入草稿。
- 分开标记日期、时刻和前因。原文给出明确时间时优先保留。顺延推定时间以符合前因，舍弃循环或与明确时间冲突的连线。遗漏的候选会保留并自动补排。
- 桌面和手机均支持找事件、看引文和旧意见、直接修订、排除事件、单条撤销。整份确认后才挂到本局，当前经历保持独立。未绑定聊天可转为工作台草稿。
- 通过账户内本卡的服务器任务执行。既有提取结果保持原样，编排结果独立保存。总览失败不派发后续请求，回执不明不自动重发。原来的手选入口仍然可用。

## 1.78.0 — 2026-12-17（仅本机）

- 新增账户内单人聊天的数据库索引与按局开关的专项协作，兼容原定向绑定。支持仅从聊天建档。
- 新增带引文、推定时间和疑点筛选的原作参考。可与实际经历按日对照，临近参考供叙事使用，保留原包与本局账本。
- 支持导出已确认部分、单独补做失败终审、记录格式异常位置、保留未结回执和暂缓疑似改版片段。
- 适配原卡时钟、插图说明和变量尾块，减少误回读。修复仅追加插图后原有公开关系在视图中消失的问题，改进回读计数。

## 1.77.0 — 2026-12-16（仅本机）

- 配套 Luker 服务支持后台粗读、提取、补查和合并终审。服务器确认接单后可以关闭页面，在同一账户同一张卡上跨设备查看进度、暂停、恢复和结束。
- 同一张卡的网页任务和后台任务共用一把锁。发送前登记，保存结果时结算。重启或失去回执后不自动补发。保留旧的设置、解析缓存和隔离记录。
- 后台沿用已确认的连接、工具、分组和请求保护设置。需要浏览器的连接可以在提交前改回网页处理。

## 1.76.0 — 2026-12-16（仅本机）

- 绑定账户可通过酒馆服务同步解析与面板设置。粗读、提取、补查、终审、失败、引文、确认与人工修订按变化的片段保存。推定时间的核对标记仅供作者使用。
- 旧浏览器先预览，各卡分开核对，保留原件。不同设备对同一份资料的改动分别保留，等待选择。
- 同卡只允许一台设备发起解析。网络中断后暂停派发，保留没有收到回执的片段供人工核对。切换设备时复用已收到的结果，支持单独补审。

## 1.75.0 — 2026-12-16（仅本机）

- 世界解析中心按账户和角色卡保存模型、速度、费用与提取等设置。新增全局默认、仅本轮、导入预览、导出和恢复。只读继承早期预设和处理量，保留原解析缓存及失败标记。
- 无效数值不会覆盖上次有效值。连接失效提示重选，浏览器拒绝保存时显示提示。恢复设置和清除解析数据分开操作。
- 世界线工作台记住整理方式、模型和请求上限。记忆协作按聊天记住开关和调用上限。运行监控保留排序，关系和因果视图保留显示偏好。

## 1.74.1 — 2026-12-16（本地补丁）

- 入门教程在电脑和手机上居中显示，保留四周边距。独立工作区继续使用全屏布局。
- 世界解析支持将工具名、参数名和资料列表分行返回的 `<call>` 文字格式。只接收本步骤已允许的提交，不调用外部工具。结果页分开统计待核对和失败段数。

## 1.74.0 — 2026-12-16

- 世界解析专线支持跟随正文和更多聊天补全预设，包括自定义 Gemini 接口。只走酒馆同源接口，不接管全局请求。需要酒馆处理的代理、限速和特殊参数继续走原连接。
- 分辨原生工具调用、结构化文字、普通文字和空结果。终审按编号核对，保存正确片段后可针对漏答、重复和无效行单独补审一次。保留次数、重试、限流和费用控制。
- 增加「仅补做终审」「仅重试失败片段」。本机按账户和卡保存失败片段编号。更新插件不会清除已有解析结果。
- 进度分列提取、补查和终审。显示等待合并、在途请求、用时和失败位置，报告中的请求号对应组号和返回格式。即使旧连接没有响应取消，解析队列也能在超时后释放占位。

## 1.73.1 — 2026-12-16

- 修复 Luker 解析专线把任务回执当成模型答复的问题。沿用酒馆实时连接和停止机制，无需重启服务。保留已缓存资料。
- 粗读、提取和终审默认允许各自的提交工具，保留按卡保存的选择。报告分列工具参数、文字答复与未识别内容。兼容带当前工具名的完整文字提交、原文换行和多余闭合括号。
- 片段多写几项可保留待核对，过长引文和模糊时间提示人工检查。片段编号完整且唯一时，内容校验失败只影响对应段。
- 主工作区统一全屏。宽屏进度与错误记录并排，窄屏上下排列。悬浮栏、确认框与酒馆原有界面保持独立。

## 1.73.0 — 2026-12-16

- [世界解析专线](docs/v2/TRIAL.md#解析专线与模型预设)支持普通 DeepSeek 预设与协作 Flash，默认请求关闭推理。保留其他连接原路径，粗读、提取和终审默认不指定额外输出上限。
- 可分环节导入前置提示词、启用资料提交工具，在本机按卡保存。报告区分推理、答复、费用估算与未知值。截断时降低并发。
- 沿用旧缓存。提取写满时可单次补查，保留首份结果。核对页标记未指明知情人的秘密。未改数据库、正文生成与其他扩展的配置。

## 1.72.0 — 2026-12-16

- [世界书预处理](docs/v2/TRIAL.md#变量条件与人物档案)区分原始条目、纳入条目、片段与分组。长文尽量保留完整，跳过纯排版和已识别的机制代码，分离混合档案中的解锁分支。复杂条件留在本机核对。
- 确认后的条件资料随沙盒包保存。只使用当前选中回复中已授权共享的 MVU 字段，缺失或不匹配时保持锁定，不修改变量和旧局。
- [多组合并终审](docs/v2/TRIAL.md#解析速度费用和续跑)可分别设置每批组数、输入预算和并发。默认每批最多 4 组，优先合审相关资料。允许按段补审，明确截断时可退回逐组。报告列出分批记录。

## 1.71.0 — 2026-12-16

- [世界解析中心](docs/v2/TRIAL.md#解析速度费用和续跑)将提取、终审和 AI 粗读的并发数与输出长度分开。组数和并发数可手填，支持全部待处理组。提取完成一组就能送审，结束时本机再检查跨段同名和关系。
- 明确截断时尝试拆小，遇到限流时自动减速，临时错误可有限重试。同一环节连续五次同类错误会暂停。可设置请求次数、每分钟限速、等待时间与费用暂停线。确认页列出可能的额外请求。
- 增加可收起的实时进度、本轮报告和诊断复制。区分失败、跳过终审和未完成。电脑悬停、手机点按可看说明。沿用已有缓存，不需要升级后端。

## 1.70.0 — 2026-12-16

- 新增[六步新手教程](docs/v2/TRIAL.md#新手教程)。未启用的单人聊天自动提示，已暂停的旧局提示恢复方法。可在当前页面稍后继续、单独关闭某个聊天的提醒或关闭全部教程提醒。
- 教程可选分析连接、打开世界线工作台、预览历史包和检查变量。世界解析中心增加大世界卡分段试读说明，桌面和手机均可分步查看。
- 预览启用向导不再给原消息补编号。确认前提示聊天名、消息量和模型费用，切换聊天后旧的绑定操作失效。

## 1.69.0 — 2026-12-16

- 新增[角色卡兼容与变量桥接中心](docs/v2/TRIAL.md#角色卡兼容与变量桥接中心)。可在电脑和手机上检查当前回复的 MVU、其他楼层变量和文本状态栏，自定义路径和标签。默认关闭，逐项选择是否共享给正文与审核模型。
- 玩家资金与借贷、物品与装备可分别指定原卡维护。速览和资产界面显示原卡选中值，旧账保留，涉及保护项的交易整批拦截。工作台提交前重新核对变量和原卡控制区块。
- 同一张卡的各聊天共用方案，数值跟随当前聊天和选中的回复。沿用现有存档和数据库格式，无需更新服务端。

## 1.68.0 — 2026-12-16

- 世界解析中心增加可选的 [AI 粗读未定资料](docs/v2/TRIAL.md#ai-粗读未定资料)。对照原文和带时间的剧情短摘，推荐同期线索及跨时期的关键设定。存疑、失败和未入选的关键资料可分别核对。
- 粗读可单独选模型、并发数和组数。确认前显示发送范围和请求上限。成功的建议在本机复用，采纳后才进入精读队列，推断本身不会写入世界线。
- 识别更多变量更新和状态栏控制条目，新增[原卡配合说明](docs/v2/TRIAL.md#原世界书和变量如何配合)。沿用原资料库和服务端。

## 1.67.0 — 2026-12-16

- 世界解析中心新增本机粗读、按时段精读、范围外简线和后续补全。补全已有草稿时保留手动编辑。
- 新增可调整的分组大小和预计请求数。长段和密集年表自动缩组，保留逐段编号、引文、未覆盖时间检查和独立终审。
- 沿用 1.66.0 资料库，不需要更新服务端。[操作说明](docs/v2/TRIAL.md#按游玩时段精读)

## 1.66.0 — 2026-12-16

- 新增「世界解析中心」。在单人角色卡读取关联世界书，本机分片去重，分专项并行提取，独立模型逐组终审。可对照引文编辑、排除、补项、单段重试和断点续跑。
- 生成原生历史包，保留来源、角色、关系和历史。新增可选的沙盒提示，区分规则、秘密与未发生的条件剧情。允许只有设定的沙盒包。
- 新增按账户和角色卡隔离的 PostgreSQL 资料库。使用读写功能需同步更新服务端。数据库中的成品须另行备份。旧局不会自动换包。
- [使用与验证](docs/v2/TRIAL.md#世界解析中心) · [升级说明](README.md#upgrade)

## 1.65.1 — 2026-12-16

- 世界线工作台现在为提取事件补齐缺失的日期和时分。日期和时刻分别标明依据，增加「含推定时间」筛选和单条「AI 检修时间」。
- 来源标记单独保存在本机。分享的历史包和剧情请求中只保留可执行的时间。已有包与聊天保持原状。

## 1.65.0 — 2026-12-16

- 新增世界线工作台。可手写、打开原有历史包、导入 TXT、Markdown、文字 PDF 与 EPUB，或根据故事设想生成时间线。
- 支持原文定位、分段核对、限量并行、停止、失败段重试，以及人物、地点、知情范围、时间和因果编辑。未核对的提案不能导出。
- 支持手机分页、保存本机草稿、预览后继续编辑、下载和存入历史包库。沿用原生启用向导。已有聊天和数据库无需迁移。

## 1.64.1 — 2026-12-16

- 新分支和检查点继承创建时的提示词、写作要求、逐项规则和标签别名。各自独立保存，旧对话不批量改写。
- 修复保存提示词时嵌套读取设置导致修改丢失的问题。
- 通过 [世界织机仓库](https://github.com/Minecraft-ZB/SillyTavern-WorldLoom) 订阅前端，支持在 Git 更新之外保留本机检查点绑定。已有用户请先看[升级说明](README.md#upgrade)。
- 原作者允许 Minecraft-ZB 在注明出处的前提下，基于 [TaihouKai/SillyTavern-CanonEngine](https://github.com/TaihouKai/SillyTavern-CanonEngine) 制作并发布《世界织机》。原项目由 TaihouKai 继续更新。

## 1.64.0 — 2026-12-16 (prompt management)

- Add [prompt management](docs/v2/TRIAL.md#提示词管理中心) for eight generation, retrieval and workbench steps. Preview changes and recent requests, confirm the affected scope and restore up to five earlier versions per scope.
- Use the collaborative narrative preset by default only on the exact bound checkpoint. Keep the original prompts elsewhere unless the user chooses a different profile. Add character viewpoint and optional prose and status tag aliases.
- Separate recalled leads from confirmed events, individual knowledge and opening balances. Preserve player permissions, structured output checks and manual approval for workbench changes.
- Keep existing saves and PostgreSQL tables. Prompt profiles live in extension settings. Workbench notes enter the campaign only after confirmation.

## 1.63.0 — 2026-12-16 (checkpoint build)

Changes since the 1.57.2 baseline on this branch

- Bind the extension and the Luker server plugin to a checkpoint and its verified descendants. Rebuild the PostgreSQL event and asset indexes from the saved conversation. Keep full context when index checks fail.
- Add bounded parallel recall, per-step diagnostics, a model-selectable AI workbench with previews and undo, and an asset journal tied to the selected replies.
- Add a draggable overview for time, participants, requests, balances and carried items. Remember expanded and collapsed positions separately and keep both within the visible screen.
- Document installation, frontend and backend pairing, verification and recovery in the [deployment guide](README.md). Run `node tests/e2e/v2-memory-stack.mjs` with the two documented Docker images to verify a fresh database using synthetic data.

## 1.57.2 — 2026-12-14 (local build)

- Split the relationship network and table into story, shared events and canon. The story view reads the most recent complete affinity panel in the selected branch. Scores and shared events never establish a bond on their own.
- Support alternate panel tags and optional recording of explicit ties in new accepted turns. Preserve manual edits, deletions, established ties and the original transcript.
- Repair the phone detail layout, show relationship sources, distinguish strangers, and refresh the graph when the branch or selected reply changes.

## 1.57.1 — 2026-12-14 (local build)

- Both graph tabs fill the browser viewport. Focus mode hides the main toolbar and layers. Details open on demand.
- Explore events, people, places, groups and arcs with typed links, draggable nodes and layer filters. Use the relationship tab for recorded personal bonds. The time-based chart and relationship table remain available.
- Open the current part of a long story first, page through groups, search, or recenter on a node. No new saved data or model calls.

## 1.57.0 — 2026-12-14 (local build)

- Open **世界线 / Timeline** from chat. Browse by date, search as you type, filter changes or pending events, and follow links to related entries. Switch to the graph for touch panning, pinch zoom and a full overview.
- On phones the detail page returns to the same list position. Relationships use 20 results per page. Narrow screens stack table fields and use a grouped inspector menu.
- Turn timings and secondary actions expand on demand. Settings keep open sections while refreshing. Existing bindings, generation and report formats are unchanged.

## 1.56.3 — 2026-12-14 (local development build)

- Open **诊断报告 / Report** after a failure to see the stopping step, the first problem, and each request, retry and validation result in order. Copy the preview or download it as a UTF-8 text file. Debug mode is optional.
- New failure reports include every failing schema path, reviewer codes, draft and reviewed lengths, timings, limits and reported usage. Reports omit full prompts and drafts and mask common credentials. Check quoted error text before sharing.
- Older failures and actions outside a tracked turn show the available evidence. The plugin keeps the current failure with the chat when saving works.

## 1.56.2 — 2026-12-14 (local development build based on 1.56.1)

- SillyTavern reviews the narrative of a structured `<story_scene>` reply. The review keeps the time and place inside `<locator>`, additional prose, and any continuation. It skips preset instructions, illustration prompts, status fields, logs, and choices. Ordinary replies and incomplete scene structures still get a full review. The chat and message hashes retain the original text.
- Dates before day zero now use the same clock conversion for display and analysis. A day can be negative while its minute is always between 0 and 1439. Player time jumps and upcoming event selection also work before day zero.
- Preserves the local clause-level check for who holds an object. The regression tests use fictional examples.

## 1.56.1 — 2026-12-08

- **Where an object stands is not who holds it.** Reported: the engine stopped at a message with `"the silver box standing by the shoe cabinet" presupposes <box>.holder=<the player>, but the actual state is <someone else>`, a few hours of story after the player had handed the box over. The sentence said where the box was, not who had it; the reviewer made a holder of it. Two changes:
  - The reviewer is told that a holder is claimed only where the words say who has, carries, keeps or owns the object; where a thing stands, lies or is stored says nothing about it. (Measured with the model in use on made-up scenes: the old instructions drew a holder from "stands by the shoe cabinet" in 1 of 6 readings, the new ones in 0 of 6; a reply that does say someone else has kept the object all along is still sent back.)
  - In code: a holder claim that disagrees with the records is ignored when the sentence it is quoted from speaks of nobody, neither the claimed holder by a name nor anyone by a pronoun. A sentence that does speak of a person is checked as before.
  - After the update, Retry reads a message the engine stopped at again, under the new rule.

## 1.56.0 — 2026-12-08

- **A record of the game can be corrected by hand.** The inspector's 当前事实 page has a ✎ on every fact: give the new value (or remove the fact), or add a fact the entity does not have yet. No model is asked. It is the same kind of record as a copilot correction and is checked the same way: the entity, the predicate and the value must be real, a value that changes nothing is refused, and what a HARD event that has not happened results in cannot be set.
  - Not stuck: the change is recorded at once, after the last message.
  - Stuck (the engine stopped at a message, or every draft of a reply was sent back): the engine tries the change first, exactly as it tries a copilot proposal (on a copy of the game, or by running the turn), and it then waits for approval in the copilot dialog. A change the engine cannot go on with is refused with the reasons, and nothing is changed.
  - Corrections are listed at the top of the page (and in the copilot dialog) with **撤销**; this game's records only, never the pack.

## 1.55.0 — 2026-12-07

- **Copilot (许愿): a way out when the game is stuck over what the records say.** When every draft of a reply is sent back, or the engine stops at a message, the status bar shows **许愿**. The player says in their own words what they want; a model (its connection profile and its instructions are the player's choice, in the new Copilot card of the settings) proposes a correction of the records: a set of recorded facts changed from the stuck point on, with one sentence of what is true in this game.
  - **A proposal is tried by the engine before the player sees it.** Its entities, predicates and values are checked in code. Then, for a stopped message, the game is replayed on a copy with the correction in place, and the message and everything after it are read again by the real review. For a failed turn the correction is put in provisionally and the turn itself is run; when a reply passes, the turn waits for the player with that reply. A proposal the engine refuses is never shown: it goes back to the copilot with the engine's reasons (up to three proposals for a stopped message, two for a turn).
  - **Approved or refused whole.** What is shown passed as one whole, so it is taken as one whole. Approve: the correction is recorded (and for a turn the reply that passed is published). Refuse: nothing of it stays, no reply is published. Nothing of the game changes while a proposal waits; a proposal that waited while the conversation was changed no longer applies.
  - **按原样接受 (take it as it stands).** When no change of facts gets through (the problem is not about a recorded fact), or on the player's own button without the copilot, the stopped message or this turn's reply is taken as it is: what the review held against it is waived (and listed), and where it takes a recorded fact to be otherwise, its version is recorded, so the next reply does not meet the same wall. A message taken this way is read the same way when the conversation is read again.
  - A correction is an ordinary record of the game: it is replayed, it is told to later checks ("where an earlier record disagrees, this holds"), and it is listed in the copilot dialog with **撤销**, which takes it out whole.
  - It changes this game's records only, never the pack, and never to what a HARD event that has not happened results in (that comes with the event).

## 1.54.4 — 2026-12-07

- **The status bar says in full what conflicts.** Reported: with "Conflict needs attention" the bar showed one cut line and no way to read the rest. A Details button is now there in that state: it opens the message number, the passage in question and every reason, with a Copy button.

## 1.54.3 — 2026-12-07

- **A turn no longer fails over who holds an object since long ago.** Reported: every reply was sent back with `presupposes <a box>.holder=…, but the actual state is <the player>` about a box that had been handed over a month of story earlier. Two old records were behind it: one filed the box with the player although its own summary said someone else took it, and the next gave the right holder but "for 60 minutes"; when the minutes ran out the box was, in the engine's books, back with the player for good. Two changes:
  - Who holds an object no longer ends by the clock. A `holder` set "for n minutes" holds until the object changes hands (until a canon event still ends it), in new records and in the replay of existing games, so a game with such a record is right again after the update. The reviewer is told that `holder` is always lasting.
  - A reply that takes an object to be with someone else than recorded is no longer sent back when the recorded holder was set more than a day of story time ago: the reply's holder is recorded, with a warning in the turn's trace. Within a day the check is as before (an object does not change hands unseen in the middle of a scene), and a holder that is the outcome of a pending HARD event is never taken this way.

## 1.54.2 — 2026-12-07 (pack 7.1.1)

- **The Canon Engine drawer in the extensions panel opens and closes the right way round.** Reported: the arrow showed "closed" while the settings were open, and after every reload the settings were open again. The drawer's content carried the engine's own layout rule (`display:flex`), which overrode the Tavern's rule that keeps a drawer's content hidden until it is opened; a click then hid it and turned the arrow to "open". The layout now sits on an element inside the drawer's content, so the Tavern alone shows and hides it: closed after a load, like every other extension's drawer.

## The FGO pack is in `examples/` — 2026-12-07

`examples/fgo-chronicle.canon.json` (1.0.0): the *Fate/Grand Order* main-story chronicle in Chinese, 3,721 events, 1,069 entities (462 people), 31 arcs, 662 relations with forms of address, natures and ways of thinking, and combat. It is the pack rebuilt by hand over the entries below, public from now on and kept up to date there whenever it is rebuilt (`pack.release` in `tools/pack-builder/projects/fgo-cn.json`, so a build whose content differs from the published file asks for a higher version). The pack's own `sources` entry and description now name the servant profiles beside the scripts and say it was read by hand. Its sources and whose work the game is: `examples/README.md`. With the pack public, the combat decisions and the combat file built from them (`projects/fgo-cn.combat-review.json`, `projects/fgo-cn.combat.json`) are in the repository too, like the Toaru ones; the downloaded scripts, profiles and model outputs under `work/` stay local.

## pack-builder: combat for the FGO pack, read by hand — 2026-12-07

The FGO pack now carries what a fight needs: the setting, each person's place in it, their abilities, their 对抗倾向 and the original story's fights. FGO has no setting wiki, so the setting is written by hand (46 nodes: the kinds of fighter, the rules of servants, the class skills, a few things several people share). Who is what comes from the data and from the events: every one of the 462 people is linked (servant, class and class skills from the servant profile mapped to them; living people, gods, fairies, Crypters and the rest by hand), with the event from which or until which it holds where a person changes (a class change, a living person who returns as a servant, a possession that ends). The model proposed abilities and 对抗倾向 for each person from the profile mapped to them; all of it was read. An ability stays only where the profile or an event of the pack states it, trimmed to what a fight uses; 61 abilities rest on the events and not on a page (written by hand, or a proposal for someone with no page kept after reading) and are marked `generated`. 793 abilities on 291 people and three objects, each with the time it holds where it changes. 对抗倾向 is kept where it agrees with the person's events, corrected where it does not, 「照常人」 where the proposal invented specifics, and written from the events for people with no page: 502 versions for the 462 people, a later version where someone fights differently from some event on. Of the 923 fights proposed as precedents, 449 are in the pack. A last pass read the result the way the engine reads it, at several times of the story, and found what the per-item reading had not: abilities and 对抗倾向 that belonged to the other of two 灵基, and a noble phantasm dated to the wrong chapter (checked against the script line).

One builder fix: an ability whose id another person already has gets a number, and the same person's uses (`of`) of it now follow it to the new id; before, they pointed at the other person's ability and `place` stopped. Four texts of the core pack found wrong while reading fights are corrected in `projects/fgo-cn.review.json`. The FGO combat decisions and the combat file built from them carry ability texts close to the profiles' own wording, so they stay on this machine with the pack (`.gitignore`). canon-lint 0 errors, 0 warnings; builder checks 0 problems; 121 builder tests.

## pack-builder: the FGO relations read to the end, and every alias of the pack — 2026-12-07

The last tier of the FGO relations is read: the 629 pairs that share 8 to 14 events, the same way as the tiers before (the model proposed, every proposal was read against the two people's shared events and, where a summary was not enough, the script; what stays was written by hand). 214 of them are in the pack, 415 are no relation. `tools/pack-builder/projects/fgo-cn.relations.json` now holds 662 relations out of the 1329 pairs read, with the reason for each of the 667 that are none. The new pairs have their forms of address too, checked the same way as before against the lines each one speaks: the file now carries 1089 forms in 990 views, in 487 of the pairs.

Reading the forms of address showed that the pack's aliases had never been read as a whole, so they were: all 2217, against the scripts. 191 are gone (`projects/fgo-cn.review.json`). An alias was taken out when it names someone or something else (异邦的魔术师 stood on 千子村正 and is what the fairies call 藤丸立香; 奥特瑙斯 stood on 玛修 and is her armour; 反抗者少年 stood on a child of another chapter), when it is a common word or a title many carry (爷爷, 侦探, 骑士王, 罗马皇帝, 牢房, 密林: the engine takes an alias for this entity wherever the word stands), or when it is no name at all (an editing note, a label nested in itself). Names a disguise goes by, nicknames and epithets only one person carries stay.

Two corrections of events came out of the same reading. The enemy that calls itself 麦克白 in Shinjuku is a phantom made after a character of Shakespeare's and only drawn with 罗摩's looks; 罗摩 is no longer in that event. Three events of the sixth Lostbelt said the sage who talks with 诺克娜蕾 was 奥伯龙 in disguise; the script has 贤者格里姆 there and never names 奥伯龙, and the text says so now.

Builder change, with its test (120 tests):

- **A dropped alias stays dropped when a merge brings it back.** An entity merged into another leaves its name there as an alias. `aliases_drop` was applied before the merges, so such a name could not be dropped and the drop was reported as matching nothing; it holds for the merged entity now, and a drop that names nothing is still reported.

canon-lint 0 errors, 0 warnings; builder checks 0 problems. The pack stays local.

## pack-builder: forms of address in the FGO relations, taken from the scripts — 2026-12-07

The 448 relations of the FGO pack now say how the two address each other: 799 forms in 730 views, in 336 of the pairs. The `address` step's proposals were not taken as they came. FGO has no page that says who calls whom what, so the model answers from its memory of the work, and 102 of the 348 forms it proposed are in no line the speaker says. Each form was checked against the scripts instead: for every pair and each side, the lines that person speaks in the quests the two share were searched for forms built on the other's names and for titles standing as an address (御主, 前辈, 主公, 船长, 新所长 …), counted stage by stage of the relation, and read. A form is in the pack only where the speaker's own lines say it; a stage's forms are the ones said in that stage (伽内什小姐 in India, 吉娜可 in Dubai), and a name worn for a while carries its condition (「美狄亚」 while 喀耳刻 passes for her, 「新宿的Archer」 before 莫里亚蒂's name is known). The other's plain full name is never listed, so a side that only ever uses it has no form: 112 pairs have none.

The pack stays local.

## pack-builder: the FGO relations read down to 15 shared events — 2026-12-07

The 185 pairs of the FGO pack that share 15 to 19 events are read as well, the same way: the model proposed, every proposal was read against the two people's shared events, and what stays was written by hand. 65 of them are in the pack, 120 are no relation (same party, a voice on the line, only met on the battlefield). `tools/pack-builder/projects/fgo-cn.relations.json` now holds 448 relations out of 700 pairs read, with the reason for each of the 252 that are none; the review list of people who share many events and have no relation is empty. Eight places where the pack text wrote the player's character as 她 say 他 now (`projects/fgo-cn.review.json`). canon-lint 0 errors, 0 warnings; builder checks 0 problems. Pairs sharing 8 to 14 events are not read. The pack stays local.

## pack-builder: the relations of the FGO pack read pair by pair — 2026-12-06

The FGO pack now carries relations between people, each read by hand: `tools/pack-builder/projects/fgo-cn.relations.json`. The model proposed for the 515 pairs that share 20 events or more; every proposal was read against the two people's shared events. 383 pairs are in the pack (382 of them changed by hand, most written whole), 132 were found to be no relation (two people in the same party, or one of them only a voice on the line). What the reading took out: stages that were a talk, a rescue or a farewell and not a change of the relation; a later summoning of a servant treated as the same person with the earlier one's memories; lines, forms of address and inner thoughts the events do not have; the player's character written as 她. A last pass re-read the texts taken over early against the rules settled later. canon-lint 0 errors, 0 warnings; builder checks 0 problems. Pairs sharing fewer than 20 events are not read yet. The pack stays local.

Builder changes, each with its test (119 tests):

- **A name that starts like a connective is not a sentence that lost its first half.** The check for broken text took 「但丁…」 for a sentence starting with 「但」; a text that starts with a name of the pack is whole.
- **Pairs a person read and found no relation in are decided.** The review list of people who share many events and have no relation leaves out the pairs in the verified file's `rejected`.

## pack-builder: the people of the FGO pack read one by one (常态, 思考方式) — 2026-12-06

The FGO pack's people now have their 常态 and 思考方式, each read by hand. The model's proposals were only that: all 338 常态 and all 253 思考方式 were read against the person's profile and the pack's events, and the decisions are in `tools/pack-builder/projects/fgo-cn.review.json` (`minds`: 215 people). 常态 changed for 171 people: perception the power does not give taken out, 21 versions dropped that were an injury or a turn of the plot, versions added where a person comes back in another form, living people rewritten without a servant's powers, three people who have none. 思考方式 changed for 34 (a name or an event of the story written away, a level set right), and 42 written whole by hand for the people of the story who are not servants and so have no page (every such person in 15 events or more, except the player's own character, an animal and an infant). 14 entity descriptions corrected on the way. The finished pack was read back against every decision: none lost. canon-lint 0 errors, 0 warnings; builder checks 0 problems. The pack and the profiles stay local.

Builder changes, each with its test (119 tests):

- **Servant profiles are a person's page (`atlas.profiles`).** FGO has no wiki in the project; the game's own profile of a servant is the page 常态, 思考方式, relations, forms of address and combat read. Which profile belongs to which person of the pack is written by hand (entity id → servant ids): one name is several servants, and a person of the story is not always the servant of that name. `fetch` downloads the profiles; an entity or a servant that is not there is reported.
- **A person's decisions on people (`minds` in the review file).** `null` takes away what the model wrote for someone who has none (a 常态, one version of it, a 思考方式); a version the model left out is added when its four texts are given; `from_event` moves a version to the event where the change really is; a 思考方式 is written whole for a person who had none (deliberation, sharpness and approach given). What matches nothing is reported, as is a level the engine does not know.

## pack-builder: the FGO project rebuilt by hand to the current pack rules — 2026-12-06

The FGO main-story project (`fgo-cn`) is at the pack scheme of 1.33 and later: every time checked, every state with its end, what an event changes beyond itself written out, no review marks. All 31 chapters were read event by event against the summaries and, where a decision hung on it, the scripts; the decisions are in `tools/pack-builder/projects/fgo-cn.review.json` (3721 events, 2804 ends, 1374 event corrections, 891 pairs of look-alike events decided). The pack itself is built locally from the game's scripts and is not in the repository. Result: canon-lint 0 errors, 0 warnings; builder checks 0 problems.

Builder changes made on the way, each with its test (117 tests):

- **Atlas scripts.** A quest that offers an earlier quest's story again (nine lines in ten the same) is not read twice. Who speaks is read from what the script calls them, not from the figure: a shared figure draws several people, a stray label on a servant's figure is no name, a hidden 「？？？」 line takes the name its figure is given in the same script, and 「？？？」 itself is nobody's name. A quest filed under another chapter's map can be moved (`atlas.quest_war`); people the adapter would join stay apart with `atlas.distinct_characters`.
- **Corrections.** `entities.<id>.new` adds an entity the summaries never made; `events.<id>.at` / `about` say where an event happens or what place it is only about; `secret` makes an event a secret of the people named without putting them at the scene. A baseline fact two merged entities both had is said once. Place frames are worked out after the corrections.
- **Ends and impacts.** A decision is found under the id the pack ends up with (a person's merge or recast), before an older proposal under the earlier id; an impact with `replace` takes out the event's own state also when that state was written for an entity merged later; a recovery in a summary no longer cuts short an end a person decided; two states that a merge puts on one entity and predicate are decided once; the proposals of entities and events that are gone are pruned.
- **One event told twice.** "Until the story ends" does not end at an event that is another one told again; a state the retelling brings to the kept event ends as decided for the kept event.
- **Times.** The pack covers its events as they finally are, a day either side, and the baseline is where that starts (a scene of long ago a person dated lay before the baseline). A person's words on a time stay when the window happens to be the builder's first guess, so a hand estimate always reads as one. The project's `timeline.anchors` now carry the hand calendar's first day of every chapter.
- **A person's decisions hold in the built pack.** Read back against the review file, the finished pack had lost some: a member a person had dropped from an organization's opening list came back under the id a later merge gave them; the end a person gave a holding (who has the grail) was not applied when the holder had been merged, or when the holding was a checked impact; a state written by hand beside an event's own state of another value was left out without a word. A drop now follows merges; a holding ends when a person says so; a hand state stands where the event's own was dropped, and is flagged where both remain.
- **Checks.** `checks.latin_ok` lists the setting's own Latin words; other English in Chinese text is reported.

## 1.54.1 — 2026-12-01 (pack 7.1.1)

- **A reply that runs past midnight no longer fails as "time moves backwards".** Reported: the story was at 19:25, the reply ran to 02:40 the next morning, and the reviewer wrote 02:40 on the same day; the turn was stopped as story time going back, on every reroll and every branch. A time the reviewer gives on the clock's own day more than half a day before the clock (its scene end, or a time the reply reaches) is now read as the next day; a time given on an earlier day stays a past day. The reviewer is also told that a time after midnight is on the next day.

## 1.54.0 — 2026-11-30 (pack 7.1.1)

- **The large window shows the 设定 graph three steps out.** The panel's graph stays two steps out (at most 60 points); the large window goes one step further (at most 160 points), by the same rules (never through another person, people only around the focus), on a third ring.
- **The graph's layout gives each part the room it needs.** A sector is as wide as what it leads to needs on every ring, plus an even share of what is left; a first ring written along the radius takes only the room such a name needs. Before, a crowded first ring took the whole turn and a node with many links squeezed them together. A name along the radius stops short (…) where what its point leads to sits on the next ring, and a name is written only where it fits beside the next at its size; whole names show under the pointer, as before.

## 1.53.0 — 2026-11-30 (pack 7.1.1)

- **The 设定 graph opens in a large window.** The graph in the inspector's 设定 page has a ⤢ button in its corner: it shows the same graph in a window over the whole page, with its names written larger, while the panel keeps its size. Clicking a point there centres on it as in the panel (the panel's page follows); ✕, Esc or a click beside the window closes it (Esc no longer closes the panel while the window is open).

## 1.51.8 — 2026-11-26 (pack 7.1.1)

- **A reply the model gives as a tool call is read as the reply.** Some presets make the story model answer through a tool (one reported: `mie_reply`, with fields such as story_scene, status and think); the preset's own extension turns the call into text for ordinary replies, but Canon Engine's draft is a quiet generation it does not see, and Canon also dropped tool calls when it folded its streamed request back into one reply. The draft came back with no text (finish `tool_calls`), was resent once as empty, and the turn failed. Canon now keeps the tool calls, and when a draft has no text it takes the call's text fields as the reply, in the order given: a single field as it is, several each in a tag of its name (a field that already starts with its tag stays as it is, so the preset's own display rules still apply); fields named think, thinking, reasoning or analysis go to the reply's reasoning block. Arguments cut off at the output limit are read as far as they go. Nothing else about a preset is adapted.

## 1.51.7 — 2026-11-25 (pack 7.1.1)

- **A call's time limit counts from when it is sent, not from when it was queued.** A new user's first game timed out. SillyTavern's Canon Engine sends one model call at a time, and the first turn's 本局设定 check queues all its parts at once (tens of them), each with the 5-minute call limit already running. With a model that takes 20 seconds a part, the later parts used up their whole limit waiting in the queue and failed without ever being sent, were tried once more the same way, and were then left unchecked; the second looks at rewrites queued behind them were skipped the same way. (With DeepSeek at about 7 seconds a part the queue stayed under the limit, which is why it did not show in testing.) The limit now starts when the call goes out, and the check's parts and second looks have no whole-step limit counted from the queue; each call still has its own limit and a bounded number of tries.

## 1.51.6 — 2026-11-25 (pack 7.1.1)

- **称呼 are of people, organizations and objects, not places.** The 称呼 page showed 「宿舍楼下」 and 「隔壁宿舍」 as 宿舍: a spot below the dorm and the room next door, neither a name of the dorm, kept for hours as if they were. The table is for who words mean (the people a fight or a reply is about, an organization, the thing someone holds); nothing reads a place's words through it. Words for places and other things are no longer written down, and those written before are left out (they disappear from the page in games already started). The panel does not take a place either. Within the turn that reads them, such words still lead to the place.

## 1.51.5 — 2026-11-25 (pack 7.1.1)

- **A copy installed from main says so.** main carries changes not yet verified. When Canon Engine finds (through SillyTavern's own extension API) that it was installed from the main branch, it shows a popup once per commit: what main is, and how to install a verified version instead. The new **`release`** branch is always the latest version that was tested end to end (each is also a tag); installed from it, SillyTavern's update keeps you there. A tag can be installed as well, but SillyTavern cannot update a tag install (its update and branch switch only know branches). Installs from `release`, from a tag, or not from git show nothing.

## 1.51.4 — 2026-11-25 (pack 7.1.1)

- **The second look may quote two changes together.** 「常盘台中学目前有两名 Level 5」 is untrue only from two changes at once (the player is a Level 5; the player is a student there); asked for one change's words, the second look compared each alone and kept the old count. It may now quote several changes, each quote checked as a change's own words. A Persona that says its character is a Level 5 "not counted among the seven" is still read as it is written: the count of seven may stay.

## 1.51.3 — 2026-11-25 (pack 7.1.1)

- **Each rewrite of this game's world gets a second look.** In both live games the check rewrote 白井黑子 (and 常盘台宿舍, 洁斋雪紫) so that she was no longer 美琴's roommate, because the player "lives next to 美琴 and has no roommate". Replayed, the check did so in two runs of three, and a rule against it in its instructions did not stop it. Every rewrite or removal the check proposes is now asked about on its own: what the text's words are about, the change's own words about that same thing (quoted, and the quote is checked against the changes), and only then whether they cannot both hold. One that does not hold up is not made and is listed under 未采用的改写 with why. On the live cases this stopped 8 of the 9 wrong rewrites and kept 17 of 18 right ones, for about $0.005 a game. A second look that fails leaves the verdict as it was.
- **本局设定 say whose each thing is.** One change was read as 「……住在御坂美琴隔壁宿舍……该宿舍没有舍友」, which can be read as 美琴's room. Each change now names every person and says when a detail (a room, a roommate, a post) is the player's own.

## 1.51.2 — 2026-11-25 (pack 7.1.1)

- **A person's name finds texts only with what the change is about.** With 塞拉菲娜 (12 changes: who knows her secret, whom she is friends with, whom she lives next to) the first game's check read 2788 texts in 71 calls, $0.30 at peak: the Persona reading marked those people as altered, and every text about each of them (100–550 apiece) was read. A text can contradict "土御门 knows her secret" only where it also speaks of what the change is about. A person's name now searches only together with another word of the same change that is not a person's name and not another name of the same one (美琴 with 宿舍, not 美琴 with 超电磁炮); an altered word that is common in the world (学园都市, 暗部) the same way. A change that names nothing else still reads every text about its person. The reading is also told plainly that knowing the player, being their friend, lover, neighbor, superior or subordinate changes nothing about that person. On the live games' own changes: 880–1675 texts for 塞拉菲娜 instead of 1800–2790, 314 for 神光爱丽丝 instead of 1468; none of the 16 and 9 texts the games changed was left out.

## 1.51.1 — 2026-11-25 (pack 7.1.1)

- **What a change alters is found under its other names when it is given as an entry's title.** In the live test the Persona reading gave the altered thing as the lorebook entry's title, 「Level 5/超能力者」, instead of copying the word from the change's terms, so 超能力者 did not search, and a text that says only 「七位超能力者」 was not checked. An altered thing now finds by the keys of an entry whose title it is, by its parts that are terms, and by a longer term naming it (never by a shorter word inside it: 学园都市 in 学园都市统括理事会). The reading is told to copy the words from terms, and that what a change alters never decides whether the change is listed.

## 1.51.0 — 2026-11-25 (pack 7.1.1)

- **The 本局设定 check reads only what a change could make untrue.** Measured live with every request's usage (魔禁, 神光爱丽丝, a first game): the first turn cost $0.36 at peak prices, and $0.24 of it was this check. It read 2321 lorebook entries and pack texts in full in 59 calls, because a text was read when it had any word of any change, and words like 学园都市, 御坂美琴 and 能力者 are in a fifth of the world's texts. None of the 13 texts the check changed was found by those words alone: each had a word for what a change alters (Level 5, 超能力者, 宿舍, 常盘台中学). Reading the Persona's 本局设定 now also says, for each change, which of its words name what it alters (a count or ranking, a post or group whose members change, a person whose own facts change). Those words always search, with the other keys of the lorebook entry about that thing (超能力者 for Level 5). The change's other words search only where they are not common in this world (in at most 4% of its texts; for a change only about the player, 1%). A change that alters a common thing ("美琴 is a boy here") still reads every text about it, and a change added by hand searches with all its words, as before. Tried on the live game's own requests: 484 texts read instead of 2548, and none of the texts the old check changed was left out. Small worlds (under 300 texts) search as before.
- **Requests are laid out for the provider's prompt cache.** DeepSeek charges about 2% for input it has seen at the start of an earlier request. Each task's input began with what changes every call (the reply being checked, the current time), so most of a turn's input was paid in full. A task's fields now go from what holds for the whole game, through the large context, to what changes every call, with the thing the call is about last. The review's instruction about companions' chance events is part of its instructions every turn (it was there only on some turns, and its instructions then differed). On the live game's 173 requests this serves about a fifth more of the input from the cache (integrate 19% → 49%, impact 10% → 67%).
- **The memo says why it reused nothing after an update.** When an update changes how a step asks the model, the answers earlier games got the old way are dropped (they could never be found again) and the turn's timing line says which steps were asked anew, instead of only showing nothing reused. This release changes how 本局设定 is read: the first game with each Persona reads it and checks the world once more.
- **What each task cost.** The usage of every analysis call is now kept per task (calls, input, the part served from the cache, output, cost) with the turn's timings.

## 1.50.3 — 2026-11-23 (pack 7.1.1)

- **The inspector's search box works with an input method.** On 设定 and 战斗 every key rebuilt the page, search box included, and a Chinese input method lost its composition: typing yubanmeiqin gave 「yyubanmmeiqin」 and no candidates. A rebuild now leaves the search box alone, nothing is searched while a word is being composed (only once the characters are chosen), and those two pages wait a moment after the last key. An engine refresh while typing on any page keeps the box as well.

## 1.50.2 — 2026-11-23 (pack 7.1.1)

- **设定 has its own page.** The pack's setting (concepts, rules, abilities, precedents, dangers, and the graph) was the last part of the 战斗 page. It is not only used in fights any more: 主动敌对 finds who may come for the player among the dangers of a place, and the player's abilities are linked to it. It is now 检查面板 → 世界 → 设定. A node's name on the 战斗 page opens it there.

## 1.50.1 — 2026-11-23 (pack 7.1.1)

- **The saving holds for a game started at another time too.** In the live test, a game with the same Persona started a day earlier paid the whole lorebook check again. The Persona reading is given who is in each organization at the start time, which differs from day to day (ITEM, the armed Level 0 group), so it is read again, and it also wrote the 本局设定 changes, worded a little differently each time. 本局设定 is now read on its own from the Persona, the world's description and the lorebook background, nothing that depends on the time, and the check is given the player by name only. A game at another start time takes the same changes and all their verdicts.
- **A place inside the recorded one is no contradiction.** The reviewer refused a reply in which Index says 当麻 should be at the dormitory, because his recorded whereabouts were Academy City, and added its own guess of what she would do. A contradiction now needs a record that rules it out: a room of a building, a building of a district or city, agrees with it.

## 1.50.0 — 2026-11-23 (pack 7.1.1)

- **A new game does not pay again for what an earlier game asked.** Binding a pack never called the model. What made a first turn cost four to five times a normal one was reading the Persona against the world and checking the lorebook and the pack's texts against the Persona's 本局设定: 43 to 115 calls, every new game, with the same answers. These answers are now kept beside the pack (`canon-memo-….json` in SillyTavern's user files) and reused by any later game with the same pack, Persona and lorebook entries; only what changed is asked again (an edited lorebook entry is the only text checked again). Whether a companion knows their next canon event is kept the same way. The turn's timing line shows how many answers were reused. 重新检查 still asks everything anew. Packs and chats are unchanged.

## 1.49.10 — 2026-11-22 (pack 7.1.1)

- **Someone taking an object is not who held it.** In the reply, the player character stole the archive key from the archivist's desk. The reply's newcomer was taken for the archivist because their words had the key in them. An object that changes hands in the reply no longer tells who a newcomer is.
- **The browser tests run again.** The mock model had no answers for the tasks added since 1.46 (who a newcomer is, reading the Persona's abilities). Its Persona reading still gave a field the format had dropped, and one test still wrote a person's 常态 and 思考方式 in the format from before 1.47. Every turn had failed at the Persona reading, so 22 of 111 checks passed. All 127 now pass, and the story session's 12 pass as well.

## 1.49.9 — 2026-11-22 (pack 7.1.1)

- **A pack without combat tells its people apart too.** Telling who a described newcomer is had sat with the fight analysis, and a pack whose story has no fighting skipped it altogether. It is now done in any pack. Only things at work in a fight still need a pack with combat.

## 1.49.8 — 2026-11-22 (pack 7.1.1)

- **Someone the story brought in is who the next message may mean.** The reply registered the crew-cut thug as a new person 「寸头混混」. The next message's 「那个寸头」 could not be read as him: the reading was not shown who was with the player, and the list of whom a newcomer might be held only the setting's people. So the thug was taken for 杉谷. The people with the player character where the last reply ended are now shown to the reading, and the people the story brought in are offered as candidates too.

## 1.49.7 — 2026-11-22 (pack 7.1.1)

- **Who a newcomer is, outside a fight too.** Two thugs blocked the player's way, and one of them held the gun 滨面 held at that moment. Nobody had fought yet, so nobody asked who he was. The reply then made him a new person 「金发刺猬头混混」, and the next turn's gun was "his" against the world's 滨面. The people the player's message describes are now told apart whether or not a fight is under way. This covers a fight's newcomers and the people the reading described but could not name: by the message's own references, by what they hold, or by asking with candidates. Only things at work in a fight are left to fights. A newcomer the reply introduces holding an object the world says someone holds now is that someone, unless the reply also names them separately.

## 1.49.6 — 2026-11-22 (pack 7.1.1)

- **称呼: a bare word for a kind of person is not written down.** The reply's 「混混」 was written down as 滨面, so the next thug in the scene would have been him too. A description now stands for someone only if it says more than a kind: at least three CJK characters or two words (「金发混混」, "the blond thug"). A nickname is another name and is kept as it is.

## 1.49.5 — 2026-11-22 (pack 7.1.1)

- **称呼: words that only point at a place are not written down.** 「那边」 had been written down as a street. Words such as 那边, 这里 and there are now left out, like 那家伙 and 这位先生.
- **The same word of the player's twice is one record.** Adding words in 称呼 that already meant that one wrote a second record, so 撤销 took back only one of the two and the words still held. A word the player has already given (or already taken away) is now not written again.

## 1.49.4 — 2026-11-22 (pack 7.1.1)

- **A newcomer whose words have an organization in them is a person.** 「扎着双马尾的风纪委员少女」 has 风纪委员 in it. The loose name match took her for the organization, which then fought in her place, and nobody asked who she was. This mistake is older than 称呼. A fight's newcomer is now only ever a person, and the people a fight names are found by exact name. A newcomer the reply introduces is someone known only if that one is of the same kind.
- **What the reading of the reply finds is kept only for someone in the scene.** The reply's 「御坂美琴的妹妹」 meant the goggled sister standing right there, but the reading took it for 最后之作, who was nowhere near. That mistake was written down. The reading's words for someone are now written down only if the review finds that one in the scene: present, part of it, or in what happens in it. The review's own finding (a newcomer who is someone known) always stands.

## 1.49.3 — 2026-11-22 (pack 7.1.1)

- **Each newcomer of a fight gets their own candidates.** A thief and a twin-tailed girl of 风纪委员 who appeared out of thin air came into the same fight. The list of people they might be has 16 places: the people near the story took 8, and the thief's best took the other 8. 白井黑子, the girl's best match, was never offered, so the girl was taken for someone else (炸纺). Each newcomer now gets their best in turn, and keeps at least four places of their own.
- **称呼: words that only point are not written down.** 「那家伙」 and 「这位先生」 had been written down as 滨面. Words made only of a demonstrative and a word for anyone (那家伙, 这位先生, that guy) say nothing about whom they mean, and are now left out like pronouns. Words the reading calls something other than a person, place, object or organization (the player's power 「光之实体」) no longer mean a person.

## 1.49.2 — 2026-11-22 (pack 7.1.1)

- **称呼: only words that describe someone or are another name of theirs, of the right kind.** The reading of the player's message called 「公园的自动贩卖机」 the park "directly" (the machine is in the park), and the words were written down as the park. The next message's 「机器」 was then the park too. Words are now written down only when the reading calls them a description or another name (never "direct" words that are no name of theirs). They must also be of the kind the reading says the words are: the reading of the player's message now says what each phrase is (a person, place, object or organization), as the reading of the reply already did. The reading is also told that a candidate is the entity the phrase is, never one it is only in or near.

## 1.49.1 — 2026-11-22 (pack 7.1.1)

- **Someone a canon event brings in is the story's, not a departure from the ruling.** 半藏 had to come to 滨面 in the reply (their meeting comes without warning while 滨面 is with the player). The review then called his arrival, and the player character's answer to him, a departure from the fight's ruling. The two requirements left no reply that could pass. A ruling departure about a person whom a canon event brings into the reply, and who is not in the fight, is now a note, not a reason to write the reply again. The reviewer is also told so.

## 1.49.0 — 2026-11-22 (pack 7.1.1)

- **称呼: one table of whom the words of the story mean.** The same kind of mistake kept coming back: the fight knew 「金发混混」 as 滨面 and the reply made him a new person; what the player asserted of 「金发混混」 was the words, nobody; the reply's 「爱丽丝」, the player character, was filed on 爱丽丝·异典. It had been fixed at least nine times, each in the step where it showed. The cause was that each step (reading the player's message, who a fight's newcomer is, reading and reviewing the reply, the ruling) looked words up on its own, about thirty places with slightly different rules, and what one step found was never kept for the next. Now:
  - each step writes down whom it found words to mean, with the message or reply (a reference with one candidate by words that are not a name of theirs, never a pronoun; a fight's newcomer; a reply's newcomer the review says is someone known);
  - every step looks words up through one lookup: this turn's words, then the table, then names. A name the player character shares with someone is the player character unless the text names the other by a name of their own;
  - words found in the text hold for the scene: they are over three hours of story time after they were last used for that one. A message or reply that moves time on is read at that time;
  - the reading steps are shown the words in force, and the ruling each fighter's;
  - 检查面板 → 世界 → 称呼 shows them (whom, which step, the quote, until when). The player can make words mean someone from now on, say words are not someone, or take back their own word.
  - The fight no longer keeps its own list of whom it identified (`FightChange.identified` is gone); the 战斗 page shows the table's words for each fighter.

## 1.48.6 — 2026-11-22 (pack 7.1.1)

- **A link quoted as someone's state.** The ruling cited 「是 level-0」 as what is so of 滨面 (`world:hamazura-shiage`). That line is one of his links, so the basis was dropped. A `world:` basis whose words are one of that person's link lines now counts as that node.

## 1.48.5 — 2026-11-22 (pack 7.1.1)

- **What the player asserts names entities, never words.** 「一个金发混混手持女式手枪」 set the gun's holder to the words 「金发混混」, which are nobody. So although the fight knew the thug as 滨面, the ruling found no one holding the gun and dropped its handover. A person or object a player's assertion names is now resolved before it is recorded: by id, by the fight's identification of a newcomer (「金发混混」 → 滨面), or by a name that fits exactly one entity. A value that names nobody is left out rather than recorded as words. The fight's identification now runs before the assertions are read.
- **Someone the fight has identified is not new in the reply.** The reply's 「金发混混」 used to become a new person beside 滨面. Now a newcomer the reply introduces under the words the fight identified is that person.
- **A name the player character shares with someone else.** 神光爱丽丝 and the pack's 爱丽丝·异典 are both 「爱丽丝」. The reply's 「爱丽丝低头看了看手里的枪」 was filed on 爱丽丝·异典, and every draft of the turn failed against the gun the player held. In a reply to the player, such a name is now the player character, unless the reply also names the other one by a name only they have.

## 1.48.4 — 2026-11-21 (pack 7.1.1)

- **A handover written by name.** The ruling handed the gun over as 「女式手枪」 instead of its id, and it was dropped as held by nobody. An object or a receiver is now also found by name, among what someone here holds and the people here.

## 1.48.3 — 2026-11-21 (pack 7.1.1)

- **What an event under way hands someone.** At 15:30 the story was inside the window of the event that gives 滨面 the ladies' handgun (15:20–15:40). That event was not settled yet, so the world did not yet say who held the gun. The thug holding it was not known as 滨面, and the gun taken from him belonged to nobody. Until the world says who holds an object, a fight now goes by whom an event under way now, or starting within three hours, hands it to. This applies both to telling who someone is and to what they hold in the ruling.

## 1.48.2 — 2026-11-21 (pack 7.1.1)

- **A device the story keeps is not destroyed in a fight.** Told that the 能力下降 is destroyed only in the raid two days later, the ruling still had Alice cut it open. A thing at work in a fight now stops with how it stops: destroyed, switched off, carried off or out of reach. A ruling that destroys a thing the story keeps, or doesn't say how, is ruled again with that thing marked as not destroyed.
- **Someone known by what they hold.** The blond thug with a ladies' handgun was "too ordinary" to be 滨面, though the gun was the one 滨面 held at that moment. As a result, the gun taken from him belonged to nobody. A newcomer holding an object the world says someone holds now is now that person. Candidates are shown and matched with what they hold (茵蒂克丝 wears the 移动教会).
- **Who may be about now.** The silver-haired nun on the rooftops, an hour before 「茵蒂克丝坠落阳台」, was offered nobody but other nuns. The people of the story's events under way now, or starting within three hours, now count as people who may be here. They come first, for the reading of the message and for telling who a newcomer is.
- **Pack 7.1.1: a state's end is the ends review's.** 麦野 still lay 「倒下」 a year after the fight it came from. The review had made that six hours, but the impact's own "lasting" won. The checked end of a state now decides how long it holds, and 27 states now end where the review said. Each of these was read again, and two that ended before they began were fixed (花野, 马太·利斯). A new builder check finds such ends. States that were only moments long but had been kept for good now end: 埃扎力, 结标, 蜜蚁, 凯莉莎, and 麦野's 「失去战斗能力」.

## 1.48.1 — 2026-11-21 (pack 7.1.0)

- **A fight knows what the story fixes for later.** Alice cut the 能力下降 in a gang's factory two days before the raid in which 美琴 destroys it. The ruling had it cut, and the reply check refused every reply that showed it, so the turn failed. A fight is now told the outcomes of the next HARD events about someone in it, what they hold, or the thing at work in it. Such an outcome does not happen in the fight: the attempt falls short in a way that fits, and a player's outcome that would bring it about is stopped by it. An event whose window is already open is not held back (the fight may be that event).
- **What is so of someone stops an outcome.** "The sword is still in his hand" counted as mere judgement, so the stop was ruled again. A fighter's states, what they hold and the world's record of them are now a basis that stops an outcome, quoted.
- **The names in the Persona.** The Persona was read with `{{user}}` left in it, so 塞拉菲娜's abilities read 「使{{user}}可以复制、操控原初之火」. `{{user}}`, `{{char}}`, `<USER>` and `<BOT>` now become the names, as SillyTavern sends them. The other macros stay as they are: `{{random}}` or `{{time}}` would make the same Persona look changed. A Persona read before this shows as changed once.
- **A person the reading names by an alias.** The reading named the silver-haired nun on the rooftop "index-librorum-prohibitorum", an alias of 茵蒂克丝 written as an id. It matched nobody, so she fought as a stranger. A candidate written as a name now counts as the one entity it names.

## 1.48.0 — 2026-11-21 (pack 7.1.0)

- **A power and its uses.** 神光爱丽丝's 万光统御 was read as five separate abilities: the power itself, plus 光之实体, 光子振动炮, 神经光同步 and 光子手术刀 listed beside it. That caused two problems:
  - the power's text listed all the uses again;
  - its cost (it uses up the light around her) seemed to apply to none of the uses.

  An ability can now be a use of another ability of the same character. A use tells only what is its own, and the power's conditions, cost, limits and counters hold for it too. Fights get the power followed by its uses, and the 身份 page lists the uses under the power. Reading the Persona now gives a power with its uses. The read holds up when the uses don't name the power exactly:
  - a use may name the power by either of its names (the one inside or outside brackets);
  - a use of a use is attached to the power;
  - a name that fits nothing, or uses that point at each other, are kept as standalone abilities, and the notes say so.

  A chat whose identity was read before this release is offered a re-read.
- **An object taken in a fight changes hands in the world.** When Alice tore 阿斯卡隆 out of 后方之水's hands, the ruling only noted 「失去阿斯卡隆」 as a state. The world still had him holding it, so in the next turn the sword still counted as his and not hers. A ruling now says which object changes hands, and who holds it is recorded as a fact. The object's powers go with it, the GM writes the handover, and the panel lists it. The ruling can only move an object someone present holds, and only to someone present.
- **A fight sees what the world says about the fighters.** On the night 上条's right arm is cut off in the original story, a ruling had him block with that arm: the judge saw only the fight's own states. It now also gets each fighter's current facts from the world (an injury, a condition, a form).
- **The Persona is not linked to a kind it only resembles.** Alice was linked to 「普通人」 under the label 「现场权限等同于警备员」.
- **The pack's characters too.** Every character with several abilities was read again, and 107 abilities are now uses of a power:
  - 一方通行's 反射 and 矢量控制;
  - 麦野's 电子射线, 光之护盾 and 反作用力移动;
  - 茵蒂克丝's 自动书记 spells;
  - 欧莉安娜's 速记原典 spells;
  - 垣根's uses of 未元物质;
  - 削板's 骨气.

  Standalone weapons, skills and second powers stay their own abilities.

## 1.47.0 — 2026-11-21 (pack 7.0.0)

- **One record per character, item and organization.** The 战斗设定 graph had written much of the cast a second time. Of its 998 abilities, 944 belonged to a single person, and 56 nodes were things the pack already has as entries, such as 幻想杀手, 阿斯卡隆, 天草式十字凄教 and 英国清教. Now:
  - a person's own powers, an item's function and what an organization is in a fight are written on that entry;
  - the setting keeps only what belongs to no one: kinds of fighter, rules, shared techniques and devices (firearms, a kind of spell), and the original story's fights.
- **What an entry has comes in fixed kinds:** 常态, 思考方式, 对抗倾向, 能力, 设定归属 and 战斗中. Each kind is checked on its own and allowed only on some kinds of entry. Each part of the engine reads only the kinds it needs, which makes adding or fixing one kind a local change. The pack format is now 2.0.0; an older pack is refused with a note to rebuild it.
- **What someone holds and where they belong are facts of the world.** Their item's or organization's powers reach a fight through those facts, so a change in play reaches every part of the engine:
  - 阿斯卡隆 goes with whoever holds it;
  - 幻想杀手 leaves 上条 when 右方之火 cuts it off, and comes back when the golden hand is gone;
  - a member of 天草式 also gets what 英国清教 is, because 天草式 belongs to it.
- **Your character is read like everyone else.** Reading your Persona now produces abilities in the same parts as any character of the world: how it works, what it does, conditions, cost, limits and counters. A part the Persona marks as secret is known only to you and the people it says know your secrets. Fights judge your character by these, and the 身份 page lists them.
- **The pack data was checked item by item.** The Toaru pack (7.0.0) is rebuilt in the new shape:
  - every node's placement was decided by hand;
  - missing facts were added: the members of 英国清教, 必要之恶教会 and 特别例外处理小队, and who holds 幻想杀手, 移动教会, 项圈, 理想放逐, 使徒十字, 含羞草 and 战乱之剑;
  - two entry errors were fixed: 战乱之剑 was entered as a place (it is 玛丽安's sword), and a duplicate entry of 自动书记远程控制灵装 was merged.

## 1.46.6 — 2026-11-21

- **One person is in a fight once.** The man in the white suit at 三泽塾 was in Alice's fight twice:
  - as 奥雷欧斯·伊萨德, whom the reading of your message took the words to mean;
  - as a newcomer described by his looks, who was then matched to his double, 奥雷欧斯替身.

  A newcomer whose words the reading already resolved to one person is now that person.
- **Your character's fame reaches the fight.** 垣根帝督 was ruled to know nothing of Seraphina's powers, though her Persona says nearly everyone knows the fire-loving Level 5 of Tokiwadai. The ruling now gets your character's public identity as what anyone may know of them. Anything beyond that, the others know only from what the story has shown them.

## 1.46.5 — 2026-11-21

- **Your character's short name is theirs.** A reply that called 神光爱丽丝 「爱丽丝」 was refused: the setting has another 爱丽丝 (爱丽丝·异典), and the short name wasn't among your character's names. Reading the Persona now lists every name the story may call them by, including the given or family name alone. A name written in parts (塞拉菲娜·格拉默根) also gets its first and last parts. This takes effect for chats started from now on, since the reading happens when a chat starts.

## 1.46.4 — 2026-11-21

- **A plan step set before now no longer fails the turn.** Alice burst into 三泽塾 at 19:25, while 奥雷欧斯 was mid-attack. The planner kept writing steps for canon beats from earlier that hour. All three proposals were refused as "scheduled entirely in the past", and the turn failed. Such a step can't happen, so it is now dropped, together with the steps that depend on it.

## 1.46.3 — 2026-11-21

- **A HARD canon outcome told in other words is no longer refused.** When your character walked in on 结标淡希 having just attacked 白井黑子, the reply described the injury as 「肩膀与侧腹被金属钉贯穿」, but the pack writes 「肩部与身体多处被螺丝钉、针贯穿」. That counted as a different result, and two replies were sent back. For a fact written as free text, other wording is no conflict. The reviewer's check decides whether the required content is there, and the pack's wording is kept.
- **A state that gets worse takes the old one's place.** Asking in words didn't work: Seraphina's vessel pain piled up as 「隐隐作痛」, 「刺痛加剧」 and 「左臂刺痛」 side by side. Each new state in a ruling now says which current state it replaces, and that one ends.

## 1.46.2 — 2026-11-21

- **A device in a fight can stop, and what it causes ends with it.** Once found, 能力下降 (Capacity Down) stayed "at work" for the whole fight, even after your character burned it. Its headache was given a guessed ten minutes, so it was gone before the next turn. Now:
  - a ruling can say a thing at work stops (destroyed, switched off, carried off), and it leaves the fight;
  - a state can last *while* such a thing goes on (the headache from its noise), and it ends when the thing stops or the fight is over;
  - the panel shows both: the ruling's 「不再起作用」 chip, and 「随「能力下降」」 beside the state.
- **Citing a part of a thing counts.** The ruling cited the device as 「capacity-down:effect」 (the way the fighters' knowledge lists it), and that was thrown away as "not given".
- **Someone with your character is there from the first message.** Out shopping with 御坂美琴 when a thief strikes, she was nobody present, so she could never step in. Whoever your message has with them can now join. Whether someone joins is also judged by what your message makes happen now. Live, a thief who came back at your character with a knife was ruled to have "given up", because the last reply had him run off.
- **A person's own gear isn't a separate thing at work.** 结标淡希's flashlight came into the fight both with her and as a thing of its own once she was identified. Now it only comes with her.
- **A state that gets worse replaces the old one.** 「隐隐作痛」 stayed beside 「刺痛加剧」.
- **Three readings that failed on form, not content, no longer do:**
  - a time past midnight written as minute 1450 of the day before (the planner): it is now read as 00:10 the next day;
  - a profile with `public_identity` both inside `player` and beside it;
  - a remark field beside a field (`scene_groups_note`).

## 1.46.1 — 2026-11-21

- **An ambush by people with no names is a fight again.** A gang of Skill-Out jumping your character recorded no fight at all, so nothing was ruled. The message named the thugs as new people, but listed them under another name among the fighters. Everyone your message brings in as a new person is now in the fight, whatever the fighter list calls them.
- **A device a gang carries is found.** The jamming noise in that ambush was never offered as 能力下降 (Capacity Down), for two reasons:
  - the setting's things were left out when any *possible* person had them (a gang member holds it), not only when a fighter did;
  - your words (刺耳的高频噪音, 头痛欲裂) share no pair of characters with its text (声音, 头疼).

  Now only the fighters' own things are left out, and single characters count too, at half weight. Capacity Down now ranks 2nd–3rd for those words (it was 30th).
- **Your own powers and a fighter's own gear are not "things at work".** Your light shield was matched to 麦野沈利's 光之护盾, your light blade to a generic 切断攻击, 结标淡希's own flashlight to someone else's flashlight weapon, and 神裂火织's sword to 五和's. The call now sees what each fighter has (yours from your Persona), and it answers every thing your message shows, with 「none」 allowed. Asked only for the things at work, it had listed things it said were not ones.
- **A Level 5 is no longer filled in as an ordinary person** or as powered armour: a concept is chosen only when the person is what it says, and never two that contradict each other.
- **A canon event under way reaches the review in full.** The reviewer got the first 220 characters of each event's summary, and for 前方之风入侵 that cut ended before the guards collapse. A reply showing 警备员 and 风纪委员 fall across the city was refused three times, and the turn failed. The review now gets what happens: cause, course and result.
- **A plan step after a HARD event no longer fails the turn.** The planner kept marking steps that come after a HARD event as serving it. Three proposals in a row were refused for that, and the turn failed. Such a step can't serve it, since the deadline doesn't move, so it is dropped together with the steps that depend on it.
- **Allies' shared fights no longer crowd out the rules.** For a fight with 史提尔 the ruling was given nine fights 上条 and 史提尔 had been in together, mostly on the same side. They pushed out the rune rules and the rule for an esper using magic. At most three such fights for the same people now come first; the rest come after the other links.

## 1.46.0 — 2026-11-21

- **Someone you describe without a name can be who you mean.** Live tests found three canon characters entered as anonymous strangers. Each was described by look and ability, not by name: a red-haired girl with a military flashlight (结标淡希), a woman firing a beam (麦野沈利), and a man with white wings bending sunlight (垣根帝督). The ruling then treated them as an ordinary person, a generic esper and a generic angel, and nothing the setting says about them reached it. Now, when your message brings an unnamed person into a fight:
  - the code picks the people of the world whose setting text and lorebook entries share the most with your words;
  - a short call (「who the fighters are」) says whether one of them is meant: their look, ability or equipment, plus the time and place.

  A stranger you made up stays a stranger, and a common look alone never makes someone known. The 战斗 banner shows who was found and how your message called them; hover the name for the reason.
- **Something at work in a fight is part of it.** A piercing noise that gave your character a splitting headache was the setting's 能力下降 (Capacity Down), but the ruling never saw it: the ruling only drew on what the fighters and the place are linked to. The reading of your message now also lists what is at work in the fight besides the fighters: a device running, an object someone uses, an effect on the place. The same call says which of the setting's things it is. That thing stays in the fight until the fight ends, the ruling's walk starts from it as well, and the 战斗 banner lists it (「在起作用的」).
- **A wound no longer hands you the attacker's ability.** A dart that 白井黑子 teleported into your leg linked 金属箭矢传送 to your character, as if you could use it. A state may name a thing of the setting only when it gives the fighter something to use (a weapon picked up, a form taken). A state that names another fighter's ability is not linked.
- **A headache from a noise lasts while the noise does.** The ruling had given it five minutes. A state caused by something that is still going on now lasts until that cause stops.
- **Reading the Persona no longer fails on a misplaced field.** The model sometimes wrote 「public_identity」 next to 「player」 instead of inside it. This was refused three times in a row, and the turn failed. A field written one level too high, when exactly one place can hold it, is now moved there. A refused field is also named when the model is asked again, so it can fix it.

## 1.45.1 — 2026-11-21

- **The setting graph starts somewhere that makes sense.** In a new game, your character is linked to nothing in the setting yet. The graph then fell back to the first concept by name (阿涅泽部队 in the Toaru pack). Its default centre is now the setting's core: the node most linked with other nodes (a concept first). In the Toaru pack that is 能力者, linked with 29 other nodes. The four most linked nodes are also among the 「从这里看」 chips. As before, once you or anyone fighting is linked to something, the graph starts from them.

## 1.45.0 — 2026-11-20

- **The combat setting is a graph.** A list could not show how the nodes hang together. The 战斗设定 section now draws the setting around one centre, a node or a person:
  - **Layout.** The centre sits in the middle; what it links to sits on a ring around it; what those link to sits on an outer ring, inside the sector of what led there, with its names written along the radius. Colour and shape show the kind (people are squares). A link to a precedent someone was in counts as a link. A link from an event still to come is dashed (with 剧透 on).
  - **Interaction.** Click a point to make it the centre: the points glide to their new places. Hover a point to light up its links and see what each one is. Under the graph, the centre is shown in full: its text, an ability's parts, who knows it, and every link both ways.
  - **Moving the centre.** These also change the centre: the 「从这里看」 chips (the people listed above), the folds of concepts, rules and dangers, any blue node name on the page, and the search box (nodes by name or text, people by name).
  - **Light.** It is drawn on one canvas with no library: at most 60 points, people only around the centre (the rest counted). The layout is computed once. Points glide for under a second, then nothing is drawn until the pointer moves.

## 1.44.1 — 2026-11-20

- **Someone quoted in pieces is no longer dropped.** You punched the leader of two thugs, but only the other one was put in the fight (and got the bloody nose). The model had cited the leader with two pieces of your message joined by 「……」, and Canon Engine only accepted a quote that is one continuous piece of the text. The same message sent eight times gave such a quote once. A quote is now accepted when every piece is in the text, in order, and each piece is at least two characters. This holds for every quote Canon Engine checks: new people, facts, states, rulings and the review.

## 1.44.0 — 2026-11-20

- **The combat setting is on the 战斗 page.** The setting's nodes (concepts, rules, abilities, precedents, dangers) could not be seen anywhere: a person's card named what they are linked to, and that was all. The page now ends with a section 「战斗设定」:
  - what the world runs on by default (this used to be a fold under 现在);
  - by default the concepts, rules and dangers, and the nodes the people listed above are linked to;
  - the page's search box also finds any node by its name or its text (at most 40 at a time).
  Each node shows its kind and its gist. 详情 opens the whole text: an ability's parts, who knows it when not everyone does, a precedent's fighters and event, and its links both ways. An AI-written node is marked 「AI 补写」. A node's name in a link, on a person's card or in a ruling, opens that node. With 剧透 off, a precedent of an event still to come is not listed, and neither is a node only people still to come are linked to.
- **Why a ruling went as it did.** Each ruling now has a fold 「判定理由 · 触发的 n 个节点」. It holds two things:
  - **the analysis' own reasoning.** The combat task now writes it first, so it decides before it rules;
  - **the nodes the fight was given,** in the order they were taken, each with its distance, what reached it, and whether it was given whole or only as its gist. The ones an exchange or an outcome cited are marked 「被引用」. Nodes left out for the size limit are listed too.
  Rulings made before 1.44.0 have neither.

## 1.43.0 — 2026-11-20

- **NSFW 模式 is turned on by hand; the automatic reading is gone.** You found reading the scene from the text unreliable. The inspector now has an 「NSFW 模式」 button at the top, on every page. It stays on for this game until you click it again; while on, the button is red and the 接触 page says so. Nothing reads NSFW from your messages or the replies any more: the prompts, the review fields and the 「NSFW 场景中，世界不主动接触你」 setting are removed. While the mode is on, the world holds back exactly as in 1.42.0, and what was due comes on the first reply after you turn it off.

## 1.42.0 — 2026-11-20

- **NSFW scenes are not interrupted by the world.** While your character is in a sexual scene, the world does not reach out to you in that reply. Nothing is sent your way:
  - no world reaction and no contact your position binds you to (the world-reaction step is not run);
  - no grudge or everyday danger;
  - no canon event coming by chance to the people with you;
  - no pack hook or 关注.
  The GM is told that nobody from outside interrupts. What was due comes on the first reply after the scene.
  - **How it is read.** Your message says whether it opens or carries on such a scene, or ends or leaves it. The review of each reply says whether the reply ends inside one. Your message decides when it says; otherwise the last reply does. (Removed in 1.43.0.)
  - **Your control.** The switch 「NSFW 场景中，世界不主动接触你」 (on by default) is in the settings and on the inspector's 接触 page. That page says so while a scene is holding the world back. (Removed in 1.43.0.)
  - **Code.** A module of its own (`src/core/nsfw`), covered by the boundary check.

## 1.41.1 — 2026-11-20

- **战斗 moved to the inspector.** The 战斗 view was a button among the timeline window's tools, hard to reach. It is now a page of the inspector, under 世界, with a badge while a fight is under way. It has three sections:
  - **现在:** whether a fight is under way and who is in it, with 开始战斗 / 结束战斗;
  - **最近的战斗判定:** the newest ruling open, older ones folded;
  - **状态 · 对抗倾向:** each person as a card with their states (✕ takes one away), a fold to add a state and a fold to edit their 对抗倾向. The page's search box finds anyone in the pack by name, and the people ticked 参战 stay ticked while you search.
  The timeline window no longer has the 战斗 button.

## 1.41.0 — 2026-11-20 (Toaru pack 6.3.1)

- **主动敌对: the world comes for you.** You had never been attacked unprompted. A grudge was proposed every turn but never happened: its actor could not be matched, and it was optional. Now it is decided by code, as its own module (`src/core/hostility`).
  - **Grudges.** When a reply (or your message) shows someone taking up a grudge against your character — vowing revenge, swearing to come back with friends — Canon Engine records who, why, the words, and when they come. "明天晚上" becomes the next evening; with no time given, the next evening at least six hours away. When that time comes, the GM must bring them in that reply, wherever you are, and stop where the attack begins. A reply without them is sent back. When they come at you, the fight begins and is judged like any other. A fight with them settles the grudge, and so does making peace with them. Grudges come whatever the danger switch says. The world-reaction step now sees the people from play, and leaves grudges to this.
  - **Everyday dangers.** A pack can give places (or organizations) dangers: what you meet there, at what hours, how often. While you are there at those hours, Canon Engine decides whether one comes this time, from how common it is and the danger level. The roll is fixed for each three-hour stretch, so a retry or a reload does not draw again, and at most one comes per story day. The GM brings people of that sort, who pick you for what they see.
  - **Where you are.** The review now says where your character is at the end of each reply, from the most specific place out to the district. Dangers come from there only, not from every place a reply mentions.
  - **Your controls.** In the inspector, under 接触, the section 「谁要找你麻烦」 shows:
    - the switch (设定里的日常危险会找上你) and the danger level (低/中/高; also in the settings);
    - who holds a grudge against you, why and when they come, with 了结 to take one away and a form to add one;
    - the dangers where you are, and those that came.
- **Someone known only by a description who is then named keeps their identity.** Live, 「初中男生」 and 「小仓航」 had become two people.
- **Fights.** Someone present whom the ruling has act in the fight has now joined it. Live, the grudge holder's Level 3 friend attacked, and his move was dropped as "not a fighter".
- **Toaru pack 6.3.1: two everyday dangers, written by hand from the wiki's district and Skill-Out pages.**
  - 第十学区's slums (Skill-Out; common).
  - Back alleys after dark, 19:00–04:00 (street thugs; occasional), linked from 第七学区 and its alleys.
  - How often and at what hours are my judgement, and the text says so.
  - Lint 0/0, checks 0.
- Tested live with DeepSeek and your Persona, in test chat `…2026-11-20@02h38m40s997ms`:
  - a thug you kicked vowed to come back 「明天晚上」 with friends;
  - the next evening he came with a Level 3, and the GM stopped as the attack began;
  - the fight began, and the grudge was settled;
  - walking the alleys at night, drunk thugs blocked you (the danger level was raised to 高 in the test page's memory only, never in your settings).

## 1.40.0 — 2026-11-20 (Toaru pack 6.2.2)

- **战斗分析.** A confrontation (a fight, an attack, a chase, sneaking past a guard) is judged by Canon Engine before the GM writes. The GM writes up the ruling and may only embellish it.
  - **What it is judged by.** Every pack now says what fights run on: either `none` with a reason, or a `basis` and a combat graph. The graph has concepts, rules, abilities in parts (principle, effect, conditions, cost, limits, counters), original fights as precedents, and links from people to nodes, with the event a power comes or goes. Every person has a 对抗倾向: when they start, how hard they hit, how they answer, what they would risk their life for, when they stop.
  - **A turn of a fight.** Your message starts, continues or ends a fight. Someone new in it gets an identity. What nothing says about a fighter is filled in from the setting's concepts, as the lowest source and marked as a guess.
  - **The judge's input.** The judge gets what the fighters are linked to and their fights with each other, then what lies further out, then a few other fights of each. The fighters share the budget, so a long history never crowds out someone's abilities. It also gets your Persona and the lorebook entries about the fighters, the states they are in, who knows what of whose abilities, and the people present, who may join of their own accord.
  - **Your words stand, unless a mechanism stops them.** What you write your character does happens. An outcome you write is stopped only by an objective mechanism: a node's own words, or a source's (a reflection, a body such a blow cannot harm). Without one it stands, and the judge is asked again. Every exchange names what it went by: a node, your Persona, a lorebook entry, someone's 对抗倾向, or 判断 when nothing decides it.
  - **States.** The judge records hurts, a knock-out, equipment and counted resources. A passing state lasts minutes; a fracture or a lost object lasts until changed.
  - **The review.** The reviewer holds the reply to the ruling. Embellishment is fine: lines, taunts, how it looks. A changed result is sent back.
  - **Panel.** In the timeline window, the 战斗 view shows the fight now, with start and end buttons. It also shows the last rulings with each exchange's basis, what was stopped and why, and what was filled in. Each person's states, links and 对抗倾向 can be edited there; anyone else is found by name.
  - **Code.** Combat is a module of its own (`src/core/combat`). The engine, gate, reducer, prompts and timeline window call it only through `combat/index.ts`, and the boundary check fails otherwise.
- **A draft with the model's reasoning left in its text is written again.** Live, DeepSeek once wrote `<｜begin▁of▁thinking｜>` and a page of planning before the story, and never closed it.
- **Toaru pack 6.2.2: combat built from the wiki, every proposal read by hand.** The builder is `cpb combat`, with the parts setting, golden, people and precedents.
  - 267 setting nodes. Six were written by hand and are marked as generated: Level 2, Level 5, ordinary person, Anti-Skill, Judgment, firearms.
  - 848 people's own abilities.
  - 354 original fights, kept from 500 proposed.
  - 对抗倾向 for all 558 people.
  - A second read in live testing removed two wrong links (Stiyl holding 移动教会; 剪牛仔裤狂魔 as a 后天女武神). It also gave 符文卡 its time: water spoils the ink in the first volume, and the laminated cards come later.
  - Lint 0 errors, 0 warnings; builder checks 0 problems.
- Tested live with DeepSeek and your Persona in your Tavern. Test chats `…2026-11-20@01h11m03s300ms` (thugs, then 史提尔 and 上条 at the dormitory fire) and `…2026-11-20@01h52m22s543ms` (一方通行). Fixes from that testing:
  - A thug was made again as a new person by the review.
  - Stiyl's abilities were cut from the judge's input by Kamijou's history.
  - A summoned 火焰巨人 was counted as a new fighter.
  - A state of the player character was dropped.
  - The judge did not cite your Persona or a 对抗倾向.

## 1.39.2 — 2026-11-18 (Toaru pack 6.1.0)

- **A relation changes only through an event both people are in.** The user ruled that a relation changing without an event is written in stone, against what the engine is for. A time trigger was considered and rejected, because the player could not stop it. In the game a stage comes with an event the two are in, and that event can go otherwise.
  - The pack lint now refuses a stage whose start event does not list both people.
  - Until now the builder silently left out a fact it could date at none of the pair's shared events. That is where a missing event hides. Now it returns such a fact as an orphan: what happens, when (with a date), and what event is missing. A date before the story is not an orphan.
  - The builder checks list as problems, which must be 0:
    - an orphan of a verified pair not settled in the verified relations' `orphans`. It is settled by `event` (the event, added or completed, lists both, and a stage of the pair starts there), by `covered` (a verified stage of the pair already is this change), or by `accepted` with a reason;
    - a decision that does not hold;
    - an opening stage that names a date after the story starts.
  - The review file takes `added_events`: an event the sources tell and the pack lacks, written by a person, with its source. It is added on every build, and the arc lists it.
- **Toaru pack 6.1.0.** I read all 241 orphans of the run by hand. Most were single episodes that do not change how two people stand, details of a stage already there, things before the story, or things in Othinus's unreal worlds. Each now has a written decision. The real problems were openings that told what happens later, and relations that never changed back:
  - **Opening told the future: 丝库格兹努芙拉–瓦希莉莎 and 莎夏–丝库格兹努芙拉.** The opening told the defection and the order to arrest 莎夏, which happen on 10-18. 丝库格兹努芙拉 was missing from that event (「俄罗斯成教追捕莎夏」). She is added to it, the openings are colleagues, and the hostility starts there.
  - **Opening told the future: 铁装–黄泉川.** The opening told 黄泉川 calling out 铁装's ways, which happens on 12-29. The pack said 当麻 defeated 铁装. The sources say it was 黄泉川, at the cost of an arm. The event is corrected, 黄泉川 is added to it, and the rift starts there.
  - **Opening told the future: 泡浮–美琴.** The opening's own reason was the pool meeting of 7-25. The pack had no such event. It is added (「泳池边结识泡浮与湾内」), and the relation starts there.
  - **Opening told the future: 佳茄–美琴 and 木原幻生–警策看取.** The first told later outings. The second told the 大霸星祭 plot, which stays in the 9-20 stage.
  - **Relation never changed back: 绘恋–上里 and 获冴–上里.** The 12-05 stage told their pursuit of 上条 on 12-09/10, and the relation never went back to 上里. Now the 12-05 stage holds that night only. A new stage at 「上里势力夺回理想放逐」 (12-10), where both are added, has them back with him.
  - **Started too late: 固法–美琴.** They met on 7-17, finding 佳茄's bag. 固法 is that event's unnamed Judgment officer, and is added to it. The relation now holds from the start.
  - Not added, listed for the user: anime-original episodes the pack does not have, such as 春上 held hostage and saved by 佐天. Each is decided as accepted, with its reason.

## 1.39.1 — 2026-11-18

- **A bond never carries forms of address, checked by code.** The review is told so since 1.38.2, yet live it wrote the bond 「色鬼同好，刚约定互称「小光」与「小黑子」」, as it did before 1.38.2. Now a new bond that writes out a form of this change in quotation marks is not taken, and the relation keeps its bond. The forms are recorded as usual, and a note says why the bond was not taken. Two people with no relation yet keep the bond given, because they need one.
- Tested live with DeepSeek in the user's Tavern, test chat 21h01m08s702ms:
  - 「晚上八点在第七学区车站出发吧」 in unquoted action-style dialogue was read as mentioned; the clock went 16:00→16:15.
  - 「一直坐到天都黑了」 and 「七点半，天彻底黑透了」 were read as times reached (→19:30), and 「前辈明天上午有空吗」 as mentioned.
  - 「大概走了二十分钟」 was read as elapsed 20.
  - 「一觉睡到第二天早上七点闹钟响」 was read as a time reached, and the clock went to the next day at 07:10.
  - The player's 「小黑子」 for 黑子 was recorded on the player's side only, though 黑子 repeated it and objected; that was the 1.38.2 error.
  - 黑子 taking up 「小光」 for the player was recorded on 黑子's side, with her own line as the quote.

## 1.39.0 — 2026-11-18

- **Story time: the review reads the times, code checks them.** The user: finding times in the text with patterns was too mechanical, and new cases kept coming. Until now code told a time the story reaches ("等到八点，她终于来了") from one only spoken of ("明天八点见") with word lists and patterns: 约好, 明天, 打算, 见, anything in quotation marks counted as only spoken of, and a few patterns for reading a clock. Every new way of writing it needed another word. Dialogue without quotation marks (the `*动作*` style) slipped through, and 「八点出发」 counted as arrival.
  - The review now lists each expression of time in the player's message and the reply (`time_evidence`). Each item is one of:
    - `now`: the story reaches that time there. The item gives the time it means.
    - `elapsed`: a stated amount of time passes. The item gives the minutes.
    - `mentioned`: the time is only spoken of.

    It judges by meaning, inside dialogue or not, however the dialogue is marked.
  - Code checks each item against the text. The quote must be in the reply or the player's message. A clock must be the one the quote writes (八点二十出头 is not 08:50). An amount must be one the quote writes. An item that fails is left out with a note, and lifts nothing.
  - From the checked items, in the order they come, code works out the latest end the text accounts for. The review's estimate may run 20 minutes past it, or 10 after a time reached, and no further. With no checked item it is 20 minutes, as before.
  - Horae's later time is where the reply starts; the reply's own clock still wins over it. Each reply keeps its bound, and Horae later than the latest reply's bound is not followed.
  - The word lists and patterns are gone from the engine.
- **A form of address says who uses it for whom.** Until now the review gave forms inside each side's view, which can be read both ways. Once it put the player's 「电电」 for 美琴 on 美琴's side, because 美琴 put up with the name. Only the player's own side was checked by code.
  - Each form is now `{by, to, term, use, when, quote}` at the relation. The quote is the words where `by` calls `to` so.
  - Code checks:
    - The quote has the term and is in the text: the reply for anyone else's form, the player's message for the player character's.
    - A term is one side's. The same term the other way round is a misread side and is left out, whether it comes in the same review or is already the other's form in the relation. If one of the two is the player's own word for it, that one is kept.
  - Left as it is: dialogue with no speaker marked can't be attributed by code. There `by` is the review's reading.

## 1.38.2 — 2026-11-16

- **The player character's forms of address come from the player, never from the reply.** The user's case: the GM once had the player call 美琴 姐姐大人, which is 黑子's form for her. The settings let the GM write the player character's lines, so such a line passed, and the review could then record 姐姐大人 as how the player addresses 美琴: the GM's slip would have become a fact the GM reads back every turn after. Now a form of address on the player character's side is recorded only when the player's own message has it. Otherwise it is left out, with a note. The Persona and the panel set the player's forms as before.
- **A form is the person's own.** The GM is told that a form listed is that person's, not everyone's who knows the same one, and that with none listed the player character uses the name too. The review sends back a reply that has anyone use a distinctive form that is another person's for someone (御坂美琴 called 姐姐大人 by anyone but 白井黑子), unless the player's message has it. It records a new form only when the reply makes it how they address the other from now on, never a form used once or one that is another's.
- **A form of address taken up is recorded on its own.** These turns were tested live in the user's Tavern.
  - **Falling-out:** the player betrayed 美琴, and the falling-out was recorded (what they are now, 美琴's view, how they are together). No form changed, which was right: the reply had nobody change how they address the player for good.
  - **Nickname taken up:** 黑子 took up the nickname 小光 that the player offered, and the review recorded nothing. The exchange was light, and the review counted it as small talk.
  - **Bond in the forms:** once a form was recorded, the bond said 「刚互定「小黑」「小光」的称呼」, the forms written back into the relation text.
  - **Player's own form:** the player's 小黑 in their own message was left out.

  Fixes:
  - A form taken up or given up is a relation change of its own, even in a light exchange and when nothing else changes; a form someone takes up is not small talk.
  - A change of another part only, such as a nickname, may leave the bond empty and keeps the bond the relation has. Only two people with no relation yet must give one.
  - A bond never carries forms of address.
  - The player calling someone by a new name in their own message is the player's form for them.

  Live after the fixes: 黑子→爱丽丝「小光」 and the player's own 「电电」 for 美琴 were recorded, with the bond left as it was.

## 1.38.1 — 2026-11-16

- **A relation change changes the forms of address with it.** The review of a reply and `relate` were told to give anew every part a change makes untrue, but their example named only each side's regard and how they are together. A falling-out could then keep the old pet name. Both now name the forms of address: one that no longer fits is dropped (a pet name after a falling-out, with a cold surname or an insult in its place), and a new one is given (the name they use once they grow close). A pair that still follows the original story takes each stage's forms with the stage, as before.

## 1.38.0 — 2026-11-16

- **Forms of address are their own part of a relation.** The user found the GM often gets wrong how people address each other. Until now each side had one `calls` string, and in the Toaru pack 590 of 1,778 were simply the other's full name. One word could not say that 上条 mostly calls 美琴 御坂 and teases her as 哔哩哔哩, or that 美琴 says 你这家伙 to his face and 那个笨蛋 when she speaks of him.
  - Each side now has `address`: a list of forms, each with `term`, `use` and, where needed, `when`.
  - `use` is one of: always (the only form they use for the other, so it stands alone), usually, or sometimes (with `when`, the situation).
  - Only forms a reader could not guess from the other's full name are given. These are a nickname, a title, an honorific form, an insult, an endearment, a kinship word, or the surname or given name alone. Never the plain full name, and never a bare pronoun. With no forms, people use the name as the story would.
- **The GM gets them as a list of their own**, FORMS OF ADDRESS, after the relationships of the people here: one line per side that has forms, e.g. `白井黑子 → 御坂美琴: 「姐姐大人」 (always)`. The relationship lines no longer carry them.
- **The review holds replies to them** (`wrong_address`, blocking): another form where a side's form is always, or a form used sometimes outside its situation. A person toward someone with no forms listed is free to use the name.
- **Changes merge form by form.** The review of a reply, a worked-out event (`relate`) and the Persona read give forms as a list. A form given is added or replaces the same term, a form can be dropped (`use: dropped`), and a form that becomes always is then the only one; beside other forms, always is read as usually. The terms are cleaned by code: brackets taken off, and several forms written as one split into one form each.
- **`relate` gets the original story's change of forms** at that stage, worked out by code from the two stages, to take as far as it fits what actually happened.
- **The player's relations can be edited whole in the 叙事融入 panel** (user: only the relation itself could be changed). Each relation with a person has a form with:
  - what they are to each other;
  - for each side, how they see and treat the other and their forms of address (term, how often, when; rows added and removed);
  - how they are together;
  - ended.

  The card shows all of it. What the panel saves replaces the relation there, as the Persona's does. A tie to a group or organization from the Persona is changed in the Persona.
- 角色关系 table: each side shows its forms of address with how often and when.
- Pack format: a relation view has `address` instead of `calls`. The lint errors on a term given twice or an always beside other forms. It warns about a term that is the other's full name or carries brackets or several forms, and about a sometimes form without `when`.
- **Toaru pack 6.0.0.** Every verified relation has its forms of address. The builder proposed them, and each of the 486 pairs was then read by hand: 469 stage sides were set by hand, and 206 sides have forms. Plain surnames and short names were taken out, along with one-off jibes, pronouns and forms the work does not use, and known forms were added (黑子→上条 类人猿, 茵蒂克丝→美琴 短发, 土御门→上条 阿上, 小萌→students …酱, 一方通行→最后之作 臭小鬼, the sisters' 姐姐大人). Lint 0/0, checks 0.

## pack-builder: forms of address — 2026-11-16

- New step `cpb address`: proposes the forms of address of the verified relations, stage by stage and side by side. Its sources are the verified stages, the dated facts of `relations` (given to each stage by code, by its start), and the lines of both wiki pages about how one calls the other.
- Code checks each term: the form alone, no kana, not the other's full name, `when` for sometimes, always alone. The proposals are written to `work/<project>/out/address-review.txt` to read, and `address --apply` puts them into the verified relations. Toaru: 486 pairs, about $0.25.
- `relations` no longer writes `calls` (the write step's version is bumped; its cached facts stay).
- Corrections (spelling) and the text checks reach the forms of address.

## 1.37.2 — 2026-11-16

- **A claim naming people by name is checked against them.** Live: the review read 「帆风润子正踮着脚东张西望，旁边跟着口囃子早鸟」 as presupposing 食蜂派阀's members `["帆风润子","口囃子早鸟","食蜂操祈"]`, compared that with the state's `["hokaze-junko","kobayashi-satori","shokuhou-misaki"]`, and refused the reply as a contradiction; with the two other refusals that turn failed. Names in a claimed person or member list are now read as those people. A claimed list agrees when everyone it names is a member, because narration that names some members does not say there are no others. A name that is no known person is not checked.

## 1.37.1 — 2026-11-16

- **Someone the player keeps with them is not at a canon event in the meantime.** Live: the player kept 美琴 with them all afternoon, away from 食蜂. The reply recorded no beat of the afternoon, so nothing ruled out 「美琴与食蜂同车前往会场」 (14:00): offscreen adjudication settled it as in the original story, and 美琴–食蜂 took the stage it starts. Now the people with the player at both the start and the end of a reply count as with them throughout. A non-HARD canon event inside the reply's time that needs one of them goes to the model with that fact, and its omission stands without a recorded beat. A HARD event still finds its own way.

## 1.37.0 — 2026-11-16

- **A relation is now a state of the game.** Until now the original story's stages were switches: once a stage's event occurred, the pair switched to that stage, even if play had changed the pair before. Making 美琴 and 黑子 fall out on one day was undone when the original story's next stage for them came. The same mistake once let a pack event overwrite the organization member lists.
  - A pair starts as the original story has it at the game's start; the Persona gives the player's start.
  - While nothing in the game has changed a pair, each of its later stages holds once the stage's event occurs as in the original story, exactly as written.
  - Once a pair no longer follows the original story, its later stages no longer apply by themselves. This is when the game changed the pair, or an earlier stage's event went otherwise. When such a stage's event settles, the analysis model gets the stage's change (`why`), the relation the game has and what actually happened, and works out the change, if any. This is the new `relate` task: one call when needed, none otherwise. An event that goes otherwise is worked out the same way for any pair; an event that does not happen changes nothing.
  - It runs wherever events settle: the reply's review, offscreen adjudication, a time leap, and 强制完成 / 结束事件 / 关联本局事件 / 重新分析. A result given by hand carries its relation changes, and undoing it takes them back.
- **Every change is merged into the relation, part by part.** What a change gives (the bond, one side's form of address or regard, how they are together) replaces that part; the rest stays. The review is told this, and to give anew every part a change makes untrue. A side whose form of address alone changes may give only that.
- **The GM gets one whole line a pair**: the relation as the game has it now. The original story's line under a changed pair (1.36.6) is gone, and so is its token cost.
- 角色关系 table: a stage whose event went otherwise or did not happen is no longer listed as to come; a change worked out from an event shows as 因剧情事件改变.
- Pack format: a relation stage has no `until_event` (no pack used it). The lint warns about a later stage without `why`. The Toaru pack's 441 later stages all have one; each was read and states a change.

## 1.36.7 — 2026-11-15

- **角色关系 has its own button** in the timeline window's toolbar, next to 组织成员 and 角色常态. It shows a table, one row per relation, with columns for the two people, the state and since when, the relation, each side toward the other, and how they are together.
  - Rows are the relations in force in this game, including those play or the Persona changed; the player's come first.
  - With 剧透 on, it also shows the pack's stages still to come and the pairs who have not met yet.
  - The search box filters by name.
- Relations are no longer listed in the 角色常态 panel.

## pack-builder: the verified relations are the source — 2026-11-15

- The builder is no longer trusted for relations. What a person has read and fixed is kept in `projects/<project>.relations.json`, and every build puts exactly that into the pack: no correction or wording rule runs over it. The Toaru file has 486 pairs. Each carries a note on what was checked or changed, and the pairs found to be no relation are listed as `rejected`.
- `cpb relations` now only proposes. It writes `relations-compare.json` against the verified file: new pairs to read, pairs it no longer has, other stage starts, other wording, and how the pairs fixed by hand came out. A pair enters the verified file only after it has been read: `cpb golden --adopt a|b --note "…"`.
- The review file's `relations` section and its operations are gone; fixes are made in the verified file.
- The builder learned the kinds of errors the read-through found:
  - no fact or stage in a world that is not real;
  - no story-time facts filed under "before";
  - being at the same event is not meeting;
  - `known_how` must name no date after the start;
  - a side that changes completely is written anew.
- A full rerun with these rules ($0.55) reproduced 11 of the 36 hand decisions. The rest came back wrong again, among them six pairs again known before the story, stranger stages, Dolly's revival told early, and in two pairs an invented first meeting. The builder stays a proposal, and the pack stays the verified file.

## Toaru pack 5.1.1 — 2026-11-15

- 茵蒂克丝–欧提努斯: the stage in which they live together starts on 11-20, when 欧提努斯 stays with 上条 as a 15 cm remnant, not on 12-01.

## 1.36.6 — 2026-11-15

- **A change of play no longer thins a pair.** In a live game the review recorded 黑子–美琴 as one line a side (「仰慕与嫌烦并存」, 黑子 jealous of the new sister). The latest change wins, so that line replaced the pack stage, which gives all their sides: the clingy junior who also nags and covers for her, the senior who zaps her and still looks out for her. RELATIONSHIPS now shows the stage play replaced in full under the change, as still so where play has not changed it.

## 1.36.5 — 2026-11-15

- **Forms of address are only the names.** The review wrote how 美琴 and 10032号 address each other with their own brackets (「姐姐」), and RELATIONSHIPS showed them doubled (「「姐姐」」). Code now strips the brackets and quotes around each form of address, in the review and in the Persona read.

## 1.36.4 — 2026-11-15

- **A relation the reply shows as already different is recorded.** In a live game, play had brought 美琴 and 10032号 together an hour before their canon bonding. 10032号 said her sister buys her ice cream and is good to her, while RELATIONSHIPS still gave the 8-21 stage (distant, repelled), and the review recorded nothing. The review is now told that a pair the reply shows standing differently from their RELATIONSHIPS line counts as a change, even when it is shown as already so.

## 1.36.3 — 2026-11-15

- **Someone who left and is named again is paired again.** In a live game 美琴 walked off at the end of a reply, so the reply reported only the player and 黑子 as present. The next message followed 美琴 and named her, but RELATIONSHIPS left out her pairs: the retrieval still listed her in the old scene, and that list had been replaced by `present`. People named in the player's message now count on their own, whatever the scene list says.

## 1.36.2 and Toaru pack 5.1.0 — 2026-11-15

- **RELATIONSHIPS pairs the people who are actually there.**
  - In a live game the scene list of one reply named 24 people: everyone it mentioned, including people elsewhere in the city. The section then paired people who were not together.
  - The review now also reports `present`: the people physically with the player character where the reply ends (in the same place, or on the phone or a video call). People only talked about, remembered or watched on a screen are left out.
  - The next turn pairs the player with those people. The scene list is used only when the last reply reported no one.
- **A relationship has several sides.** The section's head tells the GM to play all the sides a pair has (warmth and friction, respect and rivalry), not one label.
- **Toaru pack 5.1.0: 486 pairs, 927 stages, all rewritten.**
  - Relations were thin: 美琴 and 黑子 read as plain comrades-in-arms. Each stage now names a relationship's main sides, and a later stage adds what changed to what still holds instead of replacing it.
  - The builder writes each relation in two calls:
    - The first call lists the facts between the two, each dated at the event where it starts, and chooses where the stages begin.
    - Code then gives each stage only the facts dated at or before its start, so a stage cannot tell what happens later. Before this, a stage from 12-05 mentioned London (12-13) and Christmas.
    - The second call writes the stages from those facts.
  - New checks of what the model returns:
    - a first stage must start at an event where the two actually deal with each other;
    - a fact filed under "before the story" must not name a date after the start;
    - `calls` holds only the forms of address;
    - no side may be written as "the facts do not say";
    - later stages give both sides, `together` is not empty, no English words, and a bond is a state, not a change.
  - A stricter check now also re-checks cached replies, so only the replies it rejects are asked again.
  - A person read all the relations again; 35 are fixed in the review file, including:
    - pairs that met later than the story start;
    - stages in Othinus's illusory worlds read as real reconciliations;
    - empty stages of people who never noticed each other;
    - an opening stage that told Dolly's revival;
    - 姬神 written as living with 茵蒂克丝.
  - New review operations:
    - `drop_stages` removes chosen stages;
    - `replace` changes a phrase in every text of a relation.

## 1.36.1 — 2026-11-15

- RELATIONSHIPS pairs everyone in the scene. On the first turn, two people named in the player's message had been left out. It still pairs only people in the scene or named, not every candidate a vague phrase could mean.
- The Persona read accepts a side's `calls` or `sees` as null.

## 1.36.0 and Toaru pack 5.0.0 — 2026-11-15

- **How people stand with each other.** The GM knew each person alone and played every pair the same way, as polite acquaintances (御坂美琴 and 白井黑子, 美琴 and 食蜂操祈). It now gets a RELATIONSHIPS section for the pairs that matter in a scene: someone in the scene with someone else in it, or with someone the text mentions. The pairs both in the scene come first, at most 12. Each pair says:
  - what the two are to each other;
  - for each side, how they address the other (「姐姐大人」, 「哔哩哔哩」) and how they regard and treat the other;
  - how they are together.

  Character plans and the reviewer read the section too.
- **The player character is a person of the world like any other.**
  - A relation is between any two people. The Persona gives the player's starting relations, including each side when the Persona states it.
  - The review of an accepted reply records how play begins, changes or ends a relation, for any pair (the player's or two original characters'), always with its quote. Someone who now matters becomes a person of the chat.
  - The user can change the player's relations in the panel.
  - The latest change of a pair wins. The exception is a pack stage whose event occurs after that change: the story has reached that stage, so it applies.
  - Who knows what about the player stays separate (`player_knowers`).
  - The analysis naming the player character by name gives the player's relation, never a second person with that name.
  - No compatibility with relationships recorded by earlier versions.
- **Packs can carry `relations`.**
  - Each relation is a pair of people with stages that begin at events.
  - Before the first stage holds, the two do not know each other, so a pair can start at the event where they meet.
  - The lint checks: two people of the pack, one entry per pair, only the first stage from the story start, known events, each view one of the two. A stage that starts before the stage above it is a warning.
  - The 常态 panel lists each person's relations in force in this game.
- **Toaru pack 5.0.0: 474 pairs, 795 stages.** The pack uses the new field, so earlier engines refuse it.
  - The builder chose the pairs, not a model: those that one person's wiki page lists for the other (its 人际关系 entries or a sub-heading per person), plus those sharing 8 or more events.
  - For each pair the model read both pages' entries about the other, the lines that mention the other, and their shared events in order.
  - A person read every relation. That reading found three systematic errors, and each is now a rule the builder checks:
    - **Sides confused.** With sides labelled A/B, the model wrote one person's view under the other's name. Sides are now the people's names.
    - **People made to know each other from the start.** 250 pairs were written as acquainted when the story begins, though they first meet in it (上条 and 白井 meet on 8-20, 番外个体 does not exist before October). Whether they knew each other before the story is now a stated, checked decision, given with how they knew each other, and the prompt states the date of their first shared event.
    - **Stages that tell the future.** A stage from 8-21 already called 一方通行 and 上条 close friends. Every sentence of a stage must now hold from its event until the next stage.
  - 26 relations are fixed in the review file:
    - 13 more first meetings;
    - stages that only hold later (一方通行 with the sisters, with 木原数多, with 芳川);
    - 亲船素甘, a teacher, written as a student;
    - research notes left in the text;
    - three that were not relations at all, dropped.
  - New checks:
    - a stage that starts at an event the two do not both take part in;
    - pairs with many shared events and no relation (review list);
    - relations' texts read like the rest of the pack (untranslated words, cut-off sentences, notes such as 「资料未显示」).
  - canon-lint 0 errors, 0 warnings; checks 0 problems. The relations step cost about US$0.21 on DeepSeek.

## Toaru pack 4.6.0 — 2026-11-15

- **Every list the builder leaves for a person was read, item by item** (six review lists of the checks, about 155 items, and the report's lists of unmatched names, merges, alias collisions, death judgements and the 456 doubts the summaries noted). What they showed is fixed, each kind in the builder:
  - **An organization's members joined only where the organization was linked**, and many were named long before that: 蕾薇妮雅 led 黎明晨光 from 2021-01-16 (named from 10-05), 统括理事会 had no member before December, the students of 上条's school entered it on 12-04. An organization now counts from the event that first names it, not just from one that links it (a name inside a longer name does not count: 格雷姆林 in 真·格雷姆林). Where the person was in the story before the organization was named, a person decided (students and teachers from their first scene, the board's members from 2019, 一方通行 on the board only from his inauguration, 黑鸦部队 only after the 2017 crash, 上条势力 from 夏威夷篇).
  - **The starting members are placed after a person's corrections**, so a merge, a recast or a death a person decided counts (布洛德薇德's list named the id she was merged from and was lost; 海原理事长 joined in December because the event where she calls had another 海原 in it). A list kept for 斯芬克斯, the cat, no longer gives it members.
  - **A link between events was dropped as "backwards" by the builder's first placement**, not by the checked times: 80 of the 89 links in the report were valid (三年级毕业 → 白井入学). Links are now checked against the final times, with an event told twice counting as the one kept. The 9 left found real errors: 洛杉矶篇's ending had 亚雷斯塔 kill R&C's leaders at 17:05, after the noon dinner where 史提尔 reports their HQ "handled"; 世界人民的裁决 came before the battle whose footage it broadcasts; a hijack overlapped the meeting it precedes; and so on (7 windows). A person can now remove a link the summary got wrong (review `events.<id>.after_drop`).
  - **Dates**: 天体观测图篇 on 10-05/06 (the arc's own window; it was on 10-16 with no reason), 死灵术师篇's climax on 9-02 night (it was 9-13, after the arc that follows it), 越狱风暴篇 on 10-14–10-17 (it ran to 10-22, past the "before 10-20 6:00" its sources set), 美琴 learning of 上条's lost memory during the call in the fight (it was placed after the fight), the 圣日耳曼篇 epilogue on 12-01 night, 心理掌握篇 at the end of November as its sources say.
  - **奈芙蒂斯 did not die** on 12-03 (she is in the 新世界 on 12-09 and fights 一方通行 on 12-14); 亲船素甘, BLAU and 木原平均 had wrong or empty descriptions; 14 events got the people, organizations and places their text names.
- The report lists every item now (it cut lists at 150) and says which events an unmatched name comes from. canon-lint 0 errors, 0 warnings; checks 0 problems.

## Toaru pack 4.5.0 — 2026-11-14

- **A person read the whole pack, event by event, entity by entity and every 常态 and 思考方式, and about 190 things were wrong.** Each is fixed in the review file, and each *kind* got a check in the builder first (verified on the 4.4 pack, which it flags), so it cannot come back:
  - **States on the wrong kind of entity** (21 on 4.4): members of a cat (斯芬克斯), a person who "leads" herself, a blueprint that holds itself, organizations that "die" or are "injured" — the domain of every predicate is checked.
  - **Revivals of people who never died** (18): 上条 "alive" after every fight, 亚雷斯塔 "revived" twice; a birth is not a revival. **Dead people joining organizations** (统括理事会 got 药味久子 a month after her death): the start lists no longer put the dead in, and a dead leader leaves office and comes back with a revival (爱丽丝 stayed 桥架结社's leader while dead).
  - **Times in the wrong order**: 143 windows moved — 意大利 night of the 亚得里亚海女王 (it ran 9-28 evening JST, after the event's own end), the 欧提努斯 day (all on 11-18, the Denmark days a day earlier), 归乡篇's landing after its own battles, 第三学期's "实验第2天" (1-16, not 1-11), the 科隆尊 day in London, 撞车 after the rescue it caused, and others; each with its reason.
  - **One event told twice** (14 more merged), **one thing as two entities** (83 merged: 恋查 ×5, 垣根的内脏 ×3, 六翼 ×3, 统括理事会 ×2, 硲舎/硲舍, places like 第23学区/第二十三学区), **one entity read as another** (the 垣根帝督 of 一端览祭 is 独角仙05; the 「上条当麻」 at the Windsor banquet is the impostor; the 「玛丽」 who jumps at 当麻 is 芽李).
  - **Wrong starting members** (固法 in 武装无能力集团, a terrorist in 警备员, 格雷姆林 members in 2017, 神之右席 joined only when it was dissolved), **wrong states** (貉山 shot and "dead" while still in hospital later; a fireworks show "destroyed" that went ahead; treatment written as a new injury).
  - **Text**: research notes left in the summaries ("见open_questions", "需与英文资料核对", "中文维基…"), untranslated English ("stakes", "reluctantly", "frustration", "late in August"), the builder's own words ("此 beat", event ids in the prose, "在 handcuffs 章节中"), wrong names (御坂多嘉 for 御坂旅挂, 白井 called 警备员, three spellings of 布洛德薇德), names cut inside a quote mark (31), empty descriptions (29) and 常态 cut off or left empty (30).
- The builder: corrections of events, entities, wordings, start lists and 常态 in the review file (`cpb/corrections.py`); every correction must still find what it corrects; `whereabouts` "再次现界" is now only for summoned beings (anyone else's return is "复活"); sources name pages, not scripts, for a wiki project. 1803 events, 1549 entities; canon-lint 0 errors, 0 warnings; checks 0 problems.

## Toaru pack 4.4.0 — 2026-11-14

- **Events of one story no longer share one vague window.** 231 groups of events (1295 in 92 stories) had the same "some time that evening" window — 上条乘滑翔机升空 and 上条与莎特奥拉对决 both "one of 8" of the same evening — so the timeline drew them as one moment and the GM had nothing that said which came first. The original gives no clock for them, so each now has its own time, one after another inside the old window and between the events with stated times around it (labelled "约 …（编辑推定）"; the reasons are in the review file). The builder marks every event that still shares a window with others of its story; lint refuses the pack until each has its own time.
- Placing them showed what the shared windows had hidden: four states set to end at an event told *earlier* in their story (蜜蚁 "at the villa" until she is taken there; 最后之作 "missing" until she asks 上条 for help — before she goes missing), one end pointing back across the 第三次世界大战 chunks, two windows that disagree with their own source (奥索拉教堂之战 starting at 1:10 while the text says 1:00; a 洛杉矶 morning written as Japanese "27日深夜"), all corrected.
- **What the builder adds says when it ends.** A death that does not hold makes the person "missing" until their next appearance and "back" there; these had no end of their own and relied on a hand entry that went stale when the order changed. They now carry it.
- **A reason no longer hides a time from sight.** A person's note takes a window out of the "时间和文中不符" problems; such windows are now listed for review ("人定时间与文中不同", 18 in this pack, each with its reason), since a note written without reading the source silenced 7 wrong times during this work.

## 1.35.1 — 2026-11-14

- **The timeline stacks events of the same time in the order they come in.** Boxes with the same window were ordered by title, so "其中第 5/8 件" was drawn above 4/8, 3/8 and 6/8 and the order of a day's events was lost on screen; this only showed once the windows stopped carrying made-up minutes. Every other place that orders events by time already kept the story's order for ties (checked). Test ON1.

## 1.35.0 and Toaru pack 4.3.0 — 2026-11-14

- **Events whose time is not known keep their order.** Several beats of one afternoon all showed "12:00–17:59" in the timeline and read as at the same time. The builder now narrows such a window by what the stated times and the order already settle — an event that follows another is not earlier than that one's earliest time, and the other is not later than its latest — without inventing a time (96 windows; the five 大霸星祭 beats between 初遇欧莉安娜 at 13:00 and the noon event they lead to: 13:00–13:59). The timeline shows an unknown time as such ("之间某时") with each event's place among those that share it ("其中第 2/5 件"), and the GM is told the events it comes after (`afterNote`: in the canon events starting, the HARD obligations, the open events and the planner's view). Tests ON1, builder.
- **Two more rules have their check** (pack-builder `checks`): windows hold the order of their links (on the 4.2.0 pack it lists the 72 that were not narrowed), and an exact time needs a source — a clock in the text, or a person's note (on the 4.0.0 pack it lists the 16 clocks the summary had made up). The builder README now lists every rule of a pack with the check that holds it.

## Toaru pack 4.2.0 — 2026-11-14

- **The builder's checks compare every window with its own source text, and every lint warning is a problem.** The 4.0 review took 1421 windows over "as the sources give them" while 40 did not start at the stated time, and 14 lint warnings were left as harmless; neither was checked by code. Now each build compares the window of every event the sources date with what they state (the clock time it starts at, the day, the part of the day; a window a person set with a reason in the review file is theirs), and a canon-lint warning counts as a problem until it is fixed or accepted with a reason (review file `warnings`). On the 4.0 pack the comparison finds those 40; on this one two: 唯一取得修格斯样本 ("12月3日夜~12月4日8点前", was only the morning of the 4th; fixed) and 统括理事会会议 (its "12月12日" is the day of the shutdown, not of the meeting; the reason is recorded).

## Toaru pack 4.1.0 — 2026-11-14

- **An event with a stated time starts at that time and is over when what follows from it begins.** The builder put a stated "17:00" at 17:01 (or "19:00" at 19:10) behind the beat before it, gave every stated time an invented length of 30 minutes or more, and took a clock the summary filled in from "中午" or from the beat before as a stated time; 14 events then overlapped the events they enable or precede (病毒提前启动 20:00–20:30, 头部中枪 at 20:12). Now: the stated time is the start; an end the sources do not give ends just before an event that follows from it begins; a clock no source states is the part of the day. 66 windows changed, each checked against its source (six set by hand: an English "7:0x" that is the evening, a span "20:00之前…23:00", a battle before "0:00 当麻醒来", a meeting at 18:00 after "16:00前往", "16:00（前）", "0:00~0:15"). The pack lints with no error and no warning.

## 1.34.0 — 2026-11-14

- **What play records says when it ends, like the pack.** A state a reply shows (美琴 knocked out, 白井 in hospital, the two of you at the fair), how an offscreen event turned out, and a state the player asserts were kept until some later reply happened to change them — a knock-out could last the rest of the game. The analysis now must give each value it sets its end ("lasting", minutes, or until a canon event is over); the engine ends it itself and the fact is again what it was before. A result of a canon event that is that event's own effect holds as the pack says, whatever the analysis guessed.
- **A missing end never redoes the analysis.** The end is not a required field of the task's shape (a reply without it is not sent back); code finds the facts without a readable end and asks only for those, of the same model in the same conversation (it knows the scene and what it recorded); answers are kept round by round and only the rest is asked again. Only a model that still cannot say after three rounds fails the turn (Retry) — play does not go on with states that would never end. Tests RE1–RE10.
- Live, the user's analysis model (DeepSeek 4.1 flash) on the Toaru pack, 10 scenes twice: every value it set came with its end (no follow-up was needed); knocked out 30 min, hospital 3 days, asleep 2 h, a wrecked shop 30 days, a death and a learned secret lasting, the fair 3 h (it said "lasting" before the rule that a place one went to holds until one would leave).

## 1.33.0 — 2026-11-14

A history pack can no longer leave a state hanging or claim a time it does not know. Instead of fixing each leftover state and each wrong hour as it showed up in play, the pack format now has to say both, and nothing reaches a pack without a person having decided it.

- **Every state says when it ends.** Each `set`/`add`/`remove` effect carries `until`: `"lasting"` (until a later change), `{"minutes": n}` (over by itself), or `{"event": id}` (over when that event is). The engine ends the state itself; the fact is then again what it was before (a person knocked out is again as they were, 上条 is no longer "inside the floating tower" after the film). `canon-lint` refuses a pack where an effect has no end; the predicate fields `transient`/`settled_values` and the builder passes that patched leftovers one kind at a time (heal between chapters, end whereabouts, end moments, `lasting`) are gone.
- **A time says how well it is known.** `when.precision` is `minute`/`range` (a known time), `part_of_day`, `day`, `days`, `month` or `year`; the window covers what the sources give and no more. A time that is not known is "some time in this window": upcoming events are shown as spans, not start times; a companion's chance event is owed only once its window has ended (instead of a window-length rule); a dependency between two such events is not held to their windows.
- **What an event changes beyond itself is in its effects**, with its end — not only in the summary's 后续/影响 text, which the engine never read.
- **A pack is not finished while anything is undecided.** The builder writes `review` on an event whose time, state ends or aftermath no person has decided, and `canon-lint` refuses the pack. The decisions live in `projects/<name>.review.json` (in git) and are applied on every build.
- **Toaru pack 4.0.0 (it was still 3.0.0 after six rebuilds): all 1873 events checked by hand**, story by story (97): 452 windows set (dates the sources give only as "X日", "10月初某日" or "第三次世界大战期间" became spans of days instead of invented days; London and Los Angeles clock times converted to the main clock; Endymion, Orsola, 大霸星祭 and others moved to when they happen), the end of 1881 states decided (773 changed from the model's proposal, 156 wrong states removed — 上条 "已消灭" in the 大霸星祭, 欧提努斯 dead, 舞夏 dead, a "已痊愈" that expired back into the injury), and the aftermath of every event (586 effects). The pack lints with no error, and the builder's own checks find no problem (a check now honours each state's end).
- **A game whose pack is in an older format** says so (instead of "the pack is missing") and is moved on with 更换历史包: the update needs nothing of the old pack, the messages stay and are checked again against the new one. Test PR9.
- Builder: `ends` and `impacts` propose (DeepSeek, about $0.15 for Toaru) and a person decides; a clock time counts only when the sources state it (the summary's filled-in clock, "中午" → 12:00, made exact 30-minute slots), Chinese numeral times are read ("深夜十二点三十分"); who leaves with a death or a dissolution is worked out after the checked aftermath is in; a HARD event whose required results were all wrong locks what it still writes, or is no longer HARD; a pack that differs from the released one (`pack.release`) but keeps its version is a problem of the build's checks.

## 1.32.4 — 2026-11-14

- **A companion's chance event whose time is not known is not owed at a placeholder hour.** An event the sources date only to the day has a window over the whole day starting at 09:00; with someone in it beside the player, a reply going past 09:00 was sent back for not showing it (live: 「美琴入侵书库被初春阻止」, 白井 with the player at 12:00; the repair had 初春 phone in). A window longer than three hours now gives no moment: the event is owed only when the person is still with the player as the window ends, the GM is told it can come at any moment of that time and that the person may part from the player as anyone would. Events with a known time are owed at their start as before. Test CP7.

## 1.32.3 — 2026-11-14

- **The player character no longer meets every tease with 嘴硬.** Whatever the Persona, teasing, being caught and flirting got the same stubborn denial. A probe with the live story model (DeepSeek 4.1 flash; Personas that give only a background; teased about a crush, caught after a prank, flirted with, teased about dating): 27 of 32 replies denied — and 24 of 32 with no Canon rules at all, so mostly the model's own habit, which the rules leaned into (a dodge or a cover story offered for any question, "their front slipping"). The GM is now told that how they take such things comes from who they are and the moment (owning up, laughing along, saying sorry, plainly pleased or flustered, annoyed, playing along, turning it back, serious), denial being one way for a character who would, never the default; owning up, saying sorry or admitting what is true (how they feel, when asked) is dialogue, not a decision; everyday things (a prank, who they like, a slip-up) are not secrets unless the Persona makes them one. Same probe: 11 of 32 denials; Personas written to be stubborn (a proud 大小姐) still deny (5 of 6); no reply decided for the player.

## 1.32.2 — 2026-11-13

- **避免, the opposite of 优先**, on the possible contacts not yet made (spoilers): the world does not bring that matter to the player — no contact about it is offered, required ones neither, and the analysis is told to propose none. It is not a refusal: the player can still go to it, and harm that already has an actual cause still reaches them. An avoided matter stays in the list (to undo it); 优先 and 避免 exclude each other; both end by themselves when the matter is settled or its time has passed. Test NI-43b.

## 1.32.1 — 2026-11-12

- **A clock read off a wall clock is a reading.** "白井抬头看了眼墙上的挂钟：“八点二十七。”" and "“八点二十七。”白井抬头看了眼墙上的挂钟" were not taken as the time now (only a look straight at 表/手机/钟 before the time was), so the reply was held to the +20 minutes of an untimed reply. Live: the scene said 08:27 while the clock stood at 08:15, and the next draft had "她说八点一刻到……还有几分钟" at 08:27. A look at a clock with a few words between (墙上的挂钟), a quote mark before the time, or a look right after a time said aloud now count.

## 1.32.0 — 2026-11-11

An audit of the whole engine (report first, then the fixes the user agreed to). Every finding has a test that failed before.

- **Continue kept only its own part.** Continuing a reply threw away what the first part had settled outside its text: the time it reached and the offscreen events adjudicated for the time it crossed. The continued reply now replaces the first as a whole and carries those over.
- **Publishing and saving.** A reply that was published but whose save failed is never written a second time: Retry and the next rebuild save it from the journal; a lost journal reads it as a message of the conversation. A cancelled or failed re-roll restores the reply it replaced exactly once. A failure after the reply is in the conversation no longer reports the turn as not made.
- **Which earlier replies are looked at again after an edit** is decided by what the earlier messages tell about each entity (`WorldState.told`, `Interpretation.basisScope`), not by the last rebuild that happened to run: the same chat gives the same answer after a cancelled, failed or model-less rebuild.
- **A game that starts on the minute a HARD event is due** has that event settled at the start (`isDue`, one rule for the bootstrap and the gate) instead of a first turn that could not pass.
- **No turn on missing model answers.** While HARD events are ahead, a planner that gives no valid plan fails the turn (Retry plans again) — the turn no longer went on with no plan. An offscreen event that is not HARD and gets no valid adjudication fails the turn instead of being written down as omitted.
- **A time that is spoken of is not a time that is reached.** "明天八点见", "约好三点集合", anything in quoted speech, a plan or another day no longer lifts the limit on how far an untimed reply may move the clock; "等到八点，见到了她" and a clock read as the time now still do (`statedTime`).
- **Changes from outside a turn** (pack update or relink, binding, enable/disable, backup import, identity update, 本局设定 edits, loading a chat) are refused while a reply is being made, cancel the running rebuild and wait for it; a chat changed under an operation or a rebuild gets nothing of it (not the reply a re-roll replaced, not its failure, not the other chat's messages).
- **Facts changed by what joins or leaves them** (`add`/`remove`) are worked out again when a record lands at an earlier story time than changes already there (an event recorded at the start of its window): someone who joined earlier is no longer lost at the later change.
- **An older reply examined again** has the offscreen events of its time settled with the plan it was written under (`Interpretation.planId`), not the plan in force by then.
- **Writer lock** (`src/hosts/browser/lock.ts`, both browser hosts): Web Locks decide where the browser has them (two tabs starting in the same instant can no longer both own a campaign); the heartbeat remains the fallback. Canon Engine Play takes the lock per saved game: a game open in another tab is not opened or deleted here.
- **Canon Engine Play**: a save with no game open throws instead of returning as if written; a database that failed to open once is opened again by the next save; the game is not left or reopened while a reply is being made, and leaving ends the engine's work for it first.
- SillyTavern settings: a task timeout of 180000 or a context budget of 24000 chosen by the user is kept (they were reset on every read). `engineVersion` in campaigns and backups is the release (`ENGINE_VERSION` 1.3.4 is gone). Docs: model tasks get at most 3 attempts.
- Setting-neutral examples in the GM context, the 本局设定 check and the decisions tooltip.
- Looked at and left: one tab per chat (intended); HARD events always happen (intended); `readTranscript` giving a native copy its own identity (checked in a real SillyTavern: the copy stands after the original, which keeps its identity).
- Tests: unit 516 (audit-ops, audit-replay, audit-time, audit-model, audit-host; host-contract runs one contract over FakeHost and WebHost, and the reading part over StHost).

## 1.31.0 — 2026-11-11

- **Canon Engine Play: the engine without SillyTavern.** A second host, `src/hosts/web`, a page of its own on the website (`/play/`): a history pack (the example chronicle, a small demo or the player's own), a start point from the pack's arcs, the player's character and world notes, any OpenAI-compatible API with the player's key (Venice, DeepSeek, OpenRouter, a local server). The whole turn pipeline, the timeline window and the inspector run as in SillyTavern; messages can be edited or deleted (the world is rebuilt), a reply re-rolled (the earlier kept as an alternative) or continued; games are saved in the browser (IndexedDB). The GM's standing instructions are a general game-master text after the user's GM preset (editable); a work's own rules go in the game's world notes.
- The second host fitted the host interface as it is: `WebHost` is about a hundred lines. What it changed in the core: the pack preview gives each arc with its first event (`previewPack().summary.arcs`), so a host can offer start points; the timeline window's data for the game in play is the core's (`timelineData`), no longer assembled by each host.
- Analysis requests to Venice and DeepSeek go without thinking by default (`disable_thinking` / `thinking: disabled`), as the SillyTavern setup does: live with DeepSeek 4.1 flash on Venice a turn took 300 s with thinking (one review 146 s), 45–60 s without, at about $0.06.
- Tests: e2e `play.mjs` (13 checks against the mock server: binding, a turn, the GM prompt, re-roll, an edit rebuilding the world, a reload, the timeline window and inspector, no page errors); live two turns on the Toaru pack with DeepSeek 4.1 flash.

## 1.30.0 — 2026-11-11

- **The engine and its host are apart.** The engine is `src/core` (domain, runtime, the timeline window, inspector and texts) and knows no host; SillyTavern is one host, `src/hosts/sillytavern`, which implements `HostPort` and `ModelPort` and uses the core only through `src/core/index.ts`. `npm run build` also bundles the core alone (`dist/canon-core.mjs`, loads in plain Node). `scripts/check-boundary.mjs` (in `npm run build` and `npm test`) fails when the core imports a host or uses a host global, or a host reaches past the core's entry point.
- What was shaped after SillyTavern in the host interface is generic or the host's own: Horae is the host's **scene tracker** (`sceneTracker`, with its name — the GM still reads "Horae" in SillyTavern); World Info is the host's **lore entries** (`lore`: entries with title, keys and a named secondary-key logic; applying 本局设定 in World Info's scan is the host's, `lorescan.ts`); Persona Library's sections are read by the host with its own setting; connection profiles, task temperature, notifications and "ignore the first message" are the host's settings. Settings `followHoraeTime` / `horaeWaitMs` are now `followTrackerTime` / `trackerWaitMs` (moved over on load).
- **Nothing the models are sent changed**: a prompt log of the unit tests (`PROMPT_LOG`, `scripts/prompt-log-compare.mjs`) compared all 4269 requests before and after — identical. Unit 471, e2e 127/127, 12/12, frames 11/11, libview 8, worldset 7, leap 10, packref 8/8, ties 6, jobs 3. Tests: HS1–HS3 (World Info logic, settings moved over).

## 1.29.3 — 2026-11-11

- **Website** (`site/`, GitHub Pages via `.github/workflows/pages.yml`): what the engine does, in English and Chinese (by the browser's language), with a live demo that is the engine's own code: the example pack loaded and validated as the engine does, its canon replayed to a day the visitor picks (the bootstrap a new game runs), and the timeline window with its 组织成员 and 角色常态 views; the page's numbers and character profiles come from the pack as loaded. Nothing on the site reads the pack format itself, so it follows the engine and the pack.
- `examples/toaru-index.canon.json`: the *A Certain Magical Index* chronicle (3.0.0), public with its sources and license (CC BY-NC-SA 3.0; `examples/README.md`).
- The timeline window's 组织成员 and 常态 views are worked out in `runtime/views.ts` from a world index and a time, for the game in play or any other world. A pack preview that is given a world offers them; a preview never offers game actions (force, link, digest...).

## 1.29.2 — 2026-11-11

- **README in English, with a feature overview**: the turn pipeline step by step, the chronicle and the timeline window, the player in the world (Inspector), reliability and tools; every UI label in its English form.
- **English interface completed**: the timeline window's event details, lanes, statuses, legend, axis and "now" label were Chinese in the English interface; English texts no longer name Chinese buttons; the engine's notices and errors (a pack missing from the library, a changed Persona, a cut-off reply, the deviation banner, conclude / re-analyse errors, the default frame name) follow the interface language.
- A Persona line marked `(world change)` is a change of this game's world, as `(本局设定)` is. Test: worldset markedLines.

## 1.29.1 — 2026-11-10

- canon-lint: a name in capitals is a proper name, not the generic word (the organization SCHOOL was flagged as "school"). Test: P01b.
- canon-pack-builder **quality checks on every build**: the report opens with them (`cpb/checks.py`, code only) — each kind of problem found in packs so far, over the whole pack: problems that should be none, and review lists of what the steps decided. Project `checks.leading` (characters that must be there) and `checks.dates` (days to list the organizations at). The report now checks the pack as written, with 常态, 思考方式 and the sorted statuses in it.
- canon-pack-builder: what lint asked an author to review is done by the builder — a description loses a clause that says what is so now or that someone died; names are compared as the engine does (克兰斯·R.札尔斯基 / 克兰斯·R·札尔斯基 are one); one name with two kinds, or one's name the other's alias, is one entity unless the wiki gives each a page; an alias that is another entity's name is dropped; a vague word (学校) is no entity; a whereabouts of the moment ends at the next appearance; an organization gone that has members again is not gone (黄金黎明); a decision or an errand under way, and a person in the middle of a fight or unconscious, are moments whatever the model said; one title in two parts of an arc is one happening when one of them has no date. 魔禁 3.0.0: lint 0 errors 0 warnings. Tests: builder test_checks, test_changes, test_lasting.

## 1.29.0 — 2026-11-10

- **The player character has what anyone has.** Fixes for "an ordinary character has it, I do not" were made one spot at a time, because the player's data lived in a structure of its own that each feature had to remember. The player's 常态 now sits on the player's entity like a pack person's: the index answers for the player as for anyone (`natureNow`), the GM gets it in HOW THEY ARE with everyone else (marked as the player character: signs that show by themselves may be written, a deliberate use only as the player-character rules allow), and the timeline's 角色常态 lists it the same way. A new Persona read replaces the player's entity (before, the first read stayed).
- **The player's power that perceives.** Reading the Persona now also reads what the player's power lets them learn (`perceives`, the same kinds as a pack person's). When it does, the GM is told that what it reaches is not hidden from the player character — other people's secrets included, past KNOWLEDGE BOUNDARIES — shown as what they perceive, never as a decision or conclusion of theirs. Shown on the narrative-integration page (能得知).
- **Which organizations the Persona puts the player in is checked one by one** (live: 「Level 5的第八位」 in the Persona's 本局设定 was read as a change of the world only, so the player was not one of the Level 5s, while 统括理事会 — she is managed by an aide of one of its members — was made hers). The code collects the candidates: the world's organizations the Persona names (name or alias), the ones this game's 本局设定 renamed, and the ones the read gave; a focused call (`affiliations`) says for each member / joining / former / none, a rank or seat counting as membership and 本局设定 lines as much as any. A failed call keeps the read. DeepSeek 4.1 flash, the live case 3 of 3 right: +$0.002 and 6–13 s per Persona read.
- Not given to the player: 思考方式 and 角色盘算 — working out a character's next move is the player's. Tests: NI-50b, NI-50d, NI-50e.
- **canon-pack-builder builds a pack from its sources alone.** Refining an earlier pack of one's own (`base_pack`, `merge.py`) is gone: the base's whole member lists and hand data were behind wrong members for several versions, and it reached the entity, chapter and glossary steps too. What it supplied is now built: wiki projects with dated arcs place each beat at the date the sources give and interleave arcs that run at the same time (超电磁炮 and 禁书目录 in one July); a project arc can be the history before the story (魔禁: 时间线/前日谭).
- canon-pack-builder `start` (开局状态): each organization's members and leader when it enters the story, from its own page and the pack's changes to it; a member joins the record when they first appear (an organization formed later has no members before it), and only people the page or the changes name. An organization whose status says it is gone has no members or leader.
- canon-pack-builder `deaths`: a death followed by the person's presence is checked — died (a body, a memory, a ghost later), came back (alive at the next appearance, back in the organizations the death took them out of) or survived (missing, thought dead, until they turn up; live: 上条当麻 "died" in the Arctic Ocean and was dead in 230 events).
- canon-pack-builder: a multi-part wiki arc also summarizes its Chinese texts as a part of their own (live: 第三次世界大战篇 had only its last day); duplicate groups that share a beat are joined instead of refused, and one title on one day from two parts is one happening; candidates of one kind and one name are one entity, a few people named together are not an entity, one id for two candidates splits only when each has a page of its own (警备员 and 风纪委员), each then taking its page's English name; a condition that is no physical state is a status; a passing status bound by a HARD outcome leaves it (SOFT when nothing else is bound); a project's `groups` add groups the pages describe and the summaries never write as an organization (the Level 5s). Tests: builder test_start, test_deaths, test_changes, test_lasting.
- canon-pack-builder, people as the wiki tells them apart: a name that is only the start of another person's name, with no page of its own, is that person, and a name among its aliases with a page of its own becomes its own person (live: 对马 of 天草式 and 泷壶理后 were one entity "泷壶"); `deaths` can say another individual goes by the name afterwards and gives them the later appearances (垣根帝督 and 垣根帝督 (独角仙05), which the wiki pages apart); `lasting` sorts people's statuses too (一方通行 「力竭昏倒」 for a month); a whereabouts of the moment ends when the person is there again; ids clashing between candidates take each one's page English name (英文名).

## 1.28.1 — 2026-11-10

- **组织成员表 shows since when a status holds** (date and how long ago): a status stays until an event writes another, so an old one now reads as old.
- canon-pack-builder, organization members: a base pack's whole member list no longer takes out who a beat had added and the list does not name (an empty list still empties the organization). The 魔禁 pack had people dropped by older builds this way: 黑子、初春、固法 out of 风纪委员 in an August 2019 beat, 麦野、芙兰达、泷壶 out of ITEM, 土御门 and others out of GROUP, 茵蒂克丝 and the others out of 英国清教 when 天草式 joined.
- canon-pack-builder: an organization "joining" another on terms that name it (「与学园都市达成合作协议」) made an agreement with it: written as `ally`, not membership (英国清教 was listed as a member of 学园都市).
- canon-pack-builder `lasting`: the model tells which statuses of organizations, places and things last and which pass (a blackout, an attack under way, a heatwave); the passing ones leave the pack's states (they stay in the events' accounts). Decisions are kept in `work/<project>/lasting.json` and applied on every `build`. 魔禁: 18 of 97 (学园都市's 「八成区域停电」 from the first night was its status since). Tests: OR4b, builder test_changes, test_lasting.

## 1.28.0 — 2026-11-10

- **思考方式 (how a person thinks).** Clever characters only sounded clever: the GM writes everyone in one pass with the same effort and changes only the tone, so a schemer said what anyone would say. A pack person can now carry `mind`: how much effort they put into thinking before they act (`deliberation`: rarely / situational / habitual), how well they reason when they do (`sharpness`: plain / sharp / exceptional — separate: a brawler can be sharp and rarely bother), how they go about a problem, what they think hard about, what pushes them to think, what they notice and misjudge, how their thinking shows in what they say. The GM gets it for the people in the scene (HOW THEY THINK), with or without a power.
- **角色盘算 (character plans; on by default, in 模型与回复).** Before each reply, the people in the scene who think before they act (situational or habitual, at most 3, those the player's message involves first) get a call of their own (the `mind` task): from their mind and what they actually know (the GM's context; their own power as their 常态 allows), what they read from the moment, what they want, their move, what they do if others react — and for each read whether it comes out this reply: said (for a purpose; the conclusion, not the reasoning), shown (an action, a look, a question only someone who worked it out would ask) or kept. The GM writes them by it (CHARACTER PLANS); the reviewer does not see it. Someone who rarely thinks first is not planned for. A failed call leaves the reply as it was. 「盘算用的模型」 picks another connection for it (default: the analysis connection). Trial on DeepSeek 4.1 flash: +$0.002–0.006 and 8–22 s per turn with such a person present; a schemer kept what she had read instead of saying it, and clever people reasoned from what they knew instead of inventing facts.
- 「角色常态」 in the timeline shows each person's 思考方式 too.
- canon-pack-builder `mind`: 思考方式 for the pack's people with a page of their own in the sources (names of people they share events with are sent back, as for 常态). Tests: MD1–MD5, e2e MD01–MD03, builder test_mind.

## 1.27.1 — 2026-11-10

- **A time read off a clock bounds the reply's end.** A reply whose phone said 「八点二十出头」 was recorded as ending at 08:50: the reply's own clock (1.25.2) only counted readings with 了 or 现在. Now a time right after someone looks at a phone, watch or clock (「看了看手机。」「瞥了一眼表，」), or said as 「…出头」, is a reading too; a plan after the look (「看了看表，八点要开会」) is not.
- **Horae's time is not followed against the latest reply's own clock.** Horae's state for that reply said 08:50 as well (the story model's state block ran ahead of its prose); the timeline's now, the GM's current time and the reviewer's Horae hint no longer take a Horae time more than 10 minutes after the latest reply's clock reading. Tests: CR1, CR4, H06.

## 1.27.0 — 2026-11-09

- **Powers that perceive reach secrets — the player character's too.** A mind reader next to the player character was kept from a secret: the GM steered the player character's thoughts away from it to protect it. Secrecy now says who knows now, not what can happen. A 常态 version can say what the power lets its holder learn (`perceives`: thoughts, memories, emotions, hidden, whereabouts, lies, past, with conditions); while such a person is in the scene, the GM is told that what the power reaches is not hidden, the player character's secrets (from the Persona and from play) included, and not to steer the player character's thoughts toward or away from a secret; whoever perceives one learns it (the reviewer records it under who knows the player) — the world finding out, not the player character revealing it.
- **允许 NPC 用能力读到我的秘密** (on by default) in 「GM 可以替玩家角色……」: off, other people's powers never reach the player character's secrets.
- **Persona shields**: reading the Persona also reads what it says protects the player from others' powers (a mind that cannot be read…); it holds against them. Shown on the narrative-integration page (防护).
- 「角色常态」 shows what each person can perceive. 魔禁 pack 2.3.0: 54 versions perceive something. Tests: NI-50c, e2e NT04–NT05.

## 1.26.2 — 2026-11-09

- **重读 Persona is always on the narrative-integration page.** 更新本局身份 showed only when the active Persona differed from the game's or the identity was read before 1.17.0, so a game started before 1.26.1 had no way to read its 角色常态. Now the button is always there, and an identity read by an older release is flagged (the profile records the release that read it). Test: NI-50b.

## 1.26.1 — 2026-11-09

- **Your own 角色常态.** Reading the Persona now also writes the player character's nature when the Persona gives a power, a condition, a non-human body or a device they depend on (habits / uses / others / limits, patterns, not story). The GM sees it with the player in this world: signs that show by themselves are written like a reaction, deliberate use only as the player-character settings allow (能力技能魔法). Shown on the narrative-integration page and first in the timeline's 「角色常态」. A started game gets it with 更新本局身份. Test: NI-50b.
- **canon-pack-builder is part of the repository** (`tools/pack-builder/`): builds history packs from story sources (FGO game scripts, MediaWiki arc pages), 角色常态 included. A base pack's whole-list membership writes are now turned into who joins and who leaves.

## 1.26.0 — 2026-11-09

- **角色常态 (a person's nature).** A pack person can carry `nature`: how their power, condition or non-human body shows in everyday scenes (habits / uses / others / limits), in versions that start (and end) at pack events. The GM was playing such people as ordinary people who own a skill used only when the plot calls for it (a telepath who never reads a mind unasked, an electro-master who never sparks). Now the version in force in this branch — the last whose event has occurred, so a change the player prevented never comes — goes to the story model for the people in the scene, introduced as background, not story: not a topic, not the same display every reply; what a person learns through their own power is how they know it. The text is written as patterns, never story (no names, no episodes: canon-pack-builder checks both). canon-lint checks the versions' events. Tests: NT1–NT4, e2e NT01–NT03.
- **「角色常态」 in the timeline window**: every person's 常态 with the version in force marked; versions still to come are spoilers (shown with 剧透 on); the search box filters by name.
- Pack: 魔禁 2.2.0 carries 常态 for 305 people (canon-pack-builder `nature`).

## 1.25.6 — 2026-11-09

- **A story event that sets exactly a HARD event's required outcome, inside its time window, is that event occurring.** Live: a reply ended on the opening announcement at the authored time; the reviewer filed it as a plain story event with the outcome (festival in progress) but neither linked it to the HARD event nor confirmed its check, so the draft was rewritten as "sets a required outcome without that event occurring". Now such an occurrence is linked to the HARD event (all its required outcomes, no other value of them, the time within the window or a little before its start as for linked events); a reviewer check saying contradicted still blocks it, and outside the window it is still a violation. Test: EH3.

## 1.25.5 — 2026-11-09

- **重新分析 on story events (本局事件) too**, a small past a reply told included. It was only on canon events with a result recorded from a reply (已发生 / 已改变 / 未发生), so a story beat recorded wrongly — e.g. an undated backstory recorded before 1.25.4 — could only be fixed by re-checking the whole chat. Now a story box has 重新分析 (two clicks): the replies that recorded its beats are examined again with the current rules (time, account and people judged again); later replies are re-checked as after an edit. Tests: PV10, e2e DG03.

## 1.25.4 — 2026-11-09

- **A small past a reply tells without saying when is "some time before", not an event lasting months.** Live: "last time she and the player went shopping, half the street turned to look" was shown in the timeline as 2020-07-19 00:00 (D0) – 2020-09-18 17:14 (D61) — the range it may be in (the year before now, cut off at day 0), drawn as a bar across the whole of it. Now such a backstory is marked undated: the timeline places it just before now and shows 「… 之前某时（时间不详）」, the history page and the GM's history read "some time before …"; it is not counted as something that happened lately, and the year before now is no longer cut off at day 0 (story time before day 0 is valid). A backstory the reply dates keeps its time. Test: PV10.

## 1.25.3 — 2026-11-09

- **The player character answers what is said to them.** Live: the player wrote a greeting; 美琴 answered, 黑子 arrived and accused the player character at length, 美琴 asked 「你倒是说句话啊」 — and the player character only thought; the GM's reasoning held back a plain denial as if it were the player's decision or secret, and read the GM preset's "补全符合意图的自然台词" as "the greeting is all they meant to say". Now, when the GM may write dialogue:
  - the rule says a reply is a whole exchange: the player character answers out loud, as the Persona would, and the talk goes on; the reply does not stop on something they would simply answer ("where were you last night?", "say something!") — only at a decision left to the player;
  - keeping a secret (dodging, joking, denying, a cover story in keeping with the Persona) is dialogue, only revealing it is 透露秘密; answering a question, an excuse or teasing back is dialogue, not 做决定 — for the GM and for the reviewer's categories, so such a line is no longer sent back for a rewrite;
  - a short note right after the player's message says the same (with the reply length): the rule alone sits above the last message. Probe (deepseek-v4.1-flash, the live GM preset, a made-up dorm scene where two characters question the player character about the night before): the player character answered in 0 of 4 replies before, 3 of 4 now, each with a cover story in character.
  - Not in time leaps (the leap has its own rules).

## 1.25.2 — 2026-11-09

- **A reply's own clock bounds when it ends.** Live: a reply finishing a meal begun two replies earlier (food served at 22:40), with "都快十一点了" in it, was given 23:20–23:35 — the reviewer added "a meal 30-60" again — and the clock only moves on. Now `clockReadings()` finds the time a reply states as now ("都快十一点了", "已经三点半了", "现在十点二十", "it's already 11:30"; not appointments like "明天八点开幕式"), and an estimated end more than 10 minutes after the latest one is taken back to it (a stated time or a time leap is left alone). The prompt: a meal already under way counts only what the reply shows; a clock read in the reply is the time at that point. Tests: CR1, CR2.

## 1.25.1 — 2026-11-09

- **检查面板: the section jumps under the filter wrap onto more lines** instead of scrolling sideways (most mice have no horizontal wheel); so does the page list on a narrow screen.

## 1.25.0 — 2026-11-09

- **检查面板 redesigned.** It had grown from read-only lists into one long 叙事融入 column with nested scroll areas, buttons and always-open input boxes, and was rebuilt on every status tick (the scroll jumped to the top, opened folds closed, typing was lost). Now (`src/ui/inspector.ts`):
  - a drawer at the right (resizable by its left edge, remembered; full screen on a phone; Esc closes) with a grouped navigation — Player: 身份 · 关系 · 接触 · 参与意愿; World: 本局设定 · 当前事实 · 实际历史 · 偏离 · 锚点; Engine: 计划 · 调试 — and counts on the entries (waiting contacts, unchecked 本局设定 texts);
  - 概览 with the story time, pack and revision and 需要你处理 (contacts waiting for an answer, a changed Persona, 本局设定 texts unchecked or stale), each a link to its page;
  - one scroll area per page with sticky section headers, a filter box (only cards with the text; n/m) and jumps to the sections;
  - every entry a card, its actions in the header (接受/拒绝/完成, 强烈拒绝, 优先, 重新检查), edit forms folded under 修改; contacts waiting for an answer first; decisions in effect first; facts grouped by entity; history newest first;
  - rebuilt only when what it shows changed, keeping the scroll, opened folds and a form being typed in.
- e2e: tab ids `contacts`, `ties`, `world` replace `player`.

## 1.24.0 — 2026-11-09

- **A contact the player went along with in play is answered, whatever the reviewer called the beat.** "Taken up in play" needed an occurrence the reviewer labelled origin "player", which it hardly ever does (the prompt never asks for it), so contacts the player went along with stayed 未回应. Now a later message's occurrence with the player character among its actors that involves the people who reached out, the organization the contact came through (or its members), or the event it was about answers it; the reply that made the contact does not answer it itself. Probed with the real extract prompt (deepseek-v4.1-flash, made-up replies): spoken and acted acceptances and refusals were classified correctly. Tests: NI-27d.
- **接受 / 拒绝 / 完成 / 重新接受 on each contact (世界已经接触你的).** A contact without an answer has 接受 and 拒绝; accepted, it has 完成 (a new stance `done`: the matter is over, nothing about it is pending); declined, 重新接受. They are kept as the player's decisions on that contact (UI records, replayed) and told to the GM like a stated one; the panel shows the answer in force (or 剧情中已接手). Tests: NI-27e.

## 1.23.6 — 2026-11-08

- **One part of the 本局设定 check failing no longer fails the turn.** Live: one of 45 world_check calls timed out after 300s and the whole first turn failed, losing the other 44 results. A part that fails is tried once more; failing again, its texts are left unchecked (`unchecked`, with why), listed in the panel (未检查) with a notice, and the rest applies; 重新检查 checks again. Tests: WS11.
- **The profile prompt's shape shows `status`** for affiliations (live: the model left it out and the profile was resent).

## 1.23.5 — 2026-11-08

- **The Persona's organizations and places go by their name in this game.** The player's affiliations and places kept the name the Persona analysis read (「七名超能力者」) even when 本局设定 renamed the pack entity; the panel, the analysis and the GM context now use the entity's current name (`nameIn`). Tests: WS9.

## 1.23.4 — 2026-11-08

- **本局设定 rewrites are local, checked by code.** Live: an entry had its whole sketch paragraph dropped and a sentence about the player added; "the strongest Level 5" became "ranked first" for a new eighth; old events got "the player had not joined yet" appended. Now a replace names the words it finds untrue (`untrue`, verbatim); `nonLocal()` refuses a rewrite whose words are not in the original, that changes or removes any sentence without them, or that adds sentences. Refused rewrites are kept with why (`rejected`) and listed in the panel (未采用的改写). The prompt adds: a newcomer leaves everyone else's standing as it was. Tests: WS10.

## 1.23.3 — 2026-11-08

- **本局设定 renames a pack name that states what a change makes untrue.** The check only rewrote descriptions, so the organization 「七名超能力者」 kept its name in a game with an eighth Level 5. A world_check item for a pack entity may now give `name` (its name in this game); the overlay uses it and keeps the original name as an alias; the panel shows 原名 → 本局名. Tests: `tests/unit/worldset.test.ts` WS9.

## 1.23.2 — 2026-11-08

- **本局设定 knows when each event is.** Live: the check was given the history pack's event summaries without their times or the game's start, so the player's present situation (transferred into an organization, not yet inducted) was written into that organization's events of a year before, and a new eighth Level 5 was taken to push the sixth down to seventh. Now:
  - The world_check input has `game_start`, and each event item its `time` and whether it comes before or after the game starts.
  - The prompt: the changes describe the world at game_start; an earlier event changes only where a change makes what it said untrue at its own time, never with the player's present situation; a later one is written as it will go; a count or ranking changes only where the change really moves it.
  - Panel: a rewritten event still to come is shown only with spoilers on (otherwise only how many there are).
  - Tests: `tests/unit/worldset.test.ts` WS8.

## 1.23.1 — 2026-11-08

- **The player's history is their own, and old history is old.** Live: a new member of an organization was given the organization's year-old kidnapping of a member as their "actual history" (labelled only `D-313` next to `D61`), and the analysis turned it into "she has been missing since this morning", which the GM wrote. Now:
  - `actual_history` holds only what the player took part in (not every occurrence of their organizations and places); `playLinks` likewise.
  - New `lately`: what the player's organizations and places went through without them in the last 30 days (`LATELY_DAYS`), labelled as background, not the player's history.
  - Every time given to the analysis steps is a date with how long ago it was (`agoLabel`: "5 days ago", "about a year ago"); the integrate task's `now` carries the date too.
  - Connections show the person's facts now (whereabouts, alive…) for people as well as organizations, in the analysis input and in the GM's PLAYER IN THIS WORLD.
  - `checkOpportunities` drops a suggestion that rests only on history over for more than 30 days that the player had no part in.
  - Tests: `tests/unit/history.test.ts` (HI1).

## 1.23.0 — 2026-11-08

- **Relationships and who knows what follow play.** The player's connections and knowers were read once from the Persona and never changed: a friend the player fell out with stayed a "close friend" in every GM prompt, and someone who found out the player's secret was never a knower. Now:
  - The review of every accepted reply reports `player_ties`: a relationship that begins, changes or ends (a meeting that matters, friendship, enmity, romance, a falling-out, a debt, a death) as it stands now, and someone who learns more about the player (level and what), each with a verbatim quote from the reply or the player's message. The gate records them as `player_tie` records (kept like contacts: a deleted or rewritten message takes them back).
  - `playedProfile()` applies them to the Persona's start in record order: a relationship is replaced by how it stands now (or ended), keeping what the Persona said at the start; someone met in play is added; a knower only learns more. The GM's PLAYER IN THIS WORLD (latest changes first, with "as it stands since … in play; Persona at the start: …"), the analysis inputs, recognition (a new knower present acts on it) and the candidate events (ended ties no longer link) all use it.
  - Panel 叙事融入 → 关系 / 谁知道你: each tie with its source (Persona / 身份推断 / 剧情 / 手动), since when, the start and the quote; edit, mark ended, change the level, remove, or add one. The user's changes are `player_tie` records after the last message (the user may also make someone know less).
  - Tests: `tests/unit/ties.test.ts` (TI1–TI5); e2e `tests/e2e/ties.mjs` (TI01–TI05) on SillyTavern 1.19.0.

## 1.22.0 — 2026-11-08

- **The Persona is the start; play goes on from it.** A Persona saying "ITEM的新人，暂时还未入职" was read as membership (the player was in ITEM from the first minute, its events required), and the GM saw the Persona's words every turn, also after the player had joined in play. Now:
  - The Persona read gives each organization a status at the start: member, joining (about to join, a candidate) or former. Only a member is put into the organization; joining and leaving after that are play's (the members facts), and 更新本局身份 takes the player out only of what the new Persona no longer makes them a member of.
  - Where the player stands with each organization is decided by the code from the Persona's start and the members facts: member, member (joined in play), left in play, not a member yet, former member. The GM's PLAYER IN THIS WORLD, the analysis input and the panel show it, the Persona's words labelled as the start.
  - GM rule: the Persona describes the player at the start of this game; what happened in play since (joining or leaving, an injury, a move, a relationship) overrides it. The adjudicator is told the player being taken on by an organization or leaving it is a members change.
  - Tests: `tests/unit/orgs.test.ts` OR9–OR11.

## 1.21.0 — 2026-11-08

- **本局设定: the lorebook and the history pack follow this game's world.** A Persona can change the world (a player who is the eighth Level 5), and the lorebook then contradicts it ("there are seven Level 5s"), leaving the GM to guess. Now:
  - The Persona read also lists the world's changes. A line marked `(本局设定)` is taken by the code, mark removed, so none is lost; the analysis adds the other changes it finds in the Persona, with search words. The user can add changes by hand in the panel.
  - The search words, plus lorebook keys and pack names the change contains, find every enabled lorebook entry (keys, title, text) and every pack description and event summary that mentions them. A word found in more than a third of a large lorebook is too common and is reported instead of used. There is no size cap: all hits are checked by a new analysis task (world_check) in batches of at most 40 items / 30 000 characters, read in full and run in parallel. Each item is kept, rewritten with the least change (the whole text, same language and length) or disabled; entries may be added. No change of the world: no call.
  - The rewritten lorebook entries take the originals' place in SillyTavern's own World Info scan (the `WORLDINFO_ENTRIES_LOADED` event hands extensions per-scan copies), so the GM sees one consistent lorebook and no extra section; the lorebook files and other chats are untouched. An entry whose original changed since is left alone and marked until checked again. An older SillyTavern without the event gets the rewritten entries in the GM context instead.
  - The pack's entity descriptions and event summaries are overlaid in this chat's pack (same hash).
  - Panel 叙事融入 → 本局设定: the changes (标记 / Persona / 手动), what was checked, every entry rewritten or disabled with its original, editable in place (empty saves as disabled) or deletable; 重新检查 keeps the user's own edits while their original is unchanged.
  - Tests: `tests/unit/worldset.test.ts` (WS1–WS7); e2e `tests/e2e/worldset.mjs` (WE01–WE07), run on SillyTavern 1.19.0: its own scan and the GM's prompt carry the rewritten entry, the lorebook file does not change, an edit in the panel takes effect in the next scan.

## 1.20.3 — 2026-11-08

- **尚未发生的可能接触 lists only what is still to come.** The list showed the analysis as it was made, so the contact the GM had just written stayed there until the next analysis, next to things already over. It now leaves out a contact already made, a matter someone reached the player about since, one whose time has passed or whose event is settled, and an aside about the event the player is in that is never offered while it runs (only direct contacts are). The tag on the entries about that event reads 你正身处的事件 instead of 进行中. Test: NI-41b.

## 1.20.2 — 2026-11-08

- **A day with canon events that are already over is not a free day.** The free-day check skipped events already settled, so a game started at 17:00 on 2020-09-18 — eleven 恩底弥翁 events between 09:00 and 14:00, all settled when the game began — got a small job as if nothing happened that day. Every canon event of the day counts now, settled or not, as 1.16.3 meant. The tests that used day 2 of the demo (an event at 09:00) as a free day now use days without events. Test: NI-45.

## 1.20.1 — 2026-11-08

- **Asking an answered question again is sent back again.** Since plain refusals became wishes, the reviewer's complaint about pressing the player was enforced only when a binding refusal existed; asking for an answer the player had already given (or refused) was left as a note too, though it was meant to be enforced (1.x: "a question gets the player's answer once"). Questions and requests the player answered within the day now count as rules again. Live: 白井 kept questioning the player about the people they were with. Test: `tests/unit/people.test.ts` (PP2).
- **A refusal is not renewed in another form.** The one in-character reaction a refusal allows was used to ask again ("if not today, then tomorrow at the branch", "I'll be watching you"). The GM rules, the decision lines and the reviewer now say that a deadline or later appointment, a condition, a warning or veiled threat is asking again; after a no, people let it go.
- **A demand from someone in the scene is a contact.** Ordinary conversation is still not a contact, but asking the player character to come along, give a statement, sign, hand something over or account for themselves is (request / probe), so the player's answer is tied to it and enforced.
- **Characters act like people.** New GM rule CHARACTERS AS PEOPLE: a title or nickname others use is not how someone speaks of themselves (live: 食蜂 calling herself 本女王 for a whole game); a role or duty is one part of a life, used only with the authority it really has (a student officer does not question, take statements from or make demands of someone over a suspicion with no incident behind it); the best-known trait shows in proportion. The reviewer flags such a caricature (character_caricature); it is sent back once, and a rewrite that keeps it stands, so a turn never fails over style. Tests: PP1, PP3.

## 1.20.0 — 2026-11-08

- **Organizations change by who joins and who leaves.** A canon event used to write an organization's members as the whole list after it, which wiped out everything play had made of it: a player in a canon organization was dropped at the next change, a member who left in play was put back, one who survived in play was removed again. Events now write `add` (who joins) and `remove` (who leaves); the engine applies them to the list as it stands in the game. A whole list in an event is an error (the baseline still states the starting list). A leader handed over is `remove` of the old one and `add` of the new one: `add` fills an empty post, `remove` empties it only when it holds that person. Outcomes on a set carry the same `op`. The reviewer and the offscreen adjudication write membership changes the same way; a whole list from a model is read as the difference from the current list (the difference is reported). Panel: the 组织成员 changes show +/− names. Packs: `scripts/members-to-changes.mjs` rewrites a pack's whole lists and leader changes (the Toaru pack is 2.1.0; the canon-pack-builder now writes joins, leaves and handovers this way). Tests: `tests/unit/orgs.test.ts` (OR1, OR3), `lore-members.test.ts`.
- **The player is in their organizations.** The Persona read lists each organization's leadership (`leads`) and the other people the Persona puts in it; the identity record adds the player (and them) to its members and, when the Persona says so, makes the player its leader — the Persona decides over the pack's leader, and canon handovers no longer unseat them. An original organization gets members and a leader like any canon one and appears in 组织成员. 更新本局身份 takes the player out of organizations the new Persona no longer gives them. Tests: OR2, OR4, OR5.
- **What the player's own organization does reaches them (required).** Before, a contact about such an event went through three chances to be lost: the world-reaction analysis could skip it, only one suggestion per reply was picked, and the GM was told it was optional. Now every canon event (not yet settled) that one of the player's organizations takes part in — decided from the members facts — is a required contact once it begins within a day (or a time jump crosses it): the GM gets WORLD REACTION — REQUIRED and must show the organization reaching the player in that reply, wherever they are (after what the player does, interrupting when the event begins first); whether they go stays the player's. The analysis may mark other matters required (a duty of the player's role, a threat aimed at them) with the reason. A draft that leaves a required contact out is sent back. Nothing the player turned down (the event, its storyline, the organization) is required; one contact about the matter is enough. In a time leap, events of the player's organizations are planned with the player taking part as a member unless the description keeps them out. Tests: OR6–OR8.

## 1.19.0 — 2026-11-03

- **Time leap: 时间跳跃.** A button on the status bar asks for a target time (the start-time format: `D1500 08:00` or `2004-10-10 08:00`; a date alone lands at 08:00) and what the character does meanwhile, and writes `{{time_leap:<time>}}` plus the description into the reply box; typing the directive works the same (SillyTavern keeps unknown macros as written). The reply tells the time in between in summary and lands in a concrete scene at the target. During the leap the GM writes the player character's life freely, as the Persona would (every 「GM 可以替玩家角色……」 limit is lifted for that span, secrets included), never against what the player wrote; the landing scene follows the usual settings. One analysis call (the leap plan) reads the description and returns only the canon events it changes or the player takes part in (occurred / diverged / omitted, with the player's part), up to 12 to mention, the character's life in short and the landing; every other crossed event is settled offscreen by the ordinary adjudication (original route when its preconditions hold), not judged one by one. A long leap crosses hundreds of events (1700 over the whole Toaru pack): the plan gets HARD events and the events of what the message names or the player is linked to with their summaries, the rest as one line each within a budget. HARD events always happen: the plan bends their route around the player when it can; a description that plainly rules one out, or a plan that would change one, sends the message back. A leap that does not go forward, or a time Canon cannot read, is sent back before any model call. A leap past the pack's coverage lands in free time. No world reaction, companions or small job on the leap turn. Everything the leap settles is committed with its reply, so edits, swipes, deletes and regenerations follow it; an edited leap message re-stages the leap for the kept reply. Tests: `tests/unit/leap.test.ts` (LP1–LP11), e2e `tests/e2e/leap.mjs` (LE01–LE06).
- **Chapters.** A leap across a lot of story is offered in chapters, one reply each: the dialog lists them (e.g. "→ 8/31, after 天使坠落篇"; 分章发送 on by default) and writes the first as `{{time_leap:<chapter end> → <final>}}`; after its reply the status bar shows 下一章, which fills in the rest of the leap and the same description. Chapters are measured by how much happens, never by calendar time: the pack's arcs are the units, a chapter ends where arcs end (the next morning) and holds at least two whole arcs and half its share of events (about 120 events per chapter, at most 6); a leap with few events — free time past the pack's end, a quiet span — is one reply however long; a pack without arcs is cut only after HARD events. Each leap reply is written at full length, its main episodes as short scenes; a chapter ends on a moment that leads on, the last lands in a scene for the player. The leap planner reads the crossed events in batches of at most 150, each with its summary, planned side by side (what one batch's decisions do to later events follows from their preconditions). Tests: `tests/unit/leapchapters.test.ts` (LC1–LC6), e2e LE07–LE10.
- **A beat of a leap whose time the reviewer gave unusably is placed in the leap**, not at its landing (live: four episodes of a 33-day leap were all recorded at the landing time). The turn report's small automatic fixes now show one example of the value that was replaced, so the cause of such fixes can be seen.

## 1.18.1 — 2026-11-03

- **A reviewer complaint about the player character must point at the player character.** A reply was sent back for "making the player go along with 美铃 without agreeing", with 美铃's own request as the evidence, though the reply ended on 食蜂 asking the player what she would do. A free-text complaint about the player character whose evidence is neither one of the reviewer's own player_actions nor names the player character is now a note. Player-character acts the reviewer lists are checked as before. Tests: `tests/unit/agencyquote.test.ts` (AQ1–AQ2).
- **鸡毛蒜皮的小事: a new 「GM 可以替玩家角色……」 toggle, on by default.** A reply was rewritten because the player character accepted a box of sweets someone handed her — filed under items, which the player keeps to themselves. Trivial everyday matters that commit the character to nothing (accepting a snack or a small gift, buying a drink, taking a flyer, sitting with someone who asks) are now their own kind, which the GM may write unless the toggle is off; items and decisions cover only what commits the character (equipment, valuables, key items, notable money; a task, a plan, a promise, joining something). Without it the player character tends to answer everything noncommittally. Test: `tests/unit/voice.test.ts` (PV-T).

## 1.18.0 — 2026-11-03

- **People with the player handle their own next events.** Someone in the scene who takes part in a canon event within the next 3 hours (any class) is now shown to the GM in a COMPANIONS' NEXT EVENTS section, which overrides "do not steer" for them. Whether they know it in advance is judged once per event and person by a small analysis call (kept with the game): known in advance (an appointment, a task, a duty) — they bring it up in character, have to go or ask the player along, and the player decides; without warning (a chance encounter, an attack) — they stay with the player and it happens to both of them together, where they are, unless the player declined it, in which case they go and it happens to them after they part. Before, the GM was told only not to steer toward upcoming events, so a companion either stayed and the event was silently lost, or vanished without a reason. A reply that passes the start of such a chance event while the person is still with the player, without showing it, is sent back (show it happening to both of them, or end the reply before it); only the first draft is sent back for it — it may already have been shown without being recognised, so the turn never fails over it — live: 佐天 walked with the player from 08:35 to 09:20 and the 09:00 encounter was skipped. The reviewer is told these chance events, so that a reply showing one — its people unnamed, a little early or elsewhere — is linked to it (live: a foreign girl asking 佐天 about her new phone was recorded as an unrelated beat, and the next reply was sent back for skipping the encounter). Tests: `tests/unit/companions.test.ts` (CP1–CP6).

## 1.17.1 — 2026-11-03

- **An event the player never touched is no longer dropped on a guess.** When actual play involved an event's people, the offscreen judgement could call it "omitted" from where they had been hours earlier (live: 索绮特接受首个任务 at 09:00 was dropped because 佐天 "was at the track with 御坂" — she had been with them the night before, and nothing in play put her anywhere at 09:00). Recent play now reaches the judgement with occurrence ids and times, and an omission must cite a record that rules the event out: one of its people shown during its window (an hour either side) or a lasting change to its people or places. Otherwise the original route stands. Tests: `tests/unit/omitbacked.test.ts` (OB1–OB2).
- **重新分析 for an event recorded as 未发生.** The button was offered only under 已发生/已改变, so a wrong omission could not be re-judged. Test: OB3.

## 1.17.0 — 2026-11-03

- **People who know about the player show it in the scene.** Canon only checked that people did not know what they should not; the Persona's knowers were one line the GM had to connect to the scene itself, so a student council president walked through her school unrecognized. The Persona read now also lists **who recognizes the player for their public identity** (the students of their school, the regulars of their shop, everyone when they are famous; generous, since the player plays to be someone — secrets stay with the listed knowers). Each turn the engine works out which of these groups and knowers are in the scene: known everywhere; a listed person present; a member of their organization present (organization members); at one of their places; or seen there by the analysis — before the reply from the player's message (heading to a school-wide event), after it from what the reply shows (kept until the scene moves). The GM gets a concrete RECOGNITION IN THIS SCENE section (react as such people would, vary it, no repeated greetings); the reviewer sends back a reply where one of them plainly acts as if they did not know (asks who the player is). Profiles read before 1.17.0 have no public recognition list: 更新本局身份 reads it. Panel: 谁认得你（公开身份）. Tests: `tests/unit/recognition.test.ts` (RC1–RC5).

## 1.16.4 — 2026-11-02

- **A canonical event estimated a little before its start is moved up to it.** A morning reply walked to the opening ceremony (08:00) and the reviewer's minimum time estimate for the whole reply ended at 07:40; the ceremony was "depicted outside its authored bounds" and sent back twice, and the second rewrite (without the ceremony) then failed on something else. The pack knows when the event starts: an estimated time up to 3 hours before it is moved to its start, and the scene ends no earlier. A time the text states is still checked. Tests: `tests/unit/earlyhard.test.ts` (EH1–EH2).

## 1.16.3 — 2026-11-01

- **小任务 switch in the 叙事融入 tab.** A checkbox at the top of the tab turns small jobs on or off; it is the same setting as 没有原作事件的日子，世界主动给你派小任务 in the settings panel, and the two stay in step. Tests: e2e `tests/e2e/jobs-toggle.mjs` (JT01–JT03).
- **A free day is judged strictly.** A small job used to be prepared whenever no canon event was under way or due for the rest of the day — at 23:50 too, for the remaining ten minutes. Now a day is free only when no canon event touches it at all (none starts, ends, runs through it or is under way), and a job is asked for only between 06:00 and 18:00 and must be over by 20:00 that day.
- **A world reaction never interrupts a scene.** On a day with no canon event the GM was told to bring the small matter in "during this reply if the scene allows at all", and it read the day as a free day: it worked a text message into a private scene, or spent its reasoning on where to put it. A world reaction is now strictly optional: only at a natural pause or change of scene, never in the middle of a private, intimate or continuous scene; leaving it out needs no comment (the small matter stays available for the rest of the day); a day without a canon event does not mean the player is free; a message may simply arrive and stay unanswered.

## 1.16.2 — 2026-10-30

- **The reply-done system notification pops up every time.** Each notification used the same tag, so while the previous one was still in the system's notification center (Windows Action Center) the next one only replaced it silently: the alert appeared once or twice and then seemed to stop. The previous notification is now closed and the new one is shown with `renotify`.
- Docs: the "unsupported command-line flag" bar Chrome shows after the notification flag is enabled is expected and harmless.

## 1.16.1 — 2026-10-28

- **A pack in the pack library can be viewed without enabling it.** Each row of 历史包库 has a 查看 button: it opens the history graph on that pack's canon reference view (all events, spoilers) with 正在查看：<pack> in the header, in any chat, bound or not, and without changing the chat. 退出查看 (or closing the panel) returns to the chat's own graph.
- Tests: e2e `tests/e2e/libview.mjs` (LV01–LV08).

## 1.16.0 — 2026-10-28

- **A chat keeps only a reference to its history pack.** Until now every bound chat carried a full copy of its pack in its metadata. With the FGO main-story pack (15 MB) every chat file was 15.7 MB, saved on every turn, and SillyTavern's automatic chat backups piled up 15 MB each (ten in a few minutes in the test SillyTavern). Now the pack is kept once in the pack library (历史包库, the user's files folder) and the chat records its id, version, title, file and hash. The FGO chat file is 34 KB.
  - Chats bound before move their pack to the library the first time they are opened: the pack is stored, read back and checked against the chat's hash, and only then is the copy in the chat dropped (a failed check keeps the copy). The same pack is stored once, whatever the number of chats.
  - When the pack is missing from the library (file deleted), the engine stops with a clear message and the settings show 选择历史包文件: choosing the same pack file (same hash) reconnects the chat as it was; another pack is refused until then. Deleting a pack from the library warns that chats using it will need its file again.
  - A backup still carries the whole pack, so it restores a chat on its own; importing it stores the pack in the library. A pack update stores the new version in the library.
  - Hosts without a pack library (the unit-test host, other integrations) keep the pack in the chat as before.
- Tests: PR1–PR7; e2e `tests/e2e/packref.mjs` (PK01–PK09: reference only, page reload, migration, deleted file reported and reconnected through the file dialog, FGO chat file size).

## 1.15.2 — 2026-10-28

- **The history graph stays smooth with a very large pack.** With a 3,747-event pack (FGO main story) the graph put a 2.9 MB SVG with 30,000 elements on the page; opening took 1.6 s and dragging stalled for up to a quarter second a frame. Now it lays the graph out once and draws only the window around the view (one view width to each side), drawing more after a pan or zoom stops. Zoomed far out (全览 of a long timeline) it draws boxes of one kind as one shape, without labels or links, and a click there zooms in on the box under the pointer. Measured in the test SillyTavern with that pack: opening 0.6 s, 424 elements instead of 30,294, dragging at 17 ms a frame (was up to 233 ms), 全览 0.7 s.
- The time-frame legend lists only the frames of the boxes near the view (FGO has 21). A box in a frame without a convertible clock shows the frame's name only (its name carries the era).
- Tests: `tests/unit/zz-local-fgo-graph.test.ts` (local, skipped without the pack).

## 1.15.1 — 2026-10-28

- Time frames, found live: the reviewer did not report a move into another frame (the reply had the team arrive on the 1600 harbor's quay; the scene stayed in the main frame). The instruction sat only in the input data, not in the reply format. It is now part of the reviewer's instructions (only for a pack with frames; other packs keep the prompt byte for byte). And when the reviewer reports none, the place of the last beat the player character takes part in decides, when that place belongs to a frame or is a known place of the main frame (a beat the player only watches does not move them).
- Tests: FR11; FR4/FR5 check the reviewer's prompt.

## 1.15.0 — 2026-10-28

- **Time frames: places with their own local time.** A story that visits another era or world (time travel to a past year and back, a realm where a week passes in a day, a dream) needs one story clock that only moves forward and, for each place, how local time reads there. A pack can now declare `frames`: each with a name, a description and a clock — `linked` (at main time `at` the local time is `local`, running `rate` local minutes per main minute) or `unlinked` (a label, no conversion). Places carry `frame_id`; an event is in its own `frame_id`, else in its place's frame, else in the main frame (`calendar.main_frame_name` names it). Every time stays on the main clock.
  - The reviewer is given the frames in play and reports `scene_frame` when a reply moves the scene into or out of a frame; it is recorded with the reply (swipes, edits and deletions replay it). A flashback or a frame only talked about does not move the scene.
  - The GM gets a TIME FRAMES section right after the clock: every time is on the main clock, which frame the scene is in, the local time of the frames in play and how they convert; events in another frame carry their local time. Reading the player's message gets the scene's frame for local times ("tomorrow morning" there).
  - Horae's time is not used while the scene is in another frame (it reads the local date).
  - Timeline: events in another frame have a colored stripe, show their local time and a 时空 line in the details; the legend lists the frames; 现在 names the scene's frame and local time; **当前时空** sets the scene's frame by hand.
  - `canon-lint` checks frames and reports them in the summary. Example pack: `examples/frames-demo.canon.json`. Authoring guide §3.4.
  - A pack without frames is unchanged: same validation, same pack hash, no frame wording in any prompt, same timeline (checked with the Toaru pack in the test SillyTavern).
- Tests: FR1–FR10; e2e `tests/e2e/frames.mjs` (FX01–FX11).

## 1.14.2 — 2026-10-26

- The planner gets descriptions only for the entities of the HARD events it plans in detail and of the next day's events, not of every later HARD event (live: 134 of 227 entities carried one).

## 1.14.1 — 2026-10-26

- **The analysis steps that judge plausibility see who people and places are.** The pack's one-line description of each person, place and organization (school or affiliation, level, ability, a trait) was given to no model before. Now the world-reaction step and the reviewer get it for the entities they are already handling, and the planner gets it for the people, places and organizations of the events it plans around (the rest stay listed by name). Descriptions are capped at 160 characters. Other steps, the GM and the lorebook are unchanged.
- Tests: NI-51.

## 1.14.0 — 2026-10-26

- **The player character talks like a person.** Live: in a convenience-store scene the NPC was vivid while the player character answered everything with two or three flat words (“补货。”, “看情况。”, “再说吧。”, “下午再说。”). Two causes: with decisions left to the player, every invitation could only be dodged, and nothing near the GM said how the character comes across.
  - The GM is told to write the player character as vividly as anyone else in the scene, with their whole personality — never short, flat, noncommittal replies (when it may write their dialogue or reactions).
  - When decisions are the player's, the GM still writes the character's honest reaction to an invitation or request (an opinion, a complaint, a joke, a question back, their front slipping) as long as it neither accepts nor refuses; characters do not pile up several questions waiting on the player — one open question at the end is enough.
  - The reviewer counts such a reaction as dialogue, not a decision.
  - The Persona reading adds **how the player character comes across and talks** (temperament, manner of speaking, reactions; a front and the real self when the Persona gives both). It is shown to the GM in PLAYER IN THIS WORLD and in the panel (性格与说话方式). Started chats get it after 更新本局身份 (shown when the Persona changes).
- Tests: NI-50.

## 1.13.7 — 2026-10-25

- **A question gets the player's answer once.** Live: a character pressed the player three times — “tonight is fine, tomorrow we'll see”, then “I already answered”, then “I don't have to report to you”. The first answer had been filed as accepting the matter (“continue it naturally”), the others not at all, and a question asked face to face never counted as unanswered either, so nothing told the GM it was settled.
  - Reading the player message records two more reactions to a question or demand from a character, tied to that question: **answered** (any answer — vague, partial, joking, evasive, agreeing, or “I already answered”) and **refused to answer**. A vague “we'll see” is an answer, not postponing some event.
  - The GM is told, for a day: “answered: X: “question” — the player answered (“…”). That is their answer… do not ask for it again” / “refused to answer: … one in-character reaction at most, then drop the question”. Any decision on one question or request (also accepted / declined, whichever the model called it) adds “That request has its answer: do not ask it again.” Decisions on one request are now named by who asked what.
  - The reviewer flags asking for the same answer again (reworded, pressed harder, or through someone else) as blocking engagement_pressure; reacting to the answer is fine.
  - A general GM rule (PLAYER'S ANSWERS) covers questions that were not recorded: whatever the player says is their answer; refusing is an answer too.
  - Answers do not make the HARD plan stale. The panel shows them as 已回答 / 拒绝回答.
  - Checked live with the three real replies on the real analysis model: “I already answered” → answered, “I don't have to report to you” → refused, both on the right question; “tonight is fine” is still sometimes called accepted, which now answers the question all the same.
- Tests: NI-49; NI-27b updated.

## 1.13.6 — 2026-10-25

- The 更新本局身份 / 保留本局身份 buttons (shown when the Persona differs from the chat's identity) were one or two characters wide per line: SillyTavern's button style shrinks to the narrowest width. They now sit in a wrapping row at their natural width (measured in a 360px panel: 42×168 px → 262×28 px); buttons anywhere in the inspector body no longer shrink that way.

## 1.13.5 — 2026-10-25

- **No “limits” list.** The conditions, costs and weaknesses of the player's abilities (added in 1.13.4) are not needed to choose a small matter, and the notion assumes a world with powers; the list is gone from the Persona reading, the world-reaction step, the GM context and the panel. 不接的事 (kinds of tasks the player does not take on) stays, and holds only whole kinds of tasks.
- Tests: NI-47 updated.

## 1.13.4 — 2026-10-25

- **What the player does not take on, and the limits of what they can do, are separate.** Live: 做不到 / 不会做 listed “bad at stealth and intelligence work” next to the conditions of an ability (must see the target, needs a chant, overuse hurts, some opponents counter it). Now not_suited holds only kinds of tasks the player does not take on, and limits holds the conditions, costs and weaknesses of their abilities. A small matter never asks for a kind of task in not_suited and stays doable within the limits (they may make it harder, never impossible). The panel shows 不接的事 and 能力限制; the GM sees “does not take on” and “limits”.
- Started chats get the split after 更新本局身份.
- Tests: NI-47 updated.

## 1.13.3 — 2026-10-25

- **“Already offered” means brought to the player.** The small matters the next one must differ from were every suggestion ever made, kept in the chat's settings; live, the model then copied an earlier unused suggestion word for word. They are now the small matters the GM actually brought to the player, taken from the records (so they follow edits, swipes and deletes), with what each asked; an unused suggestion may simply come back after a refresh.
- **A small matter with a scope that does not exist is kept.** Live: one pointed at a contact id that does not exist and was dropped, leaving the quiet day without a matter. A small matter is never about a canon event and its matter need not exist yet, so an unknown or canon scope becomes its own storyline.
- Tests: NI-46, NI-48 extended.

## 1.13.2 — 2026-10-25

- Live: a small matter for the student Persona read “田边在店里或通过电话请遥帮忙，说明情况” — the specifics were only in establishes. The contact text itself must now state who, where, what exactly and the complication, without alternatives (“in person or by phone”) or placeholders (“explains the situation”).

## 1.13.1 — 2026-10-25

- **Ordinary characters get small matters too.** Live check with an ordinary-student Persona (no powers, a bakery job, a cooking club): its roles were read correctly, but every small matter was dropped as “no known actor”, because the people bringing them (the shop owner, a classmate, a new customer) were not in the pack. Now people the Persona names who are not in this world's pack become people of the chat (like the Persona's own organizations and places; implied groups such as “classmates” stay groups), and a small matter may be brought by a minor person it introduces (named or described; shown as who brings it, and put in establishes). Other suggestions still need a known actor.
- Tests: NI-48; NI-45 updated.

## 1.13.0 — 2026-10-25

- **Roles in life.** The Persona reading now keeps the parts of the player's life the Persona gives, of whatever kind the character and the world have — an occupation, an organization they work for, school, a club, family, a part-time job — each with the kinds of matters it brings and who brings them, plus what the player cannot or will not do. An ordinary person has ordinary roles. They go to the world-reaction step, are shown to the GM in PLAYER IN THIS WORLD, and in the panel (生活中的身份 / 做不到 / 不会做).
- **Small matters come out of the player's own life.** Live: for a Persona whose organization does assault work and is bad at stealth and intelligence, the jobs were “take back a record, don't hurt anyone” and “deliver a sealed box, no fire”. A quiet-day matter now comes from one of the player's roles, of a kind that role brings, from the kind of person who brings it, and never asks for what they cannot do: an ordinary student gets a matter from classmates, family, a shop or a neighbour; someone with dangerous work gets that work. It may be brought by a new minor person from their everyday surroundings, not only by an organization or a handler. Variety comes from another role or, within a role, another person, place, stake and complication — never from a kind of matter the player would not get.
- **No setting-specific examples in the analysis prompts.** Examples that named one world (暗部, gangs, an ability level) are replaced with neutral ones; the prompts are written for any world and any character.
- Started chats get roles after 更新本局身份 (one analysis call); new chats read them automatically.
- Tests: NI-47 (an operative and an ordinary student); NI-03, NI-46 updated.

## 1.12.4 — 2026-10-25

- **Turning down a small job turns down that job only.** Live: ignoring one EMBER job was recorded as declining that contact, and the “not this request” rule extended it to the whole matter (the EMBER organization), so later requests from 云川 were dropped. A refusal of a small-job contact no longer reaches beyond it (the job itself is not offered again: lapsed / already made).
- **A small job's identity includes what is asked.** Suggestions are identified by matter, kind and people; for a small job that made every later request from the same people count as “already made”.
- Tests: NI-46 extended.

## 1.12.3 — 2026-10-25

- Live: on the quiet day after a small job lapsed, the model proposed no new one (it read "a lapsed job is over" as "no more jobs", and the scene was a quiet breakfast). The world-reaction step is now told a small job on a quiet day is required whatever the scene (the GM decides when it fits in), and that after a lapse a new, different job is still expected.

## 1.12.2 — 2026-10-25

- **Quiet days: an event that starts or ends today counts, whatever its length.** Live: a game started on 9/18 17:00 got a small job, although 恩底弥翁 (9/15–18) ends with its climax that evening; events longer than a day were all ignored. Now only an event that runs through the whole day without starting or ending in it is left out.
- **Small jobs lapse.** A delivered small job lapses at the start of the next day unless the player took it (accepted / joined / did it); pending or declined, it is over: no longer unanswered, the world-reaction step is told it lapsed and nobody follows it up or offers it again. An unmade job suggestion lasts until the end of its day. The panel tags such contacts 小任务 / 小任务·已过期.
- **Small jobs vary and are specific.** The jobs already proposed are remembered (last 8) and the next one must be a different kind of work with other people, places and stakes (not another gang to clear out). A job names who exactly, where, why now and why this player, what exactly is asked, and one detail or complication worth playing; new people and places go into establishes.
- Tests: NI-46.

## 1.12.1 — 2026-10-25

- **Setting: Canon skips the first message (greeting)** (off by default). When the chat's first message is the character's, Canon treats it as not story: it is not read when the pack is bound or later (no facts, events or time from it). The story model still sees it. Switching it in a bound chat makes Canon read the chat again.
- Tests: e2e S22 (GS01, GS02).

## 1.12.0 — 2026-10-25

- **Structured event summaries.** A pack event's `summary` is an object with one field per section — `background`, `trigger`, `motives`, `course`, `result`, `aftermath`, `impact`, `note` — and `motives` is one entry per character or group: `{who, entity_ids, motive}`. Canon keeps the fields (`sections`) and renders them into the text every reader of `summary` uses. The GM sees an event under way one section per line, motives one per line with the characters present first (marked); the timeline details show the same layout; the short cause for upcoming events and “why (original story)” is the `trigger`. Plain-text summaries from older packs are still read; the linter asks for the structured form.
- **Lint:** SOFT/HARD need `trigger`, `course`, `result`, FREE `course`, `result` (errors); motive entities must exist (error) and be listed in the event (warning); a reference by title (见“…” / see “…”) must match an event title (warning). The schema rejects unknown sections and motives without `entity_ids`.
- The demo pack uses the structured form.
- Tests: SU1–SU7 (summary tests rewritten); CA3, CR1, WY1 updated for the new layout.

## 1.11.6 — 2026-10-25

- **Lint: an entity the event changes is one of its entities.** An outcome or canonical effect on an entity the event does not list in `entity_ids` is a warning (retrieval finds an event through its entities). Found in the toaru pack: 34 such links, and 3 events split from combined lorebook entries that kept the other half's characters and effects.
- Tests: SU4.

## 1.11.5 — 2026-10-24

- **Labelled event summaries.** History-pack summaries are written in labelled sections, in order: 背景 (standing situation, optional) · 起因 · 动机 (each key character's goal, reason and knowledge) · 经过 · 结果 · 后续 (optional) · 影响 · 备注 (GM note on the route, optional). The short cause the GM sees for upcoming events and in "why (original story)" now stops at the next label (it used to run on into 动机). The linter warns about labels out of order and about SOFT/HARD summaries without 起因, 经过 and 结果; older unlabelled summaries are not flagged. Authoring guide updated.
- Tests: SU1–SU3.

## 1.11.4 — 2026-10-24

- **Why an event happens.** Live: the GM saw 食蜂突袭177支部 on its own and read 食蜂's goal as "make 初春 forget the photos"; the reason — she is hiding 10032 from 木原幻生 — was in the 10032 event, which (already happened) showed only as a status. For an event under way or in its window, the GM now also gets "why (original story)": the events leading to it (the pack's enables/motivates links and its preconditions, up to 3), each with the link's note and that event's own cause (起因). From the pack; no extra call.
- Tests: WY1.

## 1.11.3 — 2026-10-24

- **How far the original route binds follows the event's class.** Live: in 食蜂突袭177支部 (SOFT), the GM was told "the original route is reference only" and had 食蜂 drop what she came to do (erase 初春's data and memory) and leave with a warning, on its own guess about her motives. Now every SOFT/FREE event shown to the GM (starting, under way, in its window) carries its class, and one rule says: FREE — reference only; SOFT — the original route is the default course: its characters keep their goals and pursue them as described; how, or what results, changes only where a concrete cause in actual play requires it (something the player character did or said, a recorded fact or event), and then they adapt toward the same goal instead of dropping it; the GM's own guess at what a character might think is not such a cause; HARD — the required outcome must happen. No extra call.
- Tests: CR1.

## 1.11.2 — 2026-10-24

- **A cast member the story already brought in is "already here".** Live: in 食蜂突袭177支部 (window 16:00–18:00) the player had 食蜂 walk in at 16:03; the pack's cast says she comes at 17:00, and the GM, shown that time, held her back as "still probing until 17:00". For an event under way, a cast member who appears in its beats is now shown as "already here since 16:10 (actual play; the pack's time no longer applies)", and counted as present now. Computed from the beats; no extra call.
- **Interventions are always the player's.** Live: as 食蜂 began on 初春, the GM wrote Serafina cutting her off (「扇子别乱扇」) — a line of dialogue the settings allow, which turned the course of a canon event the player never touched; the checker let it pass. Whatever the 「GM 可以替玩家角色……」 settings say, the player character interrupting, stopping, preventing, exposing or redirecting a canonical event or another character's significant action is left to the player: the GM lets such things go on (it may show what the player character notices or suspects), and the checker files such an act — even one line — as category "intervention", which is never the GM's to write.
- Tests: CA1, PV11.

## 1.11.1 — 2026-10-24

- **Not marked secret = public.** The Persona reading made the public identity "what an ordinary person sees" (one short line), and everything else counted as unknown to strangers — so the player's Level 5 ability, never marked secret, was treated as unknown. Now the public identity covers everything the Persona does not mark as secret or as known only to certain people (ability and level, school, looks, temperament, reputation). Secret even when not marked: what is secret by nature in the world (membership in a hidden organization such as a 暗部 group, covert work) and anything only certain people know. The GM and the checker are told the public identity is what anyone may know — famous things even strangers, personal details only people who would plausibly know them. Started chats keep their reading until 更新本局身份.
- Tests: NI-07 extended.

## 1.11.0 — 2026-10-24

- **Where new developments come from (GM rules).** Live: wanting something new each turn, the GM invented a silver-haired Tokiwadai figure "who looks exactly like" the player in a photo — contradicting nothing, but a mystery with no basis that reads as clones or a secret twin in Toaru. The GM is now told to draw new developments from what exists: the canon events coming up and the threads leading into them, the world reaction, the player's own organizations, places and relationships, threads already in the story, everyday life; clues lead somewhere that exists; no mysteries implying hidden facts with no basis (an unexplained double, the player seen where they never were, a conspiracy nobody set up). Banter, small incidents and quirks stay free. No extra call.
- **Small jobs on quiet days.** When no canon event (of at most a day) is under way or due for the rest of the story day, the world-reaction step is asked for at least one small job fitting the player's background (from a handler, superior or client the profile gives, or the organization's usual channel): small, self-contained, changing no history — minor or new targets and places, never a canonical event or the status of a named canon character. It is marked 小任务, offered to the GM first, and the GM is asked to bring it in when the scene allows; the player decides. Same analysis call (no extra one). Setting: 没有原作事件的日子，世界主动给你派小任务 (on by default).
- Contacts whose actors are dead (by the facts) are dropped, for every suggestion.
- Tests: NI-45.

## 1.10.3 — 2026-10-24

- **重新评估 keeps the in-progress and preferred entries.** Contacts about the event under way and about 优先 matters are kept exactly as they are (when still possible: not made, not past, their event not settled, not refused since); the model is told they are covered and asked only for the other matters, and anything it still proposes about them is dropped. The other entries are re-evaluated as before.
- Tests: NI-44.

## 1.10.2 — 2026-10-24

- **No repair over an end-time range touching a HARD checkpoint.** Live: a quiet waiting scene got scene end 15:35–16:00 with the HARD 御坂10032号失踪事件 due at 16:00, and was sent back twice ("the reply's end time is ambiguous… stop the scene clearly before it, or depict it"). The lower bound (the least time the depicted events need) is where the clock moves; the rest is unstated slack. When the range reaches a HARD checkpoint the reply does not depict, the engine now takes the scene as ending just before it (noted in the trace); the event stays due and is staged offscreen once story time passes it. A reply whose least time passes the checkpoint is handled as before.
- Tests: C17e.

## 1.10.1 — 2026-10-24

- An event under way closes once story time is **past** its window: a reply ending exactly at the end of a 10:00 window (the fight just started) leaves it open, so it is not judged from its first second. Found by the browser suite (CE01) right after 1.10.0.
- Tests: OG3b.

## 1.10.0 — 2026-10-24

Replaces 1.9.8, following the player's design: no model judgement of whether an event is "done" (it costs tokens and attention, and a misreading could keep an event open forever).

- **An event closes when its window passes.** Also one shown under way: its result is judged once, from the beats the story showed up to then (one analysis call, never postponed). The day-long wait for under-way events is gone. A beat in the reply that closes it is part of the main story.
- **After story.** What the story shows of an event after it closed (the fight still going, the aftermath) is recorded as its after story: no violation, no second result. It is listed as 后续 in the event's details in 本局历史, and the GM and reviewer see it in the event's status.
- **重新分析 with an after story** re-judges the result from everything (beats and after story) and merges the after story into it (it links all of them, with their times); 后续 is then empty. Without an after story, 重新分析 works as before.
- Tests: OG3 rewritten; the under-way tests use a demo pack with a 10:00–12:00 ambush window.

## 1.9.8 — 2026-10-24

- **An event under way is judged when the story moves on.** Live: 大霸星祭第一天午休 had two beats (the hotpot restaurant), its window closed at 14:00, the player left for a nap at the 风纪委员 branch, and at 15:03 it still showed 时间已过，下次时间推进时结算: events under way were held for a whole day past their window. Now a reply that advances time without continuing such an event (no new beat of it) has it judged right away from its beats and recent play (occurred / diverged / omitted; postponed only if the story clearly shows it still going on). A reply that continues it still keeps it waiting, up to a day past its window as before.
- Tests: OG3 rewritten.

## 1.9.7 — 2026-10-23

- **Small invented backstory is allowed.** Live: 固法 recalling that the player character once caught a bag-snatcher and scorched half a street of billboards was sent back as an "unsupported recollection". The GM may now invent small past that fits everything established (an anecdote, a habit, a minor earlier incident, how people who already know each other got along), also shared with the player character. Still sent back: a past that contradicts records, state, canonical events or the player profile, and a notable past without a record — a death, serious injury, major fight or crime, a canonical event, or a relationship, rank, membership or secret knowledge the player profile does not give (who is the player's superior, who knows their secret identity).
- Allowed backstory is recorded (occurrence with `backstory`, at its past time or within the past year) so later replies can rely on it. It never settles a canonical event, joins a scene box or changes current facts.
- Tests: PV10; PV8 updated.

## 1.9.6 — 2026-10-23

- **HARD outcome bookkeeping.** Live: the reviewer confirmed the HARD 御坂10032号失踪事件 depicted (reported by text message / phone call) but never filed the outcome fact in the pack's exact wording ("被秘密带离并藏匿"), so three rewrites were sent back over "missing misaka-10032.whereabouts". When the reviewer's HARD check says fulfilled and nothing conflicts, the missing required facts are now taken from the pack (noted in the trace). A different value is still a violation.
- **No false "OOC leak".** Live: with no OOC directions in the player's message, the reviewer called the preset's preamble ("好的，这是你需求的最终输出：", hidden by the user's own regex) an OOC leak. ooc_leak is now only enforced when the player's message has OOC directions this turn; otherwise it is a note.
- Tests: C05b, OOC6.

## 1.9.5 — 2026-10-23

- **你的参与意愿 is grouped by matter** like the contact lists: one entry per event or storyline showing the decision in force (else the newest), with its buttons; earlier decisions about the same matter fold underneath (更早 n 条).

## 1.9.4 — 2026-10-23

- **优先 for other matters.** While an event is under way only contacts that already reach the player (direct) are offered to the GM, so nobody drags the player into something else mid-fight. In 尚未发生的可能接触 the event under way is tagged 进行中, and every other matter gets a 优先 button: a preferred matter may be offered to the GM even then, and is offered first otherwise. Allowed, never required (the GM's world reaction stays optional). The world-reaction step is told to keep a contact for each preferred matter. Preferred events are cleared when settled or past their window; 取消优先 undoes it.
- Tests: NI-43.

## 1.9.3 — 2026-10-23

- **重新评估 button** beside 尚未发生的可能接触: asks the world-reaction step again now, although nothing it depends on changed (one analysis call). Suggestions only: nothing is recorded; the next turn offers the GM one of the new ones. The status bar shows it while it runs, and a reply cannot start meanwhile.
- Tests: NI-42.

## 1.9.2 — 2026-10-23

- **Varied world reactions.** Live: all four suggested contacts were about the event under way (使徒十字篇：追击欧莉安娜), as if the player were locked into it until it ends. The world-reaction step now proposes up to 5, at most 2 about the same event, arc, organization or situation, and includes other candidate events when a plausible contact exists — also while an event is under way. The controller keeps at most 2 per matter.
- **尚未发生的可能接触 is grouped by matter** like 世界已经接触你的: one entry per event or storyline, its other possibilities folded underneath (另外 n 种可能).
- Tests: NI-41.

## 1.9.1 — 2026-10-23

- **How an action the player wrote is carried out belongs to that action.** Live: the player wrote "走一路烧一路魔法陷阱" with skills and combat left to the player; the reviewer authorized the burning, then sent the reply back because the incantation and the fire were "player-only skills the player had not specified". The reviewer is told that the means of an authorized act (the spell, its incantation, what it looks like; the exact words of a line whose gist the player gave) are authorized and never need spelling out, and the controller drops a free-text complaint about an act the reviewer itself marked as authorized.
- Tests: PV9.

## 1.9.0 — 2026-10-23

- **OOC keyword (setting, default `OOC`).** Parts of the player's message marked with it — `(OOC: …)`, `（OOC：…）`, `[OOC …]`, `【OOC：…】`, or a line starting with `OOC:` — are out-of-character directions for the next reply, e.g. "(OOC: if C happens, I do D)". Requested: the GM should simply have the player character do D when C happens, never narrate "the player is considering: if C, then D".
  - The story model never sees the OOC text in its chat history (this turn's or earlier ones; the saved message is unchanged). For the reply it was written for, it gets a hidden note: apply silently, a conditional takes effect only when its condition happens, do not arrange the scene to make it happen.
  - The reviewer gets the directions separately from the player's action scope: an act carrying one out is the player's own (not limited by the player-voice setting) only when its condition happened in the reply; narration that reveals or paraphrases them, or shows the character weighing them, is sent back (`ooc_leak`).
  - The message reader is told which parts are OOC: they are never read as the player character's actions, lines or intents (new statement kind `ooc_direction`); OOC suppression, time skips and config requests in them work as before. Time stated only in an OOC part does not move the clock.
  - Empty keyword = off. Directions last for one reply (including regenerations and swipes).
- Tests: OOC1–OOC5, e2e I15.

## 1.8.1 — 2026-10-23

- **One entry per matter in 世界已经接触你的.** Contacts about the same thing are grouped: the newest is shown, and the earlier ones fold underneath (更早 n 次). Each contact is still its own record, tied to the message it happened in, so swipes, edits and branches stay correct.
- **The same matter is filed under one scope.** Live: "追击欧莉安娜" was filed as a free storyline beside the event "使徒十字篇：追击欧莉安娜". A contact label that names exactly one pack event or arc (also without its storyline prefix), or an earlier contact's matter, is filed there. Contacts recorded before this release are grouped the same way in the panel.
- **Requests with no pack event:** the reviewer is told to file a follow-up, reminder or consequence of a recent contact with that contact (by its id), not under a new label. A free storyline ref an earlier contact already uses keeps that contact's matter and label, so differently worded follow-ups still land in one entry.
- Tests: NI-40.

## 1.8.0 — 2026-10-23

- **Declines are wishes; 强烈拒绝 makes one binding.** A refusal or deferral read from the player's messages is now a wish:
  - The GM is told to respect it and not to arrange for anyone to pull the player in; ordinary remarks, small talk and favours are fine.
  - World reactions still leave it out.
  - The reviewer no longer sends replies back over it. In debug mode its complaint shows as a note.

  The new 强烈拒绝 button next to an active refusal in 你的参与意愿 makes it binding, enforced as before. 取消强烈 makes it a wish again. Both are kept as the player's decisions, replayed with the chat like the others. An out-of-character stop (OOC) is always binding.
- **Help in the panel:** an ⓘ next to 你的参与意愿 explains wishes, 强烈拒绝 and out-of-character (OOC) instructions. The analysis model recognises those from how they are written, not from a fixed keyword; writing "OOC" makes them unmistakable. Each refusal is labelled 建议, 强烈拒绝 or 强制（OOC）.
- **Fix:** a free-text reviewer complaint that the reply writes the player character's lines or acts is dropped when the 「GM 可以替玩家角色……」 setting allows that kind. Live: the player character's dialogue was sent back this way. Acts the settings leave to the player are still sent back.
- Tests: NI-24 (now with 强烈拒绝), NI-24b, NI-24c, NI-24d; NI-16 updated.

## 1.7.1 — 2026-10-23

- **Fix: the player character's dialogue was sent back when a reply crossed offscreen events.** After judging events that happen offscreen during the reply, the reply is reviewed again, and that second review was run without the 「GM 可以替玩家角色……」 setting. Every line the GM wrote for the player was then rejected as "leaves to themselves (dialogue)". The setting is now passed there too, and the check can no longer run without it.
- **Reviewer, unsupported past events:** a character's everyday account of where someone else was or what they were doing recently ("she didn't come home last night", "she isn't answering her phone") counts as a new detail when no record or due event says otherwise. "Unsupported" is kept for a shared past with the player character and for notable events (fights, injuries, deaths, meetings, incidents) asserted without a record.
- **Reviewer, declined events:** an everyday favour or remark that does not ask the player to go to, do or join the declined thing (passing on a message, "if you happen to see her") is not pressure, even when it concerns people involved in it.
- Tests: PV7, PV8.

## 1.7.0 — 2026-10-23

- **Backup analysis connection.** A second connection profile, set under 分析用连接, takes over a single analysis task when the main connection:
  - blocks it with an error, such as a content filter;
  - refuses it, answering with no JSON at all;
  - or answers with nothing twice.

  The turn completes, and only the checks that were taken over are billed at the backup's price. Use case: official DeepSeek for analysis at its off-peak price, Venice as the backup for NSFW scenes, since analysis requests do not carry the preset's jailbreak.
- The backup has its own extra request parameters.
- Temporary trouble (busy, rate limits, gateway errors) is still retried on the main connection.
- The status bar shows "备用×n" when the backup was used; its tooltip and the debug report list which checks and why.
- Tests: BK1–BK3.

## 1.6.4 — 2026-10-22

- **叙事融入 tab:** the 允许再次接触 button under 你的参与意愿 no longer squeezes into a one-character column; buttons in the tab's lists keep their normal width.

## 1.6.3 — 2026-10-22

- **组织成员 in the timeline window.** A new button switches the timeline to a members view with two tables:
  - every organization's leader, members and status as they stand now in this game, so it follows what actually happened in play;
  - the pack's membership changes in time order, each with its state in this game (occurred, changed, overdue or upcoming).

  Upcoming changes are canon spoilers. Without 显示剧透 the view only says how many there are.
- **叙事融入 tab:** organization connections and affiliations show their current leader and members, as the GM sees them, e.g. "暗部SCHOOL: 敌对组织 (Persona) [首领 垣根帝督；成员 …]".
- Tests: LM7.

## 1.6.2 — 2026-10-22

- **Fix: the handler named in the Persona was dropped from "who knows you".** The Persona said "隶属: EMBER -> 云川芹亚 -> 贝积继敏" and "联络人: 云川芹亚". The model listed 云川芹亚 as a knower but labelled her "implied". Canon drops implied knowers who are known characters, so that the model cannot invent "a canon character knows your secret".
  - Now an implied knower who is a known character is kept when the profile has a Persona-stated relationship with that person in a chain-of-command role: handler, contact, liaison, superior, boss, 联络人, 上级, 上司, 负责人 and the like.
  - They know who the player is. Knowing the player's secrets still needs the Persona to say so.
  - Someone the Persona names for something else (a friend, a debtor) is still not made a knower on a guess.
  - The profile task is told that the handler or superior the Persona names counts as stated.
- Tests: NI-03c.

## 1.6.1 — 2026-10-22

- **Fix: the player character's dialogue was sent back although "说话" is ticked.** The reviewer's answer format showed `player_actions` without `category`. DeepSeek copied the format and left the kind out, and the gate treats an act without a kind as one the player keeps for themselves. In a live turn, two of the player character's lines were sent back, and the repair told the GM to leave them to the player.
  - The answer format now includes `category`.
  - When the kind is still missing and the quote is plainly a spoken line (“…”, 「…」, 『…』, "…" with at most a short attribution), it counts as dialogue.
  - Other acts without a kind are still left to the player.
- Tests: PV4–PV5.

## 1.6.0 — 2026-10-22

- **Reading the Persona uses your lorebooks.** When Canon reads the Persona, it also reads the entries of your active lorebooks for the names the Persona uses, as SillyTavern's own scan would find them. That covers global, character, chat and Persona lorebooks. It then takes up to 4 entries about the people and organizations those entries name. A Persona saying "Relation to SCHOOL: bad" is read together with the SCHOOL entry and its leader's entry.
  - Only this world counts: entries whose title or first key is a pack entity, and the other entries of the same lorebooks. Unrelated lorebooks, always-on entries and keys many entries share (暗部, also inside regex keys) are left out. The budget is 6,000 characters.
  - The model is told this is background for recognising names. It never makes anyone related to the player or aware of them.
  - The 叙事融入 tab lists the entries that were read. `CanonEngine.previewLore()` in the browser console shows what would be read now.
- **Organization membership as facts.** A pack can give organizations a `members` set (`entity_set`) and a `leader`. Events change them; see the authoring guide. The engine uses them:
  - Reading the Persona: organizations come with their leader and members.
  - The world's reaction: members of the organizations you belong to or are connected with count as your connections, so their events become your concern.
  - Event candidates: people are shown with their organizations, e.g. "垣根帝督 [kakine-teitoku, of 暗部SCHOOL]".
  - Organization connections show their current facts.
  - A `members` set is the whole list once it exists, also when emptied. A person's `affiliation` counts only for organizations without one. The dead are left out.
- **Lint:** warns when an event records a death but an organization's `members` set still lists that person.
- Tests: LM1–LM6.

## 1.5.2 — 2026-10-22

- **New setting: "Canon ignores Persona Library sections"** (off by default). Persona Library writes its core text plus the enabled Additional Sections into the Persona description. With this setting, Canon reads only the core text; the GM still gets everything. This is for things Canon does not need, such as incantations or style notes.
  - The core text is used only when the description still starts with it. If the Persona was edited in SillyTavern's own panel since, or a variant wraps the text, Canon reads the whole description. Variants that are appended are fine.
  - Switching the setting does not count as a changed Persona: a game read one way is recognised read the other way, so no "Persona differs" notice appears. Use 更新本局身份 to re-read a started game with the new setting.
  - The 叙事融入 tab says which text was read. Its old note, "Persona Library categories are not read", was wrong: enabled sections were always part of the description.
- Tests: PS1–PS3.

## 1.5.1 — 2026-10-22

- **Debug mode shows why drafts were sent back.** With 调试模式 on:
  - the timing tooltip in the status bar lists, for each rejected draft, the reviewer's reasons;
  - a 详情 button appears after every turn, not only failed ones. It opens the turn report: each attempt with its problems ("sent back" or "accepted"), the reviewer's non-blocking notes, the full text of every draft, resent calls, tokens, cost and step timings;
  - the Inspector's 调试 tab shows the same report at the top.

  Draft texts are kept in memory only, and only in debug mode; they are never saved with the chat. The saved report of a failed turn is unchanged.
- Tests: DR1–DR2.

## 1.5.0 — 2026-10-22

- **New setting: "GM 可以替玩家角色……" (what the GM may write for the player character).** It is a list of checkboxes:
  - dialogue;
  - reactions and inner thoughts;
  - small actions;
  - movement and leaving the scene;
  - items;
  - abilities, skills and magic;
  - combat;
  - decisions;
  - revealing secrets.

  By default dialogue, reactions and small actions are ticked. Until now the engine had a built-in rule, "do not supply new voluntary player actions, decisions, dialogue…". It made GMs refuse to speak for the player, and the reviewer sent drafts back for "塞拉菲娜接过果汁，拧开盖子喝了一口" or any line of the player character's dialogue, each costing a repair (30–100 s). Players who want the GM to voice their character got one-line player turns followed by walls of NPC dialogue.
  - The GM is told which kinds to write naturally, in character with the Persona, and which to leave to the player.
  - The reviewer gives each player-character act a kind. Only kinds that are not ticked, and that the player did not write, are sent back.
  - Acts the player wrote are always carried out.
  - A decision the GM voices is never recorded as the player's (decisions are read only from the player's own messages).
  - With nothing ticked, the old strict rule applies.
- Tests: PV1–PV3.

## 1.4.10 — 2026-10-22

From a failed live turn: a five-day skip (10/10 → 10/15) right after the player had joined the ITEM survivors' search for 芙兰达.

- **What the player took up in play is not pressure.** The reviewer flagged 滨面's "她会没事的吧" and even the player's own "有芙兰达的消息就告诉我" as pressure on her older "任务我照样不接". Contacts the player has answered in play now appear in the decisions as "taken up by the player in play: … continuing it with the people involved is their choice". The reviewer is told that a refusal of jobs covers being asked to do such jobs, by anyone. It does not cover someone's worry, grief or news, or a thing the player took up themselves.
- **The reviewer knows the canon events where a time jump lands.** Its list of open canon events stopped 12 hours after the clock before the jump, so "英法海底隧道炸了" (10/15 08:00–20:00, open when the scene landed on 10/15 afternoon) was called a contradiction. After a jump the list covers up to 12 hours after the landing time, nearest first.
- **The analysis looks ahead from where a jump lands.** Connections' events were looked for in the three days after the clock before the jump. When the 14 candidate events are trimmed, events under way, 关注 events and the player's connections' events are kept first; a long jump has many unrelated events in between.
- **Left-out review fields are asked for by name.** The review left out state_claims/player_actions/violations/hard_checks three times and failed the turn. The resend now names the missing fields and asks for the complete object with [] for empty lists, with a larger length budget. Lists that decide a check are still never assumed empty.
- Tests: NI-14c, F07; NI-27c extended.

## 1.4.9 — 2026-10-22

- **People met in play become connections.** The analysis looked days ahead only for events of people named in the Persona. Someone the player has dealt with in actual history (live: 滨面 and 泷壶, met on 10/10) did not bring their later events (暗部脱逃篇) into view until those were within 24 hours. People and organizations who share an actual occurrence with the player now count as connections too (the 12 most recent).
- Tests: NI-05b.

## 1.4.8 — 2026-10-22

- **A contact is answered once the player acts with the people behind it.** 1.4.7 relied on the extractor recording "accepted", and live it did not ("走吧，去找滨面" while walking with 绢旗 still left "not answered: do not press it" for the GM). Now a contact is also answered once actual history has a player action, after it, that involves its actors (called them back, went to them, acts together).
- Tests: NI-27c.

## 1.4.7 — 2026-10-22

- **Acting on a contact answers it.** Live: the player called 绢旗 back and went to meet her, yet the GM was still told "芙兰达失联与ITEM崩溃 — already offered, not answered: do not repeat or press it" in the middle of that very scene. Going along with a recent contact by the player's own act (calling back and arranging to meet, going where asked, doing what was asked) is now recorded as accepting that contact. It does not accept the faction or event behind it. Accepting any contact about a thing answers the later contacts about the same thing.
- **Answers to the player are not contacts.** Someone answering what the player character just asked or started (they called and were told where to come) is no longer recorded as the world reaching out.
- Tests: NI-27b.

## 1.4.6 — 2026-10-22

- **Fix: after a time jump, world reactions were judged from the time before it.** Which reaction can happen "soon" was measured from the clock before the player's jump. Live: the player slept from 23:15 until 08:00, and the news that became possible at 08:00 (绢旗 asking about 芙兰达) was not offered on that turn. It is now measured from where the jump lands.
- Tests: NI-14b.

## 1.4.5 — 2026-10-22

- **News of a settled event may reach the player.** Live: 芙兰达之死 was settled offscreen, and the suggestion that the player, her close friend, hears of it was dropped because a settled event accepted only the kind "consequence". News of what happened ("information") is now allowed too. Invitations or requests to take part in a settled event are still dropped.
- **A decision covers what its words cover.** The analysis and the reviewer are told that a refusal applies by its quoted words, whatever scope it was filed under. Live: after "这段时间暗部的任何任务我都不接", the analysis still proposed an ITEM member asking her for help for a night, because ITEM is neither of the declined factions (学园都市, CINDER).

## 1.4.4 — 2026-10-22

- **News of a consequence is not pressure.** Live: after the player refused all 暗部 work, the analysis offered a direct consequence: 绢旗 calls to say that 芙兰达, the player's close friend, was killed in the 暗部大战. The reviewer called it pulling the player back into the 暗部 line, and the repair dropped it. The reviewer now learns that the offered contact was already checked against the player's decisions. Delivering it as given is not pressure, including news brought by people from the declined side. Only asking the player to do or join the declined thing is.
- **Everyday favors between friends are not contacts.** Misaka asking to stay over during the fighting was recorded as a request about the 暗部大战 event (and would then be listed as "offered, not answered"). Contacts are now only reaching out about a story thing.

## 1.4.3 — 2026-10-22

- **An empty reply is asked for once more.** Live: the story model (DeepSeek official) returned about 3.9k output tokens and no text, and the turn failed with "the model returned an empty reply". A fresh reply that comes back empty is now requested once more (shown in the turn report). If it is empty again, the error gives the provider's finish reason, output and reasoning tokens and the limit, and says what to change (reasoning effort or max length; content filter; a preset or regex removing the reply).
- Tests: F06.

## 1.4.2 — 2026-10-22

- **Fix: Horae's date and clock time from different replies were joined.** Horae's latest state carries the date and the time forward separately. When a reply recorded only a date ("2020/10/9 (五) 上午"), the engine joined it with the previous evening's "21:30" and used "10/9 21:30" as the earliest end of the next reply. Live: a reply that ended at 18:00 was recorded as ending at 21:30. Date and time now come from the same reply. A time without a date keeps the last date; a date without a time gives no Horae time.
- Tests: HT1–HT3.

## 1.4.1 — 2026-10-22

Fixes from the first real-model run in the live Tavern (pack 1.1.8, Persona 塞拉菲娜).

- **A blanket refusal keeps its breadth.** "这段时间暗部的任何任务我都不接" was recorded as declining only the one event the latest message was about, because the extractor could choose a faction only among the player's own organizations. It now also sees who reached the player (with ids) and the organizations in nearby events, and a rule says scope follows the player's words: refusing a kind of work or everything from a sender is a faction decision (the sender, and the player's own organization when they refuse to work through it).
- **Ordinary acquaintances are not knowers.** The profile listed "常盘台同学 — knows the organization exists" for classmates who only see the public image. They are no longer listed (anyone not listed knows just the public identity), and the "exists" level now reads "knows the organization exists (not that the player is in it)".
- Tests: NI-20b.

## 1.4.0 — 2026-10-22

Narrative integration: the world reacts to the player, not only the player to the world (requirements document, with the user's decisions). Part of every chat bound from 1.4.0; older campaigns keep working without it.

- **The player is part of the world.** At the first turn the standard Persona is read once into a profile: who the player is, their organizations and places (original ones become runtime entities, the pack is untouched), abilities, resources, connections, and who knows what about them — that an organization exists, who the player is, or specific secrets. Knowers implied by the role (members, a handler, partners, rivals, close friends) are allowed so a secret identity can still be reached; a known character is never made the player's superior or a knower on a guess (only the Persona or actual play can establish that). A changed Persona is reported; 更新本局身份 applies it from the current position (older messages keep their identity), 保留本局身份 keeps the game's.
- **P0: the HARD planner knows the player.** It gets the same player context (identity, organizations, knowers, lasting state, recent history, decisions) instead of a bare name, and a plan made for an older player context is replanned. Campaigns without integration give it the Persona text.
- **The world reaches out.** A new analysis task, run in parallel with the planner and cached by everything it depends on, proposes how the world may contact the player now (invitation, request, information, probe, hostile act, consequence, encounter) from their identity, history and the events near them — no 关注 or naming of the event needed, and also with no HARD event pending. The controller checks every suggestion and the GM gets at most one, as an optional WORLD REACTION that is not history (a time skip never executes it; not using it is fine; none during an event under way except direct impacts).
- **The player's decisions are binding and replayable.** Declined, not now (until a stated time), OOC stop of a storyline, accepted, took part (a clear voluntary intervention re-engages that event without a declaration), one act only (rescuing one person accepts nothing more) — recorded from the player's own words or actions on their message. A refusal stops every way in: another person, channel, rumor, friend's plea or contrived threat; only harm with an actual recorded cause still reaches them. 关注, pack hooks, planner steps and the new task share this one policy; a newer refusal outweighs an older 关注. The reviewer records contacts that reached the player and reports pressure on a refused thing as its own violation (never filtered as HARD noise). Decisions and contacts live with their message variants: swipes, edits, deletions, branches and failed saves keep them consistent.
- **Panel**: Inspector tab 叙事融入 — what was read from the Persona and what the engine adjusted, the player's decisions with 允许再次接触, the contacts that reached them; pending suggestions only with spoilers.
- Fix: a model value in a field that is either null or one of a list of values was replaced by null before validation.
- Tests: NI suite (26), e2e NI01; legacy hook/关注 tests run on campaigns without integration.

## 1.3.74 — 2026-10-22

- **Events can list their cast: who is there from which time.** Live finding: people who arrive later in an event (湾内/泡浮 in 婚后光子遇袭, 上条/削板 at 才人工房) never turned up, and people already there were often left out. Before an event started, the GM only saw its opening; while it was under way, the original route was cut at 160 characters, before the late arrivals.
  - New optional pack field `cast` on an event: `{entity_id, at, role}` per person, at fixed story times inside the window. The linter checks the entity, that it is in `entity_ids`, that the time is inside the window, and that nobody is listed twice.
  - The GM sees the cast, as "there since" or "arrives" at each time, for events about to start, in their window, under way, and for HARD obligations. A rule says everyone whose time has come is there, and later ones turn up at their time whatever the player has done meanwhile. Only death or captivity in actual history keeps them away.
  - For an event under way, a closing line names who is present now (they take part in the scene) and who is still to come.
  - An event in its window that has a cast is now required context (no longer dropped for budget). The route of an event under way is shown in full.
  - Real-model check (local; 婚后 down at 11:05 and the player fights 马场): without a cast, 湾内/泡浮 appeared in 0 of 4 replies; with the cast, in 4 of 4.
- Tests CA1–CA5.

## 1.3.73 — 2026-10-21

- **The 20-minute cap no longer switches off for any time word.** Any "明天", "今晚", "上午", "午后" or "半天" in the dialogue counted as "the text mentions time", so the cap never applied and two walking scenes took +45 and +65 minutes (live: 14:50 → 16:40; one of them even said "十分钟"). Now:
  - a clock time ("13:51", "下午三点") or a time jump ("第二天", "到了傍晚", "天黑了", "两小时后" with 几/数, sleeping, "until morning", "hours pass") lifts the cap as before;
  - stated durations ("走了十分钟", "一个半小时", "twenty minutes") raise the cap by that much: +20 plus what the text states (not "两天前", not the colloquial "这半天");
  - words that only mention another time keep the cap at +20.
  - Replayed on the live replies: 14:50 → 15:10 → 15:40 instead of 15:35 → 16:40.
- Tests CK6–CK7.

## 1.3.72 — 2026-10-21

- **Cost for DeepSeek's official API.** DeepSeek returns token counts but no cost, so its calls showed $0.0000. A request to ST's DeepSeek source, or to a custom endpoint at api.deepseek.com, is now priced from DeepSeek's published rates (checked 2026-10-21): cache-hit input, cache-miss input and output per 1M tokens, deepseek-flash $0.006 / $0.30 / $1.20 and deepseek-v4-pro $0.044 / $1.32 / $3.96 at peak (01–04 and 06–10 UTC on weekdays), half off-peak. Chinese public holidays (off-peak) are not known, so they are priced at peak. Other providers are unchanged.
- Tests DS1–DS2.

## 1.3.71 — 2026-10-21

- **结束事件 / 强制完成 / 关联本局事件 no longer report success when nothing changes.** Their result is anchored after the last message, but replay stops at the first message it cannot accept, so while an earlier message was a stored conflict the result was saved and never applied (live finding: "事件已结束：已改变" four times, timeline unchanged — message 62 was still the door/district conflict fixed in 1.3.70). They now refuse and name the message the engine is stopped at.
- **重试 on a conflict re-checks the message.** A stored conflict used to be replayed as-is, so a conflict made by an older version stayed after the fix; Retry now drops it and the message is reviewed again by the current code.
- Tests RC1–RC2.

## 1.3.70 — 2026-10-21

- **A building's damage is no longer checked against its district.** Live finding: "整扇铁门从外面被炸开了" (the door of 食蜂's mansion, which is not in the registry) was filed by the reviewer as 第七学区.condition="受损" and rejected as contradicting the district's "受损（公园被火雨砸出坑）". Two fixes:
  - A free-text value with a detail added agrees with its base value ("受损" vs "受损（公园被火雨砸出坑）", "受损，大门被炸开"); a different base ("毁坏") still contradicts.
  - A claim about a place's state is only checked when the reply mentions that place (its name, an alias, or a word of its name such as "the market"); otherwise it is ignored with a warning. The reviewer is also told not to file a building, room, door or object that is not in the registry on its district or city.
- Tests PC1–PC4.

## 1.3.69 — 2026-10-21

- **The story clock no longer runs ahead during continuous scenes.** The reviewer's time rule pushed every reply forward ("a longer conversation 10-30 minutes", "do not keep lo at current_time"), and its earliest end is what the clock commits, so short replies got 20–40 minutes each (live: 12:10 → 14:43 over 11 replies of about an hour of story; a player message stating "13点51分…大概2分钟" still ended at 14:13). An overestimate is permanent while an underestimate is corrected by the Horae floor next turn, so:
  - lo is now the MINIMUM the shown events need, adding up everything in order: dialogue as long as saying it (a dozen lines of small talk 1–2 min), an action beat under a minute, a fight a few minutes, movement by distance, waiting as long as what fills it, activity "until dark" ends at that part of the day. Unstated filler goes into hi. An explicit time or duration in the player's message (not only the reply) anchors the end.
  - A reply where neither it nor the player's message mentions time advances the clock at most 20 minutes.
  - Checked against the real analysis model (DeepSeek V4 Flash) on 12 everyday situations (nod, small talk, talk+fight+chase, walk, bus wait, lunch, train, study until dark, sleep, explicit skip, player-stated time): 24/24 within common-sense ranges (old rule: small talk +5–10, now +3–5; a nod +1).
- Tests CK1–CK5; unit and e2e scenarios that jumped the clock without any time words now state their time.

## 1.3.68 — 2026-10-21

- **canon-lint flags dependent events whose windows overlap.** An event that depends on another — a precondition "occurred", or an enables/precedes link — should start when its prerequisite is over; otherwise it can show as under way (or be settled) before its premise exists (live finding: 美琴追查10032号 07:00–12:00 and 婚后光子遇袭, which needs 美琴's request, 10:00–14:00). Review warning, one per pair, saying whether the dependent can even begin or end before its prerequisite. Events without a dependency may overlap freely; events that run in parallel should be linked as "related". On the Toaru pack 1.1.4 it found 44 pairs (1.1.5 fixes them).
- Test DP1. Authoring guide §10 lists the new review warning.

## 1.3.67 — 2026-10-21

- **One bad effect no longer voids an offscreen judgement.** 结束事件 failed with "The analysis model could not conclude this event": reproduced on the live campaign with the real analysis model (DeepSeek V4 Flash), the judgement itself was right (changed) but one of its effects named "nana" — a character created in play, whose id is rt.entity.… — and the whole judgement was thrown away. Effects now resolve an entity given by name (pack entities and characters created in play); an effect that still does not fit (unknown entity, wrong value type that cannot be converted, a value outside the allowed list) is dropped on its own. Text booleans/numbers are converted ("true" → true). This applies to every offscreen judgement, including when a window closes.
- A list-shaped task answered with the bare item or a bare array (the model returned one adjudication object instead of {"adjudications":[…]}, three resends) is wrapped instead of resent.
- Test CE3; the live reproduction concluded the failing event 3 times out of 3 afterwards.

## 1.3.66 — 2026-10-21

- **结束事件 (conclude event).** A canon event that is under way, open, or past its window without a result can be concluded on request: the same model judgement as when its window closes — from what actually happened in the story, with the beats already shown under way and recent play with its characters as evidence, and the note that the player says it has ended — records it as occurred, changed or did not happen. Unlike 强制完成 it does not apply the original route. If the model finds the event still going on, nothing is recorded and the toast says so. Recorded like 强制完成 (anchored after the latest message) and undone with 撤销结束.
- Tests CE1–CE2; e2e CE01.

## 1.3.65 — 2026-10-20

- **A change the reply shows is no longer rejected as a contradiction.** The reviewer sometimes files a change that happens in the reply (a robot dog is hit, collapses and smokes) as a presupposition ("the text assumes it was already damaged"); the check then found it contradicting the earlier "完好", sent the correct reply back for repair, and the turn failed after 3 attempts (live finding). When a claim conflicts with the earlier state and an event of the same reply involves that entity, it is now taken as that event's result (noted in the turn report); coming back to life (alive false → true) is still a contradiction. The reviewer is also told that a change the reply shows is a transition, not a state claim.
- **A boolean or number written as text is compared as such.** "马场芳郎.alive = \"true\", but the actual state is true" was reported as a contradiction; claimed values are now read in the predicate's type (also when revalidating after edits).
- Tests CL1–CL3.

## 1.3.64 — 2026-10-20

- **The timeline's "现在" and the GM's current time follow Horae when the reviewer misjudged the last reply.** A reply that jumped from 22:10 to "12:10" the next day was recorded as 00:10 (a 12-hour mix-up); Horae read it as 12:10. Canon only took Horae's time as the floor of the *next* reply's end, so until then the timeline's now line — and the GM's context for the next reply — sat 12 hours behind (live finding). Both now use Horae's time for the latest reply when Horae is fresh and ahead of the engine clock by at most 3 days (the same rule as the floor). The reviewer is also told explicitly that times are minutes after midnight on a 24-hour clock (noon / 中午12点 = 720).
- Test H05.

## 1.3.63 — 2026-10-20

- **What the turn cost, as the provider reports it.** After the token count the status line shows the turn's cost (`消耗 97,269 Token · $0.0352`), read from the responses Canon Engine already receives — Venice's `cost.usd` (and `cost.diem` when paying with DIEM, shown separately), unlid's `unlid.cost_usd`, OpenRouter's `usage.cost` — so it is the real charge including cache discounts, with no price table. The hover splits it into story model and analysis model; calls that reported no cost are counted and marked with "+". Also in the failed-turn report. Providers that report no cost show none (said so in the hover).
- Tests CO1–CO2; e2e L07 (the mock provider now reports a cost like Venice).

## 1.3.62 — 2026-10-19

- **The planner may plan the steps leading up to a HARD event.** A plan step that served a HARD event was rejected whenever it set a value different from that event's final outcome, even before the event: the steps toward 御坂10032号被秘密带走 had 10032 "在气球猎手比赛场地" and were refused as "contradicting HARD misaka-10032-abduction's required outcome 被秘密带离并藏匿" (live finding; the pack is consistent — those were the planner's own intermediate steps). The HARD event sets its outcome when it happens, so a step now conflicts only when it spans the event's deadline, whether or not it serves it.
- Planner test extended.

## 1.3.61 — 2026-10-19

- **A card greeting that is a setup instruction no longer leaves a conflict at binding.** The opening message of some cards tells the GM how to start ("当前世界设定…已载入。用户可以直接行动…") instead of being a scene; binding examined it like a story reply, the reviewer complained that it is "a meta-instruction prompt, not a story reply", and the complaint became an unresolved conflict on message #0 (live finding). A message already in the chat cannot be repaired, so for retained messages the reviewer's decision is what counts: complaints about a message it keeps (retain) are notes; a real contradiction is still a "conflict". The reviewer is also told that non-story text (OOC instructions, setup notes, rules, menus) establishes nothing and draws no complaints.
- Test GR1.

## 1.3.60 — 2026-10-19

- **关联本局事件 (link story events to a canon event).** When a canon event happened in the story but the reviewer did not recognise it (live: 上官鹭 beat 马场 herself, filed as ordinary beats, while 婚后光子遇袭与马场芳郎落败 stayed unsettled), open it in the timeline, tick the story events it consists of (the ones from a day before to a day after its window), and choose "结果与原作相同（已发生）" — recorded as occurred, the original outcome applied — or "结果不同（已改变）" — what the story established stands. The canon box is linked to those story events (causal links), the record is manual like 强制完成 (it overrides an earlier offscreen result) and "撤销关联" undoes it. No model call.
- Test LK1; e2e LK01.

## 1.3.59 — 2026-10-19

- **Events whose window closes during a reply are always settled.** A turn settles the canon events its time advance passes, then reviews the reply again with those results; when that second review placed the reply's end later, the events whose windows closed in the extra time were skipped (live finding: the first review ended before 14:00, the second at 14:30, and 婚后光子遇袭与马场芳郎落败, due 14:00, showed 时间已过但未判定). The extra interval is now settled too, and reviewed again (up to 3 rounds).
- When an event's original preconditions are unknown (e.g. an upstream event happened differently), the offscreen judgement now also sees what actual play did with its characters, as it already did when they were satisfied — so a fight the player already won is not judged as if it never happened.
- An event past its window without a result reads "时间已过，下次时间推进时结算" (it is settled from actual play at the next story-time advance).
- Test AJ1.

## 1.3.58 — 2026-10-19

- **A stream that goes silent is given up after 5 minutes instead of waiting for the reply timeout.** Since 1.3.48 Canon streams its own requests to custom endpoints. A stream that stops sending without closing was waited on until the reply timeout (live: 33 minutes with no reply and no error at a 2000 s timeout). Any bytes — tokens, thinking, keep-alive comments — reset the timer, so a model that is thinking is never cut off; 5 minutes of total silence (before the reply starts or in the middle of it) ends the request with "the provider sent nothing for 300s …; the connection stalled". The stalled request is not re-sent unstreamed. Retry works as usual.
- Test SR05; e2e ST01–ST02 (section S21; the mock provider can now stall a stream).

## 1.3.57 — 2026-10-19

- **Time jumps the player asks for are read before the reply is written.** The player-message reader already recognised time skips ("睡到明天早上", "三小时后") but only passed them on as a note; it now gives their target time (a typical hour when only a part of day is said: morning 07:00, evening 18:00, …), and "CANON EVENTS ABOUT TO START" then covers everything starting before the jump ends, not just the next 2 hours (up to 10 events). The GM is told to reflect the ones the player character would witness, be woken by or hear about, leave the rest out of sight, and keep the jump the player asked for instead of cutting it short or stretching it. A target in the past or more than 7 days ahead is ignored.
- Tests TJ1–TJ2; e2e TJ01.

## 1.3.56 — 2026-10-19

- **The GM is told which canon events are about to start.** A reply's end time is only decided after it is written (by the review, with Horae's time as the floor), so a reply could carry the story from 07:59 to 08:01 past the start of an event the GM never heard of — it only appeared in the optional 24-hour background ("do not steer toward these"). Each reply now gets a required "CANON EVENTS ABOUT TO START" section: non-HARD events starting within 2 hours of story time, with their start time ("in 30 min") and starting situation, and the rule that if the reply's time reaches a start the event begins then (shown where the player character is or would notice, otherwise out of sight), and that time is never hurried or delayed to reach or avoid it. HARD events were already listed as obligations. Not repeated in the background list.
- Test OG5.

## 1.3.55 — 2026-10-19

- **The GM is reminded of canon events under way.** Every reply while an event is under way gets a required "CANON EVENTS UNDER WAY" section — the event, its beats so far and the original route as reference only — whether or not the latest messages name it (before, it reached the GM only when the text mentioned it, or in the optional in-window list that called it "not happened yet"). It is left out of the in-window list, and disappears when the event ends (or a day past its window, when offscreen catch-up settles it).
- Test OG4. GM integration rules: the new context section.

## 1.3.54 — 2026-10-19

- **Canon events under way are not judged yet.** The reviewer had to file a canonical event as "occurred" or "diverged" the moment a reply showed it, so an event that had only started was recorded as 已改变 (live finding: 婚后光子遇袭与马场芳郎落败 marked changed when 上官鹭 had just charged the mechanical dog and 马场 was not yet beaten). It now has a third choice, "ongoing": the beat is recorded and linked to the event, the event keeps no result, the timeline shows it as 进行中 with the beats so far, the GM context says it is under way, and the next review sees those beats and judges the event in the reply where it ends. Offscreen catch-up leaves an event under way alone unless the story leaves it hanging for a day past its window.
- **重新分析** on events marked 已发生 / 已改变 (timeline, two clicks): the reply that recorded the result is examined again with the current rules; later replies are revalidated as after an edit. Not offered for the starting history or a 强制完成.
- Tests OG1–OG3, RA1–RA2; e2e RA01–RA02 (section S20).

## 1.3.53 — 2026-10-19

- On a plain-http address, the note under 回复完成时提醒 now shows the Chrome page (`chrome://flags/#unsafely-treat-insecure-origin-as-secure`) and this SillyTavern address on their own lines, each with a 复制 button, and says what to do there (add the address, Enabled, relaunch). Web pages cannot open chrome:// pages, so copying is the shortest route.
- e2e N04.

## 1.3.52 — 2026-10-18

- **Alert when a reply is ready** (Canon settings → 模型与回复, on by default): when a turn ends while the tab is in the background, a system notification ("Canon：回复完成 · 回复 N字 · 用时 …", or "回合失败" with the reason), "✓ 回复完成" in front of the tab title until you come back, and optionally a short chime. For slow reasoning models (live: 5-minute turns). Browsers allow system notifications only on https or localhost; on a LAN http address the settings say so and the title mark and chime still work. Cancelled turns are not announced.
- e2e N01–N03.

## 1.3.51 — 2026-10-18

- A reply that runs past the reply timeout now says so: "the story model did not finish the reply within 300s (the reply timeout, draftTimeoutMs = 300000)", with the two fixes (lower the story model's reasoning effort, or raise "Reply timeout (ms)" in the advanced settings) and a note that the provider may still bill what it generated (live finding: GLM 5.3 Flash at reasoning_effort high took 303s on one turn and passed the 300s limit on the next; the report only said "model request timed out after 300s").
- Test DT1.

## 1.3.50 — 2026-10-18

- **canon-lint finds temporary conditions nothing ends.** A fact holds until an event changes it, so an injury, a hospital stay or a whereabouts that no later event ends stays true for the rest of the timeline (live finding: 白井黑子 was still "被结标重伤（住院）" when canon has her fighting 警策看取 six days later; the GM spent its thinking reconciling the two every time she appeared, and the reviewer could flag the reply). Pack authors mark such predicates `"transient": true` (optional; existing packs are unchanged) and list settled values (healed, back home, a lasting disability) in `settled_values`; the lint then warns when an event sets one, no later event ever ends it, and the character takes part in later events. On the Toaru pack 1.1.2 it found 13 such conditions.
- Pack schema: optional predicate fields `transient` and `settled_values` (validated against the predicate type). Authoring guide §6 explains them, and why a recovered value is better than `unset` (an absent fact is UNKNOWN, not healthy).
- Test TC01.

## 1.3.49 — 2026-10-18

- The status line no longer shows the previous turn's error while a new turn is running (live finding: "生成中" next to the last turn's "Provider failure: Gateway Timeout", although the new turn was fine and only slow). The error is still shown when the turn fails, and after it until a turn succeeds.
- e2e P06.

## 1.3.48 — 2026-10-18

- **No more "Gateway Timeout" with slow models on custom endpoints:** Canon's draft and analysis requests used to go to the provider unstreamed, so the connection stayed silent until the whole reply (including the model's thinking) was finished, and provider gateways closed it after about 90 seconds (live finding: GLM 5.3 Flash with `reasoning_effort: high` behind a custom endpoint failed with "Provider failure: Gateway Timeout" after 1m32s, while ST's API check — a tiny request — worked). With a custom (OpenAI-compatible) connection they are now streamed to the provider and folded back into one ordinary reply before SillyTavern sees it. Nothing changes in the chat: the draft is still private and appears only after review. The usage chunk is requested (`stream_options.include_usage`) so the token readout keeps working; a provider that refuses the streamed request (4xx) gets the request as before. Other connection types are unchanged.
- Tests SR01–SR04, e2e I09 (updated), I14.

## 1.3.47 — 2026-10-18

- The token readout's hover now splits the total into the story model (drafts and repairs) and the analysis model, since the two usually differ a lot in price. Also in the failed-turn report.
- e2e L06.

## 1.3.46 — 2026-10-18

- **Tokens per turn in the status line:** after the reply length, "消耗 N Token" shows the tokens the provider reported for all of Canon Engine's requests in the turn — story draft, repairs and every analysis call (hover: input / output / number of calls). Other extensions' requests (Horae, Summaryception, …) are not counted. Calls whose response carries no usage are left out and marked with "+". Also in the failed-turn report.
- Tests TK1, e2e L05.

## 1.3.45 — 2026-10-18

- **整理本局事件 (Tidy my events):** a button at the top of the timeline. The analysis model groups your 本局事件 into episodes (consecutive beats of one storyline), one box each with a title and a short summary (live finding: 112 events in two story days drew 40+ purple boxes even with scene grouping on). Display only — history, causes and the GM context are untouched. The engine checks the model's groups (known events only, each once, consecutive in time); anything else stays as it was. The model sees short aliases (e1, e2, …), not occurrence ids. Groups shrink when edits remove their events and disappear below two; events added later show normally until you press the button again; **还原** removes the grouping.
- **Smaller analysis calls (measured on the live campaign):** the registry sent to extraction, discovery and review now lists the entities relevant to the text — those it names, the scene, recent events, the active plan and near HARD outcomes — instead of the whole cast: 259 → 26 entities, about 10.7k → 1.1k characters in each of three calls per turn. Other entities can still be given by exact name (the gate resolves names; a "new" entity with a known name maps to the existing one).
- **The reviewer's copy of the context** no longer repeats what it gets as separate inputs (player input, due HARD events, canon events now) or the GM-only background (canon routes, where others stand, participation hints).
- **Causal history is followed 2 steps back** (3 for an event the text names) instead of to the start of play, so retrieval stops growing with campaign length; nearest causes first.
- README/guide: realistic context sizes, and why SillyTavern's token counter overstates them (double-counted in-chat injections; an OpenAI tokenizer for unrecognised model names — about 1.6× for Chinese with a Qwen model).
- Tests D01–D03, B04, B05.

## 1.3.44 — 2026-10-18

- **The GM context no longer grows with every turn (live finding: a turn failed at 65k characters):** each history record listed *every* later change to the facts it had set, each with its full summary. A fact that changes almost every turn — the player character's location — dragged its whole movement log into every record that had once set it (4,000 characters on one record). A record now shows only the latest change per fact, with a count of the earlier ones; the current values are in the entity-state section anyway. On the live campaign the history section went from 28.4k to 17.7k characters (whole packet 46k → 36k). The compact form also shortens the summaries inside later changes.
- **A repair no longer fails the turn on the context budget:** the repair draft gets the context plus everything the rejected draft mentioned; when that no longer fits, the repair now uses the context that fitted for the first draft (the review's facts still go into the repair instruction) instead of stopping the turn. Shown under small automatic fixes.
- **Scene entities no longer snowball (live finding: 40 "scene" entities every turn):** after each reply the engine stored as its scene everything the review had looked up (causal and parent pulls, and the previous scene) — and that list seeded the next turn's retrieval, which looked up all of it again. Nothing ever dropped out; the list sat at its cap of 40 and pulled every entity's state and causal history into each packet. A reply now stores the reviewer's scene plus what the reply itself names (at most 24), and the draft's review is seeded with the scene, not with every entity in the draft's context.
- **Repetition removed from the GM context:** the per-entity "UNKNOWN: condition, injury, status, …" lines (the same predicate names for every entity) and "No other supported change through …" are now stated once in the section header; a fact's support note is left out when its record is already in ACTUAL HISTORY (it always is when it has an occurrence); KNOWLEDGE BOUNDARIES no longer repeats every restricted record — each record already carries its visibility and knowers; "retrieved because" (an audit label) stays in the coverage manifest. On the live campaign, with the same 40 entities: 46.4k → 23.9k characters (entity state 12.2k → 3.9k, knowledge boundaries 3.0k → 0.3k); fewer entities from the scene fix come on top of that.
- **Registry sent to extract/discover/review as one line per entity** (`id | name | aliases | kind`) instead of JSON objects: 17.4k → 9.8k characters on the Toaru pack, in three or more calls per turn.
- A claim the reviewer labels `kind: "plan"` (an appointment or intention such as "明天早上七点，楼下") is kept as a plan claim instead of being dropped; the prompt says plans are an assertion, not a kind.
- One broken field is fixed and reported once (it was listed once per schema error — four lines for one `time` field).
- Tests B01-B03, T02, W04 (latest change only), W02 updated, a plan-kind enum test; e2e W12 checks the boundary on the record itself.

## 1.3.43 — 2026-10-18

- Docs brought up to date: README, Chinese user guide, compatibility record, architecture, runtime schemas, GM integration rules, acceptance tests, test report and the authoring guide (now including objective fact values, causality/classification, one-beat-per-event and linking rules). No more "v1" wording; the README points to the Chinese guide in Chinese.
- UI and messages no longer say "v1" / "第一版" (group chats: 暂不支持).
- Test fix: the UI story session's scripted impact reply matched an input format that changed in 1.3.30, so the banner checks failed; 12/12 again.

## 1.3.42 — 2026-10-18

- **Scene boxes no longer swallow an afternoon (live finding):** one 本局事件 box held seven beats from leaving a restaurant, a car ride and arriving at Judgment 177 to a raid there (13:00-16:45). A box now holds at most 4 beats within 90 minutes in one place; the reviewer is told that leaving a building, a vehicle ride, arriving elsewhere or a gap over ~30 minutes starts a new box, and the engine enforces the limits even if the reviewer says "continues". Existing over-long boxes are shown split by the same limits.
- **Canon events the player takes part in are recognised:** the reviewer now always gets the non-HARD canon events whose window is open around the scene (canon_events_now) and records a depicted one with its id — "occurred" if its result holds, "diverged" if not — instead of filing it as an ordinary scene beat (the raid on 177 had been filed as a player scene).
- Tests BL1-BL3.

## 1.3.41 — 2026-10-18

- **Happened differently counts as "it happened, judge the rest":** an event that depends on another event having happened (`occurred`) is no longer cancelled automatically when that event happened differently (diverged); whether it still follows, and how, is decided by the model from what actually happened (the adjudicator gets the actual account of the changed prerequisite).
- **Settling SOFT/FREE events after actual play involved their people:** when an event's window closes and its preconditions hold, it used to be recorded along its original route without a model call, even if the story had just changed what its characters know or do (e.g. 美琴 already knowing where 10032 is). Now, if actual play involved the event's people since 2 days before its window, the model judges it from that play (as written, happened differently, or not at all), falling back to the original route if it cannot. Events untouched by play still settle with no model call.
- Tests PA1-PA2; C02 updated.

## 1.3.40 — 2026-10-17

- 关注 is cancelled automatically once the event is settled (happened, happened differently or did not happen) or its window has passed. Test FO4.

## 1.3.39 — 2026-10-17

- **关注 (focus):** SOFT/FREE events that have not happened yet get a ☆ 关注 button in 本局历史 (focused events show ★). From 24 hours before a focused event's window until it ends (while it can still happen), the GM is asked to give the player character natural in-world chances to be present or involved when it starts — an invitation, news, an errand or a chance meeting — without forcing its course or result, acting for the player, or ignoring a decline. When the planner runs for HARD anchors it may add up to 2 non-binding steps that create such a chance (no extra model calls).
- Tests FO1-FO3; graph buttons (关注, 强制完成, 撤销) checked in a real browser.

## 1.3.38 — 2026-10-17

- **Story time follows Horae (live finding):** the clock only moved when a reply stated a time ("两小时后", "傍晚"), because the reviewer was told not to invent minutes; Horae, which estimates time every turn, ran hours ahead. Now, with Horae installed and up to date, each new reply starts no earlier than Horae's story time at the end of the previous reply (new setting 故事时间跟随 Horae, default on; ignored for swipes/regenerations/continuations, when Horae is busy or stale, without a calendar date, when Horae is behind, or more than 3 days ahead).
- The reviewer now estimates how long each reply realistically takes (a short exchange minutes, a meal 30-60 minutes, travel by distance) instead of keeping the time unchanged when no time is stated; explicit times in the text still win.
- Tests H01-H03.

## 1.3.37 — 2026-10-17

- Turn timing tooltip: small automatic fixes (a malformed field set to empty, the rest of the model output kept, no extra call) are listed in their own section, grouped by kind with a count (e.g. `evaluate: set occurrences/#/time to null … ×5`), and marked as safe to ignore. Resent outputs and dropped items stay under model output problems.
- Test T01.

## 1.3.36 — 2026-10-17

- Fix (live finding): a reply was rejected because it moved a character whose location a far-future HARD event later requires (上条 outside a restaurant on 9/19 vs. 新入生 on 10/31 requiring him in 学园都市). A reply now pre-empts a HARD event only when it establishes that event's exact required value, as a change, while the event is near (one of the next two pending HARD events, or within 2 days). Other values of the same fact are ordinary story.
- Fix: planner steps may set an intermediate state before an anchor's deadline (e.g. 木原幻生 deceived before his plan fails); only a step serving the anchor or still running at its deadline can contradict its outcome. A planner that forgets to list an anchor in protected_anchor_ids is corrected instead of rejected.
- Tests C17g and an intermediate-state plan check.

## 1.3.35 — 2026-10-17

- **强制完成 (force complete):** clicking a canon event in 本局历史 shows a red button under its description (click twice to confirm). The event is recorded as happened along its original route, with its effects and HARD outcomes; later events that depend on it see it as happened, and the plan is rechecked on the next turn. Forced events show 撤销强制完成 to undo it. The record is kept with the chat and replayed after the message that was last when you pressed it.
- **Where other characters stand:** the GM gets, as background only, the starting situation (起因) of non-HARD original events of the next 24 hours, i.e. what those characters know, want and are doing now, so nobody notices or pursues something earlier than they would. It is explicitly not a list of things that must happen, and the GM is told not to steer toward them. The planner gets the same list so its HARD steps do not make anyone act on knowledge they would not have yet, and prefers routes out of public view when a HARD outcome is secret.
- Unit tests F01–F04, U01–U02.

## 1.3.4 — 2026-10-15

- **Turn timings:** after each turn the status bar shows how long each step took (e.g. `上一回合 1m12s：生成回复 48s · 核对一致性 12s · …`), sorted by time; catch-up examination of older messages is reported separately.
- **Public clock API for other extensions:** `window.CanonEngine.api.getClock()` returns `{ active, packId, tick, tickHi, precision, day, minute, date: "YYYY/MM/DD"|null, time: "HH:MM", weekday, label }`, and a `canon-engine:clock` event fires on `document` whenever it changes. Read-only.
- Fix: an idle status bar no longer shows a stale Cancel button.
- Integration section S12 (K01–K04).

## 1.3.3 — 2026-10-15

- Analysis output budget scales with the analyzed text (extract/discover/review: 4k–16k tokens) instead of a fixed 4096, so long GM replies are not cut off mid-JSON.
- A reply cut off at the length limit is retried with a doubled budget and a brevity request (previously retried at the same budget).
- "No parseable JSON" errors include the reply length, whether it was cut off, and its last characters.

## 1.3.2 — 2026-10-15

- **Extra request parameters for analysis** (`taskExtraBody`, YAML): ST builds profile requests from the active chat settings plus the profile's preset, so a profile's "Include Body Parameters" (e.g. Venice `disable_thinking`) could silently come from the story connection instead. The engine now sends these parameters itself with every analysis request (P05).
- Saved old default `taskTimeoutMs` 180 s is upgraded to 300 s (now a per-call limit).
- Timeout errors name the connection and model that was used.

## 1.3.1 — 2026-10-15

- Timeouts apply to **each model call** (`taskTimeoutMs`) instead of a whole check with all its retries, and an expired call is really aborted (profile requests via their signal, `generateRaw` via ST's stop event), so a hung request no longer blocks the calls queued behind it. Planner and offscreen adjudication calls now have a timeout too.
- Progress in the status bar: which message a reconcile is examining (`Examining message 3/12 (GM) · checking consistency`) and the current step during planning/validation.
- Background reconciles (chat load, edits) can be cancelled from the status bar.
- Integration section S11 (T01–T04).

## 1.3.0 — 2026-10-15

- **Analysis connection:** internal analysis tasks can use a separate SillyTavern Connection Profile (fast/cheap model) while the GM's story replies stay on the chat's connection. Uses ST's `ConnectionManagerRequestService`; temperature override applies to the profile request; a missing profile stops the turn with an actionable error. Integration section S10 (P01–P04).
- Attachments read via `extra.files` (no deprecated-getter console trace).

## 1.2.0 — 2026-10-15

First live-model testing (Venice; see docs/TEST_REPORT.md). Fixes for real-model behavior:
- Prompt SHAPEs list every enum's allowed values (generated from the runtime schemas); retry feedback names the offending value and the allowed ones.
- Structured-output repair: case/synonym enum slips, scalars in nullable-object fields, free-text items in `intended_effects`, extra nested fields (unknown top-level fields are still rejected).
- No false conflicts: free-text predicate values are never compared deterministically; "unsupported" blocks only claims about past events/causes; the reviewer is told that preparations for a future event do not mean it started.
- Discover skips scenery no record could contradict (3× smaller outputs on real models).
- Planner: steps only for near-horizon anchors (max 8); an invalid/truncated plan no longer blocks the reply (provider failures remain operational errors).
- Internal tasks run at temperature ≤ `taskTemperature` (default 0.2) without changing the story temperature; task timeout 300 s.

## 1.1.4 — 2026-10-14

- Enabling requires an open chat; with no chat open the drawer says so and nothing is written to SillyTavern's placeholder metadata.
- Empty model replies ("No message generated": reasoning models exhausting the budget, content filters) are retried with a doubled response budget (up to 16k, 3 tries) and then reported with likely causes.

## 1.1.3 — 2026-10-14

- Save failures now report the cause: the HTTP status of SillyTavern's save request (e.g. 413 from a reverse proxy, integrity conflict, expired session), skipped saves, and what the server returned on read-back, with a matching hint.
- Saves retry with growing back-off (~10 s) when SillyTavern skips a save because another save is still running.
- Binding wizard: the day-0 field is labelled as the pack's calendar anchor and asks for confirmation when changed.

## 1.1.2 — 2026-10-14

- Binding wizard pre-fills the day-0 display date from the pack's `calendar.origin_label` (when it contains a date) and defaults the start to day 0 08:00 instead of the coverage start; event and start labels use calendar dates.

## 1.1.1 — 2026-10-14

- Fix: choosing a file after clicking **为此对话启用** did nothing in a real browser (the drawer re-rendered while the file dialog was open and detached the file input). The input now lives outside the re-rendered drawer; the UI test drives the real click → file dialog path.
- Pack library: valid imported packs are saved to the ST user files folder and can be chosen from a list for new chats (enable) or bound chats (update).

## 1.1.0 — 2026-10-14

- History graph panel (top-bar button): canonical pack graph and the current playthrough's actual history (statuses, runtime events, actual causal links), time-ordered swim lanes, pan/zoom, search, arc filter, details pane; future events hidden unless spoilers are enabled.

## 1.0.1 — 2026-10-14

- Refuse drafts whose final prompt lost the engine context (ST trims injections that exceed the context size) with an actionable capacity error.
- Operational errors now persist across rebuilds until Retry or a successful turn.
- Wizard accepts a calendar start date (`YYYY-MM-DD HH:MM`) relative to the day-0 display date.
- Context packet shows history/state dates in calendar form when a day-0 date is bound; Chinese packs get Chinese auto-generated account text.

## 1.0.0 — 2026-10-14

First implementation of the Canon Engine v1 handoff (revision 1.1, pack schema 1.0.0).

- Pack loading: JSON Schema 2020-12 (precompiled, no runtime code generation) + full semantic lint; World Info files rejected with a specific error; `dist/canon-lint.mjs` CLI for authors.
- Deterministic core: relative-day ticks with uncertainty, pure idempotent reducer (occurrences separate from fluents, UNKNOWN for missing facts), crossed-interval scheduling, default adjudication, bootstrap through the start point.
- Actual-history retrieval by causality OR mention, independent entity/scene state with containment, whole-draft discovery with a deterministic floor, fresh lookup for the evaluator and every repair, content-bound coverage manifests.
- Deterministic gate: evidence quotes, typed references, time, HARD invariants (exact outcomes, bounds, no pre-set outcome facts, crossed deadlines), player agency, checkpoint-correct state claims, self-validating changes, leakage of engine labels, plan enactment.
- Planner with forced-convergence control, offscreen adjudicator, impact assessment, spoiler-free major-deviation banners.
- Source reconciliation for edits/deletions of both roles at any position, swipes, regenerate, continue, branches, renames, reload, backup import; retained-suffix conflicts preserved and located; request fences on every model result.
- ST adapter for 1.19.0: managed private generation (interceptor + quiet draft + native `saveReply`), isolated internal tasks, prompt-scoped engine context, journaled commits, verified serialized saves; Horae read-only freshness barrier, supported re-analysis and stale-memory exclusion; single-writer tab lock; group-chat guard.
- UI: status bar, settings drawer, binding wizard, inspector with spoiler toggle and debug views, conflict markers, Chinese/English.
- Tests: 110 unit/acceptance tests; 59-check real ST/Horae integration suite; 10-check UI-only story session.
