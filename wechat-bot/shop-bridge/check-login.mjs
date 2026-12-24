import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const ctx = browser.contexts()[0];
const pages = ctx.pages();
const targets = [
  { name: '小红书', host: 'xiaohongshu.com', home: 'https://www.xiaohongshu.com/explore', cookies: ['web_session', 'a1', 'webId', 'session'] },
  { name: '闲鱼', host: 'goofish.com', home: 'https://www.goofish.com/', cookies: ['cookie2', 'unb', '_m_h5_tk', 'havana', 'session'] },
  { name: '淘宝', host: 'taobao.com', home: 'https://www.taobao.com/', cookies: ['cookie2', 'unb', '_tb_token_', 'sgcookie', 'csg'] },
  { name: '京东', host: 'jd.com', home: 'https://www.jd.com/', cookies: ['pt_key', 'pt_pin', 'thor'] },
];
const allCookies = await ctx.cookies();
for (const t of targets) {
  const page = pages.find((p) => p.url().includes(t.host));
  if (!page) { console.log(`\n=== ${t.name} === NO TAB`); continue; }
  try {
    await page.goto(t.home, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2500);
    const cookies = allCookies.filter((c) => c.domain.includes(t.host.replace(/^www\./, '')));
    const names = [...new Set(cookies.map((c) => c.name))];
    const key = t.cookies.filter((n) => names.includes(n));
    let state = '';
    try {
      state = await page.evaluate(() => ({
        title: document.title,
        url: location.href,
        cookieKeys: document.cookie.split(';').map((s) => s.trim().split('=')[0]).filter(Boolean).slice(0, 20),
        text: document.body.innerText.slice(0, 220).replace(/\s+/g, ' '),
      }));
    } catch (e) { state = { error: e.message }; }
    console.log(`\n=== ${t.name} ===`);
    console.log(JSON.stringify({ cookieCount: cookies.length, keyCookies: key, names, state }, null, 2));
  } catch (e) {
    console.log(`\n=== ${t.name} === ERR ${e.message}`);
  }
}
process.exit(0);
