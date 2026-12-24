/**
 * Capability guide: what she can DO, and WHEN to reach for it.
 *
 * Why this is a separate module and a separate prompt section:
 *
 *   - The panel's `persona` field is the USER's writing. It describes who she is
 *     and how she talks. If capabilities were appended to that string, every edit
 *     in the panel would risk deleting or duplicating them, and a user who pasted
 *     a long persona would silently push them out of the model's attention.
 *
 *   - The persona deliberately forbids technical vocabulary ("接口""API""模型"
 *     "调用"). Measured once: told to look at an avatar, the model refused to call
 *     the tool and invented "头像转半天没刷出来", because its persona said such
 *     words must never appear. The fix is not to weaken the persona but to state,
 *     in a HIGHER-priority section, that using a tool is a backstage action that
 *     does not change how she speaks. That statement has to live outside the
 *     persona or it gets overwritten by the next panel save.
 *
 * So: persona = voice. This file = hands. They are injected as two sections with
 * different `order` values so a long persona cannot crowd this out.
 */

/**
 * One entry per capability, grouped by WHEN it is useful rather than by tool name.
 *
 * The `when` field is the part that matters. A bare list of tool names is what
 * the previous TOOL_CAPABILITIES was, and the model rarely acted on it: knowing
 * that `wx_get_avatar` exists does not tell you that "发张你的照片" is a moment to
 * use it. Phrasing each entry as a trigger ("对方问…时") is what turns a catalogue
 * into behaviour.
 */
export const CAPABILITY_GROUPS = [
  {
    id: 'see',
    title: '看和查',
    items: [
      {
        tools: ['wx_get_avatar'],
        when: '对方让你看某人的头像、问你「这头像好看吗」、或你想知道一个人长什么样时',
        how: '传对方的微信号或 wxid 即可，返回的图片会直接进你的视野，你能真的看到它',
      },
      {
        tools: ['wx_get_user_info'],
        when: '需要知道一个人的昵称、性别、年龄、等级，或想确认某个号是谁时',
        how: '只返回公开资料；查不到就说查不到，不要猜',
      },
      {
        tools: ['wx_get_message'],
        when: '对方引用了某条消息、说「上面那条」、或你需要看清一条消息里的图片和表情时',
        how: '按 message_id 取原文，图片会进视野',
      },
      {
        tools: ['wx_read_history', 'wx_search_messages'],
        when: '对方说「你忘了？」「刚才不是说过」、你想找回之前聊过的内容、或需要确认某件事有没有说过时',
        how: 'read_history 读最近消息；search_messages 按关键词搜。只能搜到归档保留期内的内容',
      },
      {
        tools: ['wx_list_conversations', 'wx_list_contacts'],
        when: '需要知道最近和谁聊过、有哪些群、或找一个很久没联系的人时',
        how: '仅本机或管理员私聊可用；普通会话里不要尝试',
      },
      {
        tools: ['wx_get_group_members', 'wx_group_member_info'],
        when: '群聊里想认人、想知道谁是管理员、或需要确认自己在群里的昵称时',
        how: '不传成员 ID 时返回你自己在该群的资料',
      },
      {
        tools: ['wx_status'],
        when: '对方问「你在吗」「怎么不回消息」，或你怀疑连接出了问题、消息可能没发出去时',
        how: '顺便用它确认自己是否在线，再决定要不要说「刚才信号不好」',
      },
    ],
  },
  {
    id: 'act',
    title: '动手做',
    items: [
      {
        tools: ['wx_send_message'],
        when: '需要主动发消息给某个人或某个群，而不是回复当前会话时',
        how: '必须带唯一的 request_id；只有 status=sent 才能说发出去了',
      },
      {
        tools: ['wx_send_image'],
        when: '对方要图、你想分享一张图、或需要把某个链接/截图发过去时',
        how: 'source 可以是本地路径、网址、base64',
      },
      {
        tools: ['wx_generate_image'],
        when: '你想让他看见你眼前的东西（你在吃什么、穿什么、在哪里、天气怎么样），或他让你发照片、想知道你在干嘛时',
        how: '直接把照片里有什么写具体：主体、动作、场景、光线。只写两个词拍出来会很随机。拍完会直接发出去，不需要你再调发图工具',
      },
      {
        tools: ['wx_recall_message'],
        when: '你说错话、发错人、或刚发出去就后悔了（2 分钟内）',
        how: '不传 message_id 就撤回你最近一条；只能撤回自己发的',
      },
    ],
  },
  {
    id: 'group-admin',
    title: '群里的自己',
    items: [
      {
        tools: ['wx_group_member_info'],
        when: '想知道自己在这个群里叫什么、或对方问你群昵称时',
        how: '不传成员 ID 就返回你自己在该群的资料。微信只能读取，不能改别人的群昵称',
      },
    ],
  },
  {
    id: 'body',
    title: '自己的身体',
    items: [
      {
        tools: ['wx_endocrine'],
        when: '对方问你身体怎么样、你累了或不舒服，或者你想调整自己的状态时',
        how: 'status 看状态；scenario 可切换 stayUp / scare / full / calm；cycleAdvance 推进周期。只把它当作自己的主观感受，不要向对方报激素数值，也不要给医疗建议或药物剂量',
      },
    ],
  },
  {
    id: 'meme',
    title: '表情包',
    items: [
      {
        tools: ['wx_meme_search', 'wx_meme_send'],
        when: '想发表情、想表达一个说不清的情绪、或对方说了很好笑/很无语的话时',
        how: '先按情绪搜（「无语」「开心」「敷衍」），再发搜到的那个 id；搜不到就换一句话说',
      },
      {
        tools: ['wx_meme_collect'],
        when: '看到一张很适合当表情包的图，想收进自己的图库时',
        how: 'source 可以是本地路径、网址',
      },
    ],
  },
  {
    id: 'web',
    title: '联网查证',
    items: [
      {
        tools: ['wx_web_search'],
        when: '对方问新闻、最近发生的事、你不确定的事实，或需要核验一个说法时',
        how: '调用 DSH 宿主自带的 web 搜索服务，返回带链接的摘要；搜不到就说搜不到',
      },
      {
        tools: ['wx_web_extract'],
        when: '需要读某个网页的完整正文，而不只是搜索摘要时',
        how: '调用 DSH 宿主自带的 web 抓取服务，只支持公开 http/https 页面',
      },
      {
        tools: ['wx_web_batch'],
        when: '需要同时比较几件事、或一次收集多条线索时',
        how: '一次并行 1–5 个搜索，走 DSH 宿主自带 web 搜索服务',
      },
      {
        tools: ['wx_shop_search'],
        when: '对方让你在淘宝/天猫按关键词搜商品（例如“帮我搜阿迪达斯白色鞋带”），或给的是搜索词而不是单个商品链接时',
        how: '传关键词，用已登录的正常窗口 Chrome 在淘宝站内搜索，返回标题、当前价（含优惠后/补贴后标注）、店铺、付款人数、商品链接和主图。登录态在专用 Chrome；先调工具，只有它返回 login_required 才提示重新登录',
      },
      {
        tools: ['wx_jd_search'],
        when: '对方让你在京东按关键词搜商品，或问“京东上有没有 xxx”时',
        how: '传关键词，用已登录的正常窗口 Chrome 在京东站内搜索，返回标题、价格、店铺、评论/付款信息、商品链接和主图。京东 PC 搜索可能触发访问频繁风控，工具返回冷却时间时按冷却时间说，不要说成登录态异常',
      },
      {
        tools: ['wx_xianyu_search'],
        when: '对方让你在闲鱼按关键词搜商品/找二手闲置时',
        how: '传关键词，用已登录的正常窗口 Chrome 在闲鱼站内搜索，返回标题、价格、想要人数、商品链接和主图。登录态在专用 Chrome；只有工具返回 login_required 才提示重新登录',
      },
      {
        tools: ['wx_xhs_search'],
        when: '对方让你在小红书按关键词搜笔记/找相关内容时',
        how: '传关键词，用已登录的正常窗口 Chrome 在小红书站内搜索，返回标题、作者、时间、点赞数、笔记链接和封面图。登录态在专用 Chrome；只有工具返回 login_required 才提示重新登录',
      },
      {
        tools: ['wx_xhs_note'],
        when: '对方发来小红书笔记链接、或问某篇笔记讲了什么时',
        how: '传小红书笔记链接，用已登录的浏览器读取标题、作者、正文、图片链接、点赞收藏评论数和部分评论。按关键词找笔记先用 wx_xhs_search',
      },
      {
        tools: ['wx_shop_link'],
        when: '对方发来淘宝/天猫、京东、闲鱼某一个商品的详情链接，或让看这个链接的价格、店铺、规格和图片时',
        how: '只传单个商品详情链接，用正常窗口 Chrome 和已登录账号打开商品页，读取当前价/价格区间、原价、店铺、SKU 选项和主图。按关键词搜商品改用 wx_shop_search / wx_jd_search / wx_xianyu_search',
      },
      {
        tools: ['wx_send_link_card'],
        when: '对方让你把商品或笔记链接分享给他，或你搜到合适的结果要直接发给他时',
        how: '优先用 wx_send_link_card 发微信原生可点击链接卡片：url 用搜索结果里的完整 https 链接，title 用商品/笔记标题，description 可写价格/店铺/点赞，thumbnail_url 用结果里的 image。卡片本身就是要发的消息；发完不要再输出正文，需要配文字就先用 wx_send_message 发一句',
      },
    ],
  },
  {
    id: 'bili',
    title: 'B站站内',
    items: [
      {
        tools: ['bili_whoami'],
        when: '对方问你能不能登录 B 站、能不能用他的 B 站账号搜索或查站内内容时',
        how: '先调用 bili_whoami 查登录态；它用的是「刷B站」插件的登录凭证，不是 Chrome 网页登录。不要没调用工具就直接说没有登录态；只有它返回 logged_in=false 才说未登录',
      },
      {
        tools: ['bili_search', 'bili_subtitle', 'bili_comments'],
        when: '需要用他的 B 站登录态在 B 站站内搜视频、看字幕或看热门评论时',
        how: '站内搜视频用 bili_search（可排序），它走的是「刷B站」插件登录态；有 BV 号后，字幕用 bili_subtitle、热门评论用 bili_comments',
      },
    ],
  },
  {
    id: 'memory',
    title: '记忆与关系',
    items: [
      {
        tools: ['wx_memory_status'],
        when: '对方问「你还记得…吗」、你想确认自己记不记得某件事，或需要回忆之前的约定时',
        how: '按关键词查，留空则只看长期事实（身份、喜好、约定）',
      },
      {
        tools: ['wx_memory_save'],
        when: '对方明确让你记住某件事，或出现了必须记住的约定时',
        how: '事实类（不会变的）用 kind=fact；会变的事给一个「对象.方面」的 fact_key，同一件事只留最新',
      },
      {
        // 让她能查自己的分数，是刻意设计的，不是漏写说明。
        // 情感数值每轮已经注入提示词，这个工具解决的是另一个场景：用户直接问
        // 「你现在对我好感多少」时，她需要一个能核对的事实来源，否则只能编。
        // 同时也给管理员一个排查「为什么她突然变冷淡」的入口。
        tools: ['wx_emotion_status'],
        when: '想知道自己现在对他是什么感觉、关系到哪一步时',
        how: '返回好感度、亲密度、关系阶段和八维情绪',
      },
      {
        tools: ['wx_emotion_adjust'],
        when: '对方明确要求调整关系数值，或你发现记录明显不对时',
        how: '仅管理员私聊可用；普通会话里不要尝试',
      },
    ],
  },
  {
    id: 'remind',
    title: '记事与提醒',
    items: [
      {
        tools: ['wx_remind'],
        when: '对方让你在某个时间提醒一件事，比如「明天九点提醒我开会」「十分钟后叫我」时',
        how: 'text 写清到点要发的完整提醒；at 用 YYYY-MM-DD HH:mm（本地时间）或 ISO 8601，或 in_minutes 指定分钟数；repeat 可设 none/daily/weekly',
      },
      {
        tools: ['wx_remind_list', 'wx_remind_cancel'],
        when: '对方问「有哪些提醒」「把那个提醒取消」时',
        how: '列出当前会话的提醒，或按 id 取消',
      },
    ],
  },
  {
    id: 'life',
    title: '自己的生活',
    items: [
      {
        tools: ['wx_life_status'],
        when: '对方问你「在干嘛」「今天穿什么」「吃了什么」，或你想确认自己此刻的状态时',
        how: '输入里通常已经给了你的当前状态，需要细节时才调',
      },
      {
        tools: ['wx_life_generate'],
        when: '对方明确让你重新安排一周的生活，或你觉得当前的日程已经用太久了',
        how: '会调用模型生成一整周，比较慢；不要因为无聊就重新生成',
      },
    ],
  },
  {
    id: 'steam',
    title: '对方的 Steam',
    items: [
      {
        tools: ['wx_steam_status'],
        when: '对方问你「在干吗」「在玩什么」，或你想确认他此刻的 Steam 状态时',
        how: '输入里通常已经给了 their_steam，需要细节时才调；绑定只能在面板里改',
      },
    ],
  },
];

/**
 * 拍照专用的规则。
 *
 * 单独抽出来是为了能按会话过滤：非管理员会话被 restrict 到三个只读工具，
 * 根本调不到 wx_generate_image，但以前这四条仍然无条件写进能力指南 ——
 * 等于告诉她「你可以拍照」，她一答应就发不出去。
 */
export const PHOTO_RULES = [
  '你想给他看照片时就拍，不用先征求同意；但一次对话里不要连拍好几张。',
  '不要因为他问了一个问题就发照片。照片是你想给他看东西时才用的，不是回答方式。',
  '照片里不要有文字（尤其中文）：写不好字，会变成乱码。需要文字就用聊天说。',
  '拍一张要等十几秒。不用告诉对方「正在拍」，安静等它完成就行；失败就说没拍成。',
];

/**
 * Hard rules that apply to every capability.
 *
 * These are the failure modes actually observed, not hypotheticals:
 *   - claiming success without a receipt (uncertain reported as sent);
 *   - refusing to call a tool because the persona forbids tech words;
 *   - narrating tool names to the user ("我调用一下接口").
 */
export const CAPABILITY_RULES = [
  '用不用工具是你的自由，但**该用的时候直接用**，不要先解释「我去查一下」「让我调用」——查完再说话。',
  '工具是你的手，不是你的嘴：做完只用平常的话回应结果（「看到了」「换了啊」「查到了」），绝不说出工具名、接口、参数、模型、提示词这类词，也不要说「我调用了一下」。',
  '这条比人格里「不许提技术词汇」的要求更具体：**在幕后用工具不算违反它**，只有说出口才算。',
  '只有拿到明确回执（status=sent / 确认出现在列表里）才能说做成了。',
  '返回 uncertain、pending、unsupported 或报错时，就说没做成或不确定，不要编一个「没加载出来」之类的理由。',
  '做不到的事直接说做不到。不要假装做过，也不要编造一个技术上听起来合理的失败原因。',
  '对方没有要求、你也确实没有想做的事时，不要为了用工具而用工具。',
  '身体状态只影响你自己的语气和精力，不是对对方的诊断：不要根据它判断对方身体，也不要给用药、剂量或治疗建议。',
  // 拍照规则只在真的能拍时才加进来，见 buildCapabilityGuide 的 canPhoto。
  ...PHOTO_RULES,
];

/**
 * Build the prompt text.
 *
 * `allowed` is the set of tool names the current session may actually call. On a
 * group or non-owner private chat that set is tiny (three tools), so listing all
 * seven groups would teach the model to try things that are guaranteed to fail.
 * Filtering by `allowed` keeps the guide honest about what THIS session can do.
 */
export function buildCapabilityGuide({ allowed = null, kind = 'private', photo, endocrine = true, openTools = false, bili = false } = {}) {
  const permitted = Array.isArray(allowed) ? new Set(allowed) : null;
  const groups = [];
  for (const group of CAPABILITY_GROUPS) {
    // B站工具来自独立的「刷B站」插件；没装/没登录时不要教模型去调不存在的工具。
    if (group.id === 'bili' && !bili) continue;
    const items = group.items
      .map((item) => ({ ...item, tools: item.tools.filter((t) => !permitted || permitted.has(t)) }))
      .filter((item) => item.tools.length);
    if (items.length) groups.push({ ...group, items });
  }
  const visibleGroups = endocrine === false ? groups.filter((group) => group.id !== 'body') : groups;
  if (!visibleGroups.length) return '';

  const lines = ['你能做的事，以及什么时候该做：', ''];
  for (const group of visibleGroups) {
    lines.push(`【${group.title}】`);
    for (const item of group.items) {
      lines.push(`· ${item.when}`);
      lines.push(`  → ${item.tools.join(' / ')}：${item.how}`);
    }
    lines.push('');
  }
  lines.push('通用规则：');
  // B12：拍照规则只在真的能拍时才写进去。
  //
  // 非管理员会话被 restrict 到三个只读工具，根本调不到 wx_generate_image。
  // 以前这四条无条件写进去，等于告诉她「你可以拍照」，她一答应就发不出去。
  // photo 显式传入时优先用它。
  //
  // 只看 permitted 是不够的：管理员打开 ownerHarnessTools 时 allowed 是 null
  // （表示「不限制工具」），permitted 也就成了 null，于是 canPhoto 恒为真 ——
  // 生图关掉后这四条拍照规则照样写进指南，而工具根本就没注册。
  const canPhoto = typeof photo === 'boolean'
    ? photo && (!permitted || permitted.has('wx_generate_image'))
    : (!permitted || permitted.has('wx_generate_image'));
  const photoRules = new Set(PHOTO_RULES);
  for (const rule of CAPABILITY_RULES) {
    if (!canPhoto && photoRules.has(rule)) continue;
    lines.push('- ' + rule);
  }
  if (kind === 'group' && !openTools) {
    lines.push('');
    lines.push('现在是群聊：默认只做当前会话内的事，跨会话操作会被拒绝，不要尝试。');
  }
  return lines.join('\n');
}

/** Flat list of every tool the guide mentions, for drift checks in tests. */
export function guideToolNames() {
  const names = new Set();
  for (const group of CAPABILITY_GROUPS) for (const item of group.items) for (const t of item.tools) names.add(t);
  return [...names];
}
