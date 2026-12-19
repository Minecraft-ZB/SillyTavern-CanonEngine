<p align="center"><img src="assets/logo.svg" width="136" alt="世界织机"></p>

# 世界织机

**SillyTavern 扩展 · 1.103.0**

**把角色世界书、小说、书稿或故事设想整理成能在酒馆里玩的世界线。** 你可以自己编排事件，也可以让 AI 按段整理，再核对时间、人物和因果。游玩时可按当前选中的回复查事件、看人物关系、管背包和账户。

**项目来源与授权**　《世界织机》（World Loom）由 [Minecraft-ZB](https://github.com/Minecraft-ZB) 基于 [TaihouKai](https://github.com/TaihouKai) 的 [SillyTavern-CanonEngine](https://github.com/TaihouKai/SillyTavern-CanonEngine) [1.56.1 版](https://github.com/TaihouKai/SillyTavern-CanonEngine/commit/6c41a86ea7721073379a8236c247583848d7d6b5) 开发。原作者已允许 Minecraft-ZB 在注明出处的前提下制作并发布自己的版本。

TaihouKai 继续维护和更新原项目。Minecraft-ZB 负责《世界织机》的开发与发布。两个项目分别更新，版本号和订阅地址各自独立。感谢原作者及所有贡献者。本仓库保留原有提交历史，改动见[更新记录](CHANGELOG.md)。

## 怎么看整条剧情

在 **世界织机 → 原作顺位 → 剧情分类** 可以按幕号查出处、看分类依据。默认查看已存顺位，也可以切到全部参考。查看不请求模型，不会改动存档。新版编排区分主线、支线、人物往事和世界内虚构作品，证据不足的单列待确认。详见[剧情分类说明](docs/USER_GUIDE_ZH.md#剧情分类与旧存档)。

在「世界线 → 两线对照（含剧透）→ 因果图」点幕次卡片。已经发生的剧情会定位到上下轨，之后的幕次可以预览、跳转。实线箭头表示存下的前因，橙色表示 AI 推定，虚线只表示先后。浏览不会改变存档进度。

打开 **世界线 → 总览**。选「本局」看已经发生的事，选「原作（含剧透）」看原作参考。选「两线对照（含剧透）」时，上面是原作，下面是本局，默认按剧情上下对齐。

- **找到正在玩的剧情**。顶部显示最近对应的原作和下一幕，点它回到最近对应。点「定位当前」跳到本局最近的经历。两者可能相隔一段本局插曲。
- **分辨改写与插曲**。有记录的对应画实线，本机关键词推测画虚线。用右上方筛选查看「偏离与未发生」。没有对应证据的经历单列待核对。点下方事件可核对依据、更正对应、标记偏离或插曲。手动确认只改本局对照标记，随时可撤销，不会推进剧情。
- **让 AI 核对剧情**。在对照总览点「AI 核对剧情」，预览新增和需要重查的经历，确认后才会计费调用。核对会参考相关世界书原文、聊天节选与后续结果。筛选「局部改写」「后续影响」或「待我判断」看详情。已记录的人物变化可提醒后续正文，手动标记优先。核对在本页进行，完成前请保留当前对照页。[使用与撤销](docs/USER_GUIDE_ZH.md#让-ai-核对剧情)
- **比较其他资料**。点「分轨浏览」切回各自独立的轨道。如果只想按日期比较，切到「因果图 → 按时间」。

- **先看全景**。一张带 ＋ 的卡片代表一段剧情。点它逐步展开，点具体事件看摘要和关联。点顶部的轨道名称切换到固定日期、前情或其他资料。分类依据是原作记录上的标记，缺少线索的条目归入「其他原作」。
- **回到正在玩的地方**。点「定位当前」看原作下一幕和本局进展。两条线按各自顺序排布，上下靠近不表示发生在同一天。需要按同一日期对齐时，切到「因果图 → 按时间」。
- **调整显示**。左右拖动浏览，按住 Ctrl 滚轮缩放，手机可以双指捏合。分界线可拖动，双击复位。点「轨道」可以隐藏不想看的内容或恢复默认布局。浏览不调用模型，也不推进剧情。
- **调整原作参考**。已绑定原作线的聊天可以在「编辑」中预览未来幕次调序和前因修改。起点前、已推进及下一幕均锁定。只有点「确认保存更改」才写入当前聊天。日历模式只改前因。详见[使用说明](docs/USER_GUIDE_ZH.md#六历史图)。

## 原作剧情怎么推进

在已启用的聊天中，打开「世界书解析 → 写入与应用」，先选「原作剧情怎么推进」，再编排和预览原作线。独立导出的历史包沿用日历。

- **按日期**适合原文有年表的世界书。旧存档仍按本局日期附近的原作事件提供参考。
- **按顺位**适合只写章节的故事。原文写明或你手动指定日期的事件仍看日历。其余入选主线只看先后。正文会在遇到相关人物、地点或线索时参考下一幕。你去别处、迟到或只是打算行动，都不会因时间过去而跳章。
- **已有原作线**可以直接进「世界织机 → 原作顺位」，搜索剧情、选起点、预览并确认。无需重新解析。起点前的剧情会暂放。想加入某段背景、纠正卡住的进度或退回日历，也在这里操作。更改只保存到本局。
- **查看对照**时，已对应的顺位剧情会在因果图上方与本局经历对齐。点「借本局时间」跳到对应位置。这个位置只为方便比较，原作日期、推定时间和本局进度都保留。

例如玩家在去修塔的路上绕去赶集，三天后回到塔下，修塔仍是待推进的剧情。正文实际写完修复，原有审核请求引用本轮已完成的本局事件并通过校验后，才会进入下一幕。每条回复最多推进一幕，右滑切换回复或删除楼层后会按当前聊天重新计算。顺位功能不会单独调用模型，正文和审核会多收到一小段参考。模型可能漏判或误判，遇到偏差可手动改起点。原作顺位不会改写原卡的变量、世界书触发逻辑或历史包中另有约定的强制事件。

## 在酒馆里安装或更新

在酒馆的「扩展 → 安装扩展」粘贴下面的链接，保留默认分支 `main`，安装后刷新。以后在扩展管理中检查更新即可。

```text
https://github.com/Minecraft-ZB/SillyTavern-WorldLoom
```

- **普通使用**　仓库包含编译好的前端。打开单人角色卡，按[中文手册](docs/USER_GUIDE_ZH.md)配置历史包。无需自行构建。可在扩展设置打开「提示词管理中心」。
- **已经订阅《世界织机》**　如果原地址属于 `Minecraft-ZB`，保留现有目录，直接在扩展管理里检查更新即可。旧目录 `SillyTavern-CanonEngine` 仍然可用。请勿重复安装，也不要删除本机绑定文件 `dist/checkpoint.local.json`。
- **从 TaihouKai 原版或手工安装迁移**　先备份聊天、历史包和插件目录。等酒馆空闲，将旧扩展目录移到加载范围外，再用上面的地址安装。两版共用部分设置和存档标识，避免同时加载。较新原版的存档请先用副本验证。
- **数据库和多 AI**　订阅只安装前端。首次接入请按下方第 1–6 步单独配置服务端和 PostgreSQL。已经接入的用户请先看[升级与回退](#upgrade)。本机绑定文件需要单独备份，切勿上传。
- **原版 SillyTavern 与 Luker 兼容边界**　前端扩展（世界解析中心网页端解析、世界线工作台、提示词管理中心、世界书管理、体检与剧情对照等）完整兼容**原版 SillyTavern** 与 **Luker**，普通游玩与网页端解析均无需搭建服务端或 PostgreSQL。可选的 `server/canon-memory` 服务端后台任务（「交给酒馆服务器运行」，支持关页继续解析）依赖 Luker 内部模块（`luker-dispatch/context.js`、`endpoints/backends/chat-completions.js` 等），属 **Luker 专属服务端能力**；在原版 SillyTavern 上请求该后台任务接口会直接返回 `host_unsupported` 友好提示，引导取消勾选后台运行并改用网页端世界解析中心（无需修改 API Key）。详见 [COMPATIBILITY.md](COMPATIBILITY.md)。

| 你想做什么 | 从哪里开始 |
| --- | --- |
| 玩大型沙盒卡 | 进入[世界解析中心](docs/v2/TRIAL.md#世界解析中心)，勾选世界书，分组提取、独立终审并人工核对 |
| 用自己的作品开局 | 打开[世界线工作台](docs/v2/TRIAL.md#世界线工作台)，无需事先制作历史世界书 |
| 第一次接入数据库 | 依次完成下面的 1–6 步。先用聊天副本，完成后可免费检查连接 |
| 已经接好了，要升级到这版 | 见[升级与回退](#upgrade)。从 1.63.0 升级无需迁移聊天或重建数据库 |
| 调整文风、角色视角或预设标签 | [提示词管理中心](docs/v2/TRIAL.md#提示词管理中心)支持逐步预览、保存和恢复 |
| 只想用基础功能 | 装第 2 步的通用扩展，按[中文玩家手册](docs/USER_GUIDE_ZH.md)启用 |
| 了解界面、资产、工作台、运行监控、模型费用 | [检查点使用说明](docs/v2/TRIAL.md) · [本局速览](docs/v2/TRIAL.md#本局速览) |
| 不接真实聊天，先跑自动测试 | [隔离验证](#test) · [设计与蓝图](docs/v2/README.md) · [验证记录](NEXT.md) |

**新分支与检查点**　在支持创建通知的 Luker 中，新副本继承创建时来源对话正在使用的提示词。在副本里修改不会改变父聊天。最初绑定的检查点默认用「协作叙事」，没有个人设置的其他旧局沿用「原版」。改提示词不会给聊天增加数据库权限。

「本局速览」能拖动展开窗与收起的小框，转屏后限制在可视区域内。用「世界织机 → 启用悬浮窗」控制显示。展开可看剧情时间、在场角色、请求进度、分币种的账户余额和随身物品说明。资产与 AI 工作台的修改先预演，再由你逐批确认。

## 第一次用世界织机

打开单人聊天，点输入栏上方的「世界织机 → 启用本局」即可看教程。未启用的聊天只在输入栏旁提示。旧聊天会先教你保留进度。已经暂停的聊天有恢复说明。想随时回来，可以点 **扩展 → 世界织机 → 本对话 → 新手教程**。无需写代码或搭数据库就能跟着做。

第一次玩大型卡，先在第 3 步挑一小段试读。进入教程不会花模型额度。正式分析、绑定旧聊天或生成回复可能计费，发送前请确认资料范围和模型。[六步使用说明](docs/v2/TRIAL.md#新手教程) · [桌面预览](docs/v2/guide-desktop.png) · [手机预览](docs/v2/guide-mobile.png)

## 从沙盒角色卡开始

打开单人聊天，点输入栏上方的 **世界织机 → 世界书解析**。电脑上三栏并排，手机用顶部的四个步骤切换。

1. **配置**　检查来源、提取模型和终审模型。默认扫描角色主书和附加书。原文在本机扫描，确认发送后模型才会收到资料。已有的分组和模型设置继续沿用。
2. **执行**　「解析并终审」接着之前的进度做。「临时全速模式（使用当前所选模型）」会临时切到每次一段、全部待处理组，开启补查和有限重试，并按当前费用暂停线自动分级限制并发与 RPM（未设费用暂停线时收敛为安全并发，设了费用暂停线后按预算阶梯放宽并设有界封顶）。它不会替你切换模型，实际计费与并发取决于当前所选提取/终审模型、服务商、主机和其他任务。要重做未确认结果，请用「逐段重读」，可以先勾选目标。确认页列出预计请求数和上限，重读会再次计费。
3. **审核**　先筛选，再全选或反选，选择覆盖所有分页，换筛选条件会清空选择。批量通过会跳过终审没完成、引文不符和缺少必填内容的片段。另有疑点的会在确认前显示数量。删除的结果可在「已删除」中恢复。
4. **应用**　「批量写入」只将所选且已确认的资料另存为本卡数据库版本。要用剧情指导当前对话，点「应用 → AI 编排原作线」，核对草稿后再应用到本局。写入资料库、编排与应用是三个独立动作。

**立体人物关系提取与按需补抽**　世界解析中心在「人物关系」「地理组织」「历史任务」通道同步提取有原文依据的立体文字关系（定位、双向看法、特殊称呼与相处模式；原文未提及一律省略，绝不编造数字好感度）。打包时按时机三分流防剧透：开局既有关系写入基础阶段；仅当能唯一无歧义匹配到同包双人事件时才挂接事件阶段（绝不篡改无关事件出场人物）；其余后期或顺位转折关系安全落入沙盒条件提示，防止剧透。全部新增字段可选，旧缓存与旧资料包 100% 向后兼容、无需强制重跑；老卡想低成本按需补抽人物关系，可在审核栏筛选「人物与组织条目」或点「仅选人物与组织」定向勾选。因 `atlas-pipeline.ts` 与 `atlas-channel.ts` 已纳入服务端规则校验，启用 Luker 服务端插件的用户升级时须同步执行 `node scripts/build.mjs --server <仓库外的绝对目录>` 并重启酒馆。

**人物重名与别名整理（可逆归并 · 0 费用本地扫描 + AI 一键自动整理）**　在「世界解析中心 → 第 4 步 → 整理重名与别名」或「世界线 → 角色 / 关系 → 合并重名人物 ↗」进入。提供 0 费用本地高精准扫描与「一键合并高置信项（自动避开亲属/直接关系警告、保密表里身份与神念分身）」，也支持点击「AI 一键自动整理重名」（复用步骤 1 所选终审模型，发送前先展示人物数、请求次数与费用粗估确认，严禁静默扣费），将全卡人物按「公开重名/代号（`merge`）、表里同身（`same_body` 禁合防剧透并建连线）、神念同体（`linked_mind` 禁合并建连线）、亲属/独立意识分身/非同人（`distinct`）、存疑（`unsure`）」五分类处理，并由程序侧拦截捏造名、保护已有手动规则、支持一键撤销全部 AI 规则。规则按卡片安全存盘并跨设备同步，不改动原始解析缓存；重新保存到 SQL 数据库并同步至旧聊天后，旧存档历史与本局关系网通过无损读时投影自动归并至新规范节点，零报错、零裸露内部 ID。

**多身份表里隔离与神念分身连线（Identity Links · 全题材通用 · 0 额外运行时调用）**　为魔法少女/超级英雄/卧底等「表里同身（`same_body`）」与修仙神念化身/共享意识体等「神念同体（`linked_mind`）」引入独立于合并规则的结构化图谱连线（保持两个独立人物节点各自维护社会关系与仇恨，完全独立意识分身不纳入）：① **盲玩零负担自动发现**：既支持世界书源头 0 增次顺带提取可选显式连线，也可通过升级后的 5 分类「AI 一键自动整理重名」自动识别并打包进资料包，解析中心弹层内提供默认闭合的「防剧透折叠」身份连线管理区供作者或懂设定的玩家手动微调；② **4 大运行时闭环**：`same_body` 物理互斥硬闸门（自动豁免对话提及、闪回、远程通话、换装掉马与幻象替身）、按思维簇单脑协同盘算（注入知情名单、防穿帮约束与同身伤势/死亡联动提醒）、战斗伤势联动与按身份隔离敌对仇恨、`live-recall` 同脑私有记忆内部共享（严禁泄给第三方 NPC）以及本局带引文动态掉马与建链；③ **严格防剧透展示**：非剧透模式下未知情私密连线在关系网、搜索框、人物名录、世界线与检查面板 100% 隐身且布局与无连线一致；玩家已知、公开或开启「原作（含剧透）」时，在人物关系网以琥珀金双轨点划线（`表里同身`）与兰紫珠串柔光（`神念同体`）沿平行曲线与表面人际关系清晰共存。

**`[InitVar]` 初始变量 0 费用白名单提炼与复杂资产流转补完（全题材通用 · 0 额外模型调用）**　① **零 `eval` `[InitVar]` 白名单解析**：纯本地支持 JSON、宽松 JSON（去注释/尾逗号/无引号中文键）、有界 YAML 缩进子集与扁平 `stat_data` 解析，自动剥离 `$meta`/脚本/宏/凭据/提示词注入与原型污染键并解包 MVU `[值, 注释]` 元组；解析中心提供默认关闭的「从 `[InitVar]` 提炼静态设定」开关（勾选后定向放行停用 `[InitVar]` 条目，普通世界书分段哈希 100% 不变且原书条目继续受世界书批量管理机制保护），同时在「本局资产」工具栏按需提供「从 `[InitVar]` 导入开局初始资产（0 费用预演）」，严格对齐「变量桥接（`CardBridge`）」分工并直通既有 450ms 确认与撤销闭环；② **暂扣/待收（`holds`）与外部借贷条款**：`assets.ts` 新增资金暂扣（`hold_money`，`hm*`）/物品暂扣（`hold_item`，`hi*`）/签收成交（`settle_hold`）/拒收退回（`cancel_hold`）防双花防重复操作闭环，以及独立于 `loan`（借出）的外部借入（`borrow`）、减免核销（`forgive`）、存量记账模式（`mode: 'existing'`）、同批账户引用（`@<opIndex>`）与纯文本条款 `terms`（`<= 200` 字，拒绝自动复利脚本）；本局资产与浮动速览 HUD 均支持条件显隐待收/借贷条款且兼顾 `320px`/`390px` 手机端。因 `assets.ts` 规则更新同步刷新 `__CANON_ASSET_RULES__` 与 `__CANON_SERVER_RULES__`，启用 Luker `canon-memory` 服务端插件的用户升级时须执行 `node scripts/build.mjs --server <仓库外的绝对目录>`（保留 `scope.json`）并重启酒馆（`ce.checkpoint_asset` 下次同步自动重建，无需删库或开新档）。

**信息来源渠道区分与知情边界（全题材通用 · 0 额外模型调用）**　游玩审稿自动识别 4 类通用信息渠道（面对面 `in_person`、1v1 远程私聊 `direct_message`、封闭群聊/内部频段 `group_channel`、公开媒体/论坛/传闻 `public_media`）以及可选载体短名、匿名发帖（`anonymous`）与未核实传闻（`unverified`），并唤醒事件级知情范围（`public`/`restricted`/`secret` 与 `knowers`）。异步文字与实时语音/视频通话均彻底移出物理在场（`present`），防止线上聊天对象被误判成身处现场；未核实传闻严禁写入客观世界事实（`transitions`）；匿名发帖/私信在非剧透视图与上下文中严防提前掉马；记忆协作检索与世界线卡片自动附带紧凑渠道标签与知情范围。因索引模块 `src/v2/search-index.ts` 已纳入服务端规则校验，启用 Luker 服务端插件的用户升级时须同步执行 `node scripts/build.mjs --server <仓库外的绝对目录>` 并重启酒馆（PostgreSQL 索引会在下次检索时自动重建，无需删库）。

**只玩一段剧情时**，点「粗读世界书」，先在本机看简略时间线，再选月份、相对日、章节或自定起止范围，点「加入精读范围」。可连续加入多个时段。界面会随选择更新预计请求数。范围外的简线仅供作者查看，后续可从草稿点「简略时间线」继续补全。[操作示例和限制](docs/v2/TRIAL.md#按游玩时段精读)

**担心遗漏没有日期的人物和设定时**，打开同一栏的「AI 粗读未定资料」。先试 1 组，确认会发送的片段数、短摘数与模型。看过同期线索和跨时期关键设定后，可加入精读。还可以单独检查存疑、失败及未入选的关键资料。推测供你选段，接入同步后会保存在私人解析进度里，不进入正式资料包或剧情。[桌面示例](docs/v2/scout-desktop.png) · [手机示例](docs/v2/scout-mobile.png) · [操作说明](docs/v2/TRIAL.md#ai-粗读未定资料)

**先保留原世界书开启。** 持续生效的核心设定、MVU 变量和状态栏仍依赖原卡的配置。插件不会切换原书开关或回写变量。只想减少重复内容时，先在副本核对纯叙事条目。[设定的保存位置与原卡配合](docs/v2/TRIAL.md#原世界书和变量如何配合)

**原卡已有钱包、背包或状态栏时**，打开 **扩展 → 世界织机 → 本对话 → 角色卡兼容与变量桥接中心**。先看当前回复有哪些字段，再决定哪些只给自己看、哪些要共享给正文与审核模型。玩家资金与物品可分别交给原卡维护，世界织机保留对应旧账并暂停结算。默认关闭，同一账户下同一张卡的各聊天共用方案，各自读取当前回复。[配置和回退](docs/v2/TRIAL.md#角色卡兼容与变量桥接中心) · [桌面示例](docs/v2/bridge-desktop.png) · [手机示例](docs/v2/bridge-mobile.png)

**1.80.0 本机版 · [AI 编排原作线](docs/v2/TRIAL.md#ai-编排原作线)**　打开「世界织机 → 世界书解析 → 应用 → AI 编排原作线」。先确认发给哪个模型、最多发几次。后台完成后点「刷新进度」，再打开同一入口看草稿。可以直接修改时间、剧情和前因，一次确认后才应用到本局。已有精读结果不用重跑。需要同时更新酒馆服务插件和前端，沿用原数据库和本机配置。计费由所选终审连接决定。

**1.78.0 本机版**　已启用世界织机的单人聊天可以共用一套账户服务，分开建立索引。新聊天的付费协作默认关闭。在「更多 → 记忆协作」选择酒馆已有的 DeepSeek 连接，按需开启自动检索。旧检查点及可识别的后代保留原范围。无专用历史包可从「新手教程 → 只用聊天建档」开始。第一次绑定旧聊天仍可能需要付费回读，已经绑定的聊天请直接沿用。

- 在「世界线工作台 → 世界解析中心 → 解析结果 → 手选原作时间线」核对世界书的历史候选。这个预览只读已有资料，不触发模型。可检索引文、筛选推定时间，或只勾选当前筛选结果中没有疑点的事件。保存前请核对总数，包括筛选外的勾选。未绑定时会生成独立草稿。
- 「世界织机 → 玩家身份」可以核对旧记录和玩家人设。遇到两个同名人物时，先看简介、编号、参与事件和关系人数，确定后点「核对身份 → 确认是同一人」。本局会合并显示参与事件和关系，保留原编号、历史凭据和各自的账户。可在同一入口解除关联。解除会分开旧记录，关联期间正式写给玩家的新事件仍属玩家。复制出新分支、检查点后请在新存档里另行确认。
- 进入「世界线 → 两线对照（含剧透）→ 因果图」可在同一日期尺度下查看两条线。左右拖动或缩放，两条线会一起移动。点击「回到现在」定位当前日期，切到「按日列表」查看同日明细。尚未对应的顺位剧情可点「查看全部剧情」回总览。
- 附加参考只保存到当前存档，不改原始历史包。原作的硬锚点仍按原包运行。额外参考只提示临近走向，玩家可以改变结果。任务、条件、秘密、隔离和未经终审的内容不会作为原作历史加入。
- 「只补失败终审」复用已有提取结果，按小组分别核对，不重提、不补查。发出终审仍会计费，请先看确认页。完整导出需全数确认，部分完成也能单独导出已确认片段。疑似旧条目改版会暂停自动批量发送。
- 在「变量桥接」可指定原卡时间所在位置或输入 `off`。例如 `/世界/当前时间`。完整日期须能换算到本局日历。支持识别完成的插图块和带 JSONPatch 的变量尾块，不改原回复。

**1.77.0 本机版**　[关掉网页后继续解析](docs/v2/TRIAL.md#交给酒馆服务器运行)（**Luker 专属服务端能力**；原版 SillyTavern 用户请取消勾选该项，直接在网页端世界解析中心完成解析）。在「世界解析中心」顶部确认已勾选「交给酒馆服务器运行」。等到提示「服务器已接单」才可关页。用同一账户打开同一张卡即可查看、暂停或恢复。酒馆和数据库需要保持运行。未确认的回执会被隔离，不会因重新打开网页而自动重发。本版未发布至订阅分支。

**1.76.0 本机版**　[电脑和手机接着解析](docs/v2/TRIAL.md#电脑和手机接着解析)。先更新配套的酒馆服务插件并重启酒馆。在存有旧结果的浏览器打开「世界解析中心 → 迁移预览」。迁移完成后，同一酒馆账户的另一台设备打开原卡即可读取进度。冲突由你决定，正在执行或回执不明的任务有重复收费保护。本版未发布至订阅分支。

**1.75.0 本机版**　世界解析中心新增[全局默认、本卡设置和仅本轮](docs/v2/TRIAL.md#保留解析设置)。模型、并发、组数和费用限制等自动保存。旧版没有写入的值需要重选一次，已保存的预设和解析进度继续使用。此版尚未发布到订阅分支。

**1.74.0 更新**　世界解析的「跟随正文」可通过解析专线接收结果，支持常用聊天补全连接和自定义 Gemini 接口。发出前能看到实际路径。提取、补查、终审各有一条进度。遇到卡顿，请先看「正在请求」和「本轮报告」，用请求编号核对组号、等待时间和返回格式。[电脑进度](docs/v2/atlas-running.png) · [手机进度](docs/v2/atlas-running-mobile.png) · [终审排查](docs/v2/TRIAL.md#如何判断终审有没有卡住)

**从中断处继续**　已提取但没审完，点「仅补做终审」。只想处理报错的段落，点「仅重试失败片段」。如果希望把剩余内容都处理完，点「解析并终审」。三种操作都会先给你看要发送的范围和请求上限。选中多组终审时，已通过编号和格式检查的片段会被保留，漏答的片段可单独补审。终审结束后仍须人工确认。

**世界解析专用设置**　进入「世界解析中心 → 来源与模型 → 仅用于世界解析」。普通 DeepSeek 预设默认走解析专线并请求关闭推理。提取、粗读和终审的输出上限默认留空，仍受连接与模型限制。可以逐项设置前置提示词、提交工具和推理强度。仅用于解析，正文和其他扩展的设置不变。[设置与兼容说明](docs/v2/TRIAL.md#解析专线与模型预设) · [手机示例](docs/v2/atlas-channel-mobile.png) · [用量报告](docs/v2/atlas-token-report.png)

**上一轮提示答复被截断时**，保留缓存，选「小组」并把「这轮最多处理几组」填 1。核对提取、终审各自的模型和输出上限，再点「解析并终审」。新版遇到明确截断会尝试拆小，连续出现同类错误会暂停。拆分和重试也可能收费。点「用法说明」再点选项，就能看解释。[设置示例](docs/v2/atlas-setup-mobile.png) · [限速、费用与补跑](docs/v2/TRIAL.md#解析速度费用和续跑)

**想先收起窗口时**，点「收起继续跑」，留在这个聊天页面，点浮动进度条可以回来。切换聊天、关闭或刷新网页会中断任务。点「本轮报告」可查成功、失败、跳过和未完成的数量，并复制诊断。[运行界面](docs/v2/atlas-running-mobile.png) · [连续报错示例](docs/v2/atlas-brake.png)

**新扫描先看原书条数。** 左栏会列出原始、停用、跳过和纳入的条目数，并解释长文、条件分支和去重怎样改变片段数。混合条目尽量分离人物设定、剧情条件与脚本。展开「本机核对」可以看到暂存的复杂分支。筛选「有解锁条件」，查看解锁要求和当前回复的匹配情况。[条件资料说明](docs/v2/TRIAL.md#变量条件与人物档案) · [手机核对](docs/v2/atlas-gates-mobile.png)

**想让一次终审多看几组**，在「精读与终审」设置「每次终审最多合并几组」。默认 4 组，填 1 回到逐组审。「同时发几批终审」单独控制并发。例如 16 个新组，放得下时提取 16 次，终审 4 次。最终请求数还会受输入预算、写满后补查和拆分影响。[手机设置](docs/v2/atlas-merge-mobile.png)

**整本精读时**，默认均衡组最多 14 段，时间密集、篇幅长的片段会少装。也可选小组或大组。默认同时提取 3 组、终审 2 批，每轮选 12 组。组数和并发可手填，支持一次选择全部待处理组。可以给人物关系、地理组织、历史任务、规则物品和综合资料分别选模型。独立终审使用单独请求，默认跟随正文连接，也可另选。核对原文后可以生成独立世界线草稿，或将确认的资料保存到 PostgreSQL。不会自动切换正在玩的历史包。[分批操作、检修与费用说明](docs/v2/TRIAL.md#世界解析中心)

## 第一次制作世界线

打开「扩展 → 世界织机 → 本对话 → 世界线工作台」。已启用的聊天也可以走输入框旁的「更多」。桌面三栏并排，手机点上方的「素材 / 时间线 / 编辑」切页。

1. **准备内容**　用「新事件」手写，或选择「提取原文事件」导入 TXT、Markdown、EPUB、文字 PDF。只有一段故事大纲时，请先选「按设想创作」再添加文字。
2. **整理和核对**　选模型并确认发送范围。先试 1–2 段，再按需增加。日期和时刻缺失时会自动补齐，选「含推定时间」可集中核对。点「保存草稿」可在本浏览器继续。
3. **开始游玩**　点「检查与导出 → 预览世界线」，确认后「存入历史包库」。在单人新聊天里选好「分析用连接」，再点「用此包启用」。也可以下载 `.canon.json` 留存或分享。

**时间来源仅供核对**　例如「第 3 天傍晚」可排到第 3 天 18:00，工作台分别标明日期有原文依据、时刻为推定。点击「AI 检修时间」并确认后，检修请求可以看见标记。实际剧情、审核、检索只接收安排好的时间。标记留在本机，单独分享历史包不会带走标记。[查看检修说明](docs/v2/TRIAL.md#核对自动补齐的时间) · [手机界面](docs/v2/studio-time.png)

存入历史包库不会替换已有聊天的剧情。AI 整理可能产生费用，原稿和引文随本机草稿保存。分享成品前请检查摘要、文件名、出处和作者备注。[查看完整使用说明和限制](docs/v2/TRIAL.md#世界线工作台) · [桌面示例](docs/v2/studio-desktop.png) · [手机示例](docs/v2/studio-phone.png)

## 先看数据放在哪里

```text
浏览器里的酒馆扩展
    │  同一站点、登录会话、POST /api/plugins/canon-memory/{capabilities,verify,search,atlas,sync,jobs}
    ▼
Luker 服务端插件 canon-memory ─── 读取该账户已保存的检查点 .jsonl
    │  共享本地套接字 /run/canon-memory
    ▼
PostgreSQL 15 · canon_memory 库 · ce 命名空间（共 7 张表）
    ├── ce.checkpoint_event   事件、检索词、来源（可从存档重建）
    ├── ce.checkpoint_asset   物品、账户、借贷、流水（可从存档重建）
    ├── ce.world_atlas        你确认保存的角色卡资料包（不可重建，单独备份）
    ├── ce.sync_head          版本、当前任务锁和未收到回执的请求（不可重建）
    ├── ce.sync_part          账户设置、解析缓存、引文、进度和作者标记（不可重建）
    ├── ce.atlas_job          后台解析任务状态与待执行计划（不可重建）
    └── ce.atlas_draft        重提或修订期间尚未终审落盘的付费草稿（不可重建）
```

> **切勿删库或删卷！** 上述 7 张表中**仅 `ce.checkpoint_event` 与 `ce.checkpoint_asset` 可从聊天存档重建**，其余 5 张表（`ce.world_atlas`、`ce.sync_head`、`ce.sync_part`、`ce.atlas_job`、`ce.atlas_draft`）均包含不可重建的用户资料与已付费解析缓存，升级前请务必完整备份数据库卷或执行 `pg_dump`。

- **角色卡资料库单独保存。** 第一次用新版接口读写时自动建表。按账户和角色卡头像文件名的摘要区分。卡名显示文字、聊天分支和检查点不影响读取。更换头像文件名会形成新标识，复用同名文件会命中旧资料。可先导出历史包再迁移。请备份数据库卷，或一起备份成品表 `ce.world_atlas`、同步状态 `ce.sync_head`、私人进度 `ce.sync_part`、后台任务 `ce.atlas_job` 和草稿表 `ce.atlas_draft`。这些资料无法从聊天索引重建。
- **存档是恢复依据。** 聊天文件第一行的 `chat_metadata.canonEngine` 保存账本、选中回复和资产批次等。历史包另存于账户文件目录。改剧情或资产请用酒馆与工作台，直接改数据库会被下次核对覆盖。
- **前两张表是可重建的检索索引。** 服务端核对本局和分支，按存档更新这两张表，返回命中编号和校验值。前端核对版本、事件、资产和命中结果后使用。无须手工导入 SQL、复制全部聊天或配置向量模型。
- **隐私边界。** 事件表排除标为 `secret` 的事件，仍含部分限知事件的内容。资产表含名称、金额与备注等。数据库、存档、工作台历史和备份都按私人资料保护。浏览器的工作台问询历史、窗口位置等不会靠数据库在设备间同步。
- **手机与电脑共用酒馆服务。** 手机打开同一个酒馆站点并登录绑定账户即可。浏览器不连接数据库，手机也不用填数据库地址、端口或密码。

## 1. 获取代码，检查已有的酒馆

以下命令用 **Windows PowerShell 7 + Docker Desktop 的 Linux 容器**。请在同一个 PowerShell 窗口逐段执行，遇到错误先停下排查。已验证的组合为 Node.js 24.16、npm 11、Docker Compose 5.4、Luker 2.11.0-beta.1。其他 SillyTavern 发行版需先核对服务端插件加载、登录账户、聊天目录和 `pg` 依赖。

```powershell
# 已经有本分支工作目录时跳过 clone，在仓库根目录开始
git clone --branch main https://github.com/Minecraft-ZB/SillyTavern-WorldLoom.git
Set-Location -LiteralPath .\SillyTavern-WorldLoom
$Repo = (Get-Location).Path
node --version
npm.cmd ci
npm.cmd run build
docker compose version
```

公开读取无需令牌。`npm run build` 只会生成通用的 `dist/index.js`、`dist/canon-core.mjs` 与 `dist/canon-lint.mjs`，**不会**自动重建服务端插件；若启用了 `server/canon-memory`，每次升级须同步执行 `node scripts/build.mjs --server <仓库外的绝对目录>` 并重启酒馆（部署时请保留目标目录原有的 `dist/checkpoint.local.json` 与 `scope.json`）。

**按实际目录改下面的示例值。** `$Luker` 放宿主的基础 Compose 文件，`$Account` 用数据文件夹名，`$Character` 用聊天所在文件夹名，`$ChatFile` 包含 `.jsonl`。名称可含空格、括号、方括号和 #。

```powershell
$Luker = 'D:\Luker'
$Account = 'default-user'
$Character = 'Harbor'
$ChatFile = 'Harbor - Checkpoint #1.jsonl'
$Data = Join-Path $Luker "data\$Account"
$Chat = Join-Path $Data "chats\$Character\$ChatFile"
# 新装默认使用下方目录。已有安装请将 $Front 改为实际目录，旧版可能仍叫 SillyTavern-CanonEngine。
$Front = Join-Path $Data 'extensions\SillyTavern-WorldLoom'
$Server = Join-Path $Luker 'plugins\canon-memory'
Set-Location -LiteralPath $Luker
docker compose -f docker-compose.yml config --services
docker compose -f docker-compose.yml exec -T luker id -u
docker compose -f docker-compose.yml exec -T luker node -p "require('pg/package.json').version"
```

继续前检查以下条件。

- 酒馆已在运行，基础文件名为 `docker-compose.yml`，服务名为 `luker`。若不同，后面所有命令、`$dc` 和附加文件里的服务名须一起调整。沿用原来的 Compose 项目名、环境文件和已有的所有 `-f` 参数。发现已有 `canon-memory-db` 时，先看[升级说明](#upgrade)。
- 基础服务应已持久化以下目录。缺少挂载时先备份并迁出现有容器内的文件，空目录直接覆盖挂载会让旧内容暂时不可见。
- 当前模板对应的酒馆用户编号为 `0`，镜像内有 Node.js 的 PostgreSQL 客户端 `pg`（实测 8.21.0）。`pg` 由酒馆进程加载。若找不到，请在自己的酒馆镜像项目里添加该运行依赖、重新构建镜像并复查。开发仓库的 `npm ci` 只负责构建。
- **先备份**聊天、账户的 `user/files/canon-pack-*.json`、已有扩展、服务端插件、`config/config.yaml` 和 Compose 文件。将备份放在仓库及酒馆公开目录以外。操作前等待生成、存档和其他写入结束。

```yaml
# 这是已有 docker-compose.yml 的路径示意，只核对这些挂载
services:
  luker:
    volumes:
      - ./data:/home/node/app/data
      - ./plugins:/home/node/app/plugins
      - ./config:/home/node/app/config
```

## 2. 准备一份已启用世界织机的检查点

**已启用并保存好目标检查点时，跳到第 3 步。** 旧版绑定副本请先留存，完成第 5 步的本机配置后再刷新。

首次使用时，在酒馆账户扩展目录安装通用版。若之前在另一个路径装过同名插件，找到实际生效的目录，避免加载两份。

```powershell
Set-Location -LiteralPath $Repo
if ((Test-Path -LiteralPath $Front) -or (Test-Path -LiteralPath (Join-Path $Data 'extensions\SillyTavern-CanonEngine'))) { throw '找到现有安装，请核对来源、备份并确认实际目录，避免重复安装' }
git clone --depth 1 --branch main https://github.com/Minecraft-ZB/SillyTavern-WorldLoom.git $Front
if ($LASTEXITCODE -ne 0) { throw '安装失败，请检查 Git 和网络' }
```

1. 刷新酒馆，打开目标对话。首次启用先到「扩展 → 世界织机」选择分析用连接，在「历史包库」选「用此包启用」，或导入 `.canon.json` 历史包。可用[示例包](examples/demo/demo.canon.json)。核对开局时间和历史包，再确认绑定。分析已有剧情可能产生模型费用。
2. 在酒馆里保存检查点，**进入新生成的那份聊天**，等插件就绪、存档完成。重新核对 `$ChatFile` 和 `$Chat` 指向这份副本。已在副本上操作的用户无须再次复制。
3. 使用服务端实际保存的 `data/<账户>/chats/<角色目录>/<聊天>.jsonl`。群聊、导出的对话、离线查看页和世界书文件不适用。首次绑定前若已有很多剧情，务必留好原文件。

## 3. 一次构建配套的前端和服务端

输出路径必须是仓库外的绝对路径，当前构建脚本在 Windows 上需要与仓库同盘。下面用仓库旁边的新目录。若上级目录也受 Git 管理或会被网站公开，请改到同盘的私人目录。

```powershell
Set-Location -LiteralPath $Repo
if (-not (Test-Path -LiteralPath $Chat -PathType Leaf)) { throw '请核对检查点文件路径' }
$Output = Join-Path (Split-Path -Parent $Repo) ('canon-private-' + [guid]::NewGuid().ToString('N'))
$Bound = Join-Path $Output 'checkpoint.js'
node scripts/build.mjs --checkpoint $Chat $Bound --with-memory
if ($LASTEXITCODE -ne 0) { throw '构建未完成，先不要复制文件' }
Get-ChildItem -LiteralPath $Output -Recurse -File | Select-Object Name,Length
```

| 产物 | 安装位置 | 用途 |
| --- | --- | --- |
| `checkpoint.local.json` | `$Front\dist\checkpoint.local.json` | 仅存三个校验值和格式版本，独立于 Git 更新的脚本 |
| `canon-memory/index.mjs` | `$Server\index.mjs` | 读取酒馆已保存的记录、核对并更新数据库 |
| `canon-memory/scope.json` | `$Server\scope.json` | 绑定账号、角色目录、文件名及分支来源，仅放服务端 |
| 仓库的 `manifest.json`、`style.css` | `$Front` 根目录 | 版本、加载入口与界面样式 |

兼容旧部署的 `checkpoint.js` 同时生成，订阅安装无需复制它。`checkpoint.local.json` 已列入 Git 忽略清单。`scope.json` 含私人标识。整个输出目录都请留在本机。不要把服务端文件复制到前端目录。源码 [server/canon-memory/index.mjs](server/canon-memory/index.mjs) 引用了 TypeScript，需要安装上面生成的文件。

## 4. 初始化 PostgreSQL

[compose.yaml](server/canon-memory/compose.yaml) 是附加配置，需要和原酒馆的 Compose 文件一起使用。[init.sh](server/canon-memory/init.sh) 用于初始化全新数据卷。**已经合并过这些配置的机器跳过本步**，沿用原先的项目名及卷。

先检查数据库的本地身份认证。模板通过共享的 Unix 套接字（两个容器间的本地通信文件）识别进程用户。默认把酒馆容器的 `root` 映射为受限角色 `ce_index`。若第 1 步的用户编号不是 0，需按数据库容器能识别的实际系统用户名，调整初始化脚本中 `ce_local root ce_index` 的中间一项，确认双方用户编号对应后再初始化。不要为此把现有酒馆提升到 root 或关闭认证。

```powershell
Set-Location -LiteralPath $Luker
$Overlay = Join-Path $Luker 'compose.canon.yaml'
$Init = Join-Path $Luker 'config\canon-memory-init.sh'
if ((Test-Path -LiteralPath $Overlay) -or (Test-Path -LiteralPath $Init)) { throw '已有配置，先核对现有部署' }
Copy-Item -LiteralPath (Join-Path $Repo 'server\canon-memory\compose.yaml') -Destination $Overlay
$ScriptText = [IO.File]::ReadAllText((Join-Path $Repo 'server\canon-memory\init.sh'))
[IO.File]::WriteAllText($Init, $ScriptText.Replace("`r`n","`n"), [Text.UTF8Encoding]::new($false))
$dc = @('-f','docker-compose.yml','-f','compose.canon.yaml')
docker compose @dc config --quiet
if ($LASTEXITCODE -ne 0) { throw '请检查合并后的 Compose 配置' }
docker compose @dc up -d --wait canon-memory-db
docker compose @dc ps
```

预期数据库服务变为 `healthy`。这里用 LF 换行、无 BOM 的 UTF-8 保存脚本，避免 Windows 换行导致初始化中断。以后从这个目录管理服务都要带上 `@dc` 所列的两个文件。在新的 PowerShell 窗口要重新定义变量。

| 配置 | 实际作用 |
| --- | --- |
| `pgvector/pgvector:0.8.0-pg15-trixie` | 提供 PostgreSQL 15。当前检索使用相邻双字词和 GIN 倒排索引，按词查事件，无须启用向量扩展 |
| `canon_store` | 持久保存数据库文件。初始化脚本只在首次创建空库时运行 |
| `canon_socket` | 数据库写入 `/var/run/postgresql`，酒馆只读挂载到 `/run/canon-memory`。关闭 TCP 监听，数据库容器无网络，不发布 5432 |
| `canon_memory`、`ce_index`、`ce` | 依次是数据库、插件登录角色、放表的命名空间。首次初始化后用本地身份验证，无须手填密码 |
| `ce.checkpoint_event`、`ce.checkpoint_asset` | 首次有效查库时由插件建表。新库只看见 `ce`，暂时没有表是正常的 |

## 5. 安装两端，启动酒馆

确认 `$Luker\plugins` 中的服务端插件都可信。编辑 `$Luker\config\config.yaml`，找到以下两个**顶层**设置并修改已有值。服务端插件会在酒馆进程里运行，启用前请检查目录，避免重复键。

```yaml
enableServerPlugins: true
serverPluginsPath: ./plugins
```

确认备份可用，等待酒馆空闲。下面会短暂停止酒馆并替换插件文件。数据库卷和聊天文件继续沿用。首次加入挂载需要重建酒馆容器，单纯 restart 不会增加挂载。

```powershell
Set-Location -LiteralPath $Luker
$SrvBuild = Join-Path $Output 'canon-memory'
$SrvFiles = @((Join-Path $SrvBuild 'index.mjs'),(Join-Path $SrvBuild 'scope.json'))
$FrontFiles = @((Join-Path $Repo 'manifest.json'),(Join-Path $Repo 'style.css'))
$LocalBinding = Join-Path $Output 'checkpoint.local.json'
$PublicScript = Join-Path $Repo 'dist\index.js'
foreach ($f in ($SrvFiles + $FrontFiles + @($LocalBinding,$PublicScript))) {
    if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "缺少 $f" }
}
docker compose @dc stop luker
if ($LASTEXITCODE -ne 0) { throw '酒馆未停止，请检查服务名' }
New-Item -ItemType Directory -Path $Server,(Join-Path $Front 'dist') -Force -ErrorAction Stop | Out-Null
Copy-Item -LiteralPath $SrvFiles -Destination $Server -Force -ErrorAction Stop
Copy-Item -LiteralPath $FrontFiles -Destination $Front -Force -ErrorAction Stop
Copy-Item -LiteralPath $PublicScript,$LocalBinding -Destination (Join-Path $Front 'dist') -Force -ErrorAction Stop
docker compose @dc up -d --no-deps --force-recreate luker
docker compose @dc ps
```

如果部署过程中断，先补齐同一次构建的全部文件或还原整套备份，再启动酒馆。不要把旧插件副本留在插件加载目录下。

## 6. 验证前端、后端与存档一致

**第一关，酒馆进程能连库。** 在 `$Luker` 下执行这段只读查询，应看到 `ce_index` 和 `canon_memory`。社区版镜像的工作目录若不同，请从能加载 `pg` 的酒馆目录执行。

```powershell
@'
const {Client} = require('pg');
const db = new Client({host:'/run/canon-memory',user:'ce_index',database:'canon_memory'});
(async()=>{
  await db.connect();
  try { console.log((await db.query('SELECT current_user, current_database()')).rows); }
  finally { await db.end(); }
})().catch(e=>{ console.error(e.message); process.exitCode=1; });
'@ | docker compose @dc exec -T luker node -
```

**第二关，前端实际拿到了当前分支的数据。**

1. 用同一账户强制刷新酒馆页面，打开第 2 步的检查点，等世界织机就绪。点输入框上方的「世界织机」，确认能打开资产、AI 工作台和运行监控。
2. 点「更多 → 记忆协作」，输入存档中已出现过的人名或事件，点 **「仅查数据库」**。这一步不发剧情、不调用模型。打开存档时可能自动触发一次核对。
3. 应看到「PostgreSQL 已核对」、非保密事件数、含流水的资产条数和存档版本，以及「本地筛选 · … 条候选 · 未调用模型」。零候选可能只是没有命中。若提示「数据库未对齐」，本次连接尚未通过验收。
4. 在「运行监控」看数据库核对和记忆检索。遇到错误，打开失败步骤复制诊断报告，分享前检查是否含剧情或个人信息。浏览器开发者工具的网络面板中，`POST /api/plugins/canon-memory/search` 应返回 200，仍要看前端校验结果。

**第三关，可选的数据库复核。** 只看汇总，不打印事件和资产正文。多个分支可能共用一个库，下列数字会合并所有已索引分支，不能直接与单局相等比较。

```powershell
docker compose @dc exec -T --user postgres canon-memory-db psql -U postgres -d canon_memory -c "SELECT count(DISTINCT scope) AS scopes, count(*) AS events FROM ce.checkpoint_event;"
docker compose @dc exec -T --user postgres canon-memory-db psql -U postgres -d canon_memory -c "SELECT kind, count(*) FROM ce.checkpoint_asset GROUP BY kind ORDER BY kind;"
```

### 可选 · 接入 AI 专项召回

数据库验证可独立完成。需要模型筛选记忆时，在酒馆服务端的密钥管理器里添加 **DeepSeek** 凭据，将其标签精确设为 `Canon Engine - Checkpoint 1 - Flash 1214`，同名只留一条。这里给出的是**标签**。具体密钥只交给酒馆的密钥管理器。

- 「试跑专项召回」使用 `deepseek-flash`，发送问题和相关资料片段，可能按实际用量收费。默认上限 2 次，可调到 4 次，同时最多 2 路，专项总限时 35 秒。最多合并补查 6 条公开的直接前因，不循环向上查询。
- 「发言、右滑和重新生成时检索记忆」控制自动召回。第一次发剧情前检查这个选项和工作台里的本局设置。数据库掉线或校验不通过时，自动流程保留原上下文，监控会标明原因。
- AI 工作台默认跟随正文模型，可另选已保存的连接。工具查询和修改提案遵循[工作台说明](docs/v2/TRIAL.md#ai-工作台)。本地查库通过只证明数据连接可用，模型费用、凭据及生成质量需分别核对。

## 前后端对接细节

**角色卡资料库**使用同源 `POST /api/plugins/canon-memory/atlas`，沿用酒馆登录和防跨站请求校验。账户从服务端会话取得，须与 `scope.json` 的 `owner` 相符。前端发送 `card = SHA256("card/" + avatar)` 和 `action`。选择 `save` 时另发 `text`，即含 `sandbox` 的已确认历史包 JSON 字符串，最大 64 MiB。服务端校验格式并返回内容摘要；若库中已存在更完整的资料包，未显式携带 `force: true` 的空包、大幅缩水包或已过期的历史版本会被 `409 atlas_downgrade` 拦截，防止局部缓存静默降级覆盖。相同版本重复保存仅刷新时间。选择 `read` 时返回该卡最近保存的 `text` 或空值。其他账户无权调用。此接口不授予聊天索引查询权。

前端入口在 [checkpoint.ts](src/hosts/sillytavern/checkpoint.ts)，请求使用酒馆的 `getRequestHeaders()`、当前登录会话和防跨站请求校验。服务端在 [index.mjs](server/canon-memory/index.mjs) 注册 `/search`，酒馆挂载到 `/api/plugins/canon-memory/search`。没有额外的 HTTP 服务、跨域配置或前端数据库连接串。

| 字段 | 谁产生，怎样使用 |
| --- | --- |
| 请求 `scope`、`file`、`character` | 前端按当前聊天、会话、分支、历史包和目录确定范围。服务端从登录账户的聊天根目录读取文件，核对绑定与分支来源，不接受完整路径 |
| 请求 `terms` | [检索逻辑](src/v2/search-index.ts)从问题和本局线索提取短词。服务端最多接受 160 项，每项长度最多 6。空数组可用于只核对索引 |
| 请求 `readIds` | 可选，一次最多 6 个不重复的事件编号。补查只接受本局公开的玩家或 GM 事件 |
| 请求和响应 `assetRules` | 构建时计算[资产规则](src/core/runtime/assets.ts)的 SHA-256 校验值。两端版本不一致时停止使用该结果 |
| 响应 `scope`、`revision`、`proof`、`count`、`assetProof`、`assetCount` | 核对聊天范围、存档版本、事件及资产的内容和条数，防止串局或读到旧版本 |
| 响应 `hits`、`evidence` | 命中和补查的编号。前端用[本局已有记录](src/hosts/sillytavern/live-recall.ts)还原内容并筛选。该接口不让模型提交 SQL 或直接写聊天 |

服务端在事务中核对已保存的账本，并按当前选中的回复重放资产批次。只重建有差异的表中属于当前分支的行。新分支和检查点要先等酒馆保存独立身份，再查询。切换候选回复时，旧回复的资产会暂时退出当前结果，切回后按保存记录恢复。手动修改原文可能让相关批次暂停，需在资产页核对。换账户、换历史包或迁移到无法核对来源的聊天时，按第 3 步重新绑定。旧的定向安装只覆盖指定检查点和可核对的分支。1.78.0 的账户通用模式请见下方说明。

## 常见问题

| 现象 | 先查什么 |
| --- | --- |
| `Open the checkpoint in the host once before binding` | 进入刚创建的副本并等待保存。核对文件名与存档内的聊天名，别手改绑定值 |
| `No enabled checkpoint binding` 或找不到文件 | 确认世界织机已启用，打开的是单人聊天实际文件。核对 `$Chat`、`chats` 层级以及输出绝对路径 |
| 看不到资产、工作台或记忆协作 | 检查 `$Front\dist\checkpoint.local.json` 是否存在并能随前端加载。核对登录账户、选中聊天、插件是否重复安装，强制刷新 |
| `Cannot find package 'pg'` 或 HTTP 404 | 检查酒馆镜像内的依赖、启用服务端插件的设置、挂载路径和启动日志。确认服务端目录有编译后的 `index.mjs` 和 `scope.json` |
| HTTP 400 / 403 | 400 先检查短词与补查编号。403 检查登录会话、请求头、账户、目录、文件和分支来源。确保服务端能直接读取该文件 |
| HTTP 409 或资产规则不一致 | 重新生成配套的前后端，同步安装后重启酒馆并刷新浏览器。不能靠清空数据库解决 |
| HTTP 503、超过 4 秒或 `index_unavailable` | 先等本局保存完成，查 `docker compose @dc ps`、共享挂载和第 6 步的只读查询。检查是否有未完成的存档操作 |
| `Peer authentication failed`、`ce_index` 不存在 | 核对进程用户编号、初始化日志、脚本换行和数据卷是否曾初始化过。改脚本后重启不会更新已有卷的认证规则 |
| 已记账，但「索引待同步」 | 保存成功后只点「仅重试同步」。不要重复确认同一批操作 |
| 查库通过但召回没发请求 | 看监控中的候选、调用上限、自动检索开关、DeepSeek 标签是否缺失或重名。零候选时可跳过模型 |

本机查看日志可用 `docker compose @dc logs --tail 80 luker canon-memory-db`。日志可能含路径、请求内容或敏感信息，分享前先脱敏。

<a id="upgrade"></a>
## 升级与回退

**从 1.66.0 至 1.73.1 升到 1.74.0**　更新订阅前端并刷新即可。沿用原资料库接口和已完成的提取缓存，不需要重启酒馆。新手教程可在「本对话」里关闭自动提示。变量桥接需要自行选字段并确认开启。升级后重新扫描即可。只有想从头跑时才清本卡缓存，这也会删除本卡尚未入库的人工修订。含新识别条件的条目会重新排队。已经在游玩的资料包不会自动被改写。

**1.78.0 启用账户通用模式**　先备份前端、服务端、存档和数据库。在仓库运行 `npm run build` 和 `node scripts/build.mjs --server <仓库外的绝对目录>`。部署前端清单、样式、`dist/index.js` 和服务插件 `index.mjs`。服务端与前端必须匹配。沿用下文的 PostgreSQL 服务和挂载。

1. 在酒馆服务插件 `canon-memory/scope.json` 保留原字段，增加 `"universal": true`。初次安装可用 `{"owner":"酒馆账户标识","universal":true}`。owner 必须与当前酒馆的账户标识一致。
2. 在前端 `dist/checkpoint.local.json` 保留旧文件所有字段，加同一个开关。初次安装可用 `{"version":2,"universal":true}`。两份本机文件都不放密钥，不提交到仓库。
3. 重启酒馆并刷新各设备。服务端先校验登录账户，再按已保存的角色目录、聊天名、会话、分支和历史包核对索引。已有定向绑定优先。未启用的聊天和群聊不会自动接管。关闭通用模式可恢复备份的两份配置并重启。请勿在有任务运行时替换服务。

**升级到 1.77.0**　未绑定数据库的安装可直接更新前端。已绑定用户须配套更新服务端插件并重启酒馆，再刷新所有设备，避免还在使用旧的本地解析逻辑。首次同步失败会暂停派发，检查服务插件和账户后点「刷新进度」。已有 PostgreSQL 索引、服务配置和检查点绑定可以继续用。单独制作或启用历史包不会自动开通该聊天的数据库权限。

- **已经订阅本仓库并使用独立绑定文件**　日常前端更新在酒馆内完成。正常的 Git 更新保留本机 `dist/checkpoint.local.json`。删除插件、重新安装或换机器时需要单独恢复该文件。服务器代码、资产规则或绑定目标有变更时，按下面的配套流程更新。
- **从 1.63.0 或 1.64.0 的专用脚本升级**　先保留旧目录。按第 3 步用最初绑定的聊天生成配套文件，核对旧服务端的 `scope.json` 和 `index.mjs`。两者内容相同时，保留原服务端和数据库，将 `checkpoint.local.json` 放进新订阅插件的 `dist`，刷新后核对「记忆协作」即可。两端不一致时按下方步骤处理。

只想退回旧提示词时，在「当前聊天」选「原版」，把单独指定过方案的步骤调为「跟随方案」，检查标签别名后确认保存。若要恢复某次修改前的设置，用该范围的「历史」载入并确认。两种操作都不回写已有剧情。

1. 保留原来的项目目录、Compose 文件、数据卷、备份和**最初绑定的检查点**。按第 1 步设置变量。若数据库配置已合并进主文件，只用 `$dc = @('-f','docker-compose.yml')`。若采用上文的附加文件，仍用 `$dc = @('-f','docker-compose.yml','-f','compose.canon.yaml')`。
2. 在开发仓库检查 `git status` 和 `git branch --show-current`。工作区干净且已在 `main` 时用 `git pull --ff-only origin main` 更新，再执行 `npm.cmd ci`、`npm.cmd run build`。配套更新时请确保酒馆订阅的前端和本地构建的源码版本一致。
3. 跳过第 2、4 步，用原绑定检查点执行第 3 步。确认新旧 `scope.json` 的账户、目标和分支来源一致。若意外不同，先查当初绑定的文件，暂停替换。按第 5 步安装并重启，按第 6 步验证。
4. **回退**时等酒馆空闲，停用自动检索，停止酒馆，恢复成套的旧前端、服务端、绑定及原来的配置，用原项目和原文件组合启动。若原先没有服务端插件，把新增目录移到加载目录之外，保留数据库卷。恢复程序文件不会撤销已经写入的剧情或资产，如有需要另行恢复对应存档。

不要在真实项目运行 `docker compose down -v`。聊天索引可重建，独立资料库和其他服务的数据卷可能永久丢失。数据库备份不能替代聊天和历史包备份。

<a id="test"></a>
## 隔离验证与开发

在仓库根目录执行。先按第 1 步安装依赖。下面的数据库测试使用自动生成的虚构存档、独立 Compose 项目和临时卷，需要仓库上级目录可写、Docker 允许挂载临时目录。测试不会读取真实酒馆账户或调用模型。

```powershell
Set-Location -LiteralPath $Repo
npm.cmd run build
npm.cmd run typecheck
npm.cmd test
# 下列浏览器测试另需本地 Playwright 与 Chromium，可用 PLAYWRIGHT_PATH 指向其 package.json
node tests/e2e/v2-guide.mjs
node tests/e2e/v2-bridge.mjs
node tests/e2e/v2-atlas.mjs
node tests/e2e/v2-atlas-run.mjs
node tests/e2e/v2-atlas-gates.mjs
node tests/e2e/v2-studio.mjs
node tests/e2e/v2-prompts.mjs
node tests/e2e/v2-subscription.mjs

# 仅在本机缺少测试镜像时拉取。dev 标签会随上游更新
docker pull ghcr.io/funnycups/luker:dev
docker pull pgvector/pgvector:0.8.0-pg15-trixie
node tests/e2e/v2-memory-stack.mjs
```

[数据库测试](tests/e2e/v2-memory-stack.mjs)会编译两端，在 Luker 镜像里用模拟的路由和账户请求调用真实服务端处理函数，连到新建的 PostgreSQL。应看到 `Verified event and asset indexes at synthetic revision 1` 和 `2`。覆盖首次建表、读取、重复查询、切换回复、拒绝错误账户和不匹配的资产规则，结束时清理本次测试创建的容器与卷。真实网页登录、请求头和宿主插件加载仍按第 6 步验收。

独立的 `npm.cmd run v2:lab` 和 `npm.cmd run v2:postgres` 用于[码头试验](docs/v2/TRIAL.md)，与酒馆实际使用的数据库分开。[原版英文说明](UPSTREAM.md)保留基础引擎的架构、历史包编写与调试资料。本分支的安装、定向绑定和服务端配置以本文为准。
