import { mkdir, readFile, writeFile, rename, open, unlink, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ensureBridge, connectBridge, closeBridge } from './bridge-util.mjs';

const input = String(process.argv[2] ?? '').trim();
const STATE_DIR = join(homedir(), '.dsh-shop');
const RATE_FILE = join(STATE_DIR, 'rate-limit.json');
const LOCK_FILE = join(STATE_DIR, 'shop-bridge.lock');

const LIMITS = {
  taobao: { minGapMs: 5_000, jitterMs: 4_000, cooldownMs: 15 * 60_000, home: 'https://www.taobao.com/' },
  jd: { minGapMs: 12_000, jitterMs: 8_000, cooldownMs: 30 * 60_000, home: 'https://www.jd.com/' },
  xianyu: { minGapMs: 8_000, jitterMs: 5_000, cooldownMs: 30 * 60_000, home: 'https://www.goofish.com/' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => Math.floor(min + Math.random() * (max - min + 1));
const emit = (obj, code = 0) => {
  process.stdout.write(JSON.stringify(obj) + '\n');
  process.exitCode = code;
};
const localTime = (ts) => new Date(ts).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

function platformOfHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === 'goofish.com' || h.endsWith('.goofish.com') || h === '2.taobao.com') return 'xianyu';
  if (h === 'jd.com' || h.endsWith('.jd.com') || h === 'jd.hk' || h.endsWith('.jd.hk') || h === '3.cn' || h.endsWith('.3.cn')) return 'jd';
  if (h === 'taobao.com' || h.endsWith('.taobao.com') || h === 'tmall.com' || h.endsWith('.tmall.com') || h === 'tb.cn' || h.endsWith('.tb.cn')) return 'taobao';
  return null;
}

function platformOfFinalUrl(url) {
  try { return platformOfHost(new URL(url).hostname); } catch { return null; }
}

function numericPriceTexts(text) {
  const matches = String(text ?? '').match(/\d+(?:\.\d+)?/g) || [];
  return matches.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n < 100_000_000);
}

function priceLabel(price, range, original) {
  if (price == null) return '';
  const hasRange = range && range.max > range.min;
  let text = hasRange ? `¥${range.min} – ¥${range.max}` : `¥${price}`;
  if (original != null) text += `；优惠前 ¥${original}`;
  return text;
}

/* ── 同目录下只允许一个抓取任务 ── */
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
      // 持锁进程已经退出（例如上次任务被杀掉）就立即清掉，不等 TTL。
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

/* ── 频率控制 / 风控冷却 ── */
async function readRateState() {
  try { return JSON.parse(await readFile(RATE_FILE, 'utf8')) || {}; } catch { return {}; }
}
async function writeRateState(state) {
  const tmp = `${RATE_FILE}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2));
  await rename(tmp, RATE_FILE);
}
async function gate(platform) {
  const state = await readRateState();
  const now = Date.now();
  const blockedUntil = Number(state[platform]?.blockedUntil || 0);
  if (blockedUntil > now) {
    return { blocked: true, blockedUntil, reason: state[platform]?.reason || '风控冷却中' };
  }
  const last = Number(state[platform]?.lastRequestAt || 0);
  const cfg = LIMITS[platform];
  const wait = last + cfg.minGapMs + rand(0, cfg.jitterMs) - now;
  if (wait > 0) await sleep(wait);
  return { blocked: false };
}
async function markRequest(platform) {
  const state = await readRateState();
  state[platform] = { ...(state[platform] || {}), lastRequestAt: Date.now() };
  await writeRateState(state);
}
async function markBlocked(platform, reason) {
  const state = await readRateState();
  const until = Date.now() + LIMITS[platform].cooldownMs;
  state[platform] = { ...(state[platform] || {}), blockedUntil: until, reason, lastRequestAt: Date.now() };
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
      await page.mouse.wheel(0, rand(180, 620));
      await sleep(rand(500, 1400));
      await page.mouse.wheel(0, -rand(60, 180));
    }
  } catch { /* 页面正在切换时忽略 */ }
}
async function humanBrowse(page, platform, targetUrl) {
  const home = LIMITS[platform].home;
  try {
    await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await sleep(rand(1_600, 3_400));
    await humanMove(page);
    await sleep(rand(700, 1_800));
  } catch { /* 首页失败不阻塞商品页 */ }
  try {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45_000, referer: home });
  } catch (error) {
    if (!/^https?:/i.test(page.url())) throw error;
  }
  await sleep(rand(2_000, 4_000));
  await humanMove(page);
}

/* ── 风控 / 登录检测 ── */
function detectIssue(platform, diag) {
  const url = diag?.url || '';
  const title = diag?.title || '';
  const body = diag?.body || '';
  let u;
  try { u = new URL(url); } catch { u = null; }
  const host = u?.hostname || '';
  const path = u?.pathname || '';
  const blockedUntil = (reason) => ({
    type: 'blocked', reason,
    message: `${platform === 'jd' ? '京东' : platform === 'xianyu' ? '闲鱼' : '淘宝'}触发风控（${reason}）；已进入冷却，稍后再试，期间不要重复打开页面。`,
  });
  if (/pc-frequent-pro\.pf\.jd\.com/i.test(url) || (platform === 'jd' && /暂时无法展示该商品的信息|频控|访问频繁|请稍后重试/.test(body))) {
    return blockedUntil('访问频繁/PC频控');
  }
  if (/非法访问|为了保障您的体验，请使用正常浏览器访问闲鱼/.test(body)) {
    return blockedUntil('非正常浏览器访问');
  }
  if (/(安全验证|人机验证|滑块验证|拖动滑块|请按住滑块)/.test(title) || /\/(captcha|verify|validate)\b/i.test(path)) {
    return blockedUntil('安全验证');
  }
  if (/^(login|passport|plogin)\./i.test(host) || /\/(login|signin)(\/|[?#]|$)/i.test(path)) {
    return { type: 'login_required', message: '登录态可能已失效，需要在专用 Chrome 里重新扫码登录。' };
  }
  if (/京东登录|登录页面/.test(title)) {
    return { type: 'login_required', message: '登录态可能已失效，需要在专用 Chrome 里重新扫码登录。' };
  }
  return null;
}

/* ── 淘宝 / 天猫提取 ── */
async function extractTaobao(page) {
  let last = null;
  for (let i = 0; i < 30; i += 1) {
    last = await page.evaluate(() => {
      const res = window.__ICE_APP_CONTEXT__?.loaderData?.home?.data?.res;
      const out = { source: 'dom', currentCents: [], originalCents: [], skuOptions: [], imageCandidates: [] };
      if (res) {
        out.source = 'structured';
        const item = res.item || {};
        const seller = res.seller || {};
        const skuInfo = res.skuCore?.sku2info || {};
        const current = [];
        const original = [];
        for (const info of Object.values(skuInfo)) {
          const sub = Number(info?.subPrice?.priceMoney);
          const base = Number(info?.price?.priceMoney);
          if (Number.isFinite(sub) && sub > 0) current.push(sub);
          else if (Number.isFinite(base) && base > 0) current.push(base);
          if (Number.isFinite(base) && base > 0) original.push(base);
        }
        out.title = item.title || '';
        out.itemId = String(item.itemId || '');
        out.shop = seller.sellerNick || seller.shopName || '';
        out.currentCents = current;
        out.originalCents = original;
        const props = Array.isArray(res.skuBase?.props) ? res.skuBase.props : [];
        out.skuOptions = props.map((p) => ({
          name: p?.name || p?.propName || '',
          values: (Array.isArray(p?.values) ? p.values : []).map((v) => v?.name).filter(Boolean).slice(0, 40),
        })).filter((p) => p.values.length);
        out.imageCandidates = (Array.isArray(item.images) ? item.images : []).map((src) => ({ src, w: 0, h: 0, cls: 'structured' }));
      }
      const q = (sel) => document.querySelector(sel);
      const title = q('h1')?.innerText?.trim() || document.title.replace(/\s*[-_]\s*(淘宝网|天猫.*|Tmall.*)$/i, '').trim();
      const shop = q('[class*="shopName--"]')?.innerText?.trim() || q('[class*="shopNameWrap"]')?.innerText?.trim() || '';
      const panel = q('[class*="GeneralSkuPanel"], [class*="PurchasePanel"]');
      const panelText = panel?.innerText || '';
      if (!out.currentCents.length) {
        const m = panelText.match(/店铺优惠后\s*[¥￥]?\s*(\d+(?:\.\d+)?)/) || panelText.match(/[¥￥]\s*(\d+(?:\.\d+)?)/);
        if (m) out.currentCents = [Math.round(Number(m[1]) * 100)];
      }
      if (!out.originalCents.length) {
        const m = panelText.match(/优惠前\s*[¥￥]?\s*(\d+(?:\.\d+)?)/);
        if (m) out.originalCents = [Math.round(Number(m[1]) * 100)];
      }
      if (!out.title) out.title = title;
      if (!out.shop) out.shop = shop;
      if (!out.itemId) {
        try { out.itemId = new URL(location.href).searchParams.get('id') || ''; } catch { out.itemId = ''; }
      }
      if (!out.imageCandidates.length) {
        const imgs = [...document.querySelectorAll('img')].map((i) => ({
          src: i.currentSrc || i.src,
          w: i.naturalWidth || 0,
          h: i.naturalHeight || 0,
          cls: String(i.className || ''),
        })).filter((i) => i.src && /alicdn\.com|taobao\.com|tmall\.com/i.test(i.src));
        const main = imgs.filter((i) => /thumbnailPic/i.test(i.cls));
        const large = imgs.filter((i) => i.w >= 500 && i.h >= 300);
        out.imageCandidates = [...main, ...large].slice(0, 40);
      }
      out.url = location.href;
      out.documentTitle = document.title;
      return out;
    });
    if (last?.source === 'structured' || (last?.currentCents?.length ?? 0) > 0) break;
    await page.waitForTimeout(500);
  }
  return last || {};
}

/* ── 闲鱼提取 ── */
async function extractXianyu(page) {
  let last = null;
  for (let i = 0; i < 30; i += 1) {
    last = await page.evaluate(() => {
      const container = document.querySelector('[class*="item-main-container"]') || document.body;
      const main = container.querySelector('[class*="item-main-info"]') || container;
      const mainText = main.innerText || '';
      let priceText = main.querySelector('[class*="price--"]')?.innerText?.trim() || '';
      if (!priceText) {
        const m = mainText.match(/[¥￥]\s*\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?/);
        priceText = m ? m[0] : '';
      }
      if (priceText && !/[¥￥]/.test(priceText)) {
        const escaped = priceText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const near = mainText.match(new RegExp(`[¥￥]\\s*${escaped}`));
        priceText = near ? near[0] : `¥${priceText}`;
      }
      const descs = [...main.querySelectorAll('[class*="desc--"]')].map((e) => e.innerText.trim()).filter(Boolean);
      descs.sort((a, b) => b.length - a.length);
      const seller = document.querySelector('[class*="item-user-info-nick"]')?.innerText?.trim()
        || container.querySelector('[class*="seller-text"]')?.innerText?.trim() || '';
      const images = [...container.querySelectorAll('img')].map((i) => ({
        src: i.currentSrc || i.src,
        w: i.naturalWidth || 0,
        h: i.naturalHeight || 0,
        cls: String(i.className || ''),
      })).filter((i) => i.src && /alicdn\.com|goofish\.com/i.test(i.src));
      const title = document.title.replace(/\s*[-_]\s*闲鱼.*$/i, '').trim();
      const want = (mainText.match(/([\d.]+万?)人想要/) || [])[1] || '';
      const views = (mainText.match(/([\d.]+万?)浏览/) || [])[1] || '';
      return {
        title,
        priceText,
        description: descs[0] || '',
        seller,
        imageCandidates: images.slice(0, 60),
        itemId: (() => { try { return new URL(location.href).searchParams.get('id') || ''; } catch { return ''; } })(),
        stats: { want, views },
        url: location.href,
        documentTitle: document.title,
      };
    });
    if (last?.title && last?.priceText) break;
    await page.waitForTimeout(500);
  }
  return last || {};
}

/* ── 京东提取 ── */
async function extractJd(page) {
  let last = null;
  for (let i = 0; i < 30; i += 1) {
    last = await page.evaluate(async () => {
      const q = (sel) => document.querySelector(sel);
      const text = (sel) => q(sel)?.innerText?.trim() || '';
      const title = text('.sku-name') || text('.itemInfo-wrap .sku-name')
        || window.pageConfig?.product?.name || window.pageConfig?.product?.title
        || document.title.replace(/\s*[-_]\s*京东.*$/i, '').trim();
      const shop = text('.J-hove-wrap .name') || text('[class*="shopName"]') || text('.popbox-inner .name') || '';
      const priceEls = [...document.querySelectorAll('.p-price .price, #jd-price, .summary-price .price, .summary-price-wrap .price, .price')];
      const priceTexts = priceEls.map((e) => e.innerText.trim()).filter((t) => /\d/.test(t)).slice(0, 12);
      const originalEls = [...document.querySelectorAll('.p-price-del .price, del, [class*="origin-price"], [class*="old-price"]')];
      const originalTexts = originalEls.map((e) => e.innerText.trim()).filter((t) => /\d/.test(t)).slice(0, 8);
      const attr = (img) => img.currentSrc || img.src || img.getAttribute('data-lazy-img') || img.getAttribute('data-src') || '';
      const preview = [...document.querySelectorAll('#preview img, [class*="preview"] img')];
      const spec = [...document.querySelectorAll('#spec-list img')];
      const all = [...document.querySelectorAll('img')];
      const candidates = [];
      for (const img of [...preview, ...spec, ...all]) {
        const src = attr(img);
        if (!src || !/360buyimg\.com|jd\.com/i.test(src)) continue;
        candidates.push({
          src: src.startsWith('//') ? `https:${src}` : src,
          w: img.naturalWidth || 0,
          h: img.naturalHeight || 0,
          cls: String(img.className || ''),
          priority: preview.includes(img) || spec.includes(img) ? 0 : 1,
        });
        if (candidates.length >= 80) break;
      }
      let priceApi = null;
      let sku = '';
      try {
        sku = new URL(location.href).pathname.match(/(\d+)\.html/)?.[1] || new URL(location.href).searchParams.get('sku') || '';
        if (sku) {
          const resp = await fetch(`https://p.3.cn/prices/mgets?skuIds=J_${sku}&type=1`, {
            credentials: 'include',
            signal: AbortSignal.timeout(5000),
          });
          if (resp.ok) priceApi = await resp.text();
        }
      } catch { /* 价格接口失败时只用页面数据 */ }
      const bodyText = document.body.innerText.slice(0, 3000);
      return { title, shop, priceTexts, originalTexts, imageCandidates: candidates, priceApi, sku, url: location.href, documentTitle: document.title, bodyText };
    });
    if (last?.title && ((last?.priceTexts?.length ?? 0) > 0 || last?.priceApi)) break;
    await page.waitForTimeout(500);
  }
  return last || {};
}

function dedupeImages(candidates, platform) {
  if (!Array.isArray(candidates)) return [];
  const withSrc = candidates
    .map((c) => typeof c === 'string' ? { src: c, w: 0, h: 0, cls: '', priority: 1 } : c)
    .map((c) => ({ ...c, src: String(c.src || '').startsWith('//') ? `https:${c.src}` : String(c.src || '') }))
    .filter((c) => /^https?:\/\//i.test(c.src));
  if (platform === 'xianyu') {
    withSrc.sort((a, b) => {
      const aMain = /ant-image-img/i.test(a.cls) ? 0 : 1;
      const bMain = /ant-image-img/i.test(b.cls) ? 0 : 1;
      if (aMain !== bMain) return aMain - bMain;
      return (b.w || 0) - (a.w || 0);
    });
  } else if (platform === 'taobao') {
    withSrc.sort((a, b) => {
      const aMain = /thumbnailPic|structured/i.test(a.cls) ? 0 : 1;
      const bMain = /thumbnailPic|structured/i.test(b.cls) ? 0 : 1;
      if (aMain !== bMain) return aMain - bMain;
      return (b.w || 0) - (a.w || 0);
    });
  } else {
    withSrc.sort((a, b) => (a.priority ?? 1) - (b.priority ?? 1) || (b.w || 0) - (a.w || 0));
  }
  const out = [];
  const seen = new Set();
  for (const item of withSrc) {
    const keyMatch = item.src.match(/O1CN[0-9A-Za-z]+/);
    const key = keyMatch ? keyMatch[0] : item.src.split('?')[0];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item.src);
    if (out.length >= 20) break;
  }
  return out;
}

function finish(platform, raw) {
  let price = null;
  let priceRange = null;
  let original = null;
  let originalRange = null;

  const currentNums = (() => {
    if (platform === 'taobao' && Array.isArray(raw.currentCents) && raw.currentCents.length) {
      return raw.currentCents.map((c) => c / 100);
    }
    if (platform === 'xianyu') return numericPriceTexts(raw.priceText);
    if (platform === 'jd') {
      const nums = [];
      for (const t of raw.priceTexts || []) nums.push(...numericPriceTexts(t));
      if (!nums.length && raw.priceApi) {
        try {
          const parsed = JSON.parse(raw.priceApi);
          for (const row of Array.isArray(parsed) ? parsed : []) {
            nums.push(...numericPriceTexts(row?.p));
          }
        } catch { /* 忽略非法 JSON */ }
      }
      return nums;
    }
    return [];
  })();
  if (currentNums.length) {
    const sorted = [...new Set(currentNums)].sort((a, b) => a - b);
    price = sorted[0];
    priceRange = { min: sorted[0], max: sorted[sorted.length - 1] };
  }

  const originalNums = (() => {
    if (platform === 'taobao' && Array.isArray(raw.originalCents) && raw.originalCents.length) {
      return raw.originalCents.map((c) => c / 100);
    }
    if (platform === 'jd') {
      const nums = [];
      for (const t of raw.originalTexts || []) nums.push(...numericPriceTexts(t));
      return nums;
    }
    return [];
  })();
  if (originalNums.length) {
    const sorted = [...new Set(originalNums)].sort((a, b) => a - b);
    original = sorted[0];
    originalRange = { min: sorted[0], max: sorted[sorted.length - 1] };
  }

  let description = '';
  if (platform === 'xianyu') description = String(raw.description ?? '').slice(0, 6000);
  else if (platform === 'jd') description = '';
  else description = '';

  const title = String(raw.title || '').trim();
  const images = dedupeImages(platform === 'taobao' && raw.imageCandidates?.length && raw.imageCandidates.every((c) => c.cls === 'structured')
    ? raw.imageCandidates
    : raw.imageCandidates, platform);

  const warnings = [];
  if (!title) warnings.push('没有读到商品标题');
  if (price == null) warnings.push('没有读到当前价格');
  const result = {
    ok: true,
    platform,
    site: /tmall\.com/i.test(raw.url || '') ? 'tmall' : platform,
    title,
    itemId: String(raw.itemId || raw.sku || ''),
    price,
    priceRange,
    originalPrice: original,
    originalPriceRange: originalRange,
    priceText: priceLabel(price, priceRange, original),
    currency: 'CNY',
    shop: String(raw.shop || raw.seller || '').trim(),
    titleUrl: raw.url || '',
    url: raw.url || '',
    images,
    skuOptions: Array.isArray(raw.skuOptions) ? raw.skuOptions : [],
    description,
    stats: raw.stats || {},
    warnings,
    source: raw.source || 'dom',
    browserMode: 'visible',
    fetchedAt: new Date().toISOString(),
  };
  if (!title && price == null) {
    result.ok = false;
    result.error = '商品标题和价格都没有提取到；页面可能改版、未登录或加载不完整';
  }
  return result;
}

async function main() {
  if (!input) { emit({ ok: false, error: '缺少商品链接' }, 1); return; }
  let inputUrl;
  try { inputUrl = new URL(input); } catch { emit({ ok: false, error: '链接格式不正确' }, 1); return; }
  if (!/^https?:$/i.test(inputUrl.protocol)) { emit({ ok: false, error: '只支持 http/https 链接' }, 1); return; }
  const initialPlatform = platformOfHost(inputUrl.hostname);
  if (!initialPlatform) {
    emit({ ok: false, error: '只支持淘宝/天猫、京东、闲鱼商品链接' }, 1);
    return;
  }

  await mkdir(STATE_DIR, { recursive: true });
  await acquireLock();
  let started = false;
  let page = null;
  let result = null;
  try {
    const gateResult = await gate(initialPlatform);
    if (gateResult.blocked) {
      emit({
        ok: false,
        code: 'cooldown',
        platform: initialPlatform,
        error: `${initialPlatform === 'jd' ? '京东' : initialPlatform === 'xianyu' ? '闲鱼' : '淘宝'}正在风控冷却中（${gateResult.reason}），预计 ${localTime(gateResult.blockedUntil)} 后再试。`,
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

    await markRequest(initialPlatform);
    await humanBrowse(page, initialPlatform, input);
    const finalPlatform = platformOfFinalUrl(page.url()) || initialPlatform;
    const readDiag = () => page.evaluate(() => ({
      url: location.href,
      title: document.title,
      body: document.body.innerText.slice(0, 4000),
    })).catch(() => ({ url: page.url(), title: '', body: '' }));
    let diag = await readDiag();

    // 偶尔会拿到空文档（连接被重置/频控返回空页）。先像人一样等一会儿，reload 一次；
    // 仍然是空页就冷却，避免在同一平台上连续撞墙。
    if (!diag.title && !diag.body) {
      await sleep(rand(1_500, 3_000));
      try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }); } catch { /* 下面再判断 */ }
      await sleep(rand(1_200, 2_500));
      diag = await readDiag();
    }

    const issue = detectIssue(finalPlatform, diag);
    if (issue) {
      if (issue.type === 'blocked') {
        const until = await markBlocked(finalPlatform, issue.reason);
        emit({
          ok: false,
          code: 'blocked',
          platform: finalPlatform,
          error: `${issue.message} 预计 ${localTime(until)} 后恢复。`,
          retryAfter: localTime(until),
          url: diag.url,
        }, 1);
      } else {
        emit({ ok: false, code: issue.type, platform: finalPlatform, error: issue.message, url: diag.url }, 1);
      }
      return;
    }
    if (!diag.title && !diag.body) {
      const until = await markBlocked(finalPlatform, '页面空白/加载失败');
      emit({
        ok: false,
        code: 'page_load_failed',
        platform: finalPlatform,
        error: `商品页加载出来是空白（可能被频控或网络被重置）；已冷却到 ${localTime(until)}，届时再试。`,
        retryAfter: localTime(until),
        url: diag.url,
      }, 1);
      return;
    }

    let raw;
    if (finalPlatform === 'taobao') raw = await extractTaobao(page);
    else if (finalPlatform === 'xianyu') raw = await extractXianyu(page);
    else raw = await extractJd(page);

    result = finish(finalPlatform, raw);
    result.url = raw.url || page.url();
    result.titleUrl = result.url;
    emit(result, result.ok ? 0 : 1);
  } catch (error) {
    emit({
      ok: false,
      code: 'error',
      platform: initialPlatform,
      error: String(error?.message ?? error).slice(0, 800),
    }, 1);
  } finally {
    await page?.close().catch(() => {});
    if (started) await closeBridge();
    await releaseLock();
  }
}

await main();
process.exit(process.exitCode ?? 0);
