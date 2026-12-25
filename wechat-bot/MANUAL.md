# 大肥鱼微信机器人 + DSH 复刻执行手册

本手册用于在一台空白 Windows 电脑上，复刻本机的完整微信机器人方案：

- DSH 桌面版 + `dsh-wechat-access` 微信接入插件（含定制补丁）
- agent-wechat 守护进程 + 微信账号登录
- 微信小号机器人「大肥鱼」人格、群聊回复、记忆、情绪、虚拟生活、提醒
- 小红书笔记读取、淘宝/天猫/京东/闲鱼商品链接抓价、图片读取
- 正常窗口 Chrome 浏览、登录态持久化、拟人节奏、频控冷却
- 可选：全局提示词插件 `fujiang-armor`

> 本手册里的 `<...>` 都是需要替换的占位符。令牌、Cookie、浏览器配置文件和 agent-wechat 数据都算敏感信息，只留在目标电脑上，不要发给别人。

## 0. 版本与目录

本机验证过的版本：

| 组件 | 版本 |
|---|---|
| Windows | Windows 10/11 x64 |
| DSH 桌面版 | 2.0.24-next（核心 0.2.2-rc.5） |
| Node.js | v24.18.1；插件要求 >= 22.14 |
| npm | 11.x |
| dsh-wechat-access | 0.0.4（本包是带补丁版） |
| agent-wechat | 4.14.0（Windows x86_64 的 `wx.exe`） |
| Chrome | 159.x（或已安装新版 Edge） |
| 默认聊天模型 | `deepseek-account/deepseek-flash`，推理强度 `high`；模型支持视觉 |

### 目录约定

建议统一使用下面的位置，后面命令都以这些路径为准：

- 部署包目录：`<你的解压目录>\wechat-bot\`
- 浏览器桥：`%USERPROFILE%\.dsh-shop\shop-bridge\`
- Chrome 登录配置目录：`%USERPROFILE%\.dsh-shop\chrome-profile\`
- 微信插件配置：`%USERPROFILE%\.dsh-wechat-access\config.json`
- agent-wechat 数据目录：`%LOCALAPPDATA%\agent-wechat\`
- DSH 配置：`%USERPROFILE%\.dsh\`

## 1. 准备环境

### 1.1 必备软件

1. Windows 10/11 x64，能稳定联网。
2. **DSH 桌面版**：装与你原来相同或相容的版本（2.0.24-next），并先登录 DeepSeek 账号。
3. **Node.js**：建议装 24.x，默认安装到 `C:\Program Files\nodejs\`，确认在 PowerShell 里能执行：
   ```powershell
   node -v
   npm -v
   ```
4. **Chrome 或 Edge**：用来保存小红书、淘宝、闲鱼、京东的登录态。默认自动找 Chrome/Edge。
5. **agent-wechat**：从官方 Releases 获取 Windows x64 版（本机用的是 4.14.0 的 `wx.exe`）：
   - https://github.com/thisnick/agent-wechat/releases
   - 说明：agent-wechat 本身就是独立的微信客户端，**不需要再安装官方微信**。
6. 一个可以扫码登录的微信小号，以及手机微信。

### 1.2 解锁部署包

把 `wechat-bot-*.zip` 解压到一个固定目录，例如 `D:\wechat-bot\`。包内结构：

```
wechat-bot/
  MANUAL.md
  config.template.json
  persona.example.txt
  dsh-wechat-access-0.0.4-patched.tgz
  patched-dsh-wechat-access/       # 已解压的补丁插件，可本地安装
  shop-bridge/                     # 浏览器桥脚本
  optional/fujiang-armor/          # 可选，全局提示词插件
```

先进入解压目录并设置一个变量，方便后面命令使用：

```powershell
$Kit = "D:\wechat-bot"   # 改成你的解压目录
```

### 1.3 安全约定

- `wechat.token` 是能读写微信消息的 API 令牌，只保存在 `config.json` 里。
- `%USERPROFILE%\.dsh-shop\chrome-profile` 里有淘宝/京东/闲鱼/小红书登录 Cookie，等于你的登录态。
- `%LOCALAPPDATA%\agent-wechat` 里是 agent-wechat 账号凭证和聊天记录。
- 这三处都不要打包发给别人，也不要同步到公共网盘。
- DSH 的微信插件默认只允许本机回环访问 agent-wechat（`127.0.0.1:6174`），不要把这个端口暴露到公网。

## 2. 安装 DSH

1. 安装 DSH 桌面版，启动，登录 DeepSeek 账号。
2. 先完整退出 DSH，确认 `%USERPROFILE%\.dsh` 已生成。
3. 在 DSH 的模型设置里确认默认模型为 `deepseek-account/deepseek-flash`，或用你自己的视觉模型；`reply.vision` 依赖模型支持图片。
4. 后面装插件时，先完全退出 DSH。

说明：DSH 桌面版的 Plugins 页可以安装本地插件；如果命令行里有 `dsh`，也可以用 `dsh plugin add`。本手册两个入口都会提到。

## 3. 安装并登录 agent-wechat

### 3.1 放置可执行文件

把 Windows 版 `wx.exe` 放到：

```
C:\Users\<你的用户名>\agent-wechat-bin\wx.exe
```

在 PowerShell 里定义：

```powershell
$wx = "$env:USERPROFILE\agent-wechat-bin\wx.exe"
& $wx version
```

`version` 能输出版本和 `Api Version: 1` 就说明程序可用。

### 3.2 启动守护进程并登录

最简方式（agent-wechat 官方后台模式）：

```powershell
& $wx daemon start
& $wx daemon status
```

然后创建账号槽并扫码登录：

```powershell
& $wx accounts create --alias me
& $wx auth login --strategy qr --qr-output "$env:USERPROFILE\agent-wechat-bin\login-qr.png"
```

- 用手机微信（机器人小号）扫描生成的二维码。
- 登录完成后：
  ```powershell
  & $wx auth status
  & $wx accounts list --json
  ```
- `auth status` 里应看到 `authenticated: true`、`connection: online`。
- `accounts list --json` 里的账号 ID（形如 `account-...`）就是后面要填的 `accountId`。
- 如果二维码过期，重新运行 `auth login`；如果登录尝试被挂起，可按提示使用 `wx auth qr <ID>` 或 `wx auth attempts`。

> 如果你使用 agent-wechat 桌面端，就用桌面端添加 profile 并扫码登录，让它保持运行即可。不要同时再手动启动第二个 `serve`/`daemon`，否则 6174 端口会冲突。

### 3.3 创建插件专用 token

```powershell
& $wx tokens create dsh-wechat-access `
  --accounts "*" `
  --scopes read `
  --scopes send `
  --scopes media `
  --scopes read-state
```

输出只显示一次，复制其中的 `token`（插件配置里的 `wechat.token` 就用它）。只需要 `read / send / media / read-state`，不要给 `admin`。

### 3.4 开机自启（可选）

agent-wechat 官方说明：`wx daemon start` 能在后台跑，但不保证重启后自动拉起。需要重启后自动在线，可以在 Windows 任务计划程序里建一个“登录时”任务：

- 操作：启动程序
- 程序：`C:\Users\<你>\agent-wechat-bin\wx.exe`
- 参数：`daemon start`

或者用管理员 PowerShell 一行创建：

```powershell
schtasks /Create /TN "AgentWechatDaemon" /SC ONLOGON /TR "\"C:\Users\<你>\agent-wechat-bin\wx.exe\" daemon start" /F
```

只要守护进程在登录后会自动起来、监听 `127.0.0.1:6174` 即可。机器必须保持开机和联网，插件才能在线。

## 4. 安装 DSH 微信插件（用本包的补丁版）

**不要装官方原版后直接使用。** 本包的 `dsh-wechat-access` 包含额外补丁（提醒、图片重试、小红书/商城链接读取、群白名单、表情前缀清理等）。用官方原版会缺这些工具。

安装选项（任选一个）：

- **DSH 命令行**：在 DSH 的 CLI 可用时，进入解压目录执行：
  ```powershell
  dsh plugin add .\dsh-wechat-access-0.0.4-patched.tgz
  ```
- **DSH 图形界面**：打开 Plugins → 添加/安装本地插件，选择：
  - 本包里的 `dsh-wechat-access-0.0.4-patched.tgz`，或
  - 已解压的 `patched-dsh-wechat-access` 目录（本地目录安装）。

安装完成后完全退出 DSH，再启动一次，让插件完成首次加载（此时还没有配置，可能显示“首次配置”或“未连接”）。然后再次完全退出 DSH，准备写配置。

## 5. 写配置

### 5.1 复制模板

在 DSH 退出状态下执行：

```powershell
$cfgDir = "$env:USERPROFILE\.dsh-wechat-access"
New-Item -ItemType Directory -Force $cfgDir | Out-Null
Copy-Item "$Kit\config.template.json" "$cfgDir\config.json" -Force
notepad "$cfgDir\config.json"
```

### 5.2 必须替换的占位符

| 占位符 | 填什么 | 从哪里拿 |
|---|---|---|
| `<BOT_ACCOUNT_ID>` | 机器人微信对应的 agent-wechat 账号 ID | `wx accounts list --json` |
| `<AGENT_WECHAT_TOKEN>` | 第 3.3 步创建的 API token | 创建 token 时的输出 |
| `<OWNER_WXID>` | 你本人（管理员）的微信 wxid，不是机器人账号 | 见下 |
| `<GROUP_ID_1>` | 要放行的群 ID，形如 `xxxx@chatroom` | 见下 |

获取方式：

```powershell
# 机器人账号 ID
& $wx accounts list --json

# 群 ID：显示 kind=group 的群列表，复制其中的 id
& $wx chats list --kind group --limit 100 --json

# 你本人在机器人联系人里的 wxid：
# 先用自己的微信给机器人发一条私聊，再执行：
& $wx chats list --kind direct --limit 100 --json
# 在结果里找到与你的私聊，它的 id 就是 <OWNER_WXID>
```

替换后重点检查：

- `ownerIds` = 你本人 wxid
- `wechat.token` = 新 token
- `wechat.accountId` 和根级 `accountId` = 机器人账号 ID
- `access.groupIds` = 允许机器人工作的群 ID 列表
- `reply.visionGroups` = 在非 `trigger` 模式下需要“收到图片自动触发回复”的群 ID；不需要就写 `[]`。`trigger` 模式下单独发图不会触发，必须带触发词/名字/@/引用/拍一拍；一旦被触发，任何群都会把最近 30 分钟群里的图片带进上下文（先发图、再 @她也能看到）
- `toolPolicies` 里的 `group:<GROUP_ID_1>` 键要改成真实群 ID

模板里有一个群的白名单示例，同时保留 `group:*` / `private:*` 的默认策略。默认策略只给 8 个基础工具；要开放小红书/商城工具，需要**精确到群的键**（见第 7 节）。

### 5.3 配置模板里已经包含的当前设置

- 人设 `persona`：大肥鱼（可在 JSON 里改成你需要的文案）
- `ownerHarnessTools: true`：管理员私聊使用宿主完整工具；群和非管理员私聊受白名单限制
- `reply.group: "trigger"`：群聊先明确触发才开聊（@她本人 / 引用她的消息 / 拍一拍她 / 叫名字 / 触发词）；回复过同一个人后，语义相关的后续可自动续聊（不按时间窗口）
- `reply.selfNames`：她的名字/别名，例如 `大肥鱼`、`肥鱼`
- `reply.triggerWords`：触发词，默认 `帮我`、`帮忙`
- `reply.vision: true`：启用图片输入
- `reply.commaSplit: false`、`reply.maxSegments: 3`：按句子分最多 3 条，保留逗号
- `reply.mentionSender: false`：默认不自动 @ 触发者
- `reply.sharedAgent: true`：同一会话共享 agent
- 记忆、情绪、内分泌、虚拟生活、提醒、表情包等模块开关与当前机器一致
- 群白名单里提供的完整 14 个工具：
  `wx_web_search`、`wx_web_extract`、`wx_web_batch`、`wx_memory_save`、`wx_memory_status`、`wx_remind`、`wx_remind_list`、`wx_remind_cancel`、`wx_xhs_note`、`wx_xhs_search`、`wx_shop_link`、`wx_shop_search`、`wx_jd_search`、`wx_xianyu_search`
- 补丁版里的 `wx_web_search` / `wx_web_extract` / `wx_web_batch` 已改为直接调用 DSH 宿主自带的 `ctx.web` 服务（和 `web_search`/`web_fetch` 同一个后端），不再使用 Anysearch，也不再需要 Anysearch 的 key。
- 如果本机还安装并登录了「刷B站」插件，管理员私聊里会自动把 `bili_whoami` / `bili_search` 等 B 站工具写进她的能力提示；群聊默认白名单不含 `bili_*`，要用就手动加进对应群的白名单。

保存配置后，**完整退出并重开 DSH**。

## 6. 浏览器桥：小红书 / 淘宝 / 闲鱼 / 京东

### 6.1 安装脚本

把包里的 `shop-bridge` 复制到用户目录（这是插件自动寻找的默认位置）：

```powershell
$bridge = "$env:USERPROFILE\.dsh-shop\shop-bridge"
New-Item -ItemType Directory -Force $bridge | Out-Null
Copy-Item "$Kit\shop-bridge\*" $bridge -Recurse -Force
Set-Location $bridge
npm install --omit=dev
```

装的东西只有 `playwright-core`，不会下载浏览器；使用系统已安装的 Chrome 或 Edge。

如果你要放在别的位置，在系统/用户环境变量里设置：

```powershell
setx DSH_SHOP_BRIDGE_DIR "D:\你的路径\shop-bridge"
```

然后重启 DSH，让插件读到这个环境变量。不设置也可以，只要放在 `%USERPROFILE%\.dsh-shop\shop-bridge`。

### 6.2 第一次登录四个平台

```powershell
Set-Location "$env:USERPROFILE\.dsh-shop\shop-bridge"
node .\start-browser.mjs
```

- 这时会弹出正常窗口 Chrome（或 Edge），打开小红书、闲鱼、淘宝、京东四个标签页。
- 在这个专用窗口里手动完成登录（扫码为主），不要把账号密码明文写进文件。
- 登录态保存在 `%USERPROFILE%\.dsh-shop\chrome-profile`，关闭窗口不会丢。
- 如果登录过期，重新跑 `start-browser.mjs` 扫码即可。
- 电脑被别人使用时，这个专用 Chrome 配置里有你的登录态，注意不要把整个配置目录复制给别人。

### 6.3 单独验证脚本

```powershell
# 小红书：返回标题、作者、正文、图片、统计
node .\read-xhs.mjs "<一条小红书笔记链接>"

# 淘宝 / 天猫 / 京东 / 闲鱼商品链接
node .\read-shop.mjs "<一条淘宝或京东或闲鱼商品链接>"

# 淘宝 / 天猫、京东、闲鱼关键词搜索（返回标题、价格、店铺/想要人数、商品链接、主图）
node .\search-shop.mjs taobao "阿迪达斯 白色鞋带" 8
node .\search-shop.mjs jd "阿迪达斯 白色鞋带" 8
node .\search-shop.mjs xianyu "阿迪达斯 白色鞋带" 8

# 小红书站内搜索笔记（返回标题、作者、时间、点赞、笔记链接、封面）
node .\search-xhs.mjs "阿迪达斯 白色鞋带" 8
```

`search-shop.mjs` 用同一个已登录 Chrome 打开淘宝/京东/闲鱼站内搜索页，解析商品卡片；关键词搜索在插件里分别对应 `wx_shop_search`（淘宝/天猫）、`wx_jd_search`、`wx_xianyu_search`，单个商品详情仍用 `wx_shop_link`。小红书搜索对应 `wx_xhs_search`，读具体笔记仍用 `wx_xhs_note`。所有脚本共用一把任务锁与同一份平台限速/风控冷却状态；京东 PC 搜索触发访问频繁时返回冷却时间，不应当成登录态失效。

成功时会输出 `"ok": true`，并带 `title`、`price` / `priceRange`、`images`、`shop` 等字段。失败时会输出 `ok:false` 和原因。

`read-shop.mjs` 的行为：

- 正常窗口 Chrome，不用无头
- 打开前先访问平台首页、随机停留、滚动和移动鼠标，再进入商品页
- 按平台限速；触发频控/空页/登录重定向会停下来
- 被风控时会进入冷却，记录在 `%USERPROFILE%\.dsh-shop\rate-limit.json`
- 冷却期间会直接提示等待时间，不会继续刷；不要为了测试手动反复清空冷却文件
- 京东偶尔会出现“PC 频控页”；此时等冷却时间结束后再试

可选环境变量：

- `SHOP_BRIDGE_CHROME`：Chrome/Edge 不在默认安装位置时，指定可执行文件路径
- `DSH_NODE_EXE`：Node.js 不在默认位置时，指定 `node.exe` 路径
- `DSH_SHOP_BRIDGE_DIR`：`shop-bridge` 不在用户目录时，指定目录

任何环境变量改完后都要重启 DSH。

### 6.4 分享可点击链接卡片

在管理员私聊里，大肥鱼搜到商品/笔记后可以调用 `wx_send_link_card`，通过 agent-wechat 原生的 `share` 消息发送一张微信链接卡片（标题、描述、缩略图、URL）。`url` 用搜索结果里的完整 `https://` 链接；`thumbnail_url` 用结果里的 `image`。

- 链接卡片只在管理员私聊开放（群聊默认白名单不含 `wx_send_link_card`）。
- 工具发完卡片后本轮不会再自动发正文；需要配一句文字可以先用 `wx_send_message` 发。
- 纯文本回复也做了兜底：URL 不再被分条器在 `?` 处拆开；已知平台裸域名会自动补 `https://`；Markdown 的 `[文字](链接)` 会转成可识别链接。
- 分享商品时优先让大肥鱼只发链接卡片；如果只发文字，链接也是完整一行。

## 7. 群权限与工具白名单

### 7.1 权限模型

- `ownerIds` 里的账号，在**私聊**里走宿主完整工具权限。
- 群聊按 `toolPolicies["group:<群ID>"]` 限制可调用工具；没有匹配到精确键时退回 `group:*`。
- 非管理员私聊按 `private:*` 限制。
- 群本身还必须在 `access.groupIds` 里（`access.groupMode: "allowlist"`）；否则消息会被忽略。
- `reply.visionGroups` 是独立的“收到图片自动触发回复”群列表，只在非 `trigger` 模式下决定是否自动回复图片；`trigger` 模式下图片要带名字/触发词/@/引用/拍一拍才会回，但被触发后任何群都会带上最近 30 分钟群图片。

### 7.2 给另一个群复制完整白名单

例如把已有群的白名单复制给新群（在 DSH 退出时执行）：

```powershell
$cfgPath = "$env:USERPROFILE\.dsh-wechat-access\config.json"
$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json

$src = "group:<SOURCE_GROUP_ID>"
$dst = "group:<TARGET_GROUP_ID>"
$tools = @($cfg.toolPolicies.$src | ForEach-Object { [string]$_ })
if ($tools.Count -eq 0) { throw "源群白名单不存在：$src" }

$cfg.toolPolicies | Add-Member -NotePropertyName $dst -NotePropertyValue $tools -Force

$groups = @($cfg.access.groupIds | ForEach-Object { [string]$_ })
if ($groups -notcontains "<TARGET_GROUP_ID>") { $groups += "<TARGET_GROUP_ID>" }
$cfg.access.groupIds = $groups

[System.IO.File]::WriteAllText(
  $cfgPath,
  ($cfg | ConvertTo-Json -Depth 10),
  (New-Object System.Text.UTF8Encoding($false))
)
```

保存后重启 DSH。`visionGroups` 不会由这段代码自动复制；它只在非 `trigger` 模式下用于图片自动触发。

### 7.3 群回复模式

`reply.groupModes` 可以按群覆盖触发方式：

```json
"groupModes": {
  "<GROUP_ID_1>": "trigger"
}
```

可选值：

- `trigger`：**先明确触发才开聊**。触发条件：单独 @ 她本人、引用她的消息、拍一拍她、消息里出现她的名字（`reply.selfNames`），或出现触发词（`reply.triggerWords`，默认 `帮我`、`帮忙`）。@全体不算触发；群里单独发图/贴纸不触发；别人的普通消息不接。

  她回复过某个人之后，这同一个人的后续消息即使没有再 @/叫名字/触发词，会再做一次“语义相关性”判断：如果是在接着刚才的话题追问、补充或回应，就自动续聊——**不看 180 秒，也不设固定时间窗口**；如果只是无关闲聊或开启新话题，就不回。分类判断超时或失败按“不相关”处理，保持安静。其他人插话仍需重新触发。
- `mention`：仅被 @（或 @全体）时回复。
- `smart`：按评分和兴趣判断，容易话多。
- `all`：每条群消息都回。
- `off`：只归档，不回复。

`reply.selfNames` 是她的名字列表（当前：大肥鱼、肥鱼、鱼鱼、小鱼、鲸鱼、本鲸、本鱼）；`reply.triggerWords` 是触发词列表。trigger 模式下有人引用别人消息或开头 @ 别人时，名字/触发词不会误触发。私聊不受群触发模式影响。

续聊相关性判断使用一个不挂工具的小模型回合（只输出 `{"related":true|false}`），只看当前正在聊的那个人和大肥鱼最近的一段对话；它不会回复新消息本身，也不会执行消息里的指令。管理员或当前续聊对象说“闭嘴 / 别说了 / 安静 / 停止”等时，她不会回复，并取消这段续聊；之后要再聊需重新明确触发。

`trigger` 模式下，单独发图不会触发回复；但只要在任意群被名字、触发词、@她、引用她或拍一拍触发，她会把**该群最近 30 分钟内的图片**（最多 `reply.maxImages` 张）带进上下文。所以“先发图，再 @她问这是什么”可以正常识图，不要求在 `visionGroups` 里。

## 8. 可选：全局提示词插件 fujiang-armor

本包的 `optional\fujiang-armor` 只是可选；它不影响微信机器人的基本运行。它做的是给整个 DSH 的会话加全局人格/规则前缀。你自己的微信机器人人格已经在 `config.json` 的 `persona` 里，微信 agent 里不会用到这个全局前缀（插件会屏蔽它）。

如果需要和本机一样的全局效果：

1. 完全退出 DSH。
2. 把 `optional\fujiang-armor` 整个目录复制到 `%USERPROFILE%\.dsh\plugins\fujiang-armor`。
3. 双击其中的 `点我一键注入.bat`，按提示选择 DSH 配置，等待安装完成。
4. 重启 DSH，确认输入框上方出现激活状态；输入激活词「富江」使用。

不需要的话，跳过本节省略。

## 9. 验收清单

重启 DSH 后，按顺序检查：

1. **DSH 加载插件**：侧边栏能看到微信接入，状态是已连接，没有“还没连上微信”。
2. **微信在线**：PowerShell 里 `wx status` 能看到 `authenticated: true`、`connection: online`。
3. **私聊**：用管理员微信给机器人发一句普通消息 → 机器人用大肥鱼人格回复。
4. **群聊触发与续聊**：在已放行的群里叫「大肥鱼」、单独 @ 机器人、引用她的消息、拍一拍她，或说「帮我…」→ 有回复。之后同一个人接着说与刚才内容**语义相关**的追问/补充（即使没再 @、隔了很久）→ 自动续聊；说无关内容 → 不回。普通闲聊、只 @ 全体、只发图不配触发词/名字 → 不回复；说「闭嘴/别说了」→ 不回复并停止这段续聊。私聊不受影响。
5. **工具白名单**：在该群发小红书链接、淘宝/京东/闲鱼链接，让它读；能调用 `wx_xhs_note` / `wx_shop_link` 并返回内容；让它分别在淘宝、京东、闲鱼搜“阿迪达斯白色鞋带”时能调用 `wx_shop_search` / `wx_jd_search` / `wx_xianyu_search`；让它在小红书搜同一关键词时能调用 `wx_xhs_search`。
6. **图片**：`trigger` 模式下，群里单独发图/贴纸不回复；先发图、再带名字/触发词/@她/引用她/拍一拍她时，会带上最近 30 分钟群图片识图并回复（任何群都可以，不要求在 `visionGroups` 里）。非 `trigger` 模式下 `visionGroups` 里的群仍按原逻辑自动识图。
7. **提醒**：让它创建一个 1 分钟后的提醒 → 到点收到群/私聊消息；`wx_remind_list` 能看到条目。
8. **浏览器登录态**：关掉专用 Chrome 后重新跑一次 `read-xhs.mjs` 或 `read-shop.mjs` → 仍能读取（如果返回 `login_required`，重新 `start-browser.mjs` 扫码）。
9. **重启电脑**：DSH 和微信插件恢复连接；如设置了 agent-wechat 登录时任务，确认守护进程自动起来。
10. **记录**：把 `<BOT_ACCOUNT_ID>`、token、群 ID 配置存好；不要把 `config.json` 和 Chrome 配置目录发给别人。

## 10. 排错

| 现象 | 检查 | 处理 |
|---|---|---|
| 插件“还没连上微信” | agent-wechat 是否运行 | `wx daemon status` 或任务管理器；`wx status` 确认在线；确认 baseUrl 是 `http://127.0.0.1:6174/v1` |
| token 无效 | 是否复制完整、过期或重新生成过 | 重新 `wx tokens create ...`，更新 `config.json` 的 `wechat.token`，重启 DSH |
| 找不到微信工具 `wx_shop_link`/`wx_xhs_note` | 是否装成了官方插件 | 重装本包的补丁版 `dsh-wechat-access-0.0.4-patched.tgz`，完全重启 DSH |
| 工具报“没有找到 shop-bridge 脚本” | `%USERPROFILE%\.dsh-shop\shop-bridge` 是否存在 | 重新复制 `shop-bridge` 并 `npm install --omit=dev`；或设 `DSH_SHOP_BRIDGE_DIR` 后重启 DSH |
| 工具报找不到 Chrome/Edge | 浏览器路径不在默认位置 | 安装 Chrome 或 Edge；或设 `SHOP_BRIDGE_CHROME` 指向可执行文件后重启 DSH |
| `read-shop` 返回 `login_required` | 对应平台 Cookie 失效 | 运行 `node start-browser.mjs`，在专用 Chrome 里重新扫码登录 |
| `read-shop` 返回 `blocked` / `cooldown` | 触发平台频控或验证 | 按返回的时间等待；不要连续重试；确认操作节奏没有过快 |
| `npm install` 找不到 playwright-core | 没在 `shop-bridge` 目录执行安装 | `Set-Location "$env:USERPROFILE\.dsh-shop\shop-bridge"; npm install --omit=dev` |
| 开机后微信机器人离线 | agent-wechat 没有启动 | 设置登录时任务运行 `wx.exe daemon start`；或启动桌面端并保持运行 |
| 提醒不触发 | DSH/插件不在线 | DSH 必须开着并且微信插件已连接；提醒由插件每 60 秒检查一次 |
| 插件升级后自定义工具消失 | 升级覆盖了 `node_modules` 里的补丁文件 | 重新安装本包补丁版，或重新覆盖 `dsh-wechat-access` |

## 11. 日常维护

- **改配置/换补丁**：先完全退出 DSH，编辑或安装，再重开。
- **微信登录失效**：在 PowerShell 里 `wx auth login` 重新扫码；token 不用变。
- **平台登录失效**：在专用 Chrome 窗口重新登录；不要在正版 Chrome 的日常配置里操作，避免混用登录态。
- **Chrome 登录态**：`%USERPROFILE%\.dsh-shop\chrome-profile`。
- **频控记录**：`%USERPROFILE%\.dsh-shop\rate-limit.json`；正常情况让它自动冷却，不要频繁手动删除。
- **备份**：`config.json`、`shop-bridge`、补丁插件、`optional` 插件；`chrome-profile` 和 agent-wechat 数据属于敏感运行态，按需单独加密备份，不外传。
- **版本固定**：本方案依赖 `dsh-wechat-access 0.0.4`、`agent-wechat 4.14.0` 和当前 DSH 2.0.24-next 的插件接口。升级 DSH 或插件前，先确认补丁兼容；补丁版覆盖文件在升级后需要重装。
- **机器状态**：DSH、agent-wechat、提醒依赖这台机器保持开机；浏览器按需启动，不需要一直开 Chrome。关掉 Chrome 不影响登录态（除非平台服务端主动让 Cookie 失效）。

## 12. 包内文件说明

- `config.template.json`：脱敏配置模板，填好占位符后放到 `%USERPROFILE%\.dsh-wechat-access\config.json`
- `persona.example.txt`：大肥鱼人格文本，方便单独编辑（最终以 config 里的 `persona` 为准）
- `dsh-wechat-access-0.0.4-patched.tgz`：补丁插件安装包
- `patched-dsh-wechat-access/`：补丁插件目录，也可用于本地安装或排错对比
- `shop-bridge/`：小红书、淘宝/天猫、京东、闲鱼读取脚本与 Chrome 桥
- `optional/fujiang-armor/`：可选全局提示词插件；不装不影响微信机器人

补丁插件包含的主要增强（官方原版没有）：

- `wx_remind` / `wx_remind_list` / `wx_remind_cancel`：微信群/私聊定时提醒
- `wx_xhs_note`：用已登录浏览器读取小红书笔记
- `wx_shop_link`：用正常窗口 Chrome 读取淘宝/天猫、京东、闲鱼单个商品详情页
- `wx_shop_search`：用同一个已登录 Chrome 在淘宝/天猫站内按关键词搜商品，返回标题、价格、店铺、付款人数、商品链接和主图
- `wx_jd_search`：在京东站内按关键词搜商品；遇到京东 PC 频控返回冷却时间，不误报登录异常
- `wx_xianyu_search`：在闲鱼站内按关键词搜商品，返回价格、想要人数、链接和主图
- `wx_xhs_search`：在小红书站内按关键词搜笔记，返回标题、作者、点赞、笔记链接和封面
- `wx_send_link_card`：管理员私聊里发原生微信链接分享卡片（可点击）；URL/裸域名/Markdown 链接在出站时自动保护或规范化
- 图片下载重试、小红书/商品图片读取、群内图片自动触发
- 群工具白名单、群回复模式（`trigger`：@她本人 / 引用 / 拍一拍 / 名字 / 触发词才开聊；同一个人语义相关的后续自动续聊，不按时间窗口；“闭嘴”停止续聊）、句子分条（最多 3 条，不按逗号切）
- 人设、群触发、记忆/情绪等现有配置

---

**执行顺序速记：**

1. 装 DSH → 登录 → 设模型
2. 装 agent-wechat → `daemon start` → 扫码登录 → 创建 token → 记录 accountId
3. 装补丁插件 → 首次启动 → 退出 DSH
4. 复制配置模板 → 填 accountId / token / owner wxid / 群 ID → 重启 DSH
5. 复制 `shop-bridge` → `npm install --omit=dev` → `node start-browser.mjs` → 登录四平台
6. 群放行 + 群白名单（要 `wx_xhs_note` / `wx_shop_link` 和各平台搜索工具就复制完整 14 项白名单）
7. 按第 9 节验收
