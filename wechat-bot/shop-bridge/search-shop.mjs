import { mkdir, readFile, writeFile, rename, open, unlink, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensureBridge, connectBridge, closeBridge } from './bridge-util.mjs';

const PLATFORMS = {
  taobao: { label: '淘宝', home: 'https://www.taobao.com/', search: (q) => `https://s.taobao.com/search?q=${encodeURIComponent(q)}`, minGapMs: 5_000, jitterMs: 4_000, cooldownMs: 15 * 60_000 },
  jd: { label: '京东', home: 'https://www.jd.com/', search: (q) => `https://search.jd.com/Search?keyword=${encodeURIComponent(q)}&enc=utf-8`, minGapMs: 12_000, jitterMs: 8_000, cooldownMs: 30 * 60_000 },
  xianyu: { label: '闲鱼', home: 'https://www.goofish.com/', search: (q) => `https://www.goofish.com/search?q=${encodeURIComponent(q)}`, minGapMs: 8_000, jitterMs: 5_000, cooldownMs: 30 * 60_000 },
};

const platform = String(process.argv[2] ?? '').trim().toLowerCase();
const keyword = String(process.argv[3] ?? '').trim();
const limitArg = Number(process.argv[4]);
const limit = Math.min(20, Math.max(1, Number.isFinite(limitArg) ? Math.trunc(limitArg) : 8));
const STATE_DIR = join(homedir(), '.dsh-shop');
const RATE_FILE = join(STATE_DIR, 'rate-limit.json');
const LOCK_FILE = join(STATE_DIR, 'shop-bridge.lock');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
const emit = (obj, code = 0) => {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
};
const localTime = (ts) => new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

/* ── 和 read-shop.mjs / search-xhs.mjs 共用同一把锁与同一份平台限速状态 ── */
function pidAlive(pid) {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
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
        if (!owner?.pid || !pidAlive(owner.pid)) {
          await unlink(LOCK_FILE).catch(() => {});
          continue;
        }
      } catch { /* 锁文件正在被写或内容损坏，继续等 */ }
      try {
        const info = await stat(LOCK_FILE);
        if (Date.now() - info.mtimeMs > 120_000) { await unlink(LOCK_FILE).catch(() => {}); continue; }
      } catch { /* 继续等 */ }
      if (Date.now() >= deadline) throw new Error('另一个商品抓取任务还在运行，请稍后再试');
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
async function gate(target) {
  const state = await readRateState();
  const now = Date.now();
  const blockedUntil = Number(state[target]?.blockedUntil || 0);
  if (blockedUntil > now) {
    return { blocked: true, blockedUntil, reason: state[target]?.reason || '风控冷却中' };
  }
  const last = Number(state[target]?.lastRequestAt || 0);
  const wait = last + PLATFORMS[target].minGapMs + rand(0, PLATFORMS[target].jitterMs) - now;
  if (wait > 0) await sleep(wait);
  return { blocked: false };
}
async function markRequest(target) {
  const state = await readRateState();
  state[target] = { ...(state[target] || {}), lastRequestAt: Date.now() };
  await writeRateState(state);
}
async function markBlocked(target, reason) {
  const state = await readRateState();
  const until = Date.now() + PLATFORMS[target].cooldownMs;
  state[target] = { ...(state[target] || {}), blockedUntil: until, reason, lastRequestAt: Date.now() };
  await writeRateState(state);
  return until;
}

/* ── 拟人浏览 ── */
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
  } catch { /* 页面正在切换时忽略 */ }
}
async function humanSearch(page, target, searchUrl) {
  const home = PLATFORMS[target].home;
  try {
    await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await sleep(rand(1_600, 3_400));
    await humanMove(page);
    await sleep(rand(700, 1_800));
  } catch { /* 首页失败不阻塞搜索页 */ }
  try {
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 45_000, referer: home });
  } catch (error) {
    if (!/^https?:/i.test(page.url())) throw error;
  }
  await sleep(rand(2_000, 4_000));
  await humanMove(page);
}

function detectIssue(target, diag) {
  const url = diag?.url || '';
  const title = diag?.title || '';
  const body = diag?.body || '';
  const label = PLATFORMS[target].label;
  let u;
  try { u = new URL(url); } catch { u = null; }
  const host = u?.hostname || '';
  const path = u?.pathname || '';
  if (target === 'jd' && (/pc-frequent-pro\.pf\.jd\.com/i.test(url) || /暂时无法展示该商品的信息|访问频繁导致无法搜索|访问频繁导致|抱歉由于访问频繁|请稍后重试/.test(body.slice(0, 3200)))) {
    return { type: 'blocked', reason: '访问频繁/PC频控' };
  }
  if (target === 'xianyu' && /非法访问|为了保障您的体验，请使用正常浏览器访问闲鱼/.test(body)) {
    return { type: 'blocked', reason: '非正常浏览器访问' };
  }
  if (/(安全验证|人机验证|滑块验证|拖动滑块|请按住滑块|验证码)/.test(`${title} ${body.slice(0, 1200)}`) || /\/(captcha|verify|validate)\b/i.test(path)) {
    return { type: 'blocked', reason: '安全验证' };
  }
  if (/^(login|passport|plogin)\./i.test(host) || /(^|\.)login\.(taobao|tmall|jd|goofish)\.com$/i.test(host) || /\/(login|signin)(\/|[?#]|$)/i.test(path)) {
    return { type: 'login_required', message: `${label}登录态可能已失效，需要在专用 Chrome 里重新登录。` };
  }
  if (target === 'taobao' && /(^|\.)world\.taobao\.com$/i.test(host)) {
    return { type: 'overseas', message: '淘宝搜索被跳到了海外版（world.taobao.com），页面或网络环境异常。' };
  }
  return null;
}

async function extractResults(page, max) {
  return page.evaluate(({ target, max }) => {
    const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
    const out = [];
    const seen = new Set();

    if (target === 'taobao') {
      const anchors = [...document.querySelectorAll('a[href*="item.taobao.com/item.htm"], a[href*="detail.tmall.com/item.htm"]')];
      for (const a of anchors) {
        let href;
        try { href = new URL(a.getAttribute('href') || a.href, location.href); } catch { continue; }
        const id = href.searchParams.get('id') || '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const card = a;
        const titleEl = card.querySelector('[class*="title--"]');
        const title = norm(titleEl?.getAttribute('title') || titleEl?.innerText || '');
        if (!title) continue;
        const text = norm(card.innerText);
        let price = null;
        let priceNote = '';
        // 只读卡片可见文本里的第一个 ¥ 价格（主价格）。DOM 里可能有隐藏的券后/原价节点，
        // 直接用全局 priceInt 会拿到次要价格，所以文本优先、DOM 只做兜底。
        const m = text.match(/¥\s*(\d+)(?:\s*\.\s*(\d+))?/);
        if (m) {
          price = Number(m[1] + (m[2] ? `.${m[2]}` : ''));
          const tail = text.slice((m.index || 0) + m[0].length, (m.index || 0) + m[0].length + 30);
          priceNote = (tail.match(/(优惠后|补贴后|秒杀价?|券后|到手价?|折后)/) || [''])[0];
        }
        if (price == null) {
          const intEl = card.querySelector('[class*="priceInt--"]');
          const floatEl = card.querySelector('[class*="priceFloat--"]');
          if (intEl) {
            const numeric = Number(String(intEl.innerText || '').trim().replace(/[^\d.]/g, '') + String(floatEl?.innerText || '').trim().replace(/[^\d.]/g, ''));
            if (Number.isFinite(numeric) && numeric > 0) price = numeric;
          }
        }
        const salesEl = card.querySelector('[class*="realSales--"]');
        const sales = norm(salesEl?.innerText || (text.match(/\d+(?:\.\d+)?[万+千+]?\s*人付款/) || [''])[0] || '');
        const shopEl = card.querySelector('[class*="shopNameText--"]') || card.querySelector('[class*="shopName--"]');
        let shop = norm(shopEl?.innerText || '');
        if (!shop) {
          const shopWrap = card.querySelector('[class*="shopInfo--"]');
          if (shopWrap) shop = norm(shopWrap.innerText).replace(/^\S*老店\s*/, '');
        }
        const imgEl = card.querySelector('img[class*="mainPic--"]') || card.querySelector('img[src*="alicdn"]');
        let image = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || '';
        if (image.startsWith('//')) image = `https:${image}`;
        const p = href.hostname.toLowerCase().includes('tmall.com') ? 'tmall' : 'taobao';
        const url = `${p === 'tmall' ? 'https://detail.tmall.com/item.htm' : 'https://item.taobao.com/item.htm'}?id=${encodeURIComponent(id)}`;
        const priceText = price != null ? `¥${price}${priceNote ? `（${priceNote}）` : ''}` : '';
        out.push({ title, price, priceText, priceNote, shop, sales, url, itemId: id, platform: p, image });
        if (out.length >= max) break;
      }
      return out;
    }

    if (target === 'xianyu') {
      const anchors = [...document.querySelectorAll('a[class*="feeds-item-wrap"], a[href*="/item?id="]')];
      for (const a of anchors) {
        let href;
        try { href = new URL(a.getAttribute('href') || a.href, location.href); } catch { continue; }
        const id = href.searchParams.get('id') || '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const card = a;
        const text = norm(card.innerText);
        const titleEl = card.querySelector('[class*="row1-wrap-title"]') || card.querySelector('[class*="main-title"]');
        let title = norm(titleEl?.getAttribute('title') || titleEl?.innerText || '');
        if (!title) title = norm(text.split(/[¥￥]/)[0] || '').slice(0, 80);
        if (!title) continue;
        const m = text.match(/[¥￥]\s*(\d+)(?:\s*\.\s*(\d+))?/);
        let price = null;
        if (m) price = Number(m[1] + (m[2] ? `.${m[2]}` : ''));
        const wants = (text.match(/(\d+(?:\.\d+)?万?)人想要/) || [''])[0];
        const imgEl = card.querySelector('img[class*="feeds-image"], img[src*="alicdn.com"]');
        let image = imgEl?.getAttribute('src') || imgEl?.getAttribute('data-src') || '';
        if (image.startsWith('//')) image = `https:${image}`;
        out.push({ title, price, priceText: price != null ? `¥${price}` : '', shop: '', sales: '', wants, url: `https://www.goofish.com/item?id=${encodeURIComponent(id)}`, itemId: id, platform: 'xianyu', image });
        if (out.length >= max) break;
      }
      return out;
    }

    if (target === 'jd') {
      const cards = [...document.querySelectorAll('#J_goodsList .gl-item, li.gl-item')];
      for (const card of cards) {
        const sku = card.getAttribute('data-sku')
          || card.querySelector('[data-sku]')?.getAttribute('data-sku')
          || ((card.querySelector('a[href*="item.jd.com/"]')?.getAttribute('href') || '').match(/(\d+)\.html/) || [])[1]
          || '';
        const titleEl = card.querySelector('.p-name em, .p-name a');
        const title = norm(titleEl?.getAttribute('title') || titleEl?.innerText || '');
        if (!title) continue;
        const key = sku || title;
        if (seen.has(key)) continue;
        seen.add(key);
        const text = norm(card.innerText);
        const priceEl = card.querySelector('.p-price i, .p-price .price, .p-price');
        const priceTextRaw = norm(priceEl?.innerText || '');
        const pm = priceTextRaw.match(/(\d+(?:\.\d+)?)/);
        const price = pm ? Number(pm[1]) : null;
        const shopEl = card.querySelector('.p-shop .curr-shop, .p-shop a, .p-shop');
        const shop = norm(shopEl?.innerText || '');
        const commitEl = card.querySelector('.p-commit strong a, .p-commit');
        const sales = norm(commitEl?.innerText || '');
        const imgEl = card.querySelector('img[data-lazy-img], img[src*="360buyimg"]');
        let image = imgEl?.getAttribute('data-lazy-img') || imgEl?.getAttribute('src') || '';
        if (image.startsWith('//')) image = `https:${image}`;
        const url = sku ? `https://item.jd.com/${encodeURIComponent(sku)}.html` : '';
        out.push({ title, price, priceText: price != null ? `¥${price}` : '', shop, sales, url, itemId: sku, platform: 'jd', image });
        if (out.length >= max) break;
      }
      return out;
    }

    return out;
  }, { target: platform, max });
}

async function main() {
  if (!PLATFORMS[platform]) { emit({ ok: false, error: '只支持淘宝/天猫、京东、闲鱼' }, 1); return; }
  const label = PLATFORMS[platform].label;
  if (!keyword) { emit({ ok: false, error: '缺少搜索关键词' }, 1); return; }
  if (keyword.length > 100) { emit({ ok: false, error: '搜索关键词太长（最多 100 字）' }, 1); return; }
  const searchUrl = PLATFORMS[platform].search(keyword);

  await mkdir(STATE_DIR, { recursive: true });
  await acquireLock();
  let started = false;
  let page = null;
  try {
    const gateResult = await gate(platform);
    if (gateResult.blocked) {
      emit({
        ok: false,
        code: 'cooldown',
        platform,
        error: `${label}正在风控冷却中（${gateResult.reason}），预计 ${localTime(gateResult.blockedUntil)} 后再试。`,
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

    await markRequest(platform);
    await humanSearch(page, platform, searchUrl);
    const waitSelector = platform === 'taobao'
      ? 'a[href*="item.taobao.com/item.htm"], a[href*="detail.tmall.com/item.htm"]'
      : platform === 'jd'
        ? '#J_goodsList .gl-item, li.gl-item'
        : 'a.feeds-item-wrap--rGdH_KoF, a[href*="/item?id="]';
    await page.waitForSelector(waitSelector, { timeout: 12_000 }).catch(() => {});
    await sleep(rand(800, 1_800));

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

    const issue = detectIssue(platform, diag);
    if (issue) {
      if (issue.type === 'blocked') {
        const until = await markBlocked(platform, issue.reason);
        emit({
          ok: false,
          code: 'blocked',
          platform,
          error: `${label}搜索触发风控/访问频繁（${issue.reason}）；已进入冷却，预计 ${localTime(until)} 后再试。`,
          retryAfter: localTime(until),
          url: diag.url,
        }, 1);
      } else {
        emit({ ok: false, code: issue.type, platform, error: issue.message, url: diag.url }, 1);
      }
      return;
    }
    if (!diag.title && !diag.body) {
      const until = await markBlocked(platform, '页面空白/加载失败');
      emit({
        ok: false,
        code: 'page_load_failed',
        platform,
        error: `${label}搜索页加载出来是空白（可能被频控或网络被重置）；已冷却到 ${localTime(until)}，届时再试。`,
        retryAfter: localTime(until),
        url: diag.url,
      }, 1);
      return;
    }

    const results = await extractResults(page, limit);
    const warnings = [];
    if (!results.length) warnings.push('没有搜到商品（可能没有匹配结果或页面改版）');
    emit({
      ok: true,
      platform,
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
    emit({ ok: false, code: 'error', platform, error: String(error?.message ?? error).slice(0, 800) }, 1);
  } finally {
    await page?.close().catch(() => {});
    if (started) await closeBridge();
    await releaseLock();
  }
}

await main();
process.exit(process.exitCode ?? 0);
