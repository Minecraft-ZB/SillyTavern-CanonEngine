# 跨平台服务端插件与 PostgreSQL 部署指南

> [!NOTE]
> **先确认你是否真的需要搭服务端**：世界织机（WorldLoom）的全部核心玩法——世界线、关系网、离线 0 费用 GraphRAG 势力格局、活世界风闻、资产账本、网页端世界书解析、以及基于硅基流动 / 本地 Ollama 的异步语义向量召回——**100% 纯前端即装即用，完全不需要安装数据库或服务端插件**。
>
> 只有当你希望获得 **电脑/手机跨设备同步已解析的角色卡资料与设置**、**海量长局的毫秒级全文检索**，或在 Luker 端使用 **关页后台继续解析** 时，才需要按本指南部署 `canon-memory` 服务端插件与 PostgreSQL。

## 一、四条部署路径总览

| 部署路径 | 适用环境与人群 | 连接方式 | 推荐度 | 关键特点 |
| --- | --- | --- | --- | --- |
| **路径 1：Docker Luker** | 已使用 Docker Compose 运行 Luker | 共享 Unix Socket（`/run/canon-memory`，免密 peer 认证） | 原默认方案 | 唯一完整支持关页后台解析 `/jobs`；沿用仓库 `compose.yaml` 与 `init.sh`，零环境变量即可工作 |
| **路径 2：Windows 原版 SillyTavern + 本机原生 PostgreSQL** | Windows 本机运行原版 ST（或非 Docker Luker） | 本机 TCP（`127.0.0.1:5432`）+ `CANON_MEMORY_DATABASE_URL` | **主力推荐** | 无需 Docker；`/capabilities`、`/verify`、`/search`、`/atlas`、`/sync` 全可用，`/jobs` 优雅引导改用网页端解析 |
| **路径 3：Linux 原版 SillyTavern + 本机原生 PostgreSQL** | Linux 桌面 / 家用主机 / VPS | 本机 TCP（`127.0.0.1:5432`）或系统 Unix Socket（`/var/run/postgresql`） | 推荐 | 原生支持 `systemd` 环境变量文件与手机局域网/反代同步访问 |
| **路径 4：自备云 PostgreSQL（Neon / Supabase / 自建远程 PG）** | 不想在本机维护数据库，或需异地共享库 | 加密 TCP+SSL（`sslmode=verify-full` / `require`） | 进阶可选 | 强制走 TLS 加密通道；请务必阅读下方隐私边界与延迟说明 |

### 原版 SillyTavern 与 Luker 的接口边界

| 接口路径 | 原版 SillyTavern（Win / Linux） | Luker（Docker / 原生） | 作用说明 |
| --- | :---: | :---: | --- |
| `/api/plugins/canon-memory/capabilities` | ✅ 完整支持 | ✅ 完整支持 | 版本与规则哈希握手，返回脱敏连接模式 `dbMode`（`unix` / `tcp` / `tcp+ssl`） |
| `/api/plugins/canon-memory/verify` | ✅ 完整支持 | ✅ 完整支持 | 核对服务端存档落盘状态与保存令牌 |
| `/api/plugins/canon-memory/search` | ✅ 完整支持 | ✅ 完整支持 | 全文事件检索与资产账本同步（配合任意连接配置的「记忆协作」） |
| `/api/plugins/canon-memory/atlas` | ✅ 完整支持 | ✅ 完整支持 | 跨设备读写已确认的角色卡世界观资料包（自带 `409 atlas_downgrade` 防降级保护） |
| `/api/plugins/canon-memory/sync` | ✅ 完整支持 | ✅ 完整支持 | 跨设备同步账户设置、世界书解析缓存、引文、进度与别名规则 |
| `/api/plugins/canon-memory/jobs` | ⚠️ 优雅降级（`501 host_unsupported`） | ✅ 完整支持 | 「交给酒馆服务器运行」（关页后台解析），依赖 Luker 专属调度模块；原版 ST 取消勾选后改用网页端世界解析中心即可，不影响上述 5 项能力 |

---

## 二、全路径通用前置知识

开始任一路径前，请先准备 Node.js 20+（推荐 22/24 LTS）与 Git，并在本机拉取代码并构建一次：

```powershell
git clone --branch main https://github.com/Minecraft-ZB/SillyTavern-WorldLoom.git
cd SillyTavern-WorldLoom
npm ci
npm run build
```

> [!IMPORTANT]
> 1. **`npm run build` 只编译通用前端，不会自动更新服务端插件**。每次安装或升级服务端插件，都必须执行 `node scripts/build.mjs --server <仓库外的绝对目录>`（输出目标目录必须在当前仓库之外，Windows 下须为绝对路径）。
> 2. **保留两份本机私有配置文件**：
>    - 服务端 `<酒馆目录>/plugins/canon-memory/scope.json`：声明允许访问的酒馆账户与模式，**严禁在其中写入明文数据库密码**；
>    - 前端 `<酒馆前端扩展目录>/dist/checkpoint.local.json`：通知前端扩展启用服务端连接，已列入 `.gitignore`，正常 Git 更新不会删除它，但重装扩展目录时需自行保留或补建。
> 3. **账户通用模式最小配置（1.78.0+ 推荐）**：
>    - 服务端 `scope.json`（把 `default-user` 换成你实际的酒馆账户文件夹名）：
>      ```json
>      {
>        "owner": "default-user",
>        "universal": true
>      }
>      ```
>    - 前端 `dist/checkpoint.local.json`：
>      ```json
>      {
>        "version": 2,
>        "universal": true
>      }
>      ```
>    （若此前已存在旧版定向检查点绑定文件，请保留原字段并在同文件追加 `"universal": true`，不要删掉旧字段。）

---

## 三、路径 1：Docker Luker（原默认方案，零配置 Unix Socket）

适用于已经通过 Docker Compose 运行 Luker，并希望保留既有无网容器 + 共享 Unix Socket 免密架构的用户。

### 1. 核对基础 Compose 配置与依赖

进入你的 Luker 宿主机目录（下文以 `<Luker目录>` 指代），确认基础 `docker-compose.yml` 已持久化 `./data`、`./plugins`、`./config` 三个挂载目录，并核对容器进程用户与 `pg` 客户端版本：

```powershell
Set-Location -LiteralPath "<Luker目录>"
docker compose -f docker-compose.yml config --services
docker compose -f docker-compose.yml exec -T luker id -u
docker compose -f docker-compose.yml exec -T luker node -p "require('pg/package.json').version"
```

- 默认初始化脚本把容器内 UID `0`（`root`）映射为受限数据库角色 `ce_index`。若 `id -u` 返回的不是 `0`，请先按容器内实际用户名调整 `canon-memory-init.sh` 中的 `ce_local <用户名> ce_index`。
- 若镜像内未预装 `pg`，可在自己的镜像中补装 `pg`，或在 `<Luker目录>\plugins\canon-memory\` 复制 `server/canon-memory/package.json` 并安装 `pg`。

### 2. 初始化 PostgreSQL 容器（已有数据库卷请跳过本步）

把仓库内的 `server/canon-memory/compose.yaml` 与 `server/canon-memory/init.sh` 复制到 Luker 目录（注意 `init.sh` 在 Windows 上必须存为 **LF 换行、无 BOM 的 UTF-8**）：

```powershell
$Repo  = "<WorldLoom仓库目录>"
$Luker = "<Luker目录>"
Copy-Item -LiteralPath (Join-Path $Repo 'server\canon-memory\compose.yaml') -Destination (Join-Path $Luker 'compose.canon.yaml')
$InitText = [IO.File]::ReadAllText((Join-Path $Repo 'server\canon-memory\init.sh'))
[IO.File]::WriteAllText((Join-Path $Luker 'config\canon-memory-init.sh'), $InitText.Replace("`r`n", "`n"), [Text.UTF8Encoding]::new($false))

Set-Location -LiteralPath $Luker
$dc = @('-f', 'docker-compose.yml', '-f', 'compose.canon.yaml')
docker compose @dc config --quiet
docker compose @dc up -d --wait canon-memory-db
docker compose @dc ps
```

等待 `canon-memory-db` 变为 `healthy`。该容器默认关闭网络与 TCP 5432 端口，仅通过共享卷 `/run/canon-memory` 向 Luker 暴露只读 Unix Socket，插件默认零配置即直连此路径。

### 3. 构建并部署服务端插件、配置酒馆并重启

```powershell
Set-Location -LiteralPath "<WorldLoom仓库目录>"
node scripts/build.mjs --server "<Luker目录>\plugins\canon-memory"
```

1. 保留 `<Luker目录>\plugins\canon-memory\scope.json`（首次部署按上文创建 `{"owner":"<账户标识>","universal":true}`）；
2. 确保前端扩展目录 `<Luker目录>\data\<账户标识>\extensions\SillyTavern-WorldLoom\dist\checkpoint.local.json`（旧版目录可能为 `SillyTavern-CanonEngine`）包含 `{"version":2,"universal":true}`；
3. 在 `<Luker目录>\config\config.yaml` 确认顶层配置：
   ```yaml
   enableServerPlugins: true
   serverPluginsPath: ./plugins
   ```
4. 首次加入 `canon_socket` 挂载必须重建 Luker 容器（单纯 `restart` 不会生效）：
   ```powershell
   Set-Location -LiteralPath "<Luker目录>"
   docker compose -f docker-compose.yml -f compose.canon.yaml up -d --no-deps --force-recreate luker
   ```

> [!CAUTION]
> **切勿在真实项目执行 `docker compose down -v`！** 这会永久清空包含 `ce.world_atlas` 与 `ce.sync_part` 已付费缓存的数据卷。

---

## 四、路径 2：Windows 原版 SillyTavern + 本机原生 PostgreSQL（主力推荐）

适用于在 Windows 上直接运行原版 SillyTavern（或非 Docker 本地部署），**零 Docker 依赖**。

### 第 1 步：安装 Windows 版 PostgreSQL 15+

前往 [PostgreSQL 官方下载页](https://www.postgresql.org/download/windows/) 下载并安装 PostgreSQL 15 或更高版本（推荐 15 / 16 / 17）：
- 安装过程牢记你为超级用户 `postgres` 设置的密码；
- 端口保持默认 `5432`，无需额外勾选 Stack Builder；
- 默认仅监听本机，不对外暴露公网。

### 第 2 步：初始化数据库与最小权限角色

仓库提供了专用的最小权限初始化 SQL 模板 `server/canon-memory/init-native.sql`：

1. 将 `server/canon-memory/init-native.sql` 复制到仓库外的临时位置（例如 `<临时目录>\init-native.sql`），打开后把占位符 `'REPLACE_WITH_STRONG_PASSWORD'` 替换为你自己设定的强密码（建议只用字母与数字，避免连接串转义困扰）；
2. 用 PostgreSQL 自带的 `psql` 以 `postgres` 管理员身份执行（按提示输入第 1 步的管理员密码）：
   ```powershell
   & "C:\Program Files\PostgreSQL\16\bin\psql.exe" -v ON_ERROR_STOP=1 -U postgres -h 127.0.0.1 -f "<临时目录>\init-native.sql"
   ```
   （按你实际安装的 PostgreSQL 主版本号调整 `16` 为 `15` 或 `17`；如果使用 pgAdmin / DBeaver 等图形工具，请先连 `postgres` 库执行 Part 1，再切换到 `canon_memory` 库执行 Part 2；执行完成后即可删掉含明文密码的临时 SQL 文件。）
3. **自动建 schema 补充说明**：如果你选择自己建一个全新空库、并把该库的 `CREATE` 权限授予你的登录角色，插件首次连接时会通过 `ensureSchema()` 自动检测 `pg_namespace` 并在缺少 `ce` 时执行 `CREATE SCHEMA IF NOT EXISTS ce` 及建表；如果 `ce` 已经由 `init-native.sql` 建好，插件仅做只读检测，绝不越权申请高权限。

### 第 3 步：构建服务端插件并安装 `pg` 运行依赖

在 WorldLoom 仓库根目录打开 PowerShell，将 `<ST根目录>` 替换为你的 SillyTavern 绝对路径（例如 `D:\Apps\SillyTavern`）：

```powershell
$StDir = "<ST根目录>"
$PluginDir = Join-Path $StDir "plugins\canon-memory"

npm ci
npm run build
node scripts/build.mjs --server $PluginDir
Copy-Item -LiteralPath ".\server\canon-memory\package.json" -Destination (Join-Path $PluginDir "package.json") -Force

Push-Location -LiteralPath $PluginDir
npm install --omit=dev
Pop-Location
```

`server/canon-memory/package.json` 仅包含 `pg` 单一运行依赖，安装在插件独立目录内，完全不改动 SillyTavern 自身的 `package.json`。

### 第 4 步：创建最小 `scope.json` 与前端 `checkpoint.local.json`

1. 在 `<ST根目录>\plugins\canon-memory\scope.json` 写入（**严禁放入数据库密码**）：
   ```json
   {
     "owner": "default-user",
     "universal": true
   }
   ```
   > 原版 SillyTavern 默认单用户账户标识为 `default-user`；如果你在 `config.yaml` 中开启了 `enableUserAccounts: true`，请将 `owner` 改为 `data\` 下对应的登录账户文件夹名。
2. 在前端扩展目录 `<ST根目录>\data\default-user\extensions\SillyTavern-WorldLoom\dist\checkpoint.local.json`（按实际账户与扩展目录名调整）写入：
   ```json
   {
     "version": 2,
     "universal": true
   }
   ```

### 第 5 步：配置环境变量 `CANON_MEMORY_DATABASE_URL`

推荐使用启动脚本或用户环境变量，把连接串单独交给系统环境：

- **PowerShell 启动脚本（推荐）**：
  ```powershell
  $env:CANON_MEMORY_DATABASE_URL = 'postgresql://ce_index:<你的密码>@127.0.0.1:5432/canon_memory?sslmode=disable'
  ```
- **CMD / 自定义 `Start.bat` 顶部**：
  ```bat
  set "CANON_MEMORY_DATABASE_URL=postgresql://ce_index:<你的密码>@127.0.0.1:5432/canon_memory?sslmode=disable"
  ```
- **如果密码包含 `@`、`:`、`#`、`%`、`&` 等特殊字符**：不必手工 URL 编码，可直接改用分字段环境变量（见 [第七节](#七环境变量优先级与配置速查表)）：
  ```powershell
  $env:CANON_MEMORY_PG_HOST     = '127.0.0.1'
  $env:CANON_MEMORY_PG_PORT     = '5432'
  $env:CANON_MEMORY_PG_USER     = 'ce_index'
  $env:CANON_MEMORY_PG_PASSWORD = '<你的密码>'
  $env:CANON_MEMORY_PG_DATABASE = 'canon_memory'
  ```
- 若希望永久生效而不必每次在窗口里 `set`，可在 Windows「系统属性 → 环境变量 → 当前用户的用户变量」中添加上述变量（配置后需重开终端或重启酒馆），或放进不纳入 Git 的本地 `.env` 文件再由启动脚本加载。

### 第 6 步：在 SillyTavern `config.yaml` 启用服务端插件

编辑 `<ST根目录>\config.yaml`，确保启用服务端插件开关：

```yaml
enableServerPlugins: true
```

### 第 7 步：启动前执行 100% 只读自检

回到 WorldLoom 仓库目录，在同一个已设置环境变量的 PowerShell 窗口里运行：

```powershell
node scripts/check-server-db.mjs --scope "<ST根目录>\plugins\canon-memory\scope.json"
```

该自检命令 **100% 只读**（零建表、零写入，日志绝不打印密码、用户名或完整 URL），且传入 `--scope` 时会自动从插件目录加载刚才装好的 `pg` 驱动，无需在仓库根目录另装 `pg`。它会检查连通性、`ce` 命名空间是否存在、`USAGE`/`CREATE` 权限及已有 `ce.*` 表。看到 `[canon-memory] 自检通过：可直接启动 SillyTavern / Luker。`（退出码 `0`）后，在同环境启动 SillyTavern 即可！

### 第 8 步：原版 SillyTavern 功能预期

- 刷新酒馆页面后，在已启用的聊天点击 **「更多 → 记忆协作 → 仅查数据库」**，应显示 `PostgreSQL 已核对 · ... · 本机 TCP`；
- `/capabilities`、`/verify`、`/search`、`/atlas`、`/sync` 全部 5 项核心服务端接口与跨设备同步完整工作；
- 若在「世界解析中心」误勾选了 Luker 专属的「交给酒馆服务器运行」（`/jobs`），服务端会干净返回 `501 host_unsupported` 提示，引导取消勾选后直接在网页端完成解析并照常写入 PostgreSQL，不会影响酒馆稳定运行。

---

## 五、路径 3：Linux 原版 SillyTavern + 本机原生 PostgreSQL

适用于 Ubuntu / Debian / Fedora / Arch 桌面端、家用服务器或云主机原生部署。

### 1. 安装 PostgreSQL 15+ 并初始化库

```bash
# Debian / Ubuntu
sudo apt update && sudo apt install -y postgresql

# Fedora / RHEL
sudo dnf install -y postgresql-server
sudo postgresql-setup --initdb
sudo systemctl enable --now postgresql
```

复制并修改 `server/canon-memory/init-native.sql` 中的占位密码后，以 `postgres` 身份导入：

```bash
sudo -u postgres psql -v ON_ERROR_STOP=1 -f /tmp/init-native.sql
rm -f /tmp/init-native.sql
```

- **方式 A（本机 TCP，通用简单）**：连接串设为 `postgresql://ce_index:<你的密码>@127.0.0.1:5432/canon_memory`（确认 `pg_hba.conf` 允许 `127.0.0.1/32` 使用 `scram-sha-256` 或 `md5` 密码认证）。
- **方式 B（本机 Unix Socket 免密 peer）**：在 PostgreSQL `pg_ident.conf` 把运行 SillyTavern 的 Linux 系统用户映射到 `ce_index`，`pg_hba.conf` 放行 `local canon_memory ce_index peer map=...`，然后设置：
  ```bash
  export CANON_MEMORY_DATABASE_URL="postgresql:///canon_memory?host=/var/run/postgresql&user=ce_index"
  # 或分字段设置：
  # export CANON_MEMORY_PG_HOST="/var/run/postgresql"
  # export CANON_MEMORY_PG_USER="ce_index"
  # export CANON_MEMORY_PG_DATABASE="canon_memory"
  ```

### 2. 构建插件、安装 `pg` 依赖与配置酒馆

```bash
ST_DIR="/opt/SillyTavern"
PLUGIN_DIR="$ST_DIR/plugins/canon-memory"

cd /opt/SillyTavern-WorldLoom
npm ci
npm run build
node scripts/build.mjs --server "$PLUGIN_DIR"
cp ./server/canon-memory/package.json "$PLUGIN_DIR/package.json"
(cd "$PLUGIN_DIR" && npm install --omit=dev)
```

在 `$PLUGIN_DIR/scope.json` 写入 `{"owner":"default-user","universal":true}`，在前端扩展 `dist/checkpoint.local.json` 写入 `{"version":2,"universal":true}`，并在 `$ST_DIR/config.yaml` 设置 `enableServerPlugins: true`。

### 3. 通过 `systemd` 安全注入环境变量并自检

如使用 `systemd` 托管 SillyTavern，建议将环境变量放在仅当前用户可读的独立文件（如 `/etc/sillytavern/canon-memory.env`，`chmod 600`）：

```ini
CANON_MEMORY_DATABASE_URL=postgresql://ce_index:<你的密码>@127.0.0.1:5432/canon_memory
```

在 service 单元的 `[Service]` 段加入 `EnvironmentFile=/etc/sillytavern/canon-memory.env`。启动服务前先做只读自检：

```bash
set -a && source /etc/sillytavern/canon-memory.env && set +a
node /opt/SillyTavern-WorldLoom/scripts/check-server-db.mjs --scope "$PLUGIN_DIR/scope.json"
```

自检通过后执行 `sudo systemctl daemon-reload && sudo systemctl restart sillytavern`。

---

## 六、路径 4：自备云 PostgreSQL（Neon / Supabase / 自建远程 PG）

如果你不想在本机运行 PostgreSQL，也可以将 `canon-memory` 连接到你自己的云端 PostgreSQL 15+ 实例（例如 Neon、Supabase 或自建开启 TLS 的远程 PG）。

### 1. 构建与准备

服务端插件构建、安装 `pg` 依赖、`scope.json`、`checkpoint.local.json` 与 `config.yaml` 配置完全同 **路径 2（Windows）** 或 **路径 3（Linux）**。

### 2. 配置带 TLS 加密的 `CANON_MEMORY_DATABASE_URL`

公网连接**务必开启 SSL/TLS 加密**，推荐优先使用 `sslmode=verify-full`：

```bash
# 推荐：完整校验证书链与主机名（Neon / Supabase 等正规 CA 托管库首选）
CANON_MEMORY_DATABASE_URL="postgresql://<用户名>:<密码>@<云库主机>:5432/<数据库名>?sslmode=verify-full"
```

- **关于 `sslmode` 与自签名证书**：
  - `sslmode=verify-full` / `verify-ca`：强制开启 TLS 且严格校验服务器证书（`rejectUnauthorized: true`），公网环境首选；
  - `sslmode=require`：开启 TLS 加密，默认同样严格校验 CA 证书；仅当你的**自建远程 PG** 使用自签证书且暂无法把私有根证书加入信任库时，可额外设置 `CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED=false`（或 `CANON_MEMORY_PG_SSL=no-verify`）临时放行，但不建议长期对不受控网络关闭证书校验；
- **直连端点优先于事务池化器**：本插件检索同步会使用 `pg_advisory_xact_lock` 与事务块。在 Neon / Supabase 上请优先复制 **Direct Connection（直连 5432 端口）** 连接串，避免事务模式连接池偶发兼容问题。

### 3. 务必先跑 TLS 连通性与权限自检

```bash
node scripts/check-server-db.mjs --scope "<ST根目录>/plugins/canon-memory/scope.json"
```

自检输出应显示 `mode: tcp+ssl` 与 `source: env-url`，并确认 `ce` 命名空间已存在或当前角色具备在目标库自动 `CREATE SCHEMA ce` 的权限。酒馆端查库成功后状态栏会显示 `PostgreSQL 已核对 · ... · TCP+SSL`。

> [!WARNING]
> **云数据库隐私、安全与延迟红线**：
> - **零明文落盘**：绝不要把云库连接串或密码写进 `scope.json`，也不要把 `.env` 提交到任何 Git 仓库或分享给他人；
> - **数据内容边界**：`ce.world_atlas` 与 `ce.sync_part` 保存你的角色卡世界书解析进度、引文与作者标记；`ce.checkpoint_event` 与 `ce.checkpoint_asset` 保存非 `secret` 级的剧情检索索引与资产账本（排除了 `secret` 事件，但仍含公开与限知剧情）。选择云服务商前请确认其隐私条款、IP 白名单与定期备份策略；
> - **延迟预期**：跨公网 TLS 握手与查询可能带来数百毫秒延迟（本插件对 TCP/TCP+SSL 模式自动将建连超时设为 5 秒，但高频切换回复或冷唤醒 Serverless 数据库时仍会比本机库慢）。

---

## 七、环境变量优先级与配置速查表

`server/canon-memory/db-config.mjs` 严格按以下 **4 级优先级** 解析连接参数（命中较高一级后即停止回退）：

| 优先级 | 来源标识（`source`） | 触发条件与说明 |
| :---: | --- | --- |
| **1（最高）** | `env-url` | 设置了 `CANON_MEMORY_DATABASE_URL`（支持 `postgresql://` / `postgres://`，支持 `?sslmode=...` 与 Unix Socket `?host=/path/to/socket`） |
| **2** | `env-fields` | 未设 URL，但设置了任意非空的 `CANON_MEMORY_PG_*` 分字段变量 |
| **3** | `scope-db` | `scope.json` 中包含非敏感 `db` 对象（如 `{"host":"127.0.0.1","port":5432,"user":"ce_index","database":"canon_memory"}`）；若同时设置了 `CANON_MEMORY_PG_PASSWORD`，会自动合并环境变量密码。**若在 `scope.json` 写入明文密码，启动与自检均会发出安全警告** |
| **4（兜底）** | `default-unix` | 零配置回退到 Docker Luker 默认值：`host=/run/canon-memory`、`user=ce_index`、`database=canon_memory`、`port=5432` |

> [!IMPORTANT]
> **绝不抢占宿主机通用变量**：世界织机服务端插件**完全忽略** `DATABASE_URL`、`PGHOST`、`PGPORT`、`PGUSER`、`PGPASSWORD`、`PGDATABASE` 等通用 PostgreSQL 环境变量，防止在同一台主机或容器里误连其他应用的数据库。

### 专用环境变量完整清单

| 环境变量 | 必填 | 默认值 | 说明 |
| --- | :---: | --- | --- |
| `CANON_MEMORY_DATABASE_URL` | 否 | 无 | 完整连接串（最高优先级），如 `postgresql://ce_index:<密码>@127.0.0.1:5432/canon_memory` |
| `CANON_MEMORY_PG_HOST` | 否 | `/run/canon-memory`（兜底） | 主机名、IP（如 `127.0.0.1`）或 Unix Socket 目录（以 `/` 开头） |
| `CANON_MEMORY_PG_PORT` | 否 | `5432` | PostgreSQL 端口（`1`–`65535`） |
| `CANON_MEMORY_PG_USER` | 否 | `ce_index` | 数据库登录角色名 |
| `CANON_MEMORY_PG_PASSWORD` | 否 | 无 | 数据库密码（可单独配合 `scope.json` 的非敏感 `db` 使用） |
| `CANON_MEMORY_PG_DATABASE` | 否 | `canon_memory` | 目标数据库名 |
| `CANON_MEMORY_PG_SSL` | 否 | 无 | SSL 模式：`disable`/`allow`/`false`/`0`、`prefer`/`require`/`true`/`1`、`verify-ca`、`verify-full`、`no-verify` |
| `CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED` | 否 | `true`（启用 SSL 时） | 设为 `false`/`0` 可在 `require`/`prefer` 下允许自签证书；`verify-ca`/`verify-full` 会发出警告并继续强制校验证书 |

---

## 八、7 张 `ce.*` 数据表说明、备份与升级红线

`canon_memory` 数据库的 `ce` 命名空间下共有 **7 张表**：

| 表名 | 存放内容 | 能否从聊天 `.jsonl` 重建 | 保护级别 |
| --- | --- | :---: | --- |
| `ce.checkpoint_event` | 非 `secret` 剧情事件摘要、双字词 GIN 检索索引 | ✅ 可自动重建 | 检索缓存 |
| `ce.checkpoint_asset` | 按当前选中回复重放的物品、账户、暂扣与借贷流水 | ✅ 可自动重建 | 检索缓存 |
| `ce.world_atlas` | 你审核确认并保存到库的角色卡世界观资料包 | ❌ **不可重建** | **必须备份** |
| `ce.sync_head` | 账户跨端同步版本号、任务锁与未确认回执登记 | ❌ **不可重建** | **必须备份** |
| `ce.sync_part` | 账户设置、已付费世界书解析缓存、引文、进度与别名规则 | ❌ **不可重建** | **必须备份** |
| `ce.atlas_job` | Luker 服务端后台解析任务状态与执行计划 | ❌ **不可重建** | **必须备份** |
| `ce.atlas_draft` | 重提或修订期间尚未终审落盘的已付费草稿 | ❌ **不可重建** | **必须备份** |

> [!CAUTION]
> **备份与防误删红线**：上述 7 张表中**只有前 2 张**可从聊天存档重建，其余 **5 张表均承载不可重建的资料与已付费解析缓存**！任何情况下都不要靠“删库 / 删卷 / `docker compose down -v`”来排错；大版本升级前请先执行备份：
> - **原生 PostgreSQL（Windows / Linux）**：
>   ```bash
>   pg_dump -h 127.0.0.1 -U postgres -d canon_memory -n ce -Fc -f canon_memory_ce_backup.dump
>   ```
> - **Docker Luker**：
>   ```powershell
>   docker compose -f docker-compose.yml -f compose.canon.yaml exec -T --user postgres canon-memory-db pg_dump -U postgres -d canon_memory -n ce -Fc > canon_memory_ce_backup.dump
>   ```

### 日常升级与回退规则

1. **纯前端更新**（更新日志标注 `__CANON_SERVER_RULES__` 与 `__CANON_ASSET_RULES__` 均未变化）：直接在酒馆扩展管理里更新前端并刷新浏览器即可，**无需**重打服务端插件或重启酒馆。
2. **涉及服务端规则更新**：
   - 等待所有后台解析任务停止且聊天存档落盘；
   - 拉取仓库最新代码后，依次执行 `npm ci`、`npm run build` 和 `node scripts/build.mjs --server <酒馆目录>/plugins/canon-memory`（**保留原目录的 `scope.json` 与前端的 `dist/checkpoint.local.json`**）；
   - 如 `server/canon-memory/package.json` 依赖有变，再于插件目录执行一次 `npm install --omit=dev`；
   - 重启酒馆并强制刷新浏览器。
3. **回退**：等酒馆空闲后停止服务，还原成套旧版前端、旧版服务端 `index.mjs` 与配置文件再启动；数据库卷与 7 张表继续保留，切勿清空。

---

## 九、验收步骤与常见问题排障

### 上线验收 3 步

1. **命令行只读自检**：运行 `node scripts/check-server-db.mjs --scope <scope.json路径>`，确认退出码为 `0`、`mode` 符合预期、`ce` 权限通过。
2. **酒馆端免费查库**：打开已启用世界织机的单人聊天 → **「更多 → 记忆协作」** → 点击 **「仅查数据库」**（不触发模型计费），应看到「PostgreSQL 已核对」、事件/资产条数以及连接模式标识（`Socket` / `本机 TCP` / `TCP+SSL`）。
3. **监控与网络检查**：打开 **「运行监控」** 确认无异常；开发者工具网络面板中 `/api/plugins/canon-memory/capabilities` 与 `/search` 均返回 HTTP `200`。

### 常见问题排障速查表

| 报错或现象 | 常见原因 | 处理方法 |
| --- | --- | --- |
| `ECONNREFUSED` / `connect ENOENT`（连接被拒或套接字不存在） | PostgreSQL 服务未启动、端口不是 `5432`，或未设环境变量导致回退到了 Docker 默认 `/run/canon-memory` | 检查 PG 服务是否运行（Windows 服务列表 / `systemctl status postgresql`）；确认在启动酒馆的**同一环境**里设置了 `CANON_MEMORY_DATABASE_URL` 或 `CANON_MEMORY_PG_HOST`；跑一次 `check-server-db.mjs` 看 `source` 是否命中预期 |
| SSL / TLS 证书报错（`self-signed certificate`、`unable to verify` 等） | 远程/云库使用自签证书，或 `sslmode` 与服务端要求不匹配 | 正规云库（Neon / Supabase）优先用 `?sslmode=verify-full`；自建远程 PG 用自签证书时改用 `?sslmode=require` 并显式设 `CANON_MEMORY_PG_SSL_REJECT_UNAUTHORIZED=false`（或把自签 CA 注入 `NODE_EXTRA_CA_CERTS`） |
| PostgreSQL `42501`（`permission denied for schema ce` 或无法建 schema） | 登录角色既没有既有 `ce` 的 `USAGE`/`CREATE` 权限，也没有当前数据库的 `CREATE` 权限 | 以 `postgres` 管理员身份执行 `server/canon-memory/init-native.sql` 建好 `ce` 并把归属设为 `ce_index`（或手动 `GRANT USAGE, CREATE ON SCHEMA ce TO <角色>`），再跑 `check-server-db.mjs` 复核 |
| HTTP `403`（`owner` 不匹配或文件路径被拒） | `scope.json` 的 `owner` 与当前登录酒馆账户名不一致，或聊天文件经由指向聊天根目录之外的符号链接访问 | 核对酒馆 `data/` 下的账户文件夹名（原版单用户通常为 `default-user`）与 `scope.json` 中 `"owner"` 完全一致；确保开启了 `"universal": true` 或定向绑定仍有效；检查 Windows 路径无跨盘符号链接 |
| HTTP `501 host_unsupported` | 在**原版 SillyTavern** 中勾选了 Luker 专属的「交给酒馆服务器运行」（`/jobs`） | 正常兼容保护：取消勾选「交给酒馆服务器运行」，改用网页端「世界解析中心」运行即可（无需修改 API Key，其余 5 个 PG 接口照常生效） |
| HTTP `409` 或前端提示 `serverRules` / `assetRules` 版本不一致 | 前端已升级但服务端插件仍是旧版构建产物 | 在仓库执行 `npm run build` 与 `node scripts/build.mjs --server <插件目录>`（保留 `scope.json`），同步更新两端并重启酒馆、强制刷新浏览器。**切勿删库！** |
| `Cannot find package 'pg'` | 原生 SillyTavern 插件目录未安装 `pg` 依赖，或 Docker 镜像内缺少 `pg` | 将 `server/canon-memory/package.json` 复制到 `<酒馆目录>/plugins/canon-memory/` 并在该目录运行 `npm install --omit=dev` 后重启酒馆 |
| `Peer authentication failed` | Docker 或 Linux Unix Socket 模式下，酒馆进程 UID 与 `pg_ident.conf` 中的映射不匹配 | 检查运行酒馆的系统用户 / `id -u`，核对 `pg_ident.conf` 与 `pg_hba.conf`；注意修改 `init.sh` 后重启不会覆盖已初始化的旧数据卷 |
| HTTP `409 atlas_downgrade` | 待保存的资料包比数据库现有版本明显缩水或更旧，服务端触发防覆盖保护 | 先在「世界解析中心」拉取/同步 PostgreSQL 最新资料包再增量修改，确认真要整包覆盖时再按界面确认操作 |
| 前端看不到「记忆协作 / 数据库」面板 | 缺少 `dist/checkpoint.local.json`，或酒馆里同时装了两份旧/新扩展 | 检查前端扩展目录的 `dist/checkpoint.local.json` 是否存在且 JSON 合法，排查重复目录并强制刷新浏览器 |
