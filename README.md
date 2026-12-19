<p align="center">
  <img src="assets/logo.svg" width="128" alt="世界织机（WorldLoom）">
</p>

# 世界织机（WorldLoom）

**SillyTavern 扩展 · 1.104.0**

![Version](https://img.shields.io/static/v1?label=Version&message=1.104.0&color=4f46e5&style=flat-square)
![Platform](https://img.shields.io/static/v1?label=Platform&message=Windows%20SillyTavern%20%C2%B7%20Luker&color=0ea5e9&style=flat-square)
![Mode](https://img.shields.io/static/v1?label=Mode&message=%E7%BA%AF%E5%89%8D%E7%AB%AF%E5%8D%B3%E8%A3%85%E5%8D%B3%E7%94%A8%20%C2%B7%20%E5%8F%AF%E9%80%89%20PG%20%E5%A2%9E%E5%BC%BA&color=10b981&style=flat-square)
![Zero-Cost Local](https://img.shields.io/static/v1?label=Zero-Cost%20Local&message=GraphRAG%20%26%20%E6%97%B6%E9%97%B4%E7%BA%BF&color=f59e0b&style=flat-square)

> **给长篇跑团加一套不吃书、不剧透、能演活世界、带双轨记忆的世界状态引擎。**

> [!IMPORTANT]
> **当前阶段主力支持 Windows 原版 SillyTavern 与 Luker 端**：全部纯前端核心功能（世界线、关系网、势力格局、活世界风闻、资产账本、异步语义向量召回、网页端世界书解析、全协议工具调用解包等）**即装即用，无需搭建服务器或数据库**；如需跨设备同步与海量长局全文检索，可选配 PostgreSQL 后端增强（详见 [跨平台服务端与数据库部署指南](docs/SERVER_SETUP.md)）。

## 核心亮点速览

世界织机不是简单地把聊天记录总结塞回上下文，而是围绕每条回复自动运转的一套**确定性状态回放 + 防剧透世界引擎**——翻页、编辑、删楼、切分支全部自动重算对齐，绝不改写原角色卡的世界书或变量脚本。

| 能力模块 | 它帮你解决什么问题（大白话） |
| --- | --- |
| **1. 因果时间线与双侧均衡对照** | 同时支持按**日历年表**与按**章节顺位**推进原作线；日历对照提供「双线联合 / 原作均衡 / 本局均衡」三档横轴与 **Focus+Context 局部手风琴展开**，再密集的本局经历或远期年表也不会撑出大片空白，查看与对比全程 0 模型调用。 |
| **2. 离线 0 费用 GraphRAG 势力格局** | 纯本地确定性签权社区聚簇（数百人关系网毫秒级出图，死敌硬隔离为跨圈冲突桥）；关系页一键切换「关系网 / 势力格局 / 列表」，支持 8 色社区着色与双向网图聚焦；跨势力或冲突场景按条件自动注入 `<= 320` 字宏观简报，日常闲聊 0 噪音。 |
| **3. 双轨活世界引擎** | **轨道 1（世界脉搏）** 用代码强隔离「大众媒介 / 圈层风声 / 幕后真相」三层信息，彻底防全知；**轨道 2（熟人近况）** 让不在场熟人暗中推进日常，休眠角色平时 0 费用、重逢时按需懒追平；搭配 3 档导演叙事节奏与 0 费用「推进到下一件有事发生」停靠，世界真正自己活起来。 |
| **4. 双轨长期记忆召回** | **纯前端异步语义向量**：浏览器直连硅基流动（如 `Qwen/Qwen3-Embedding-8B`）、本地 Ollama 或任意 OpenAI 兼容接口，先过 5 道防剧透白名单再做本地量化检索，密钥仅存当前浏览器。<br>**可选 PG 记忆协作**：彻底解除 DeepSeek 硬绑定，可用酒馆任意 Connection Manager 连接配置双路并行检索并如实汇报 Token 与费用。 |
| **5. 多身份表里隔离与严格防剧透** | 原生支持「表里同身（`same_body`）」物理互斥与「神念同体（`linked_mind`）」同脑协同，盲玩下私密马甲、未知情暗线、匿名消息 100% 隐身；自动识别面对面 / 私聊 / 群聊 / 公开媒介渠道与知情边界，玩家强硬或二次回绝的支线自动升级话题级防牛皮糖屏蔽。 |
| **6. 单卡多世界观与动态热增量同步** | 一张角色卡可建多套世界观 / MOD 档案槽位（默认档 0 迁移）；0 费用差分扫描世界书基线改动，只对新增/修改条目增量解析并清退停用幽灵，切换存档触发防串台保镖与先备份后恢复；内置零 `eval` 静态 EJS 引用扫描、`[InitVar]` 0 费用设定与开局资产提炼，以及暂扣/待收与借入/借出完整账本。 |
| **7. 全协议工具调用解包与后台预设** | 统一兼容 OpenAI Chat / Responses、原生 Gemini、原生 Claude 的流式与非流式工具调用解包及后台 JSON 双路径兜底；支持在设置中为 24 类后台分析任务启用独立前置预设并安全导入酒馆 `.json` 预设（自动标注 6 类风险项、拦截凭据、零污染正文与存档）。 |

### 安全与体验底线

- **不破坏原角色卡**：默认保留原世界书与原卡状态栏/变量逻辑，所有战役数据随当前聊天存档保存，删楼、右滑重生成与新建分支全部确定性回放。
- **零静默扣费**：浏览时间线、势力格局、关系网、粗读筛选与基线差分均为纯本地 0 费用操作；所有批量解析与 AI 核对都会先弹出范围与上限确认页。
- **全题材通用、盲玩友好**：不绑定任何特定作品或世界观；未开启「显示剧透」时，未来事件、暗线真相与私密马甲在界面与提示词出口双重密封。

## 界面实拍展示

> 以下 5 张实拍图均由离线合成测试局生成（3 张深色 + 2 张浅色，`1440×900`），不含任何真实存档、个人路径、API 密钥或第三方作品专有名词。

### 1. 世界线双侧均衡日历对照与局部手风琴展开

日历对照支持按「原作均衡 / 本局均衡」铺开时间轴，压缩侧自动收纳为时段聚合卡；单击事件或聚合卡即可在共享标尺上局部展开明细并用「收起 ×」一键复原。

![世界线双侧均衡日历对照与局部手风琴展开](docs/images/worldline-comparison.png)

### 2. 离线 0 费用 GraphRAG 势力格局卡

纯本地确定性算法自动聚类出阵营圈层、核心枢纽、红虚冲突桥与绿实盟友桥，并附带已解锁的风闻近况锚点；点击即可直达关系网聚焦对应社区。

![离线 0 费用 GraphRAG 势力格局卡](docs/images/factions-overview.png)

### 3. 人物关系网双向社区聚焦与 8 色着色

支持按需开启 8 色社区着色（视觉避开表里/神念专线色），从势力格局一键居中聚焦单个社区，同步清晰高亮跨圈冲突与盟友连线。

![人物关系网双向社区聚焦与 8 色着色](docs/images/network-focus.png)

### 4. 双轨活世界「风闻」与三层信息隔离

盲玩视角严格按玩家实际门路展示大众媒介与圈层风声，附带来源徽标、剩余有效期与「关注 / 跳时围观 / 忽略」操作，未查明的幕后真相与熟人私密打算默认锁在防剧透遮罩后。

![双轨活世界「风闻」与三层信息隔离](docs/images/living-world-pulses.png)

### 5. 记忆协作（任意连接配置 + 诚实计费）与语义向量召回

可选 PG 记忆协作已支持直接选用酒馆任意连接配置（如 Gemini / Claude / 本地模型）双路并行检索并如实回报 Token，同屏一键衔接纯前端异步语义向量召回。

![记忆协作与语义向量召回](docs/images/recall-and-vector.png)

<a id="在酒馆里安装或更新"></a>
## 3 分钟极简上手（纯前端 3 步）

普通游玩、网页端世界书解析、世界线工作台、势力格局、活世界与异步语义向量召回**全部在浏览器端运行，即装即用，无需搭建服务器或数据库**。

### 第 1 步：在酒馆安装扩展

打开 SillyTavern / Luker 的 **「扩展 → 安装扩展」**，粘贴下方仓库地址（保持默认分支 `main`），安装后刷新页面：

```text
https://github.com/Minecraft-ZB/SillyTavern-WorldLoom
```

- **已订阅本仓库的用户**：直接在扩展管理里点击「检查更新」即可，请勿重复安装两份，也不要删除本机绑定文件 `dist/checkpoint.local.json`。
- **从 TaihouKai 原版或手工目录迁移**：先备份聊天存档与历史包，将旧扩展目录移到加载范围外再用上方地址安装，避免两版同时生效。

### 第 2 步：在单人聊天启用本局

打开任意**单人角色卡**聊天，点击输入栏上方的 **「世界织机 → 启用本局」**，跟着内置新手教程操作即可：

- 玩大型沙盒卡：打开 **「世界解析中心」**，按步骤勾选世界书、分组精读（支持 **临时全速模式（使用当前所选模型）** 按费用暂停线分级限速，老卡补抽关系可一键 **「仅选人物与组织」** 定向勾选，有原文依据才提炼立体文字关系、**绝不编造数字好感度**）、审核并写入资料包；
- 用小说、设定稿或大纲开局：打开 **「世界线工作台」** 导入文本编排，或先载入仓库自带的 [示例历史包](examples/demo/demo.canon.json) 体验；
- 原卡已有钱包、背包或状态栏：进 **「扩展 → 世界织机 → 本对话 → 角色卡兼容与变量桥接中心」** 按字段决定由原卡维护还是同步给引擎。

### 第 3 步：按需配好分析连接与语义召回

打开 **「扩展 → 世界织机」**：

- **分析用连接（可选）**：默认跟随正文连接，也可另选更快更省钱的模型专跑后台评估与审稿；
- **语义向量召回（可选）**：默认关闭零请求；开启后可选硅基流动（推荐 `Qwen/Qwen3-Embedding-8B`）、本地 Ollama 或自定义 OpenAI 兼容接口；
- **后台任务前置预设（可选）**：需要特殊引导或导入酒馆 `.json` 预设给后台分析使用时按需开启。

### 常见场景快速入口

| 你想做什么 | 从哪里点进去 |
| --- | --- |
| 第一次接触，想按步骤试跑 | 输入栏上方 **「世界织机 → 启用本局」**（内置 6 步新手教程） |
| 给大型世界书分组精读与整理重名 | **「世界织机 → 世界书解析」**（网页端完整可用） |
| 调教文风、叙事节奏、排除思考标签 | 扩展设置 **「提示词管理中心」** |
| 查本局状态、一键体检与防串台恢复 | 输入栏上方 **「世界织机 → 一键体检」** / **「本局速览」** 悬浮窗 |
| 跨设备同步资料包与长局全文检索 | 见下方「可选 PostgreSQL 后端增强」与 [部署指南](docs/SERVER_SETUP.md) |

<a id="upgrade"></a>
## 可选 PostgreSQL 后端增强

如果你希望实现 **电脑与手机跨设备同步解析缓存与角色卡资料库**、**超长对局的毫秒级全文事件/资产检索**，或在 Luker 端开启 **关页后台继续解析**，可以选配仓库内置的 `canon-memory` 服务端插件与 PostgreSQL 数据库。

- **4 条部署路径全覆盖**：支持 **Docker Luker（默认零配置 Unix Socket）**、**Windows 原版 SillyTavern + 本机原生 PostgreSQL（主力推荐）**、**Linux 本机原生 PostgreSQL** 与 **自备云 PostgreSQL（Neon / Supabase / 自建远程 PG + TLS）**；
- **配套构建与启动前只读自检**：安装或遇到服务端规则更新时，在仓库根目录执行 `node scripts/build.mjs --server <仓库外绝对目录>`（务必保留目标目录原有 `scope.json` 与前端 `dist/checkpoint.local.json`），并用 `node scripts/check-server-db.mjs` 在启动酒馆前完成 100% 只读的连通性与权限核验；
- **原版 SillyTavern 边界与防降级保护**：原版 ST 可完整运行 `/capabilities`、`/verify`、`/search`、`/atlas`、`/sync` 全部 5 项核心接口；仅 Luker 专属服务端能力的关页后台任务 `/jobs` 会返回 `501 host_unsupported` 并友好引导改用网页端世界解析中心；角色卡资料库保存自带 `409 atlas_downgrade` 防降级覆盖保护，避免局部缓存静默覆盖完整资料包。

### 7 张 `ce.*` 数据表与防误删红线

| 数据表 | 存放内容 | 能否从存档重建 |
| --- | --- | :---: |
| `ce.checkpoint_event`、`ce.checkpoint_asset` | 非 `secret` 事件全文索引、按当前选中回复重放的资产账本 | ✅ 可自动重建 |
| `ce.world_atlas`、`ce.sync_head`、`ce.sync_part`、`ce.atlas_job`、`ce.atlas_draft` | 你确认保存的角色卡资料包、跨端同步状态、已付费解析缓存、引文、后台任务与未落盘草稿 | ❌ **不可重建** |

> [!CAUTION]
> **切勿删库、删卷或执行 `docker compose down -v`！** `ce.world_atlas`、`ce.sync_part` 等 5 张表承载不可重建的用户资料与已付费解析缓存，重大升级前请务必先执行 `pg_dump` 备份。

👉 **完整 4 路径步骤、环境变量优先级、云库 SSL 配置、升级回退与报错排障，请直接阅读：[跨平台服务端与数据库部署指南（docs/SERVER_SETUP.md）](docs/SERVER_SETUP.md)**。

<a id="test"></a>
## 本地构建与验证（开发者）

仓库根目录已内置完整质量门禁（无需真实 API 密钥或生产数据库）：

```bash
npm ci
npm run check:boundary
npm run typecheck
npm test
npm run build
```

> `npm run build` 只生成前端通用产物（`dist/index.js`、`dist/canon-core.mjs`、`dist/canon-lint.mjs`）；更新服务端插件需额外运行 `node scripts/build.mjs --server <仓库外绝对目录>`。

## 文档导航

| 文档 | 内容说明 |
| --- | --- |
| [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md) | 跨平台服务端插件与 PostgreSQL 部署、环境变量、升级与排障全指南 |
| [docs/USER_GUIDE_ZH.md](docs/USER_GUIDE_ZH.md) | 中文玩家使用手册（设置面板、GM 代理边界、剧情分类与日常玩法） |
| [docs/v2/TRIAL.md](docs/v2/TRIAL.md) | 世界解析中心、世界线工作台、提示词管理中心、变量桥接与监控详解 |
| [CHANGELOG.md](CHANGELOG.md) | 完整版本更新日志（当前版本 `1.104.0`） |
| [COMPATIBILITY.md](COMPATIBILITY.md) | 原版 SillyTavern 与 Luker 兼容边界及全套自动化验证记录 |
| [NEXT.md](NEXT.md) | 工程里程碑总览与下一阶段交接说明 |
| [UPSTREAM.md](UPSTREAM.md) | 上游原版引擎基础架构与英文说明 |

## 项目来源与致谢

《世界织机》（WorldLoom）由 [Minecraft-ZB](https://github.com/Minecraft-ZB) 基于 [TaihouKai](https://github.com/TaihouKai) 的 [SillyTavern-CanonEngine](https://github.com/TaihouKai/SillyTavern-CanonEngine) [1.56.1 版](https://github.com/TaihouKai/SillyTavern-CanonEngine/commit/6c41a86ea7721073379a8236c247583848d7d6b5) 开发。原作者已允许 Minecraft-ZB 在注明出处的前提下制作并发布自己的版本。

TaihouKai 持续维护和更新原项目，Minecraft-ZB 负责《世界织机》的开发与发布。两个项目分别更新，版本号与订阅地址各自独立。本仓库保留原有提交历史，详细改动见 [CHANGELOG.md](CHANGELOG.md)。感谢原作者及所有贡献者。
