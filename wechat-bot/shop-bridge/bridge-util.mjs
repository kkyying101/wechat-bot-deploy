import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

export const PORT = 9222;
export const PROFILE = join(homedir(), '.dsh-shop', 'chrome-profile');
export const BRIDGE_URL = `http://127.0.0.1:${PORT}`;
const CHROME_CANDIDATES = [
  process.env.SHOP_BRIDGE_CHROME?.trim(),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);
export const CHROME = CHROME_CANDIDATES.find((candidate) => existsSync(candidate)) || null;

export async function isBridgeUp() {
  try {
    const r = await fetch(`${BRIDGE_URL}/json/version`, { signal: AbortSignal.timeout(1200) });
    return r.ok;
  } catch { return false; }
}

/** 端口已有实例就直接用；否则用同一个登录配置临时拉起 Chrome。 */
export async function ensureBridge({ headless = true } = {}) {
  if (await isBridgeUp()) return { started: false };
  if (!CHROME) throw new Error('找不到 Chrome/Edge；请安装，或设置环境变量 SHOP_BRIDGE_CHROME 指向浏览器可执行文件');
  mkdirSync(PROFILE, { recursive: true });
  const args = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-allow-origins=*',
    '--window-size=1440,1000',
  ];
  if (headless) args.unshift('--headless=new');
  const child = spawn(CHROME, args, { detached: true, stdio: 'ignore', windowsHide: headless });
  child.unref();
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    if (await isBridgeUp()) return { started: true };
  }
  throw new Error(`Chrome 调试端口 ${PORT} 没有起来`);
}

export async function connectBridge() {
  return chromium.connectOverCDP(BRIDGE_URL);
}

export async function closeBridge() {
  try {
    const browser = await chromium.connectOverCDP(BRIDGE_URL);
    const session = await browser.newBrowserCDPSession();
    await session.send('Browser.close').catch(() => {});
  } catch { /* 已经关了 */ }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (!(await isBridgeUp())) break;
    await new Promise((r) => setTimeout(r, 300));
  }
}
