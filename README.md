# wechat-bot-deploy

DSH + agent-wechat 微信机器人部署包（脱敏版）。

## 直接下载

最新发布包：

https://github.com/kkyying101/wechat-bot-deploy/releases/latest/download/wechat-bot-deploy.zip

仓库：

https://github.com/kkyying101/wechat-bot-deploy

## 给另一端 DeepSeek 的指令

请下载上面的 ZIP，解压后阅读 `wechat-bot/MANUAL.md`，按手册在这台 Windows 上部署 DSH + agent-wechat 微信机器人。不要把真实的账号、密码、token、Cookie 或群 ID 写进仓库；按手册使用脱敏模板并重新扫码登录。

## 包内容

- `wechat-bot/MANUAL.md`：完整执行手册
- `wechat-bot/config.template.json`：带占位符的配置模板
- `wechat-bot/dsh-wechat-access-0.0.4-patched.tgz`：补丁插件安装包
- `wechat-bot/patched-dsh-wechat-access/`：补丁插件源码目录
- `wechat-bot/shop-bridge/`：小红书、淘宝/天猫、京东、闲鱼浏览器读取脚本
- `wechat-bot/optional/fujiang-armor/`：可选全局提示词插件
- `wechat-bot/persona.example.txt`：人格示例文本
- `wechat-bot-deploy.zip`：与 Release 附件一致的压缩包

## 说明

- 不包含真实账号、token、Cookie、浏览器配置、agent-wechat 数据或本机路径。
- 配置模板中的 `<BOT_ACCOUNT_ID>`、`<AGENT_WECHAT_TOKEN>`、`<OWNER_WXID>`、`<GROUP_ID_1>` 需要在新电脑上填写。
- 可选目录 `optional/fujiang-armor` 不影响微信机器人基本运行，不需要可以跳过。
- 版本基线：DSH 2.0.24-next、dsh-wechat-access 0.0.4（补丁版）、agent-wechat 4.14.0、Node.js 24。

## 变更

- v1.0.1：群工具白名单改用 DSH 自带的 `web_search` / `web_fetch`，不再依赖 Anysearch 匿名额度。
- v1.0.2：修复微信 agent 拿不到宿主工具的问题：wx_web_search / wx_web_extract / wx_web_batch 改为直接调用 DSH 宿主的 ctx.web 服务，不再走 Anysearch。
- v1.0.3：管理员私聊的能力提示中加入 B 站站内工具（bili_whoami / bili_search 等）的使用指引；只有当前 agent 实际拥有这些工具时才出现，群聊需手动放行 bili_*。
- v1.0.4：新增 wx_shop_search（淘宝/天猫站内按关键词搜索），复用已登录 Chrome，返回标题、价格、店铺、付款人数、链接和主图；wx_shop_link 只读单个商品详情，误传搜索/列表链接会提示改用 wx_shop_search。
- v1.0.5：补齐平台搜索：wx_jd_search、wx_xianyu_search、wx_xhs_search（沿用已登录 Chrome），并强化能力提示——各平台先调用对应搜索工具，只有工具明确返回 login_required 才提示重新登录，京东 PC 风控返回冷却时间而非登录异常。
- v1.0.6：新增 wx_send_link_card 原生微信链接卡片（管理员私聊）；修复出站分条把 URL 在 ? 处拆开的问题，裸域名自动补 https://，Markdown 链接转纯链接。
- v1.0.7：新增群聊 trigger 模式（无明确触发不回复）：单独 @ 她本人、引用她的消息、拍一拍她、叫她名字、出现触发词才回；@全体、单独发图、别人接话都不触发。新支持拍一拍归一化，配置新增 reply.triggerWords，并接入设置面板。
- v1.0.8：群聊 trigger 模式的续聊改为语义相关性判断（不再用 180 秒窗口）：先明确触发开聊，之后同一个人与刚聊内容的语义相关追问/补充/回应自动续聊，不限时；不相关就沉默。新增“闭嘴/别说了/停止”等停止指令（不回复并取消续聊）；链接卡片等工具发送也会更新续聊对象。
- v1.0.9：修复 trigger 模式下群图片看不到：触发回复时任何群都会带上最近 30 分钟群图片（最多 reply.maxImages 张），不再要求在 visionGroups 里；单独发图仍然不会自动触发回复。适用于“先发图、再 @她问这是什么”的场景。
