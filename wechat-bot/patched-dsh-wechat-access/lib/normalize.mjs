/**
 * 微信消息 → 内部统一结构。
 *
 * 对应 dsh-qq-access 里 `lib/onebot.mjs` 的 `normalizeEvent()`。内部结构
 * 保持不变（kind / peerId / senderId / text / images / replyId ...），
 * 这样 runtime.accept() 及其下游（闸门、归档、记忆、内分泌）全部不用改。
 *
 * 微信消息类型（实测）：
 *   1     文本
 *   3     图片（但 lastMessage 里第 10 个是 sticker，靠 media 判别）
 *   34    语音
 *   43    视频
 *   47    表情（sticker）
 *   49    卡片 / 链接 / 文件 / 引用回复（appMessageType 细分）
 *   10000 系统提示，必须丢弃
 */

import { assert } from './util.mjs';
import { isGroupId, peerId as toPeerId } from './util.mjs';

const TEXT = 1, IMAGE = 3, VOICE = 34, VIDEO = 43, STICKER = 47, APP = 49, SYSTEM = 10000;

/** 这些类型的 body 不是「人说的话」，不该进正文。 */
const NON_TEXT_BODY = new Set([IMAGE, VOICE, VIDEO, STICKER, APP, SYSTEM]);

/** 媒体类型占位符：和 QQ 版本保持一致，下游归档/提示词都按这个读。 */
export const MEDIA_PLACEHOLDER = {
  [IMAGE]: '[图片]',
  [VOICE]: '[语音]',
  [VIDEO]: '[视频]',
  [STICKER]: '[表情]',
  [APP]: '[卡片]',
};

/**
 * 从消息的 media 数组里挑出可下载的图片。
 *
 * agent-wechat 的 media item 形如：
 *   { kind: "image", assetId, ... }  —— 实际字段随版本变化，这里做宽松取值。
 * 真正的字节要再走 mediaContentStream / GET media 接口，所以这里只留坐标。
 */
function extractImages(message) {
  // 消息本体的 media 数组实测是空的（资源要单独 GET /messages/{id}/media），
  // 但 type=3 就确定这是一张图。所以这里只给「坐标」，由 runtime 去下载。
  if (Number(message?.type) !== IMAGE) return [];
  const messageId = String(message?.id ?? '');
  if (!messageId) return [];
  return [{
    messageId,
    threadId: String(message?.threadId ?? ''),
    // assetId 在这个阶段还不知道；runtime 会把 messageImage() 的结果补进来。
    assetId: '',
  }];
}

function extractStickers(message) {
  if (Number(message?.type) !== STICKER) return [];
  const messageId = String(message?.id ?? '');
  if (!messageId) return [];
  return [{ messageId, threadId: String(message?.threadId ?? ''), assetId: '' }];
}

/**
 * 正文。文本消息用 body；其它类型给占位符。
 *
 * 49 号消息要看 appMessageType：纯引用回复其实是文本，
 * 直接把 body 当卡片丢掉会让「她引用别人说话」这类上下文消失。
 */
function extractText(message) {
  const type = Number(message?.type);
  const body = typeof message?.body === 'string' ? message.body : '';
  if (type === TEXT) return body;
  if (type === APP) {
    // 引用回复在 agent-wechat 里 quote 字段单独给出，body 是回复正文。
    if (message?.quote) return body || '[卡片]';
    const link = message?.link;
    if (link?.title || link?.url) return `[链接] ${link.title ?? ''} ${link.url ?? ''}`.trim();
    return body || '[卡片]';
  }
  if (type === SYSTEM) return '';
  return MEDIA_PLACEHOLDER[type] ?? body;
}

/**
 * 主转换函数。
 *
 * @param {object} message  WechatClient.message() / messages() 返回的单条
 * @param {string} selfId   自己的 wxid（用来过滤自己发的消息）
 * @returns {object|null}   内部消息结构；不该处理时返回 null
 */
export function normalizeWechatMessage(message, selfId) {
  if (!message || typeof message !== 'object') return null;

  const threadId = String(message.threadId ?? message.peerId ?? '');
  if (!threadId) return null;
  // 系统消息（撤回提示、入群提示等）不参与对话。
  if (Number(message.type) === SYSTEM) return null;
  // 只处理入站。自己发的消息在发送时已归档，再收一遍会重复。
  const direction = String(message.direction ?? '');
  if (direction && direction !== 'incoming') return null;

  const isPat = Number(message.type) === APP && Number(message.appMessageType) === 62 && message.summary?.kind === 'pat';
  // 拍一拍消息的 senderId 在 daemon 里是 null，实际发起人在 summary.fromId；
  // 只有 pattedId/targetsSelf 指向自己时，才把它当作“拍我一拍”的触发事件。
  if (isPat && !(message.summary?.targetsSelf === true || (selfId && String(message.summary?.pattedId ?? '') === String(selfId)))) return null;
  const senderId = String(message.senderId ?? (isPat ? message.summary?.fromId ?? '' : ''));
  if (!senderId) return null;
  if (selfId && senderId === selfId) return null;

  const kind = isGroupId(threadId) ? 'group' : 'private';
  const peerIdValue = kind === 'group' ? threadId : senderId;

  // 校验 ID 形状：群必须是 xxx@chatroom，单聊必须是合法微信号。
  // 校验不过就丢掉——让脏数据流进归档比丢一条更麻烦。
  try { toPeerId(peerIdValue); } catch { return null; }

  const messageId = String(message.id ?? '');
  if (!messageId) return null;

  const createdAt = String(message.createdAt ?? '');
  const ts = createdAt ? Math.floor(new Date(createdAt).getTime() / 1000) : 0;

  const mentions = message.mentions ?? {};
  const mentionedSelf = mentions.self === true;
  const mentionedAll = mentions.all === true;
  const mentionUserIds = Array.isArray(mentions.userIds) ? mentions.userIds : [];
  const mentionedOthers = mentionUserIds.some((id) => selfId && String(id) !== String(selfId));
  const mentioned = mentionedSelf || mentionedAll;
  const bodyText = extractText(message);
  const text = isPat ? `[拍一拍] ${bodyText || '有人拍了拍你'}` : bodyText;

  const quote = message.quote ?? null;
  const replyId = quote ? String(quote.messageId ?? '') : '';
  const replyServerId = quote ? String(quote.serverId ?? '') : '';

  return {
    selfId,
    kind,
    peerId: peerIdValue,
    senderId,
    // 微信的引用要成对保存：撤回/再次引用都需要 serverId。
    replyId,
    replyServerId,
    images: extractImages(message),
    stickers: extractStickers(message),
    messageId,
    // serverId 是微信侧的消息标识，撤回和引用都靠它。
    serverId: String(message.serverId ?? ''),
    messageSeq: '',
    nickname: String(message.senderName ?? message.senderId ?? '').slice(0, 80),
    time: ts > 0 ? ts : Math.floor(Date.now() / 1000),
    direction: 'in',
    text,
    mentioned,
    mentionedSelf,
    mentionedAll,
    mentionedOthers,
    pattedSelf: isPat,
    raw: {
      type: Number(message.type),
      appMessageType: message.appMessageType ?? null,
      threadId,
      ...(isPat ? { pat: { fromId: senderId, pattedId: String(message.summary?.pattedId ?? '') } } : {}),
    },
  };
}

/**
 * 把一条「自己发出去」的消息补成归档结构。
 *
 * send() 只拿得到 message_id / serverId，正文要自己填——
 * 这一点和 QQ 版本一致，只是字段名从 message_id 换成内部命名。
 */
export function outboundRecord({ selfId, kind, peerId, messageId, serverId, text }) {
  return {
    selfId,
    kind,
    peerId,
    senderId: selfId,
    nickname: 'AI 助手',
    messageId: String(messageId),
    serverId: String(serverId ?? ''),
    messageSeq: '',
    direction: 'out',
    time: Math.floor(Date.now() / 1000),
    receivedAt: Date.now(),
    text: String(text ?? ''),
  };
}

/** 会话在归档里的键。和 QQ 版本完全一致，store 不用改。 */
export function conversationKey(kind, peerIdValue) {
  assert(kind === 'private' || kind === 'group', 'kind 必须是 private 或 group');
  return `${kind}:${peerIdValue}`;
}
/**
 * 把一段正文拆成「文字 / 图片」有序片段。
 *
 * 微信没有 OneBot 的 CQ 码，但有自己的一套「模型输出里夹带媒体」的现实：
 * 她会写出 markdown 图片、裸 URL、或者 QQ 时代遗留的 [CQ:image,...]。
 * 这里把这三类都识别成 image 片段，其余原样保留为 text。
 */
export function parseRichText(text) {
  const raw = String(text ?? '');
  if (!raw) return [];
  const parts = [];
  const pushText = (t) => {
    const value = String(t ?? '');
    if (!value) return;
    const last = parts[parts.length - 1];
    if (last?.type === 'text') last.data.text += value;
    else parts.push({ type: 'text', data: { text: value } });
  };
  const pushImage = (file) => {
    const value = String(file ?? '').trim();
    if (value) parts.push({ type: 'image', data: { file: value } });
  };

  // 一次扫过去，按最左匹配吃片段。
  const patterns = [
    // ![alt](url)
    { re: /!\[[^\]]*\]\(([^)\s]+)\)/g, pick: (m) => m[1] },
    // [CQ:image,file=xxx] —— 历史遗留
    { re: /\[CQ:image,[^\]]*file=([^,\]]+)[^\]]*\]/g, pick: (m) => m[1] },
    // 裸图片地址
    { re: /(https?:\/\/[^\s"')\]]+\.(?:png|jpe?g|gif|webp)(?:\?[^\s"')\]]*)?)/gi, pick: (m) => m[1] },
    // 本地绝对路径
    { re: /((?:[a-zA-Z]:[\\/]|\/)[^\s"')\]]+\.(?:png|jpe?g|gif|webp))/gi, pick: (m) => m[1] },
  ];

  let cursor = 0;
  while (cursor < raw.length) {
    let best = null;
    for (const { re, pick } of patterns) {
      re.lastIndex = cursor;
      const m = re.exec(raw);
      if (m && (!best || m.index < best.index)) best = { index: m.index, end: m.index + m[0].length, file: pick(m) };
    }
    if (!best) { pushText(raw.slice(cursor)); break; }
    if (best.index > cursor) pushText(raw.slice(cursor, best.index));
    pushImage(best.file);
    cursor = best.end;
  }
  return parts;
}
