import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { CHROME, PROFILE, PORT, BRIDGE_URL } from './bridge-util.mjs';

const SITES = [
  'https://www.xiaohongshu.com/',
  'https://www.goofish.com/',
  'https://www.taobao.com/',
  'https://www.jd.com/',
];

async function version() {
  try {
    const r = await fetch(`${BRIDGE_URL}/json/version`, { signal: AbortSignal.timeout(1500) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

let info = await version();
if (!info) {
  if (!CHROME) {
    console.error('找不到 Chrome/Edge；请安装，或设置环境变量 SHOP_BRIDGE_CHROME 指向浏览器可执行文件');
    process.exit(1);
  }
  mkdirSync(PROFILE, { recursive: true });
  const child = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-allow-origins=*',
    '--start-maximized',
    ...SITES,
  ], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 500));
    info = await version();
    if (info) break;
  }
}
if (!info) {
  console.error('Chrome 调试端口没有起来');
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, port: PORT, profile: PROFILE, browser: info.Browser, webSocketDebuggerUrl: info.webSocketDebuggerUrl }, null, 2));
