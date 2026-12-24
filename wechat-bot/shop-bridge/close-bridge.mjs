import { chromium } from 'playwright-core';
try {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const session = await browser.newBrowserCDPSession();
  await session.send('Browser.close').catch(() => {});
} catch (e) {
  console.error(String(e?.message ?? e));
}
setTimeout(() => process.exit(0), 1500);
