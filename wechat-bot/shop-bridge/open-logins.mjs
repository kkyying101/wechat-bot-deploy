import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const pages = browser.contexts()[0].pages();
const pick = (host) => pages.find((p) => p.url().includes(host));

const targets = [
  { host: 'xiaohongshu.com', url: 'https://www.xiaohongshu.com/login', name: '小红书' },
  { host: 'goofish.com', url: 'https://www.goofish.com/', name: '闲鱼' },
  { host: 'taobao.com', url: 'https://login.taobao.com/member/login.jhtml', name: '淘宝' },
  { host: 'jd.com', url: 'https://passport.jd.com/new/login.aspx', name: '京东' },
];

for (const t of targets) {
  const page = pick(t.host);
  if (!page) {
    console.log(t.name, 'NO TAB');
    continue;
  }
  try {
    await page.goto(t.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1500);
    const buttons = await page.locator('button, a, [role="button"]').allTextContents().catch(() => []);
    const visible = [...new Set(buttons.map((s) => s.trim()).filter(Boolean))].slice(0, 25);
    console.log('\n===', t.name, '===');
    console.log('url:', page.url());
    console.log('title:', await page.title());
    console.log('buttons:', visible.join(' | '));
  } catch (e) {
    console.log(t.name, 'ERR', e.message);
  }
}
await browser.close();
