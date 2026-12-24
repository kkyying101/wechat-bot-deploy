import { mkdir, readFile, writeFile, rename, open, unlink, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensureBridge, connectBridge, closeBridge } from './bridge-util.mjs';

const keyword = String(process.argv[2] ?? '').trim();
const limitArg = Number(process.argv[3]);
const limit = Math.min(20, Math.max(1, Number.isFinite(limitArg) ? Math.trunc(limitArg) : 8));
const STATE_DIR = join(homedir(), '.dsh-shop');
const RATE_FILE = join(STATE_DIR, 'rate-limit.json');
const LOCK_FILE = join(STATE_DIR, 'shop-bridge.lock');
const HOME = 'https://www.xiaohongshu.com/explore';
const LIMIT = { minGapMs: 6_000, jitterMs: 4_000, cooldownMs: 20 * 60_000, label: '小红书' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
const emit = (obj, code = 0) => {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
};
const localTime = (ts) => new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

/* ── 和 read-shop / search-shop 共用同一把任务锁，避免同时操作用户的 Chrome ── */
function pidAlive(pid) {
  try { process.kill(Number(pid), 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}
async function acquireLock() {
  await mkdir(STATE_DIR, { recursive: true });
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const handle = await open(LOCK_FILE, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, at: Date.now() }));
      await handle.close();
      return;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      try {
        const raw = await readFile(LOCK_FILE, 'utf8');
        const owner = JSON.parse(raw);
        if (!owner?.pid || !pidAlive(owner.pid)) { await unlink(LOCK_FILE).catch(() => {}); continue; }
      } catch { /* 继续等 */ }
      try {
        const info = await stat(LOCK_FILE);
        if (Date.now() - info.mtimeMs > 120_000) { await unlink(LOCK_FILE).catch(() => {}); continue; }
      } catch { /* 继续等 */ }
      if (Date.now() >= deadline) throw new Error('另一个浏览器抓取任务还在运行，请稍后再试');
      await sleep(600);
    }
  }
}
async function releaseLock() { await unlink(LOCK_FILE).catch(() => {}); }

async function readRateState() {
  try { return JSON.parse(await readFile(RATE_FILE, 'utf8')) || {}; } catch { return {}; }
}
async function writeRateState(state) {
  const tmp = `${RATE_FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2));
  await rename(tmp, RATE_FILE);
}
async function gate() {
  const state = await readRateState();
  const now = Date.now();
  const blockedUntil = Number(state.xhs?.blockedUntil || 0);
  if (blockedUntil > now) return { blocked: true, blockedUntil, reason: state.xhs?.reason || '风控冷却中' };
  const last = Number(state.xhs?.lastRequestAt || 0);
  const wait = last + LIMIT.minGapMs + rand(0, LIMIT.jitterMs) - now;
  if (wait > 0) await sleep(wait);
  return { blocked: false };
}
async function markRequest() {
  const state = await readRateState();
  state.xhs = { ...(state.xhs || {}), lastRequestAt: Date.now() };
  await writeRateState(state);
}
async function markBlocked(reason) {
  const state = await readRateState();
  const until = Date.now() + LIMIT.cooldownMs;
  state.xhs = { ...(state.xhs || {}), blockedUntil: until, reason, lastRequestAt: Date.now() };
  await writeRateState(state);
  return until;
}

async function humanMove(page, { wheel = true } = {}) {
  try {
    const width = page.viewportSize()?.width ?? 1440;
    const height = page.viewportSize()?.height ?? 1000;
    await page.mouse.move(rand(180, width - 120), rand(160, height - 150), { steps: rand(6, 14) });
    if (wheel) {
      await page.mouse.wheel(0, rand(200, 650));
      await sleep(rand(600, 1500));
      await page.mouse.wheel(0, -rand(80, 220));
    }
  } catch { /* 忽略 */ }
}
async function humanSearch(page, searchUrl) {
  try {
    await page.goto(HOME, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await sleep(rand(1_800, 3_200));
    await humanMove(page);
    await sleep(rand(700, 1_600));
  } catch { /* 首页失败不阻塞搜索页 */ }
  try {
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45_000, referer: HOME });
  } catch (error) {
    if (!/^https?:/i.test(page.url())) throw error;
  }
  await sleep(rand(2_000, 4_000));
  await humanMove(page);
}

function detectIssue(diag) {
  const url = diag?.url || '';
  const title = diag?.title || '';
  const body = diag?.body || '';
  let u;
  try { u = new URL(url); } catch { u = null; }
  const host = u?.hostname || '';
  const path = u?.pathname || '';
  if (/^(login|passport|plogin)\./i.test(host) || /(^|\.)login\.xiaohongshu\.com$/i.test(host) || /\/(login|signin)(\/|[?#]|$)/i.test(path)) {
    return { type: 'login_required', message: '小红书登录态可能已失效，需要在专用 Chrome 里重新登录。' };
  }
  if (/(安全验证|人机验证|滑块验证|拖动滑块|请按住滑块|验证码|访问频繁|操作频繁|操作过于频繁)/.test(`${title} ${body.slice(0, 1600)}`)) {
    return { type: 'blocked', reason: '安全验证/访问频繁' };
  }
  if (/(请先登录|登录后查看|登录后即可|登录查看更多)/.test(body.slice(0, 1600))) {
    return { type: 'login_required', message: '小红书搜索要求登录，专用 Chrome 的登录态可能已失效，请重新登录。' };
  }
  return null;
}

async function main() {
  if (!keyword) { emit({ ok: false, error: '缺少搜索关键词' }, 1); return; }
  if (keyword.length > 100) { emit({ ok: false, error: '搜索关键词太长（最多 100 字）' }, 1); return; }
  const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_explore_feed&type=51`;

  await mkdir(STATE_DIR, { recursive: true });
  await acquireLock();
  let started = false;
  let page = null;
  try {
    const gateResult = await gate();
    if (gateResult.blocked) {
      emit({
        ok: false,
        code: 'cooldown',
        platform: 'xiaohongshu',
        error: `小红书正在风控冷却中（${gateResult.reason}），预计 ${localTime(gateResult.blockedUntil)} 后再试。`,
        retryAfter: localTime(gateResult.blockedUntil),
      }, 1);
      return;
    }

    const launched = await ensureBridge({ headless: false });
    started = launched.started;
    const browser = await connectBridge();
    const context = browser.contexts()[0];
    page = await context.newPage();
    await page.setViewportSize({ width: 1440, height: 1000 }).catch(() => {});

    await markRequest();
    await humanSearch(page, searchUrl);
    await page.waitForSelector('section.note-item', { timeout: 15_000 }).catch(() => {});
    await sleep(rand(1_000, 2_000));

    const readDiag = () => page.evaluate(() => ({
      url: location.href,
      title: document.title,
      body: document.body.innerText.slice(0, 4000),
    })).catch(() => ({ url: page.url(), title: '', body: '' }));
    let diag = await readDiag();

    if (!diag.title && !diag.body) {
      await sleep(rand(1_500, 3_000));
      try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }); } catch { /* 下面再判断 */ }
      await sleep(rand(1_200, 2_500));
      diag = await readDiag();
    }

    const issue = detectIssue(diag);
    if (issue) {
      if (issue.type === 'blocked') {
        const until = await markBlocked(issue.reason);
        emit({
          ok: false,
          code: 'blocked',
          platform: 'xiaohongshu',
          error: `小红书搜索触发风控/访问频繁（${issue.reason}）；已进入冷却，预计 ${localTime(until)} 后再试。`,
          retryAfter: localTime(until),
          url: diag.url,
        }, 1);
      } else {
        emit({ ok: false, code: issue.type, platform: 'xiaohongshu', error: issue.message, url: diag.url }, 1);
      }
      return;
    }
    if (!diag.title && !diag.body) {
      const until = await markBlocked('页面空白/加载失败');
      emit({
        ok: false,
        code: 'page_load_failed',
        platform: 'xiaohongshu',
        error: `小红书搜索页加载出来是空白（可能被频控或网络被重置）；已冷却到 ${localTime(until)}，届时再试。`,
        retryAfter: localTime(until),
        url: diag.url,
      }, 1);
      return;
    }

    const results = await page.evaluate((max) => {
      const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
      const cards = [...document.querySelectorAll('section.note-item')];
      const out = [];
      const seen = new Set();
      for (const card of cards) {
        const noteId = card.getAttribute('data-note-id') || '';
        if (!noteId || seen.has(noteId)) continue;
        seen.add(noteId);
        const cover = card.querySelector('a.cover') || card.querySelector('a[href*="/search_result/"], a[href*="/explore/"]');
        const coverHref = cover?.getAttribute('href') || '';
        let token = '';
        try { token = new URL(coverHref, location.href).searchParams.get('xsec_token') || ''; } catch { /* 无 token 也能返回 canonical link */ }
        const titleEl = card.querySelector('a.title') || card.querySelector('.footer .title') || card.querySelector('[class*="title"]');
        const title = norm(titleEl?.innerText || titleEl?.getAttribute('title') || '');
        if (!title) continue;
        const author = norm(card.querySelector('.author .name, .name')?.innerText || '');
        const time = norm(card.querySelector('.author .time, .time')?.innerText || '');
        const likeEl = card.querySelector('.like-wrapper .count, .like-wrapper');
        const likes = norm(likeEl?.innerText || '');
        const imgEl = card.querySelector('img');
        let image = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || '';
        if (image.startsWith('//')) image = `https:${image}`;
        let url = `https://www.xiaohongshu.com/explore/${encodeURIComponent(noteId)}`;
        if (token) url += `?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_search`;
        out.push({ title, author, time, likes, url, noteId, platform: 'xiaohongshu', image });
        if (out.length >= max) break;
      }
      return out;
    }, limit);

    const warnings = [];
    if (!results.length) warnings.push('没有搜到笔记（可能没有匹配结果或页面改版）');
    emit({
      ok: true,
      platform: 'xiaohongshu',
      keyword,
      count: results.length,
      requested: limit,
      results,
      url: page.url() || searchUrl,
      warnings,
      source: 'dom',
      browserMode: 'visible',
      fetchedAt: new Date().toISOString(),
    }, 0);
  } catch (error) {
    emit({ ok: false, code: 'error', platform: 'xiaohongshu', error: String(error?.message ?? error).slice(0, 800) }, 1);
  } finally {
    await page?.close().catch(() => {});
    if (started) await closeBridge();
    await releaseLock();
  }
}

await main();
process.exit(process.exitCode ?? 0);
