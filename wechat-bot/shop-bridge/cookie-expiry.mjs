import { chromium } from 'playwright-core';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const cookies = await browser.contexts()[0].cookies();
const groups = [
  ['小红书', (d) => /xiaohongshu\.com$/i.test(d) || /xiaohongshu\.com$/i.test(d.replace(/^\./, ''))],
  ['闲鱼', (d) => /goofish\.com$/i.test(d.replace(/^\./, ''))],
  ['淘宝', (d) => /taobao\.com$/i.test(d.replace(/^\./, ''))],
  ['京东', (d) => /jd\.com$/i.test(d.replace(/^\./, '')) || /jd\.com$/i.test(d.replace(/^\./, ''))],
];
const fmt = (exp) => exp === -1
  ? '会话级（关闭浏览器即失效，但持久配置里由服务端会话决定寿命）'
  : new Date(exp * 1000).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });
for (const [name, test] of groups) {
  const list = cookies.filter((c) => test(c.domain)).sort((a, b) => (a.expires ?? -1) - (b.expires ?? -1));
  console.log(`\n=== ${name} (${list.length}) ===`);
  for (const c of list) console.log(`${c.name}\t${c.domain}\t${fmt(c.expires)}\t${c.httpOnly ? 'HttpOnly' : ''}${c.secure ? ' Secure' : ''}`);
}
process.exit(0);
