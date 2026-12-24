import { ensureBridge, closeBridge, connectBridge } from './bridge-util.mjs';

const input = String(process.argv[2] ?? '').trim();
const emit = (obj, code = 0) => {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
};

if (!input) {
  emit({ ok: false, error: '缺少小红书链接' }, 1);
  process.exit(1);
}
let parsedUrl;
try {
  parsedUrl = new URL(input);
} catch {
  emit({ ok: false, error: '链接格式不正确' }, 1);
  process.exit(1);
}
const host = parsedUrl.hostname.toLowerCase();
if (!/(^|\.)xiaohongshu\.com$/.test(host) && !/(^|\.)xhslink\.com$/.test(host)) {
  emit({ ok: false, error: '只支持小红书链接（xiaohongshu.com / xhslink.com）' }, 1);
  process.exit(1);
}

const { started } = await ensureBridge({ headless: false });
const browser = await connectBridge();
const context = browser.contexts()[0];
const page = await context.newPage();
let result;
try {
  await page.goto(input, { waitUntil: 'domcontentloaded', timeout: 45_000 });

  let noteData = null;
  for (let i = 0; i < 30; i += 1) {
    noteData = await page.evaluate(() => {
      const map = window.__INITIAL_STATE__?.note?.noteDetailMap || {};
      const entries = Object.entries(map).filter(([, v]) => v?.note?.noteId);
      const idMatch = location.pathname.match(/[0-9a-f]{24}/);
      const targetId = idMatch ? idMatch[0] : '';
      const picked = entries.find(([, v]) => v.note.noteId === targetId)
        || entries.find(([k]) => !k)
        || entries[0];
      const entry = picked?.[1];
      const note = entry?.note;
      if (!note) return null;
      const commentList = Array.isArray(entry.comments?.list) ? entry.comments.list : [];
      return {
        noteId: note.noteId,
        title: note.title || '',
        author: note.user?.nickname || note.user?.nickName || '',
        authorId: note.user?.userId || '',
        desc: note.desc || '',
        images: (note.imageList || [])
          .map((i) => i.urlDefault || i.url || i.thumbnailUrl || '')
          .filter(Boolean).slice(0, 20),
        tags: (note.tagList || []).map((t) => t.name).filter(Boolean),
        time: note.time ?? null,
        ipLocation: note.ipLocation || '',
        stats: {
          likes: note.interactInfo?.likedCount ?? '',
          collects: note.interactInfo?.collectedCount ?? '',
          comments: note.interactInfo?.commentCount ?? '',
          shares: note.interactInfo?.shareCount ?? '',
        },
        comments: commentList.slice(0, 8).map((c) => ({
          author: c.userInfo?.nickname || '',
          content: String(c.content ?? '').slice(0, 600),
          likes: c.likeCount ?? null,
          ip: c.ipLocation || '',
          replies: c.subCommentCount ?? 0,
        })).filter((c) => c.content),
      };
    });
    if (noteData) break;
    await page.waitForTimeout(500);
  }

  if (noteData) {
    result = { ok: true, url: page.url(), ...noteData };
  } else {
    const fallback = await page.evaluate(() => {
      const meta = (sel) => document.querySelector(sel)?.getAttribute('content') ?? '';
      return {
        title: meta('meta[property="og:title"]') || document.title || '',
        desc: meta('meta[property="og:description"]') || meta('meta[name="description"]') || '',
        author: document.querySelector('.author .name, a.author .name, .username')?.textContent?.trim() || '',
        images: [...document.querySelectorAll('img')].map((i) => i.src)
          .filter((src) => /xhscdn|sns-webpic/i.test(src)).slice(0, 20),
        url: location.href,
      };
    });
    if (fallback.title || fallback.desc) {
      result = { ok: true, fallback: true, ...fallback };
    } else {
      result = { ok: false, error: '没有读到笔记内容，可能需要重新登录小红书或链接已失效' };
    }
  }
} catch (error) {
  result = { ok: false, error: String(error?.message ?? error).slice(0, 500) };
} finally {
  await page.close().catch(() => {});
  if (started) await closeBridge();
}
process.stdout.write(JSON.stringify(result) + '\n');
process.exit(result?.ok ? 0 : 1);
